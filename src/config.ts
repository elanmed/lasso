import { dirname } from "node:path";
import * as YAML from "yaml";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOpenAI } from "@ai-sdk/openai";
import { createGoogle } from "@ai-sdk/google";
import {
  tryCatchAsync,
  getMessageFromError,
  markdownFence,
  tryCatch,
  stringify,
} from "./utils.ts";
import { assertAtBuildtime } from "./asserts.ts";
import { actions, getState } from "./state.ts";
import { fsDeps, processDeps } from "./deps.ts";
import { getGlobalConfigPath, getLocalConfigPath } from "./paths.ts";
import {
  MISSING,
  ConfigSchema,
  defaultConfig,
  isSameKey,
  type Config,
  type ConfigKey,
  type DefaultedConfig,
} from "./schemas.ts";
import { print, printNewline } from "./printing.ts";
import { parseCliArgs } from "./cli.ts";

export function getHeaders() {
  const headers: Record<string, string> = {};
  if (getState().config.gateway === "opencode") {
    headers["x-opencode-session"] = getState().session.sessionId;
    headers["x-opencode-client"] = "lasso";
  }
  return headers;
}

export function getBaseProviderOptions() {
  if (getState().config.gateway === "opencode") {
    return {
      openai: { store: false },
    };
  }
  return {};
}

export function getTurnProviderOptions() {
  return {
    ...getBaseProviderOptions(),
    anthropic: { cacheControl: { type: "ephemeral" } },
  };
}

export function getLanguageModel(model = getState().config.model) {
  const apiKey = processDeps.env.get(getState().config.apiKeyEnv);
  const sdkProvider = getState().config.sdkProvider;

  assertAtBuildtime(apiKey !== undefined);
  assertAtBuildtime(sdkProvider !== MISSING);

  const baseURL = getState().config.baseURL;
  const headers = getHeaders();

  switch (sdkProvider) {
    case "openai-compatible": {
      assertAtBuildtime(baseURL !== undefined);
      return createOpenAICompatible({
        apiKey,
        baseURL,
        name: "openai-compatible",
        headers,
      }).chatModel(model);
    }
    case "anthropic": {
      const options: Parameters<typeof createAnthropic>[0] = {
        apiKey,
        headers,
      };
      if (baseURL !== undefined) options.baseURL = baseURL;
      return createAnthropic(options)(model);
    }
    case "openai": {
      const options: Parameters<typeof createOpenAI>[0] = {
        apiKey,
        headers,
      };
      if (baseURL !== undefined) options.baseURL = baseURL;
      return createOpenAI(options)(model);
    }
    case "google": {
      const options: Parameters<typeof createGoogle>[0] = {
        apiKey,
        headers,
      };
      if (baseURL !== undefined) options.baseURL = baseURL;
      return createGoogle(options)(model);
    }
    default: {
      sdkProvider satisfies never;
      throw new Error("Unhandled sdkProvider");
    }
  }
}

export function getTranscriptionProvider() {
  const apiKey = processDeps.env.get(getState().config.transcriptionApiKeyEnv);
  assertAtBuildtime(apiKey !== undefined);

  const { transcriptionBaseURL, transcriptionSdkProvider } = getState().config;
  assertAtBuildtime(transcriptionSdkProvider !== undefined);

  switch (transcriptionSdkProvider) {
    case "openai": {
      const options: Parameters<typeof createOpenAI>[0] = { apiKey };
      if (transcriptionBaseURL !== undefined) {
        options.baseURL = transcriptionBaseURL;
      }
      return createOpenAI(options);
    }
    case "google": {
      const options: Parameters<typeof createGoogle>[0] = { apiKey };
      if (transcriptionBaseURL !== undefined) {
        options.baseURL = transcriptionBaseURL;
      }
      return createGoogle(options);
    }
    default: {
      transcriptionSdkProvider satisfies never;
      throw new Error("Unhandled transcriptionSdkProvider");
    }
  }
}

