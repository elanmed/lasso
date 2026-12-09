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
  const defaultedModel =
    cliConfig.model ??
    localConfig.model ??
    globalConfig.model ??
    defaultConfig.model;

  const defaultedSdkProvider =
    cliConfig.sdkProvider ??
    localConfig.sdkProvider ??
    globalConfig.sdkProvider ??
    defaultConfig.sdkProvider;
  const defaultedGateway =
    cliConfig.gateway ??
    localConfig.gateway ??
    globalConfig.gateway ??
    defaultConfig.gateway;
  const defaultedBaseURL =
    cliConfig.baseURL ?? localConfig.baseURL ?? globalConfig.baseURL;

  const defaultedApiKeyEnv =
    cliConfig.apiKeyEnv ??
    localConfig.apiKeyEnv ??
    globalConfig.apiKeyEnv ??
    defaultConfig.apiKeyEnv;

  const defaultedTranscriptionSdkProvider =
    cliConfig.transcriptionSdkProvider ??
    localConfig.transcriptionSdkProvider ??
    globalConfig.transcriptionSdkProvider ??
    defaultConfig.transcriptionSdkProvider;
  const defaultedTranscriptionModel =
    cliConfig.transcriptionModel ??
    localConfig.transcriptionModel ??
    globalConfig.transcriptionModel ??
    defaultConfig.transcriptionModel;
  const defaultedTranscriptionBaseURL =
    cliConfig.transcriptionBaseURL ??
    localConfig.transcriptionBaseURL ??
    globalConfig.transcriptionBaseURL;
  const defaultedTranscriptionApiKeyEnv =
    cliConfig.transcriptionApiKeyEnv ??
    localConfig.transcriptionApiKeyEnv ??
    globalConfig.transcriptionApiKeyEnv ??
    defaultConfig.transcriptionApiKeyEnv;

  if (
    defaultedBaseURL === undefined &&
    defaultedSdkProvider === "openai-compatible"
  ) {
    actions.content.appendConfigErrorMessage(
      `A \`baseURL\` is required when \`sdkProvider\` is \`openai-compatible\``,
    );
  }

  actions.config.setModel(defaultedModel);
  if (defaultedBaseURL !== undefined)
    actions.config.setBaseURL(defaultedBaseURL);
  actions.config.setSdkProvider(defaultedSdkProvider);
  actions.config.setApiKeyEnv(defaultedApiKeyEnv);
  actions.config.setGateway(defaultedGateway);
  if (defaultedTranscriptionSdkProvider !== undefined) {
    actions.config.setTranscriptionSdkProvider(
      defaultedTranscriptionSdkProvider,
    );
  }
  if (defaultedTranscriptionModel !== undefined) {
    actions.config.setTranscriptionModel(defaultedTranscriptionModel);
  }
  if (defaultedTranscriptionBaseURL !== undefined) {
    actions.config.setTranscriptionBaseURL(defaultedTranscriptionBaseURL);
  }
  actions.config.setTranscriptionApiKeyEnv(defaultedTranscriptionApiKeyEnv);

  const defaultedPricingPerModel = filterNulls({
    ...defaultConfig.pricingPerModel,
    ...globalConfig.pricingPerModel,
    ...localConfig.pricingPerModel,
    ...cliConfig.pricingPerModel,
  });
  actions.config.setPricingPerModel(defaultedPricingPerModel);
  const defaultedContextWindowPerModel = filterNulls({
    ...defaultConfig.contextWindowPerModel,
    ...globalConfig.contextWindowPerModel,
    ...localConfig.contextWindowPerModel,
    ...cliConfig.contextWindowPerModel,
  });
  actions.config.setContextWindowPerModel(defaultedContextWindowPerModel);
  actions.config.setCustomSlashCommandDirs(
    cliConfig.customSlashCommandDirs ??
      localConfig.customSlashCommandDirs ??
      globalConfig.customSlashCommandDirs ??
      defaultConfig.customSlashCommandDirs,
  );
  actions.config.setCustomSkillDirs(
    cliConfig.customSkillDirs ??
      localConfig.customSkillDirs ??
      globalConfig.customSkillDirs ??
      defaultConfig.customSkillDirs,
  );
  actions.config.setSubagentModels(
    cliConfig.subagentModels ??
      localConfig.subagentModels ??
      globalConfig.subagentModels ??
      defaultConfig.subagentModels,
  );
  if (getState().config.subagentModels.length === 0) {
    actions.config.setSubagentModels([getState().config.model]);
  }

  const defaultedKeymaps = {
    ...defaultConfig.keymaps,
    ...globalConfig.keymaps,
    ...localConfig.keymaps,
    ...cliConfig.keymaps,
  };
  const keyedCommands = Object.entries(defaultedKeymaps);
  for (const [i, [commandA, keymapA]] of keyedCommands.entries()) {
    for (const [commandB, keymapB] of keyedCommands.slice(i + 1)) {
      if (!isSameKey(keymapA, keymapB)) continue;
      actions.content.appendConfigErrorMessage(
        `\`keymaps\` must be unique: \`${commandA}\` and \`${commandB}\` are both bound to \`${stringify(keymapA, { space: 2 })}\``,
      );
    }
  }

  actions.config.setKeymaps(defaultedKeymaps);
  actions.config.setLoadingStateFrames(
    cliConfig.loadingStateFrames ??
      localConfig.loadingStateFrames ??
      globalConfig.loadingStateFrames ??
      defaultConfig.loadingStateFrames,
  );
  actions.config.setLoadingStateFrameDuration(
    cliConfig.loadingStateFrameDuration ??
      localConfig.loadingStateFrameDuration ??
      globalConfig.loadingStateFrameDuration ??
      defaultConfig.loadingStateFrameDuration,
  );
  actions.config.setPromptPrefix(
    cliConfig.promptPrefix ??
      localConfig.promptPrefix ??
      globalConfig.promptPrefix ??
      defaultConfig.promptPrefix,
  );
  actions.config.setSuppressConfigWarnings(
    cliConfig.suppressConfigWarnings ??
      localConfig.suppressConfigWarnings ??
      globalConfig.suppressConfigWarnings ??
      defaultConfig.suppressConfigWarnings,
  );
  actions.config.setSuppressToolEditDiffs(
    cliConfig.suppressToolEditDiffs ??
      localConfig.suppressToolEditDiffs ??
      globalConfig.suppressToolEditDiffs ??
      defaultConfig.suppressToolEditDiffs,
  );
  actions.config.setAsciiOnly(
    cliConfig.asciiOnly ??
      localConfig.asciiOnly ??
      globalConfig.asciiOnly ??
      defaultConfig.asciiOnly,
  );
  actions.config.setMessageQueueDelimiter(
    cliConfig.messageQueueDelimiter ??
      localConfig.messageQueueDelimiter ??
      globalConfig.messageQueueDelimiter ??
      defaultConfig.messageQueueDelimiter,
  );
  actions.config.setReasoning(
    cliConfig.reasoning ??
      localConfig.reasoning ??
      globalConfig.reasoning ??
      defaultConfig.reasoning,
  );
  const defaultedMcps = {
    ...defaultConfig.mcps,
    ...globalConfig.mcps,
    ...localConfig.mcps,
    ...cliConfig.mcps,
  };
  actions.config.setMcps(defaultedMcps);

  const defaultedUsageLimit =
    cliConfig.usageLimit ?? localConfig.usageLimit ?? globalConfig.usageLimit;

  if (
    defaultedUsageLimit !== undefined &&
    defaultedPricingPerModel[defaultedModel] === undefined
  ) {
    actions.content.appendConfigWarningMessage(
      `Usage limit is disabled because there is no \`pricingPerModel\` entry for the current model \`${defaultedModel}\``,
    );
  }

  if (defaultedContextWindowPerModel[defaultedModel] === undefined) {
    actions.content.appendConfigWarningMessage(
      `A default context window of 128,000 tokens is used because there is no \`contextWindowPerModel\` entry for the current model \`${defaultedModel}\``,
    );
  }

  actions.config.setUsageLimit(defaultedUsageLimit);

  let includeConfigCommand = false;
  if (getState().config.sdkProvider === MISSING) {
    includeConfigCommand = true;
    actions.content.appendConfigErrorMessage(
      "Set `sdkProvider` in your config file (`openai-compatible` or `anthropic`)",
    );
  }

  if (getState().config.model === MISSING) {
    includeConfigCommand = true;
    actions.content.appendConfigErrorMessage("Set `model` in your config file");
  }
  actions.content.setIncludeConfigInitMessage(includeConfigCommand);

  const apiKeyEnv = getState().config.apiKeyEnv;
  if (processDeps.env.get(apiKeyEnv) === undefined) {
    actions.content.appendConfigErrorMessage(
      `Set the \`${apiKeyEnv}\` environment variable, e.g. \`export ${apiKeyEnv}=...\``,
    );
  }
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

  actions.config.setSuppressStartupDurations(
    cliConfig.suppressStartupDurations ??
      localConfig.suppressStartupDurations ??
      globalConfig.suppressStartupDurations ??
      defaultConfig.suppressStartupDurations,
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
usageLimit:
  dollarAmount: 100
  duration: 12h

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