export async function readConfigFileStr(path: string) {
  const pathExistsResult = tryCatch(() => fsDeps.existsSync(path));
  if (!pathExistsResult.ok) {
    print.error(
      `Failed to check if ${path} exists. Error: ${getMessageFromError(pathExistsResult.error)}`,
    );
    return "{}";
  }
  if (!pathExistsResult.value) return "{}";

  const readResult = await tryCatchAsync(fsDeps.readFile(path, "utf8"));
  if (!readResult.ok) {
    actions.content.appendConfigWarningMessage(
      `Failed to read the config file at \`${path}\`, using the default config. Error: ${getMessageFromError(readResult.error, { forceSingleLine: true })}`,
    );
    return "{}";
  }

  return readResult.value;
}

export function parseConfigFileStr(
  configFileStr: string,
  path: string,
): Partial<Config> {
  const parseResult = tryCatch((): unknown => YAML.parse(configFileStr));
  if (!parseResult.ok) {
    actions.content.appendConfigErrorMessage(
      `Invalid YAML in \`${path}\`, using the default config. Error: ${getMessageFromError(parseResult.error, { forceSingleLine: true })}`,
    );
    return {};
  }

  const configResult = ConfigSchema.safeParse(parseResult.value);
  if (configResult.success) return configResult.data;
  actions.content.appendConfigErrorMessage(
    `Failed to validate \`${path}\`, using the default config. Error: ${getMessageFromError(configResult.error, { forceSingleLine: true })}`,
  );
  return {};
}

export function printMissingConfigWarnings() {
  if (getState().config.suppressConfigWarnings) return;

  const messages = getState().content.configWarningMessages;
  if (messages.length === 0) return;

  printNewline();
  print.warning("Warnings:");
  print.warning(messages.map((message) => `- ${message}`).join("\n"), {
    skipPrefix: true,
  });
  printNewline();
  print.warning(
    `Suppress these warnings via the \`suppressConfigWarnings\` config option`,
    { skipPrefix: true },
  );
  printNewline();
}

export function printMissingConfigErrors() {
  const messages = getState().content.configErrorMessages;
  if (messages.length === 0) return false;

  printNewline();
  print.error("Errors:");
  print.error(messages.map((message) => `- ${message}`).join("\n"), {
    skipPrefix: true,
  });
  if (getState().content.includeConfigInitMessage) {
    printNewline();
    print.error(
      "Run /initlocal or /initglobal to generate a sample config in `./.lasso` or `~/.config/lasso` respectively, then /reload to apply it to the current session.",
      { skipPrefix: true },
    );
  }
  printNewline();
  return true;
}

type LayerMapKey =
  "keymaps" | "mcps" | "pricingPerModel" | "contextWindowPerModel";

type LayerMapValue<K extends LayerMapKey> = NonNullable<
  NonNullable<Config[K]>[string]
>;

function resolveGlobLists({
  key,
  globalConfig,
  localConfig,
  cliConfig,
}: {
  key: "skillGlobs" | "slashCommandGlobs" | "contextFileGlobs";
  globalConfig: Partial<Config>;
  localConfig: Partial<Config>;
  cliConfig: Partial<Config>;
}) {
  const pick = (field: "include" | "exclude") =>
    cliConfig[key]?.[field] ??
    localConfig[key]?.[field] ??
    globalConfig[key]?.[field] ??
    defaultConfig[key][field];
  return { include: pick("include"), exclude: pick("exclude") };
}

function configLayers({
  globalConfig,
  localConfig,
  cliConfig,
}: {
  globalConfig: Partial<Config>;
  localConfig: Partial<Config>;
  cliConfig: Partial<Config>;
}) {
  const get = <K extends ConfigKey>(key: K) =>
    cliConfig[key] ?? localConfig[key] ?? globalConfig[key];

  const merge = <K extends LayerMapKey>(key: K) =>
    filterNulls({
      ...defaultConfig[key],
      ...globalConfig[key],
      ...localConfig[key],
      ...cliConfig[key],
    } as Record<string, LayerMapValue<K> | null>);

  return {
    get,
    getOrDefault: <K extends ConfigKey>(key: K) =>
      get(key) ?? defaultConfig[key],
    merge,
  };
}

export interface ResolvedConfig {
  config: DefaultedConfig;
  errors: string[];
  warnings: string[];
  includeConfigInitMessage: boolean;
}

function findKeymapCollisions(keymaps: DefaultedConfig["keymaps"]) {
  const collisions: string[] = [];
  const keyedCommands = Object.entries(keymaps);
  for (const [i, [commandA, keymapA]] of keyedCommands.entries()) {
    for (const [commandB, keymapB] of keyedCommands.slice(i + 1)) {
      if (!isSameKey(keymapA, keymapB)) continue;
      collisions.push(
        `\`keymaps\` must be unique: \`${commandA}\` and \`${commandB}\` are both bound to \`${stringify(keymapA, { space: 2 })}\``,
      );
    }
  }
  return collisions;
}

export function resolveConfig({
  globalConfig,
  localConfig,
  cliConfig,
}: {
  globalConfig: Partial<Config>;
  localConfig: Partial<Config>;
  cliConfig: Partial<Config>;
}): ResolvedConfig {
  const layers = configLayers({ globalConfig, localConfig, cliConfig });
  const errors: string[] = [];
  const warnings: string[] = [];

  const model = layers.getOrDefault("model");
  const sdkProvider = layers.getOrDefault("sdkProvider");
  const baseURL = layers.get("baseURL");
  const apiKeyEnv = layers.getOrDefault("apiKeyEnv");
  const pricingPerModel = layers.merge("pricingPerModel");
  const contextWindowPerModel = layers.merge("contextWindowPerModel");
  const keymaps = layers.merge("keymaps") as DefaultedConfig["keymaps"];
  const skillGlobs = resolveGlobLists({
    key: "skillGlobs",
    globalConfig,
    localConfig,
    cliConfig,
  });
  const slashCommandGlobs = resolveGlobLists({
    key: "slashCommandGlobs",
    globalConfig,
    localConfig,
    cliConfig,
  });
  const contextFileGlobs = resolveGlobLists({
    key: "contextFileGlobs",
    globalConfig,
    localConfig,
    cliConfig,
  });
  const spendTracking = layers.get("spendTracking");
  const subagentModels = layers.getOrDefault("subagentModels");

  if (baseURL === undefined && sdkProvider === "openai-compatible") {
    errors.push(
      `A \`baseURL\` is required when \`sdkProvider\` is \`openai-compatible\``,
    );
  }

  errors.push(...findKeymapCollisions(keymaps));

  if (spendTracking !== undefined && pricingPerModel[model] === undefined) {
    warnings.push(
      `Spend tracking is disabled because there is no \`pricingPerModel\` entry for the current model \`${model}\``,
    );
  }

  if (contextWindowPerModel[model] === undefined) {
    warnings.push(
      `A default context window of 128,000 tokens is used because there is no \`contextWindowPerModel\` entry for the current model \`${model}\``,
    );
  }

  let includeConfigInitMessage = false;
  if (sdkProvider === MISSING) {
    includeConfigInitMessage = true;
    errors.push(
      "Set `sdkProvider` in your config file (`openai-compatible` or `anthropic`)",
    );
  }

  if (model === MISSING) {
    includeConfigInitMessage = true;
    errors.push("Set `model` in your config file");
  }

  if (processDeps.env.get(apiKeyEnv) === undefined) {
    errors.push(
      `Set the \`${apiKeyEnv}\` environment variable, e.g. \`export ${apiKeyEnv}=...\``,
    );
  }

  const config: DefaultedConfig = {
    model,
    baseURL,
    sdkProvider,
    apiKeyEnv,
    transcriptionSdkProvider: layers.getOrDefault("transcriptionSdkProvider"),
    transcriptionApiKeyEnv: layers.getOrDefault("transcriptionApiKeyEnv"),
    transcriptionModel: layers.getOrDefault("transcriptionModel"),
    transcriptionBaseURL: layers.get("transcriptionBaseURL"),
    gateway: layers.getOrDefault("gateway"),
    pricingPerModel,
    contextWindowPerModel,
    keymaps,
    skillGlobs,
    slashCommandGlobs,
    contextFileGlobs,
    subagentModels: subagentModels.length === 0 ? [model] : subagentModels,
    loadingStateFrameDuration: layers.getOrDefault("loadingStateFrameDuration"),
    loadingStateFrames: layers.getOrDefault("loadingStateFrames"),
    promptPrefix: layers.getOrDefault("promptPrefix"),
    suppressConfigWarnings: layers.getOrDefault("suppressConfigWarnings"),
    asciiOnly: layers.getOrDefault("asciiOnly"),
    suppressStartupDurations: layers.getOrDefault("suppressStartupDurations"),
    suppressToolEditDiffs: layers.getOrDefault("suppressToolEditDiffs"),
    editOnType: layers.getOrDefault("editOnType"),
    editorPaneHeight: layers.getOrDefault("editorPaneHeight"),
    dingOnIdle: layers.getOrDefault("dingOnIdle"),
    dingCommand: layers.getOrDefault("dingCommand"),
    dingDelay: layers.getOrDefault("dingDelay"),
    messageQueueDelimiter: layers.getOrDefault("messageQueueDelimiter"),
    reasoning: layers.getOrDefault("reasoning"),
    mcps: layers.merge("mcps"),
    spendTracking,
  };

  return { config, errors, warnings, includeConfigInitMessage };
}

function filterNulls<T>(entries: Record<string, T | null>): Record<string, T> {
  const filtered: Record<string, T> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (value === null) continue;
    filtered[key] = value;
  }
  return filtered;
}

export function initStateFromConfig({
  localConfig,
  globalConfig,
  cliConfig,
}: {
  localConfig: Partial<Config>;
  globalConfig: Partial<Config>;
  cliConfig: Partial<Config>;
}) {
  const resolved = resolveConfig({ globalConfig, localConfig, cliConfig });

  actions.config.setConfig(resolved.config);

  actions.content.appendConfigMessages({
    errors: resolved.errors,
    warnings: resolved.warnings,
  });
  actions.content.setIncludeConfigInitMessage(
    resolved.includeConfigInitMessage,
  );
}

function getCliConfig(argv: string[]): Partial<Config> {
  return parseCliArgs(argv)?.cliConfig ?? {};
}

function getCliConfigStr() {
  return YAML.stringify(getCliConfig(processDeps.argv())).trimEnd();
}

export async function initStateFirst({ argv }: { argv: string[] }) {
  actions.debug.setLog(processDeps.env.get("DEBUG") === "1");

  const globalConfigStr = await readConfigFileStr(getGlobalConfigPath());
  const globalConfig = parseConfigFileStr(
    globalConfigStr,
    getGlobalConfigPath(),
  );
  actions.content.setGlobalConfigStr(globalConfigStr);

  const localConfigStr = await readConfigFileStr(getLocalConfigPath());
  const localConfig = parseConfigFileStr(localConfigStr, getLocalConfigPath());
  actions.content.setLocalConfigStr(localConfigStr);

  const cliConfig = getCliConfig(argv);

  const layers = configLayers({ globalConfig, localConfig, cliConfig });
  actions.config.setSuppressStartupDurations(
    layers.getOrDefault("suppressStartupDurations"),
  );

  return { globalConfig, localConfig, cliConfig };
}

export function getAllPrettyConfig() {
  const globalConfigTitle = `Global config from path: ${getGlobalConfigPath()}`;
  const localConfigTitle = `Local config from path: ${getLocalConfigPath()}`;

  return `# Applied config

${markdownFence("json", stringify(getState().config, { space: 2 }))}

# Config from argv

${markdownFence("yaml", getCliConfigStr())}

# ${localConfigTitle}

${markdownFence("yaml", getState().content.localConfigStr)}

# ${globalConfigTitle}

${markdownFence("yaml", getState().content.globalConfigStr)}`;
}

export function resetConfigMessages() {
  actions.content.resetConfigErrorMessages();
  actions.content.resetConfigWarningMessages();
  actions.content.setIncludeConfigInitMessage(false);
}

const getDefaultConfig = (
  command: "initlocal" | "initglobal",
) => `# This config was auto-generated by the /${command} command
model: claude-haiku-5-5
sdkProvider: anthropic
contextWindowPerModel:
  claude-haiku-5-5: 100000
  gpt-6-luna: 1050000
  glm-5.3-flash: 1300000
pricingPerModel:
  claude-haiku-5-5:
    inputPerMillion: 0.1
    outputPerMillion: 0.5
    cacheReadPerMillion: 0.01
    cacheWritePerMillion: 0.13
  gpt-6-luna:
    inputPerMillion: 0.1
    outputPerMillion: 0.5
    cacheReadPerMillion: 0.01
    cacheWritePerMillion: 0.13
  glm-5.3-flash:
    inputPerMillion: 0.15
    outputPerMillion: 0.5
    cacheReadPerMillion: 0.03
spendTracking:
  window: 12h
  dollarLimit: 100

# model: gpt-6-luna
# sdkProvider: openai

# model: glm-5.3-flash
# sdkProvider: openai-compatible
# baseURL: https://opencode.ai/zen/v1
\n`;

export async function initLocalConfig() {
  const path = getLocalConfigPath();

  const pathExistsResult = tryCatch(() => fsDeps.existsSync(path));
  if (!pathExistsResult.ok) {
    print.error(
      `Failed to check if ${path} exists. Error: ${getMessageFromError(pathExistsResult.error)}`,
    );
    return;
  }
  if (pathExistsResult.value) {
    print.warning(`The local config already exists at ${path}`);
    return;
  }

  const dir = dirname(path);
  const dirExistsResult = tryCatch(() => fsDeps.existsSync(dir));
  if (!dirExistsResult.ok) {
    print.error(
      `Failed to check if ${dir} exists. Error: ${getMessageFromError(dirExistsResult.error)}`,
    );
    return;
  }
  if (!dirExistsResult.value) {
    const mkdirResult = await tryCatchAsync(
      fsDeps.mkdir(dir, { recursive: true }),
    );
    if (!mkdirResult.ok) {
      print.error(`Failed to create the directory: ${dir}`);
      return;
    }
  }

  const writeResult = await tryCatchAsync(
    fsDeps.writeFile(path, getDefaultConfig("initlocal")),
  );
  if (!writeResult.ok) {
    print.error(`Failed to write the config to ${path}`);
    return;
  }
  print.doing(`Created the local config at ${path}`);
}

export async function initGlobalConfig() {
  const path = getGlobalConfigPath();

  const pathExistsResult = tryCatch(() => fsDeps.existsSync(path));
  if (!pathExistsResult.ok) {
    print.error(
      `Failed to check if ${path} exists. Error: ${getMessageFromError(pathExistsResult.error)}`,
    );
    return;
  }
  if (pathExistsResult.value) {
    print.warning(`The global config already exists at ${path}`);
    return;
  }

  const dir = dirname(path);
  const dirExistsResult = tryCatch(() => fsDeps.existsSync(dir));
  if (!dirExistsResult.ok) {
    print.error(
      `Failed to check if ${dir} exists. Error: ${getMessageFromError(dirExistsResult.error)}`,
    );
    return;
  }
  if (!dirExistsResult.value) {
    const mkdirResult = await tryCatchAsync(
      fsDeps.mkdir(dir, { recursive: true }),
    );
    if (!mkdirResult.ok) {
      print.error(`Failed to create the directory: ${dir}`);
      return;
    }
  }

  const writeResult = await tryCatchAsync(
    fsDeps.writeFile(path, getDefaultConfig("initglobal")),
  );
  if (!writeResult.ok) {
    print.error(`Failed to write the config to ${path}`);
    return;
  }
  print.doing(`Created the global config at ${path}`);
}
