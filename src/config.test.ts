import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import {
  getBaseProviderOptions,
  getHeaders,
  getLanguageModel,
  getTranscriptionProvider,
  getTurnProviderOptions,
  initStateFromConfig,
  initStateFirst,
  resolveConfig,
  printMissingConfigErrors,
  readConfigFileStr,
  printMissingConfigWarnings,
  initLocalConfig,
  initGlobalConfig,
} from "./config.ts";
import { actions, getState } from "./state.ts";
import {
  setupTestContext,
  testProcessArgv,
  testProcessEnv,
  testFs,
  mockExecaCalls,
  mockStdoutWrites,
  RESET,
  YELLOW,
  PURPLE,
  RED,
  makeErrnoError,
  testConfig,
  makeLanguageModelUsage,
  mockShortId,
} from "./test-helpers.ts";
import { stringifyTools } from "./tools.ts";
import { getToolsContentStr } from "./tokens.ts";
import {
  getGlobalContextDir,
  getGlobalConfigPath,
  getLocalConfigPath,
} from "./paths.ts";
import {
  ConfigSchema,
  DefaultedConfigSchema,
  defaultConfig,
  MISSING,
  type Config,
  type DefaultedConfig,
} from "./schemas.ts";
import { initState, initStateRepeatable } from "./app.ts";
import { appendModelUsage } from "./usage.ts";
import { fsDeps, processDeps } from "./deps.ts";

function first<T>(array: T[]): T {
  const [item] = array;
  assert(item !== undefined);
  return item;
}

describe("getBaseProviderOptions", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  it("returns openai store false when the gateway is opencode", () => {
    actions.config.setGateway("opencode");
    assert.deepStrictEqual(getBaseProviderOptions(), {
      openai: { store: false },
    });
  });

  it("returns no provider options when the gateway is not opencode", () => {
    assert.deepStrictEqual(getBaseProviderOptions(), {});
  });
});

describe("getTurnProviderOptions", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  it("returns openai store false and anthropic cache control when the gateway is opencode", () => {
    actions.config.setGateway("opencode");
    assert.deepStrictEqual(getTurnProviderOptions(), {
      openai: { store: false },
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
  });

  it("returns anthropic cache control when the gateway is not opencode", () => {
    assert.deepStrictEqual(getTurnProviderOptions(), {
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
  });
});

describe("model", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext({ model: "claude-sonnet-4-20250514" });
    actions.config.setBaseURL("https://api.anthropic.com");
  });

  describe("getLanguageModel", () => {
    it("creates an Anthropic language model", () => {
      const model = getLanguageModel();
      assert.deepStrictEqual(
        { modelId: model.modelId, provider: model.provider },
        { modelId: "claude-sonnet-4-20250514", provider: "anthropic.messages" },
      );
    });

    it("creates an OpenAI-compatible language model", () => {
      actions.config.setSdkProvider("openai-compatible");
      const model = getLanguageModel();
      assert.deepStrictEqual(
        { modelId: model.modelId, provider: model.provider },
        {
          modelId: "claude-sonnet-4-20250514",
          provider: "openai-compatible.chat",
        },
      );
    });

    it("creates an OpenAI language model", () => {
      actions.config.setSdkProvider("openai");
      const model = getLanguageModel();
      assert.deepStrictEqual(
        { modelId: model.modelId, provider: model.provider },
        { modelId: "claude-sonnet-4-20250514", provider: "openai.responses" },
      );
    });

    it("creates a Google language model", () => {
      actions.config.setSdkProvider("google");
      const model = getLanguageModel();
      assert.deepStrictEqual(
        { modelId: model.modelId, provider: model.provider },
        {
          modelId: "claude-sonnet-4-20250514",
          provider: "google.generative-ai",
        },
      );
    });

    it("reads the key from the configured environment variable", () => {
      actions.config.setApiKeyEnv("CUSTOM_API_KEY");
      testProcessEnv._set("CUSTOM_API_KEY", "test-key");

      const model = getLanguageModel();

      assert.deepStrictEqual(
        { modelId: model.modelId, provider: model.provider },
        { modelId: "claude-sonnet-4-20250514", provider: "anthropic.messages" },
      );
    });

    it("does not fall back to LASSO_API_KEY when another variable is configured", () => {
      actions.config.setApiKeyEnv("CUSTOM_API_KEY");
      testProcessEnv._set("LASSO_API_KEY", "test-key");

      assert.throws(() => getLanguageModel());
    });
  });

  describe("getTranscriptionProvider", () => {
    beforeEach(() => {
      testProcessEnv._set("LASSO_TRANSCRIPTION_API_KEY", "test-key");
    });

    it("creates an OpenAI transcription model", () => {
      actions.config.setTranscriptionSdkProvider("openai");
      const model =
        getTranscriptionProvider().transcription("gpt-4o-transcribe");
      assert.equal(model.provider, "openai.transcription");
    });

    it("creates a Google transcription model", () => {
      actions.config.setTranscriptionSdkProvider("google");
      const model =
        getTranscriptionProvider().transcription("gemini-2.0-flash");
      assert.equal(model.provider, "google.generative-ai.transcription");
    });

    it("reads the key from the configured environment variable", () => {
      actions.config.setTranscriptionApiKeyEnv("CUSTOM_TRANSCRIPTION_KEY");
      testProcessEnv._clear();
      testProcessEnv._set("CUSTOM_TRANSCRIPTION_KEY", "test-key");
      actions.config.setTranscriptionSdkProvider("google");

      const model =
        getTranscriptionProvider().transcription("gemini-2.0-flash");

      assert.equal(model.provider, "google.generative-ai.transcription");
    });
  });

  describe("getHeaders", () => {
    it("returns no headers when gateway is not opencode", () => {
      assert.deepStrictEqual(getHeaders(), {});
    });

    it("returns session and client headers when gateway is opencode", () => {
      actions.config.setGateway("opencode");
      assert.deepStrictEqual(getHeaders(), {
        "x-opencode-session": "test-uuid",
        "x-opencode-client": "lasso",
      });
    });
  });
});

describe("resolveConfig", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("returns the whole config the layers resolve to", () => {
    testProcessEnv._set("LOCAL_KEY", "secret");

    const resolved = resolveConfig({
      globalConfig: {
        sdkProvider: "anthropic",
        gateway: "opencode",
        pricingPerModel: {
          "cli-model": { inputPerMillion: 1, outputPerMillion: 2 },
        },
        contextWindowPerModel: { "cli-model": 100000 },
        mcps: { shared: { type: "stdio", command: "shared-mcp" } },
      },
      localConfig: {
        model: "local-model",
        apiKeyEnv: "LOCAL_KEY",
        keymaps: { commit: { name: "x", ctrl: true } },
      },
      cliConfig: { model: "cli-model", reasoning: "high" },
    });

    assert.deepStrictEqual(resolved, {
      config: {
        model: "cli-model",
        baseURL: undefined,
        sdkProvider: "anthropic",
        apiKeyEnv: "LOCAL_KEY",
        transcriptionSdkProvider: undefined,
        transcriptionApiKeyEnv: "LASSO_TRANSCRIPTION_API_KEY",
        transcriptionModel: undefined,
        transcriptionBaseURL: undefined,
        gateway: "opencode",
        pricingPerModel: {
          "cli-model": { inputPerMillion: 1, outputPerMillion: 2 },
        },
        contextWindowPerModel: { "cli-model": 100000 },
        keymaps: {
          edit: { name: "g", ctrl: true },
          commit: { name: "x", ctrl: true },
        },
        customSlashCommandDirs: [],
        customSkillDirs: [],
        subagentModels: ["cli-model"],
        loadingStateFrameDuration: 80,
        loadingStateFrames: ["|", "/", "-", "\\"],
        promptPrefix: "> ",
        suppressConfigWarnings: false,
        asciiOnly: false,
        suppressStartupDurations: false,
        suppressToolEditDiffs: false,
        editOnType: false,
        editorPaneHeight: null,
        messageQueueDelimiter: "..",
        reasoning: "high",
        mcps: { shared: { type: "stdio", command: "shared-mcp" } },
        usageLimit: undefined,
      },
      errors: [],
      warnings: [],
      includeConfigInitMessage: false,
    });
  });

  it("resolves a key as cli over local over global over default", () => {
    const layers = {
      globalConfig: { reasoning: "low" as const },
      localConfig: { reasoning: "medium" as const },
      cliConfig: { reasoning: "high" as const },
    };

    assert.deepStrictEqual(
      [
        resolveConfig(layers).config.reasoning,
        resolveConfig({ ...layers, cliConfig: {} }).config.reasoning,
        resolveConfig({ ...layers, cliConfig: {}, localConfig: {} }).config
          .reasoning,
        resolveConfig({ globalConfig: {}, localConfig: {}, cliConfig: {} })
          .config.reasoning,
      ],
      ["high", "medium", "low", "provider-default"],
    );
  });

  it("keeps a key with no default undefined when no layer sets it", () => {
    const resolved = resolveConfig({
      globalConfig: {},
      localConfig: {},
      cliConfig: {},
    });

    assert.deepStrictEqual(
      {
        baseURL: resolved.config.baseURL,
        usageLimit: resolved.config.usageLimit,
      },
      { baseURL: undefined, usageLimit: undefined },
    );
  });

  it("falls back subagentModels to the resolved model", () => {
    const resolved = resolveConfig({
      globalConfig: {},
      localConfig: {},
      cliConfig: { model: "cli-model" },
    });

    assert.deepStrictEqual(resolved.config.subagentModels, ["cli-model"]);
  });

  it("keeps the subagentModels a layer names", () => {
    const resolved = resolveConfig({
      globalConfig: {},
      localConfig: { subagentModels: ["local-model"] },
      cliConfig: { model: "cli-model" },
    });

    assert.deepStrictEqual(resolved.config.subagentModels, ["local-model"]);
  });

  it("returns the messages in the order the config is resolved", () => {
    const resolved = resolveConfig({
      globalConfig: {},
      localConfig: {
        apiKeyEnv: "UNSET_KEY",
        keymaps: { edit: { name: "c", ctrl: true } },
        usageLimit: { duration: "5h", dollarAmount: 10 },
      },
      cliConfig: { sdkProvider: "openai-compatible" },
    });

    assert.deepStrictEqual(resolved, {
      config: {
        model: "__MISSING__",
        baseURL: undefined,
        sdkProvider: "openai-compatible",
        apiKeyEnv: "UNSET_KEY",
        transcriptionSdkProvider: undefined,
        transcriptionApiKeyEnv: "LASSO_TRANSCRIPTION_API_KEY",
        transcriptionModel: undefined,
        transcriptionBaseURL: undefined,
        gateway: undefined,
        pricingPerModel: {},
        contextWindowPerModel: {},
        keymaps: { edit: { name: "c", ctrl: true } },
        customSlashCommandDirs: [],
        customSkillDirs: [],
        subagentModels: ["__MISSING__"],
        loadingStateFrameDuration: 80,
        loadingStateFrames: ["|", "/", "-", "\\"],
        promptPrefix: "> ",
        suppressConfigWarnings: false,
        asciiOnly: false,
        suppressStartupDurations: false,
        suppressToolEditDiffs: false,
        editOnType: false,
        editorPaneHeight: null,
        messageQueueDelimiter: "..",
        reasoning: "provider-default",
        mcps: {},
        usageLimit: { duration: "5h", dollarAmount: 10 },
      },
      errors: [
        "A `baseURL` is required when `sdkProvider` is `openai-compatible`",
        "Set `model` in your config file",
        "Set the `UNSET_KEY` environment variable, e.g. `export UNSET_KEY=...`",
      ],
      warnings: [
        "Usage limit is disabled because there is no `pricingPerModel` entry for the current model `__MISSING__`",
        "A default context window of 128,000 tokens is used because there is no `contextWindowPerModel` entry for the current model `__MISSING__`",
      ],
      includeConfigInitMessage: true,
    });
  });

  it("reports the provider message before the model message", () => {
    const resolved = resolveConfig({
      globalConfig: {},
      localConfig: {},
      cliConfig: {},
    });

    assert.deepStrictEqual(resolved.errors, [
      "Set `sdkProvider` in your config file (`openai-compatible` or `anthropic`)",
      "Set `model` in your config file",
    ]);
  });

  it("reports one message per pair of keymaps bound to the same key", () => {
    const resolved = resolveConfig({
      globalConfig: {},
      localConfig: {
        model: "test-model",
        sdkProvider: "anthropic",
        keymaps: {
          edit: { name: "c", ctrl: true },
          commit: { name: "c", ctrl: true },
          history: { name: "c", ctrl: true },
        },
      },
      cliConfig: {},
    });

    assert.deepStrictEqual(resolved.errors, [
      '`keymaps` must be unique: `edit` and `commit` are both bound to `{\n  "name": "c",\n  "ctrl": true\n}`',
      '`keymaps` must be unique: `edit` and `history` are both bound to `{\n  "name": "c",\n  "ctrl": true\n}`',
      '`keymaps` must be unique: `commit` and `history` are both bound to `{\n  "name": "c",\n  "ctrl": true\n}`',
    ]);
  });

  interface LayeringRow {
    name: string;
    globalConfig?: Partial<Config>;
    localConfig?: Partial<Config>;
    cliConfig?: Partial<Config>;
    env?: Record<string, string>;
    expected: Partial<DefaultedConfig>;
  }

  const layeringRows: LayeringRow[] = [
    {
      name: "resolves model through getOrDefault",
      globalConfig: { model: "global-model" },
      localConfig: { model: "local-model" },
      expected: { model: "local-model" },
    },
    {
      name: "resolves baseURL through get",
      globalConfig: { baseURL: "https://global.example.com" },
      cliConfig: { baseURL: "https://cli.example.com" },
      expected: { baseURL: "https://cli.example.com" },
    },
    {
      name: "resolves sdkProvider through getOrDefault",
      globalConfig: { sdkProvider: "anthropic" },
      expected: { sdkProvider: "anthropic" },
    },
    {
      name: "resolves apiKeyEnv through getOrDefault",
      env: { LAYERING_TABLE_KEY: "secret" },
      localConfig: { apiKeyEnv: "LAYERING_TABLE_KEY" },
      expected: { apiKeyEnv: "LAYERING_TABLE_KEY" },
    },
    {
      name: "resolves transcriptionSdkProvider through getOrDefault",
      cliConfig: { transcriptionSdkProvider: "google" },
      expected: { transcriptionSdkProvider: "google" },
    },
    {
      name: "resolves transcriptionApiKeyEnv through getOrDefault",
      env: { LAYERING_TABLE_TRANSCRIPTION_KEY: "secret" },
      globalConfig: {
        transcriptionApiKeyEnv: "LAYERING_TABLE_TRANSCRIPTION_KEY",
      },
      expected: { transcriptionApiKeyEnv: "LAYERING_TABLE_TRANSCRIPTION_KEY" },
    },
    {
      name: "resolves transcriptionModel through getOrDefault",
      localConfig: { transcriptionModel: "whisper-large" },
      expected: { transcriptionModel: "whisper-large" },
    },
    {
      name: "resolves transcriptionBaseURL through get",
      cliConfig: { transcriptionBaseURL: "https://transcribe.example.com" },
      expected: { transcriptionBaseURL: "https://transcribe.example.com" },
    },
    {
      name: "resolves gateway through getOrDefault",
      localConfig: { gateway: "opencode" },
      expected: { gateway: "opencode" },
    },
    {
      name: "merges pricingPerModel across layers and drops nulls",
      globalConfig: {
        pricingPerModel: {
          "global-model": { inputPerMillion: 1, outputPerMillion: 2 },
          "nulled-model": { inputPerMillion: 3, outputPerMillion: 4 },
        },
      },
      localConfig: {
        pricingPerModel: {
          "nulled-model": null,
          "local-model": { inputPerMillion: 5, outputPerMillion: 6 },
        },
      },
      expected: {
        pricingPerModel: {
          "global-model": { inputPerMillion: 1, outputPerMillion: 2 },
          "local-model": { inputPerMillion: 5, outputPerMillion: 6 },
        },
      },
    },
    {
      name: "merges contextWindowPerModel across layers and drops nulls",
      globalConfig: {
        contextWindowPerModel: {
          "global-model": 100000,
          "nulled-model": 200000,
        },
      },
      cliConfig: {
        contextWindowPerModel: { "nulled-model": null, "cli-model": 500000 },
      },
      expected: {
        contextWindowPerModel: { "global-model": 100000, "cli-model": 500000 },
      },
    },
    {
      name: "merges keymaps across layers and drops nulls",
      globalConfig: {
        keymaps: {
          commit: { name: "x", ctrl: true },
          history: { name: "h", ctrl: true },
        },
      },
      localConfig: {
        keymaps: { history: null, help: { name: "y", ctrl: true } },
      },
      expected: {
        keymaps: {
          edit: { name: "g", ctrl: true },
          commit: { name: "x", ctrl: true },
          help: { name: "y", ctrl: true },
        },
      },
    },
    {
      name: "resolves customSlashCommandDirs through getOrDefault",
      localConfig: { customSlashCommandDirs: ["/tmp/slash-commands"] },
      expected: { customSlashCommandDirs: ["/tmp/slash-commands"] },
    },
    {
      name: "resolves customSkillDirs through getOrDefault",
      cliConfig: { customSkillDirs: ["/tmp/skills"] },
      expected: { customSkillDirs: ["/tmp/skills"] },
    },
    {
      name: "resolves subagentModels through getOrDefault",
      globalConfig: { subagentModels: ["subagent-model"] },
      expected: { subagentModels: ["subagent-model"] },
    },
    {
      name: "resolves loadingStateFrameDuration through getOrDefault",
      localConfig: { loadingStateFrameDuration: 120 },
      expected: { loadingStateFrameDuration: 120 },
    },
    {
      name: "resolves loadingStateFrames through getOrDefault",
      cliConfig: { loadingStateFrames: ["+", "x"] },
      expected: { loadingStateFrames: ["+", "x"] },
    },
    {
      name: "resolves promptPrefix through getOrDefault",
      localConfig: { promptPrefix: "$ " },
      expected: { promptPrefix: "$ " },
    },
    {
      name: "resolves suppressConfigWarnings through getOrDefault",
      cliConfig: { suppressConfigWarnings: true },
      expected: { suppressConfigWarnings: true },
    },
    {
      name: "resolves asciiOnly through getOrDefault",
      localConfig: { asciiOnly: true },
      expected: { asciiOnly: true },
    },
    {
      name: "resolves suppressStartupDurations through getOrDefault",
      globalConfig: { suppressStartupDurations: true },
      expected: { suppressStartupDurations: true },
    },
    {
      name: "resolves suppressToolEditDiffs through getOrDefault",
      cliConfig: { suppressToolEditDiffs: true },
      expected: { suppressToolEditDiffs: true },
    },
    {
      name: "resolves editOnType through getOrDefault",
      localConfig: { editOnType: true },
      expected: { editOnType: true },
    },
    {
      name: "resolves editorPaneHeight through getOrDefault",
      globalConfig: { editorPaneHeight: 20 },
      expected: { editorPaneHeight: 20 },
    },
    {
      name: "resolves messageQueueDelimiter through getOrDefault",
      cliConfig: { messageQueueDelimiter: "::" },
      expected: { messageQueueDelimiter: "::" },
    },
    {
      name: "resolves reasoning through getOrDefault",
      localConfig: { reasoning: "low" },
      expected: { reasoning: "low" },
    },
    {
      name: "merges mcps across layers and drops nulls",
      globalConfig: {
        mcps: {
          kept: { type: "stdio", command: "kept-mcp" },
          nulled: { type: "stdio", command: "nulled-mcp" },
        },
      },
      localConfig: {
        mcps: {
          nulled: null,
          added: { type: "http", url: "https://mcp.example.com" },
        },
      },
      expected: {
        mcps: {
          kept: { type: "stdio", command: "kept-mcp" },
          added: { type: "http", url: "https://mcp.example.com" },
        },
      },
    },
    {
      name: "resolves usageLimit through get",
      globalConfig: { usageLimit: { duration: "2h", dollarAmount: 25 } },
      localConfig: { usageLimit: { duration: "5h", dollarAmount: 10 } },
      expected: { usageLimit: { duration: "5h", dollarAmount: 10 } },
    },
  ];

  for (const row of layeringRows) {
    it(row.name, () => {
      for (const [name, value] of Object.entries(row.env ?? {})) {
        testProcessEnv._set(name, value);
      }

      const resolved = resolveConfig({
        globalConfig: row.globalConfig ?? {},
        localConfig: row.localConfig ?? {},
        cliConfig: row.cliConfig ?? {},
      });

      const resolvedEntries: Record<string, unknown> = { ...resolved.config };
      const expectedEntries: Record<string, unknown> = { ...row.expected };
      const defaultEntries: Record<string, unknown> = { ...defaultConfig };

      const assertedKeys = Object.keys(expectedEntries);
      assert.notDeepStrictEqual(assertedKeys, []);

      for (const key of assertedKeys) {
        assert.notDeepStrictEqual(expectedEntries[key], defaultEntries[key]);
      }

      assert.deepStrictEqual(
        Object.fromEntries(
          assertedKeys.map((key) => [key, resolvedEntries[key]] as const),
        ),
        expectedEntries,
      );
    });
  }

  it("has a row for every key of DefaultedConfigSchema and no others", () => {
    assert.deepStrictEqual(
      layeringRows.flatMap((row) => Object.keys(row.expected)).sort(),
      Object.keys(DefaultedConfigSchema.shape).sort(),
    );
  });
});

describe("config", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  it("requires edit in the defaulted keymaps", () => {
    const result = DefaultedConfigSchema.safeParse({
      ...defaultConfig,
      keymaps: {},
    });
    assert.equal(result.success, false);
  });

  describe("when local config exists", () => {
    describe("model and provider settings", () => {
      it("uses its model over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            model: "claude-haiku-4-5",
          }),
        );

        await initState({ argv: [] });

        assert.equal(getState().config.model, "claude-haiku-4-5");
      });

      it("uses the configured main model when subagentModels are empty", async () => {
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            model: "main-model",
            subagentModels: [],
          }),
        );

        await initState({ argv: [] });

        assert.deepStrictEqual(getState().config.subagentModels, [
          "main-model",
        ]);
      });

      it("uses its subagentModels over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            subagentModels: ["global-model"],
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            subagentModels: ["local-model"],
          }),
        );

        await initState({ argv: [] });

        assert.deepStrictEqual(getState().config.subagentModels, [
          "local-model",
        ]);
      });

      it("uses its sdkProvider over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            model: testConfig.model,
            sdkProvider: "openai-compatible",
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            model: testConfig.model,
            sdkProvider: "anthropic",
          }),
        );

        await initState({ argv: [] });

        assert.equal(getState().config.sdkProvider, "anthropic");
      });

      it("appends the api key error to config error messages when the api key is missing", async () => {
        testProcessEnv._clear();
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            model: testConfig.model,
            baseURL: testConfig.baseURL,
            sdkProvider: "anthropic",
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            model: testConfig.model,
            baseURL: testConfig.baseURL,
            sdkProvider: "anthropic",
          }),
        );

        await initState({ argv: [] });

        assert.deepStrictEqual(getState().content.configErrorMessages, [
          "Set the `LASSO_API_KEY` environment variable, e.g. `export LASSO_API_KEY=...`",
        ]);
      });

      it("names the configured api key variable in the missing key error", async () => {
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            sdkProvider: "anthropic",
            apiKeyEnv: "CUSTOM_API_KEY",
          }),
        );

        await initState({ argv: [] });

        assert.deepStrictEqual(getState().content.configErrorMessages, [
          "Set the `CUSTOM_API_KEY` environment variable, e.g. `export CUSTOM_API_KEY=...`",
        ]);
      });

      it("uses minimal local config without model over the global config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            promptPrefix: ">>> ",
          }),
        );

        await initState({ argv: [] });

        assert.equal(getState().config.model, testConfig.model);
        assert.equal(getState().config.promptPrefix, ">>> ");
      });
    });

    describe("transcription settings", () => {
      it("uses its transcriptionSdkProvider over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            sdkProvider: "anthropic",
            transcriptionSdkProvider: "google",
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            sdkProvider: "anthropic",
            transcriptionSdkProvider: "openai",
          }),
        );

        await initState({ argv: [] });

        assert.equal(getState().config.transcriptionSdkProvider, "openai");
      });

      it("uses its transcriptionModel over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            sdkProvider: "anthropic",
            transcriptionModel: "global-transcribe",
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            sdkProvider: "anthropic",
            transcriptionModel: "local-transcribe",
          }),
        );

        await initState({ argv: [] });

        assert.equal(getState().config.transcriptionModel, "local-transcribe");
      });

      it("uses its transcriptionBaseURL over config absence", async () => {
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            transcriptionBaseURL: "https://transcribe.example.com",
          }),
        );

        await initState({ argv: [] });

        assert.equal(
          getState().config.transcriptionBaseURL,
          "https://transcribe.example.com",
        );
      });

      it("uses defaults when transcription options are not set", async () => {
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({ ...testConfig }),
        );

        await initState({ argv: [] });

        assert.equal(getState().config.transcriptionSdkProvider, undefined);
        assert.equal(getState().config.transcriptionModel, undefined);
        assert.equal(getState().config.transcriptionBaseURL, undefined);
      });
    });

    describe("gateway and mcps", () => {
      it("uses its gateway over the default config", async () => {
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            gateway: "opencode",
          }),
        );

        await initState({ argv: [] });

        assert.equal(getState().config.gateway, "opencode");
      });

      it("leaves gateway undefined when not configured", async () => {
        testFs._files.set(getLocalConfigPath(), JSON.stringify(testConfig));

        await initState({ argv: [] });

        assert.equal(getState().config.gateway, undefined);
      });

      it("merges its mcps with the global and default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            mcps: {
              global: { type: "stdio", command: "global-mcp" },
              http: { type: "http", url: "https://global.example.com" },
            },
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            mcps: {
              http: {
                type: "http",
                url: "https://mcp.example.com",
                protocolVersion: "2025-03-26",
                headers: { Authorization: "Bearer token" },
              },
              sse: {
                type: "sse",
                url: "https://sse.example.com",
                protocolVersion: "2024-11-05",
              },
              stdio: {
                type: "stdio",
                command: "local-mcp",
                args: ["--debug"],
              },
            },
          }),
        );

        const { globalConfig, localConfig } = await initStateFirst({
          argv: [],
        });
        initStateFromConfig({ globalConfig, localConfig, cliConfig: {} });

        assert.deepStrictEqual(getState().config.mcps, {
          global: { type: "stdio", command: "global-mcp" },
          http: {
            type: "http",
            url: "https://mcp.example.com",
            protocolVersion: "2025-03-26",
            headers: { Authorization: "Bearer token" },
          },
          sse: {
            type: "sse",
            url: "https://sse.example.com",
            protocolVersion: "2024-11-05",
          },
          stdio: {
            type: "stdio",
            command: "local-mcp",
            args: ["--debug"],
          },
        });
      });

      it("removes mcps entries set to null in the local config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            mcps: {
              kept: { type: "stdio", command: "kept-mcp" },
              cancelled: { type: "stdio", command: "cancelled-mcp" },
            },
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            mcps: { cancelled: null },
          }),
        );

        await initState({ argv: [] });

        assert.deepStrictEqual(getState().config.mcps, {
          kept: { type: "stdio", command: "kept-mcp" },
        });
      });

      it("defaults mcps to an empty object", async () => {
        testFs._files.set(getLocalConfigPath(), JSON.stringify(testConfig));

        await initState({ argv: [] });

        assert.deepStrictEqual(getState().config.mcps, {});
      });
    });

    describe("api key environment variable settings", () => {
      it("uses the local variable names over the global ones", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            apiKeyEnv: "GLOBAL_API_KEY",
            transcriptionApiKeyEnv: "GLOBAL_TRANSCRIPTION_API_KEY",
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            apiKeyEnv: "LOCAL_API_KEY",
            transcriptionApiKeyEnv: "LOCAL_TRANSCRIPTION_API_KEY",
          }),
        );

        await initState({ argv: [] });

        assert.deepStrictEqual(
          {
            apiKeyEnv: getState().config.apiKeyEnv,
            transcriptionApiKeyEnv: getState().config.transcriptionApiKeyEnv,
          },
          {
            apiKeyEnv: "LOCAL_API_KEY",
            transcriptionApiKeyEnv: "LOCAL_TRANSCRIPTION_API_KEY",
          },
        );
      });

      it("uses the variable names from argv over both config files", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            apiKeyEnv: "GLOBAL_API_KEY",
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            apiKeyEnv: "LOCAL_API_KEY",
            transcriptionApiKeyEnv: "LOCAL_TRANSCRIPTION_API_KEY",
          }),
        );

        await initState({
          argv: ["--apiKeyEnv", "FLAG_API_KEY"],
        });

        assert.deepStrictEqual(
          {
            apiKeyEnv: getState().config.apiKeyEnv,
            transcriptionApiKeyEnv: getState().config.transcriptionApiKeyEnv,
          },
          {
            apiKeyEnv: "FLAG_API_KEY",
            transcriptionApiKeyEnv: "LOCAL_TRANSCRIPTION_API_KEY",
          },
        );
      });

      it("rejects an empty variable name", async () => {
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({ ...testConfig, apiKeyEnv: "" }),
        );

        await initState({ argv: [] });

        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /Too small: expected string to have >=1 characters/,
        );
      });

      it("defaults both keys to the stock variable names", async () => {
        testFs._files.set(getLocalConfigPath(), JSON.stringify(testConfig));

        await initState({ argv: [] });

        assert.deepStrictEqual(
          {
            apiKeyEnv: getState().config.apiKeyEnv,
            transcriptionApiKeyEnv: getState().config.transcriptionApiKeyEnv,
          },
          {
            apiKeyEnv: "LASSO_API_KEY",
            transcriptionApiKeyEnv: "LASSO_TRANSCRIPTION_API_KEY",
          },
        );
      });
    });

    describe("pricing and context windows", () => {
      it("merges pricingPerModel per model, local overriding global", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            model: "test-model",
            pricingPerModel: {
              "global-model": {
                inputPerMillion: 1,
                outputPerMillion: 2,
              },
              "shared-model": {
                inputPerMillion: 10,
                outputPerMillion: 20,
              },
            },
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            model: "test-model",
            pricingPerModel: {
              "local-model": {
                inputPerMillion: 3,
                outputPerMillion: 4,
              },
              "shared-model": {
                inputPerMillion: 30,
                outputPerMillion: 40,
              },
            },
          }),
        );

        await initState({ argv: [] });

        assert.deepEqual(getState().config.pricingPerModel, {
          "global-model": {
            inputPerMillion: 1,
            outputPerMillion: 2,
          },
          "shared-model": {
            inputPerMillion: 30,
            outputPerMillion: 40,
          },
          "local-model": {
            inputPerMillion: 3,
            outputPerMillion: 4,
          },
        });
      });

      it("removes pricingPerModel entries set to null in the local config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            pricingPerModel: {
              "kept-model": {
                inputPerMillion: 1,
                outputPerMillion: 2,
              },
              "cancelled-model": {
                inputPerMillion: 3,
                outputPerMillion: 4,
              },
            },
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            pricingPerModel: {
              "cancelled-model": null,
            },
          }),
        );

        await initState({ argv: [] });

        assert.deepEqual(getState().config.pricingPerModel, {
          "kept-model": {
            inputPerMillion: 1,
            outputPerMillion: 2,
          },
        });
      });

      it("merges contextWindowPerModel per model, local overriding global", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            contextWindowPerModel: {
              "global-model": 100_000,
              "shared-model": 200_000,
            },
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            contextWindowPerModel: {
              "local-model": 300_000,
              "shared-model": 400_000,
            },
          }),
        );

        await initState({ argv: [] });

        assert.deepEqual(getState().config.contextWindowPerModel, {
          "global-model": 100_000,
          "shared-model": 400_000,
          "local-model": 300_000,
        });
      });

      it("removes contextWindowPerModel entries set to null in the local config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            contextWindowPerModel: {
              "kept-model": 100_000,
              "cancelled-model": 200_000,
            },
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            contextWindowPerModel: {
              "cancelled-model": null,
            },
          }),
        );

        await initState({ argv: [] });

        assert.deepEqual(getState().config.contextWindowPerModel, {
          "kept-model": 100_000,
        });
      });
    });

    describe("keymaps", () => {
      it("uses its keymaps over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            keymaps: {
              edit: { name: "v", ctrl: false, meta: false, shift: false },
              history: { name: "o", ctrl: false, meta: false, shift: false },
              new: { name: "j", ctrl: false, meta: false, shift: false },
            },
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            keymaps: {
              edit: { name: "e", ctrl: true, meta: false, shift: false },
              history: { name: "l", ctrl: true, meta: false, shift: false },
              new: { name: "k", ctrl: true, meta: false, shift: false },
              skills: { name: "s", ctrl: true, meta: false, shift: false },
            },
          }),
        );

        await initState({ argv: [] });

        assert.deepEqual(getState().config.keymaps.edit, {
          name: "e",
          ctrl: true,
          meta: false,
          shift: false,
        });
        assert.deepEqual(getState().config.keymaps["history"], {
          name: "l",
          ctrl: true,
          meta: false,
          shift: false,
        });
        assert.deepEqual(getState().config.keymaps["new"], {
          name: "k",
          ctrl: true,
          meta: false,
          shift: false,
        });
        assert.deepEqual(getState().config.keymaps["skills"], {
          name: "s",
          ctrl: true,
          meta: false,
          shift: false,
        });
      });

      it("merges partial keymaps with defaults", async () => {
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            keymaps: {
              edit: { name: "v", ctrl: false, meta: false, shift: false },
            },
          }),
        );

        await initState({ argv: [] });

        assert.deepEqual(getState().config.keymaps.edit, {
          name: "v",
          ctrl: false,
          meta: false,
          shift: false,
        });
        assert.strictEqual(getState().config.keymaps["history"], undefined);
        assert.strictEqual(getState().config.keymaps["new"], undefined);
      });

      it("removes keymap entries set to null in the local config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            keymaps: {
              history: { name: "o", ctrl: true },
            },
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            keymaps: { history: null },
          }),
        );

        await initState({ argv: [] });

        assert.deepStrictEqual(getState().config.keymaps, {
          edit: { name: "g", ctrl: true },
        });
      });

      it("rejects removing the edit keymap", async () => {
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            keymaps: { edit: null },
          }),
        );

        await initState({ argv: [] });

        const invalidMessages = getState().content.configErrorMessages.filter(
          (message) => message.includes("Failed to validate"),
        );
        assert.strictEqual(invalidMessages.length, 1);
        assert.match(
          first(invalidMessages),
          /`keymaps.edit` cannot be removed/,
        );
      });

      it("rejects keymap bindings shared with the default config", async () => {
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            keymaps: {
              new: { name: "g", ctrl: true },
            },
          }),
        );

        await initState({ argv: [] });
        const messages = getState().content.configErrorMessages.filter(
          (message) => message.includes("`keymaps` must be unique"),
        );
        assert.strictEqual(messages.length, 1);
        assert.match(
          first(messages),
          /`keymaps` must be unique: `edit` and `new` are both bound to/,
        );
      });

      it("rejects duplicate keymap bindings within the same config", async () => {
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            keymaps: {
              new: { name: "x", ctrl: true },
              history: { name: "x", ctrl: true },
            },
          }),
        );

        await initState({ argv: [] });
        const messages = getState().content.configErrorMessages;
        const keymapMessages = messages.filter((message) =>
          message.includes("`keymaps` must be unique"),
        );
        assert.strictEqual(keymapMessages.length, 1);
        assert.match(
          first(keymapMessages),
          /`keymaps` must be unique: `new` and `history` are both bound to/,
        );
      });
    });

    describe("directories and loading state", () => {
      it("uses its customSlashCommandDirs over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            customSlashCommandDirs: ["/global-dir"],
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            customSlashCommandDirs: ["/local-dir"],
          }),
        );

        await initState({ argv: [] });

        assert.deepStrictEqual(getState().config.customSlashCommandDirs, [
          "/local-dir",
        ]);
      });

      it("uses its customSkillDirs over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            customSkillDirs: ["/global-skills"],
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            customSkillDirs: ["/local-skills"],
          }),
        );

        await initState({ argv: [] });

        assert.deepStrictEqual(getState().config.customSkillDirs, [
          "/local-skills",
        ]);
      });

      it("uses its loadingStateFrames over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            loadingStateFrames: ["⣾", "⣽", "⣻", "⢿"],
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            loadingStateFrames: ["⠋", "⠙", "⠹", "⠸"],
          }),
        );

        await initState({ argv: [] });

        assert.deepStrictEqual(getState().config.loadingStateFrames, [
          "⠋",
          "⠙",
          "⠹",
          "⠸",
        ]);
      });

      it("uses its loadingStateFrameDuration over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            loadingStateFrameDuration: 100,
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            loadingStateFrameDuration: 200,
          }),
        );

        await initState({ argv: [] });

        assert.strictEqual(getState().config.loadingStateFrameDuration, 200);
      });
    });

    describe("settings overrides", () => {
      it("uses its promptPrefix over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            promptPrefix: "> ",
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            promptPrefix: "🤖 ",
          }),
        );

        await initState({ argv: [] });

        assert.strictEqual(getState().config.promptPrefix, "🤖 ");
      });

      it("uses its suppressStartupDurations over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            suppressStartupDurations: true,
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            suppressStartupDurations: false,
          }),
        );

        await initState({ argv: [] });

        assert.strictEqual(getState().config.suppressStartupDurations, false);
      });

      it("uses its suppressConfigWarnings over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            suppressConfigWarnings: true,
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            suppressConfigWarnings: false,
          }),
        );

        await initState({ argv: [] });

        assert.strictEqual(getState().config.suppressConfigWarnings, false);
      });

      it("uses its suppressToolEditDiffs over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            suppressToolEditDiffs: true,
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            suppressToolEditDiffs: false,
          }),
        );

        await initState({ argv: [] });

        assert.strictEqual(getState().config.suppressToolEditDiffs, false);
      });

      it("uses its editOnType over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            editOnType: true,
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            editOnType: false,
          }),
        );

        await initState({ argv: [] });

        assert.strictEqual(getState().config.editOnType, false);
      });

      it("uses its editorPaneHeight over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            editorPaneHeight: 20,
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            editorPaneHeight: 10,
          }),
        );

        await initState({ argv: [] });

        assert.strictEqual(getState().config.editorPaneHeight, 10);
      });

      it("uses its messageQueueDelimiter over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            messageQueueDelimiter: "g--",
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            messageQueueDelimiter: "L--",
          }),
        );

        await initState({ argv: [] });

        assert.strictEqual(getState().config.messageQueueDelimiter, "L--");
      });

      it("uses its asciiOnly over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            asciiOnly: true,
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            asciiOnly: false,
          }),
        );

        await initState({ argv: [] });

        assert.strictEqual(getState().config.asciiOnly, false);
      });

      it("uses its reasoning over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            reasoning: "low",
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            reasoning: "high",
          }),
        );

        await initState({ argv: [] });

        assert.strictEqual(getState().config.reasoning, "high");
      });
    });

    describe("rejects invalid values", () => {
      it("rejects an invalid reasoning", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            reasoning: "maximum",
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(first(invalidOptionMessages), /Invalid option/);
      });

      async function assertMessageQueueDelimiterRejected(value: string) {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            messageQueueDelimiter: value,
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /messageQueueDelimiter must be one non-blank line with no surrounding whitespace/,
        );
      }

      it("rejects an empty messageQueueDelimiter", async () => {
        await assertMessageQueueDelimiterRejected("");
      });

      it("rejects a messageQueueDelimiter with a newline", async () => {
        await assertMessageQueueDelimiterRejected("l---\n");
      });

      it("rejects a messageQueueDelimiter with surrounding whitespace", async () => {
        await assertMessageQueueDelimiterRejected(" ..");
      });

      it("drops the rest of a settings file whose messageQueueDelimiter is invalid", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            messageQueueDelimiter: "l---\n",
            promptPrefix: ">>> ",
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
          }),
        );

        await initState({ argv: [] });

        assert.strictEqual(getState().config.promptPrefix, "> ");
        assert.strictEqual(getState().config.messageQueueDelimiter, "..");
      });

      it("rejects config with an unknown key", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            contextPerModel: { "deepseek-v4-flash-free": 4000 },
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(first(invalidOptionMessages), /Unrecognized key/);
      });
    });

    describe("usage limit settings", () => {
      it("uses its usageLimit over the global config, default config", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            usageLimit: { duration: "2h", dollarAmount: 10 },
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            usageLimit: { duration: "60m", dollarAmount: 20 },
          }),
        );

        await initState({ argv: [] });

        assert.deepStrictEqual(getState().config.usageLimit, {
          duration: "60m",
          dollarAmount: 20,
        });
      });

      it("falls back to global usageLimit when local omits it", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            usageLimit: { duration: "2h", dollarAmount: 10 },
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
          }),
        );

        await initState({ argv: [] });

        assert.deepStrictEqual(getState().config.usageLimit, {
          duration: "2h",
          dollarAmount: 10,
        });
      });

      it("rejects usageLimit without duration", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            usageLimit: { dollarAmount: 10 },
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /Invalid input: expected string/,
        );
      });

      it("rejects usageLimit without dollarAmount", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            usageLimit: { duration: "2h" },
          }),
        );
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /Invalid input: expected number/,
        );
      });
    });

    describe("rejects invalid usage limits", () => {
      it("rejects non-string usageLimit.duration", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            usageLimit: { duration: 3_600_000, dollarAmount: 10 },
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /Invalid input: expected string/,
        );
      });

      it("rejects usageLimit.duration with an invalid suffix", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            usageLimit: { duration: "10x", dollarAmount: 10 },
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /usageLimit\.duration must be of the format/,
        );
      });

      it("rejects usageLimit.duration without a suffix", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            usageLimit: { duration: "3600000", dollarAmount: 10 },
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /usageLimit\.duration must be of the format/,
        );
      });

      it("rejects usageLimit.duration with a non-numeric prefix", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            usageLimit: { duration: "abch", dollarAmount: 10 },
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /usageLimit\.duration must be of the format/,
        );
      });

      it("rejects usageLimit.duration with a negative prefix", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            usageLimit: { duration: "-2h", dollarAmount: 10 },
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /usageLimit\.duration must be of the format/,
        );
      });

      it("rejects non-number usageLimit.dollarAmount", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            usageLimit: { duration: "2h", dollarAmount: "five" },
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /Invalid input: expected number/,
        );
      });
    });

    describe("rejects non-boolean values", () => {
      it("rejects non-boolean asciiOnly", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            asciiOnly: "yes",
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /Invalid input: expected boolean/,
        );
      });

      it("rejects non-boolean suppressStartupDurations", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            suppressStartupDurations: "yes",
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /Invalid input: expected boolean/,
        );
      });

      it("rejects non-boolean suppressToolEditDiffs", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            suppressToolEditDiffs: "yes",
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /Invalid input: expected boolean/,
        );
      });

      it("rejects non-boolean suppressConfigWarnings", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            suppressConfigWarnings: "yes",
          }),
        );

        await initState({ argv: [] });
        const invalidOptionMessages =
          getState().content.configErrorMessages.filter((message) =>
            message.includes("Failed to validate"),
          );
        assert.strictEqual(invalidOptionMessages.length, 1);
        assert.match(
          first(invalidOptionMessages),
          /Invalid input: expected boolean/,
        );
      });
    });
  });

  describe("when local config does not exist", () => {
    describe("when the global config exists", () => {
      describe("model, pricing, and warnings", () => {
        it("uses its model over the default config", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
              model: "claude-haiku-4-5",
            }),
          );

          await initState({ argv: [] });
          assert.equal(getState().config.model, "claude-haiku-4-5");
        });

        it("uses its sdkProvider over the default config", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              model: testConfig.model,
              sdkProvider: "anthropic",
            }),
          );

          await initState({ argv: [] });
          assert.equal(getState().config.sdkProvider, "anthropic");
        });

        it("warns when the model has no contextWindowPerModel entry", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              model: testConfig.model,
              suppressStartupDurations: true,
            }),
          );

          const getWrites = mockStdoutWrites();
          await initState({ argv: [] });
          assert.deepStrictEqual(getState().content.configWarningMessages, [
            "A default context window of 128,000 tokens is used because there is no `contextWindowPerModel` entry for the current model `claude-sonnet-4-6`",
          ]);
          printMissingConfigWarnings();
          assert.deepStrictEqual(getWrites(), [
            "\n",
            `${YELLOW}▲ Warnings:${RESET}\n`,
            `${YELLOW}- A default context window of 128,000 tokens is used because there is no \`contextWindowPerModel\` entry for the current model \`claude-sonnet-4-6\`${RESET}\n`,
            "\n",
            `${YELLOW}Suppress these warnings via the \`suppressConfigWarnings\` config option${RESET}\n`,
            "\n",
          ]);
        });

        it("when suppressConfigWarnings is true it suppresses the warnings", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              model: testConfig.model,
              sdkProvider: "anthropic",
              suppressStartupDurations: true,
              suppressConfigWarnings: true,
            }),
          );

          const getWrites = mockStdoutWrites();
          await initState({ argv: [] });
          assert.deepStrictEqual(getState().content.configWarningMessages, [
            "A default context window of 128,000 tokens is used because there is no `contextWindowPerModel` entry for the current model `claude-sonnet-4-6`",
          ]);
          printMissingConfigWarnings();
          assert.deepStrictEqual(getWrites(), []);
        });

        it("when bat is unavailable and suppressConfigWarnings is true it suppresses the warning", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              model: testConfig.model,
              sdkProvider: "anthropic",
              contextWindowPerModel: { "claude-sonnet-4-6": 200_000 },
              suppressStartupDurations: true,
              suppressConfigWarnings: true,
            }),
          );
          mockExecaCalls([{ error: new Error("bat: command not found") }]);

          const getWrites = mockStdoutWrites();
          await initState({ argv: [] });
          assert.deepStrictEqual(getState().content.configWarningMessages, [
            "`bat` is not available; consider installing it to properly render markdown responses",
          ]);
          printMissingConfigWarnings();
          assert.deepStrictEqual(getWrites(), []);
        });

        it("does not warn when the model has a contextWindowPerModel entry", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              model: testConfig.model,
              contextWindowPerModel: { "claude-sonnet-4-6": 200_000 },
              suppressStartupDurations: true,
            }),
          );

          const getWrites = mockStdoutWrites();
          await initState({ argv: [] });
          assert.deepStrictEqual(getWrites(), []);
        });

        it("warns when the usage limit has no pricingPerModel entry for the current model", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
              usageLimit: { duration: "2h", dollarAmount: 10 },
              contextWindowPerModel: { "claude-sonnet-4-6": 200_000 },
              suppressStartupDurations: true,
            }),
          );

          const getWrites = mockStdoutWrites();
          await initState({ argv: [] });
          assert.deepStrictEqual(getState().content.configWarningMessages, [
            "Usage limit is disabled because there is no `pricingPerModel` entry for the current model `claude-sonnet-4-6`",
          ]);
          assert.deepStrictEqual(getWrites(), []);
        });

        it("uses its pricingPerModel over the default config", async () => {
          const globalPricing = structuredClone(defaultConfig.pricingPerModel);
          globalPricing["test-model"] = {
            inputPerMillion: 999,
            outputPerMillion: 0,
            cacheReadPerMillion: 0,
            cacheWritePerMillion: 0,
          };

          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
              model: "test-model",
              pricingPerModel: globalPricing,
              usageLimit: { duration: "60m", dollarAmount: 10 },
            }),
          );

          await initState({ argv: [] });
          assert.deepEqual(getState().config.pricingPerModel, globalPricing);
        });
      });

      describe("keymaps and loading state", () => {
        it("uses its keymaps over the default config", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
              keymaps: {
                edit: { name: "v", ctrl: false, meta: false, shift: false },
                history: {
                  name: "o",
                  ctrl: false,
                  meta: false,
                  shift: false,
                },
                new: { name: "j", ctrl: false, meta: false, shift: false },
              },
            }),
          );

          await initState({ argv: [] });

          assert.deepEqual(getState().config.keymaps.edit, {
            name: "v",
            ctrl: false,
            meta: false,
            shift: false,
          });
          assert.deepEqual(getState().config.keymaps["history"], {
            name: "o",
            ctrl: false,
            meta: false,
            shift: false,
          });
          assert.deepEqual(getState().config.keymaps["new"], {
            name: "j",
            ctrl: false,
            meta: false,
            shift: false,
          });
        });

        it("uses its loadingStateFrames over the default config", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
              loadingStateFrames: ["⣾", "⣽", "⣻", "⢿"],
            }),
          );

          await initState({ argv: [] });

          assert.deepStrictEqual(getState().config.loadingStateFrames, [
            "⣾",
            "⣽",
            "⣻",
            "⢿",
          ]);
        });

        it("uses its loadingStateFrameDuration over the default config", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
              loadingStateFrameDuration: 150,
            }),
          );

          await initState({ argv: [] });

          assert.strictEqual(getState().config.loadingStateFrameDuration, 150);
        });
      });

      describe("settings overrides", () => {
        it("hides startup durations when suppressStartupDurations is true", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              model: testConfig.model,
              sdkProvider: "anthropic",
              suppressStartupDurations: true,
              baseURL: "https://api.example.com",
            }),
          );

          actions.terminal.setIsInitializing(true);
          const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });
          await initState({ argv: [] });
          assert.deepStrictEqual(getWrites(), [
            "\r| Initializing… (type to queue a message)",
            "\r                                         \r",
          ]);
        });

        it("uses its promptPrefix over the default config", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
              promptPrefix: "❯ ",
            }),
          );

          await initState({ argv: [] });

          assert.strictEqual(getState().config.promptPrefix, "❯ ");
        });

        it("uses its suppressStartupDurations over the default config", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
              suppressStartupDurations: true,
            }),
          );

          await initState({ argv: [] });

          assert.strictEqual(getState().config.suppressStartupDurations, true);
        });

        it("uses its suppressConfigWarnings over the default config", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
              suppressConfigWarnings: true,
            }),
          );

          await initState({ argv: [] });

          assert.strictEqual(getState().config.suppressConfigWarnings, true);
        });

        it("uses its asciiOnly over the default config", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
              asciiOnly: true,
            }),
          );

          await initState({ argv: [] });

          assert.strictEqual(getState().config.asciiOnly, true);
        });

        it("uses its reasoning over the default config", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
              reasoning: "medium",
            }),
          );

          await initState({ argv: [] });

          assert.strictEqual(getState().config.reasoning, "medium");
        });

        it("uses its customSkillDirs over the default config", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
              customSkillDirs: ["/global-skills"],
            }),
          );

          await initState({ argv: [] });

          assert.deepStrictEqual(getState().config.customSkillDirs, [
            "/global-skills",
          ]);
        });
      });

      describe("usage limits", () => {
        it("uses its usageLimit over the default config", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
              usageLimit: { duration: "2h", dollarAmount: 20 },
            }),
          );

          await initState({ argv: [] });

          assert.deepStrictEqual(getState().config.usageLimit, {
            duration: "2h",
            dollarAmount: 20,
          });
        });

        it("uses undefined usageLimit when global config omits it", async () => {
          testFs._files.set(
            getGlobalConfigPath(),
            JSON.stringify({
              ...testConfig,
            }),
          );

          await initState({ argv: [] });

          assert.strictEqual(getState().config.usageLimit, undefined);
        });
      });
    });

    describe("when the global config does not exist", () => {
      it("defaults to MISSING when not configured", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({ baseURL: "https://api.example.com" }),
        );
        await initState({ argv: [] });
        assert.strictEqual(getState().config.model, MISSING);
      });

      it("throws when baseURL is not configured for openai-compatible sdkProvider", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            model: "some-model",
            sdkProvider: "openai-compatible",
          }),
        );
        await initState({ argv: [] });
        const messages = getState().content.configErrorMessages;
        assert.strictEqual(messages.length, 1);
        assert.match(
          first(messages),
          /A `baseURL` is required when `sdkProvider` is `openai-compatible`/,
        );
      });
    });
  });

  describe("the argv config layer", () => {
    const configFlagCases: {
      key: keyof DefaultedConfig;
      argv: string[];
      expected: unknown;
    }[] = [
      {
        key: "model",
        argv: ["--model", "flag-model"],
        expected: "flag-model",
      },
      {
        key: "baseURL",
        argv: ["--baseURL", "https://flag.example.com"],
        expected: "https://flag.example.com",
      },
      {
        key: "sdkProvider",
        argv: ["--sdkProvider", "openai"],
        expected: "openai",
      },
      {
        key: "transcriptionSdkProvider",
        argv: ["--transcriptionSdkProvider", "google"],
        expected: "google",
      },
      {
        key: "apiKeyEnv",
        argv: ["--apiKeyEnv", "FLAG_API_KEY"],
        expected: "FLAG_API_KEY",
      },
      {
        key: "transcriptionApiKeyEnv",
        argv: ["--transcriptionApiKeyEnv", "FLAG_TRANSCRIPTION_API_KEY"],
        expected: "FLAG_TRANSCRIPTION_API_KEY",
      },
      {
        key: "transcriptionModel",
        argv: ["--transcriptionModel", "flag-transcription-model"],
        expected: "flag-transcription-model",
      },
      {
        key: "transcriptionBaseURL",
        argv: [
          "--transcriptionBaseURL",
          "https://flag-transcription.example.com",
        ],
        expected: "https://flag-transcription.example.com",
      },
      {
        key: "gateway",
        argv: ["--gateway", "opencode"],
        expected: "opencode",
      },
      {
        key: "pricingPerModel",
        argv: [
          "--pricingPerModel",
          '{"flag-model":{"inputPerMillion":1,"outputPerMillion":2}}',
        ],
        expected: {
          "flag-model": { inputPerMillion: 1, outputPerMillion: 2 },
        },
      },
      {
        key: "contextWindowPerModel",
        argv: ["--contextWindowPerModel", '{"flag-model":200000}'],
        expected: { "flag-model": 200000 },
      },
      {
        key: "keymaps",
        argv: ["--keymaps", '{"open":{"name":"o"}}'],
        expected: { edit: { name: "g", ctrl: true }, open: { name: "o" } },
      },
      {
        key: "customSlashCommandDirs",
        argv: ["--customSlashCommandDirs", '["/flag/commands"]'],
        expected: ["/flag/commands"],
      },
      {
        key: "customSkillDirs",
        argv: ["--customSkillDirs", '["/flag/skills"]'],
        expected: ["/flag/skills"],
      },
      {
        key: "subagentModels",
        argv: ["--subagentModels", '["flag-subagent-model"]'],
        expected: ["flag-subagent-model"],
      },
      {
        key: "loadingStateFrameDuration",
        argv: ["--loadingStateFrameDuration", "50"],
        expected: 50,
      },
      {
        key: "loadingStateFrames",
        argv: ["--loadingStateFrames", '["a","b"]'],
        expected: ["a", "b"],
      },
      {
        key: "promptPrefix",
        argv: ["--promptPrefix", "flag> "],
        expected: "flag> ",
      },
      {
        key: "suppressConfigWarnings",
        argv: ["--suppressConfigWarnings", "true"],
        expected: true,
      },
      {
        key: "asciiOnly",
        argv: ["--asciiOnly", "true"],
        expected: true,
      },
      {
        key: "suppressStartupDurations",
        argv: ["--suppressStartupDurations", "true"],
        expected: true,
      },
      {
        key: "suppressToolEditDiffs",
        argv: ["--suppressToolEditDiffs", "true"],
        expected: true,
      },
      {
        key: "editOnType",
        argv: ["--editOnType", "true"],
        expected: true,
      },
      {
        key: "editorPaneHeight",
        argv: ["--editorPaneHeight", "10"],
        expected: 10,
      },
      {
        key: "messageQueueDelimiter",
        argv: ["--messageQueueDelimiter", ";;"],
        expected: ";;",
      },
      {
        key: "reasoning",
        argv: ["--reasoning", "high"],
        expected: "high",
      },
      {
        key: "mcps",
        argv: ["--mcps", '{"flag":{"type":"stdio","command":"flag-mcp"}}'],
        expected: { flag: { type: "stdio", command: "flag-mcp" } },
      },
      {
        key: "usageLimit",
        argv: ["--usageLimit", '{"duration":"1h","dollarAmount":5}'],
        expected: { duration: "1h", dollarAmount: 5 },
      },
    ];

    it("puts every config key in state from a flag of its own name", async () => {
      for (const { key, argv, expected } of configFlagCases) {
        setupTestContext();

        await initState({ argv });

        assert.deepStrictEqual(getState().config[key], expected);
      }
    });

    it("has a flag case for every config key and no others", () => {
      assert.deepStrictEqual(
        configFlagCases.map(({ key }) => key).sort(),
        Object.keys(ConfigSchema.shape).sort(),
      );
    });

    it("uses argv over both config files", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({ ...testConfig, model: "global-model" }),
      );
      testFs._files.set(
        getLocalConfigPath(),
        JSON.stringify({ ...testConfig, model: "local-model" }),
      );

      await initState({ argv: ["--model", "cli-model"] });

      assert.strictEqual(getState().config.model, "cli-model");
    });

    it("computes the subagent models from the argv model", async () => {
      testFs._files.set(
        getLocalConfigPath(),
        JSON.stringify({
          ...testConfig,
          model: "local-model",
          subagentModels: [],
        }),
      );

      await initState({ argv: ["--model", "cli-model"] });

      assert.deepStrictEqual(getState().config.subagentModels, ["cli-model"]);
    });

    it("names the argv model in the pricing and context window warnings", async () => {
      testFs._files.set(
        getLocalConfigPath(),
        JSON.stringify({
          ...testConfig,
          model: "local-model",
          usageLimit: { duration: "2h", dollarAmount: 10 },
          pricingPerModel: {
            "local-model": { inputPerMillion: 1, outputPerMillion: 2 },
          },
          contextWindowPerModel: { "local-model": 200_000 },
        }),
      );

      await initState({ argv: ["--model", "cli-model"] });

      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "Usage limit is disabled because there is no `pricingPerModel` entry for the current model `cli-model`",
        "A default context window of 128,000 tokens is used because there is no `contextWindowPerModel` entry for the current model `cli-model`",
      ]);
    });

    it("satisfies the baseURL requirement from argv", async () => {
      testFs._files.set(
        getLocalConfigPath(),
        JSON.stringify({
          model: "local-model",
          sdkProvider: "openai-compatible",
        }),
      );

      await initState({ argv: ["--baseURL", "https://cli.example.com"] });

      assert.deepStrictEqual(getState().content.configErrorMessages, []);
      assert.strictEqual(getState().config.baseURL, "https://cli.example.com");
    });

    it("adds an mcp server without wiping the files' servers", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
          mcps: { global: { type: "stdio", command: "global-mcp" } },
        }),
      );
      testFs._files.set(
        getLocalConfigPath(),
        JSON.stringify({
          ...testConfig,
          mcps: { local: { type: "http", url: "https://local.example.com" } },
        }),
      );

      await initState({
        argv: ["--mcps", '{"cli":{"type":"stdio","command":"cli-mcp"}}'],
      });

      assert.deepStrictEqual(getState().config.mcps, {
        global: { type: "stdio", command: "global-mcp" },
        local: { type: "http", url: "https://local.example.com" },
        cli: { type: "stdio", command: "cli-mcp" },
      });
    });

    it("unsets one pricing entry with null", async () => {
      testFs._files.set(
        getLocalConfigPath(),
        JSON.stringify({
          ...testConfig,
          pricingPerModel: {
            kept: { inputPerMillion: 1, outputPerMillion: 2 },
            dropped: { inputPerMillion: 3, outputPerMillion: 4 },
          },
        }),
      );

      await initState({ argv: ["--pricingPerModel", '{"dropped":null}'] });

      assert.deepStrictEqual(getState().config.pricingPerModel, {
        kept: { inputPerMillion: 1, outputPerMillion: 2 },
      });
    });

    it("unsets one mcps entry with null", async () => {
      testFs._files.set(
        getLocalConfigPath(),
        JSON.stringify({
          ...testConfig,
          mcps: {
            kept: { type: "stdio", command: "kept-mcp" },
            dropped: { type: "stdio", command: "dropped-mcp" },
          },
        }),
      );

      await initState({ argv: ["--mcps", '{"dropped":null}'] });

      assert.deepStrictEqual(getState().config.mcps, {
        kept: { type: "stdio", command: "kept-mcp" },
      });
    });

    it("sets suppressStartupDurations from argv", async () => {
      testFs._files.set(
        getLocalConfigPath(),
        JSON.stringify({ ...testConfig, suppressStartupDurations: false }),
      );

      await initState({ argv: ["--suppressStartupDurations", "true"] });

      assert.strictEqual(getState().config.suppressStartupDurations, true);
    });

    it("replays the layer when the state is re-initialized", async () => {
      testFs._files.set(
        getLocalConfigPath(),
        JSON.stringify({ ...testConfig, model: "local-model" }),
      );
      testProcessArgv._set(["--model", "cli-model"]);
      await initState({ argv: processDeps.argv() });

      await initStateRepeatable({ argv: processDeps.argv() });

      assert.strictEqual(getState().config.model, "cli-model");
    });
  });

  describe("validates loadingStateFrames", () => {
    it("throws when loadingStateFrames have unequal lengths", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
          loadingStateFrames: ["..", "...", ".."],
        }),
      );

      await initState({ argv: [] });
      const invalidOptionMessages =
        getState().content.configErrorMessages.filter((message) =>
          message.includes("Failed to validate"),
        );
      assert.strictEqual(invalidOptionMessages.length, 1);
      assert.match(
        first(invalidOptionMessages),
        /All loadingStateFrames strings must be the same length/,
      );
    });

    it("throws when loadingStateFrames has fewer than 2 entries", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
          loadingStateFrames: [".."],
        }),
      );

      await initState({ argv: [] });
      const invalidOptionMessages =
        getState().content.configErrorMessages.filter((message) =>
          message.includes("Failed to validate"),
        );
      assert.strictEqual(invalidOptionMessages.length, 1);
      assert.match(
        first(invalidOptionMessages),
        /loadingStateFrames must be at least length 2/,
      );
    });

    it("throws when loadingStateFrames is empty", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
          loadingStateFrames: [],
        }),
      );

      await initState({ argv: [] });
      const invalidOptionMessages =
        getState().content.configErrorMessages.filter((message) =>
          message.includes("Failed to validate"),
        );
      assert.strictEqual(invalidOptionMessages.length, 1);
      assert.match(
        first(invalidOptionMessages),
        /loadingStateFrames must be at least length 2/,
      );
    });

    it("accepts loadingStateFrames with equal-length entries", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
          loadingStateFrames: ["..", "..", ".."],
        }),
      );

      await initState({ argv: [] });
      assert.deepStrictEqual(getState().config.loadingStateFrames, [
        "..",
        "..",
        "..",
      ]);
    });
  });

  describe("throws on invalid config", () => {
    it("throws on invalid YAML in global config", async () => {
      testFs._files.set(getGlobalConfigPath(), "key: [unclosed");

      await initState({ argv: [] });
      const messages = getState().content.configErrorMessages.filter(
        (message) => message.includes("Invalid YAML"),
      );
      assert.strictEqual(messages.length, 1);
      assert.match(
        first(messages),
        /`\/fake-home\/.config\/lasso\/settings.yaml`, using the default config/,
      );
    });

    it("throws on invalid YAML in local config", async () => {
      testFs._files.set(getLocalConfigPath(), "key: [unclosed");

      await initState({ argv: [] });
      const messages = getState().content.configErrorMessages.filter(
        (message) => message.includes("Invalid YAML"),
      );
      assert.strictEqual(messages.length, 1);
      assert.match(
        first(messages),
        /`\/test-cwd\/.lasso\/settings.yaml`, using the default config/,
      );
    });

    describe("throws on invalid config", () => {
      it("throws on invalid global config option", async () => {
        testFs._files.set(
          getGlobalConfigPath(),
          JSON.stringify({
            ...testConfig,
            invalidOption: true,
          }),
        );

        await initState({ argv: [] });
        const messages = getState().content.configErrorMessages.filter(
          (message) => message.includes("Failed to validate"),
        );
        assert.strictEqual(messages.length, 1);
        assert.match(
          first(messages),
          /Failed to validate `\/fake-home\/.config\/lasso\/settings\.yaml`/,
        );
      });

      it("throws on invalid local config option", async () => {
        testFs._files.set(
          getLocalConfigPath(),
          JSON.stringify({
            ...testConfig,
            invalidOption: true,
          }),
        );

        await initState({ argv: [] });
        const messages = getState().content.configErrorMessages.filter(
          (message) => message.includes("Failed to validate"),
        );
        assert.strictEqual(messages.length, 1);
        assert.match(
          first(messages),
          /Failed to validate `\/test-cwd\/.lasso\/settings\.yaml`/,
        );
      });
    });

    it("sets debug from DEBUG env var", async () => {
      testProcessEnv._clear();
      testProcessEnv._set("DEBUG", "1");
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
        }),
      );

      await initState({ argv: [] });
      assert.equal(getState().debug.debugLog, true);
    });

    it("sets contextStr from dep", async () => {
      testFs._dirs.add(getGlobalContextDir());
      testFs._gitLsFilesResults.set("**/AGENTS.md", [
        "/fake-home/.config/lasso/context/AGENTS.md",
      ]);
      testFs._files.set("/fake-home/.config/lasso/context/AGENTS.md", "hello");
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
        }),
      );

      await initState({ argv: [] });
      assert.equal(
        getState().content.contextStr,
        `# [lasso] AGENTS.md context files

## Path: /fake-home/.config/lasso/context/AGENTS.md

hello
`,
      );
    });

    it("sets local and global config strings from dep", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({ model: "gpt-4" }),
      );
      testFs._files.set(
        getLocalConfigPath(),
        JSON.stringify({ model: "gpt-4", sdkProvider: "anthropic" }),
      );

      await initState({ argv: [] });
      assert.equal(
        getState().content.globalConfigStr,
        JSON.stringify({ model: "gpt-4" }),
      );
      assert.equal(
        getState().content.localConfigStr,
        JSON.stringify({ model: "gpt-4", sdkProvider: "anthropic" }),
      );
    });

    it("sets missing local config string from dep to {}", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
        }),
      );

      await initState({ argv: [] });
      assert.equal(getState().content.localConfigStr, "{}");
    });

    it("sets skillsStr from dep", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
        }),
      );

      await initState({ argv: [] });
      assert.equal(getState().content.skillsStr, "");
    });

    it("preserves the initialized session start", async () => {
      const startedAt = getState().session.startedAt;
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
        }),
      );

      await initState({ argv: [] });
      assert.strictEqual(getState().session.startedAt, startedAt);
    });

    it("sets debug log path", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
        }),
      );

      await initState({ argv: [] });
      assert.strictEqual(
        getState().debug.debugLogPath,
        "/fake-home/.local/state/lasso/debug/debug-test-uuid.log",
      );
    });

    it("names the debug log with the random token", async () => {
      mockShortId("random-token");
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
        }),
      );

      await initState({ argv: [] });

      assert.deepStrictEqual(
        getState().debug.debugLogPath,
        "/fake-home/.local/state/lasso/debug/debug-random-token.log",
      );
    });

    it("wires the tools content string for token counting", async () => {
      testFs._files.set(getLocalConfigPath(), JSON.stringify(testConfig));

      await initState({ argv: [] });

      assert.strictEqual(getToolsContentStr(), stringifyTools());
    });
  });

  describe("loads usage from the log", () => {
    it("sets modelUsageForLimitWindow to an empty object", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
        }),
      );

      await initState({ argv: [] });
      assert.deepStrictEqual(getState().usage.modelUsageForLimitWindow, {});
      assert.deepStrictEqual(getState().usage.modelUsageForSession, {});
    });

    it("loads recent model usages from the database", async () => {
      testFs._files.set(
        getGlobalConfigPath(),
        JSON.stringify({
          ...testConfig,
          usageLimit: { duration: "60m", dollarAmount: 10 },
          pricingPerModel: {
            "claude-sonnet-4-6": {
              inputPerMillion: 3,
              outputPerMillion: 15,
              cacheReadPerMillion: 0.75,
              cacheWritePerMillion: 3.75,
            },
          },
        }),
      );
      actions.config.setModel("claude-sonnet-4-6");
      actions.config.setPricingPerModel({
        "claude-sonnet-4-6": {
          inputPerMillion: 3,
          outputPerMillion: 15,
          cacheReadPerMillion: 0.75,
          cacheWritePerMillion: 3.75,
        },
      });
      actions.config.setUsageLimit({ duration: "60m", dollarAmount: 10 });

      mock.method(Date, "now", () => 500_000);
      appendModelUsage(
        makeLanguageModelUsage({
          inputTokens: 10,
          outputTokens: 5,
          cacheReadTokens: 1,
          cacheWriteTokens: 0,
        }),
      );

      mock.method(Date, "now", () => 4_000_000);
      actions.resetState();
      await initState({ argv: [] });

      assert.deepStrictEqual(getState().usage.modelUsageForLimitWindow, {
        "claude-sonnet-4-6": [
          {
            inputTokens: 10,
            outputTokens: 5,
            cacheReadTokens: 1,
            cacheWriteTokens: 0,
            date: 500_000,
          },
        ],
      });
    });
  });

  describe("initStateFirst", () => {
    it("sets debug flag when DEBUG=1", async () => {
      testProcessEnv._clear();
      testProcessEnv._set("DEBUG", "1");

      await initStateFirst({ argv: [] });

      assert.strictEqual(getState().debug.debugLog, true);
    });

    it("keeps debug flag off when DEBUG is not set", async () => {
      await initStateFirst({ argv: [] });

      assert.strictEqual(getState().debug.debugLog, false);
    });

    it("reads each config file once and reuses the same read for parsing", async () => {
      const globalConfigStr = JSON.stringify({ ...testConfig });
      testFs._files.set(getGlobalConfigPath(), globalConfigStr);
      const localConfigStr = JSON.stringify({ promptPrefix: ">>> " });
      testFs._files.set(getLocalConfigPath(), localConfigStr);

      let globalReads = 0;
      let localReads = 0;
      mock.method(fsDeps, "readFile", async (path: string) => {
        if (path === getGlobalConfigPath()) globalReads += 1;
        if (path === getLocalConfigPath()) localReads += 1;
        return testFs.readFile(path, "utf8");
      });

      const { globalConfig, localConfig } = await initStateFirst({ argv: [] });

      assert.strictEqual(globalReads, 1);
      assert.strictEqual(localReads, 1);
      assert.strictEqual(getState().content.globalConfigStr, globalConfigStr);
      assert.strictEqual(getState().content.localConfigStr, localConfigStr);
      assert.strictEqual(globalConfig.model, testConfig.model);
      assert.strictEqual(localConfig.promptPrefix, ">>> ");
    });

    it("prints the error and returns the default config when the config file cannot be checked", async () => {
      testFs._files.set(getGlobalConfigPath(), "model: gpt-4");
      mock.method(fsDeps, "existsSync", () => {
        throw makeErrnoError("EACCES");
      });
      const writes = mockStdoutWrites();

      const globalConfigStr = await readConfigFileStr(getGlobalConfigPath());

      assert.strictEqual(globalConfigStr, "{}");
      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to check if ${getGlobalConfigPath()} exists. Error: EACCES${RESET}\n`,
      ]);
      assert.deepStrictEqual(getState().content.configWarningMessages, []);
    });

    it("warns when reading an existing config file fails", async () => {
      testFs._files.set(getGlobalConfigPath(), "model: gpt-4");
      mock.method(fsDeps, "readFile", () =>
        Promise.reject(new Error("read failed")),
      );
      const writes = mockStdoutWrites();

      const globalConfigStr = await readConfigFileStr(getGlobalConfigPath());

      assert.strictEqual(globalConfigStr, "{}");
      assert.deepStrictEqual(writes(), []);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "Failed to read the config file at `/fake-home/.config/lasso/settings.yaml`, using the default config. Error: read failed",
      ]);
    });
  });

  describe("printMissingConfigErrors", () => {
    beforeEach(() => {
      setupTestContext({ model: "claude-sonnet-4-20250514" });
      actions.config.setBaseURL("https://api.anthropic.com");
    });

    it("returns false and prints nothing when there are no config error messages", () => {
      const getWrites = mockStdoutWrites();
      assert.strictEqual(printMissingConfigErrors(), false);
      assert.deepStrictEqual(getWrites(), []);
    });

    it("prints the config error messages and returns true when there are config error messages", () => {
      actions.content.appendConfigErrorMessage(
        "Set `model` in your config file",
      );
      actions.content.appendConfigErrorMessage(
        "Set the `LASSO_API_KEY` environment variable, e.g. `export LASSO_API_KEY=...`",
      );
      const getWrites = mockStdoutWrites();
      assert.strictEqual(printMissingConfigErrors(), true);
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${RED}‼ Errors:${RESET}\n`,
        `${RED}- Set \`model\` in your config file\n- Set the \`LASSO_API_KEY\` environment variable, e.g. \`export LASSO_API_KEY=...\`${RESET}\n`,
        "\n",
      ]);
    });

    it("prints the init command hint when includeConfigInitMessage is true", () => {
      actions.content.appendConfigErrorMessage(
        "Set `model` in your config file",
      );
      actions.content.setIncludeConfigInitMessage(true);
      const getWrites = mockStdoutWrites();
      assert.strictEqual(printMissingConfigErrors(), true);
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${RED}‼ Errors:${RESET}\n`,
        `${RED}- Set \`model\` in your config file${RESET}\n`,
        "\n",
        `${RED}Run /initlocal or /initglobal to generate a sample config in \`./.lasso\` or \`~/.config/lasso\` respectively, then /reload to apply it to the current session.${RESET}\n`,
        "\n",
      ]);
    });
  });
});

describe("input config", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  let getWrites: () => string[];

  beforeEach(() => {
    setupTestContext();
    getWrites = mockStdoutWrites();
  });

  describe("initLocalConfig and initGlobalConfig", () => {
    it("creates the local config in .lasso/settings.yaml", async () => {
      actions.terminal.resetStdout();
      await initLocalConfig();
      assert.deepStrictEqual(getWrites(), [
        `${PURPLE}⚗ Created the local config at /test-cwd/.lasso/settings.yaml${RESET}\n`,
      ]);
      assert.strictEqual(
        testFs._files.get("/test-cwd/.lasso/settings.yaml"),
        `# This config was auto-generated by the /initlocal command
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

`,
      );
      assert.ok(testFs._dirs.has("/test-cwd/.lasso"));
    });

    it("warns and does not overwrite when the local config already exists", async () => {
      testFs._files.set("/test-cwd/.lasso/settings.yaml", "existing config");
      actions.terminal.resetStdout();
      await initLocalConfig();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ The local config already exists at /test-cwd/.lasso/settings.yaml${RESET}\n`,
      ]);
      assert.strictEqual(
        testFs._files.get("/test-cwd/.lasso/settings.yaml"),
        "existing config",
      );
    });

    it("prints the error and does not create the local config when it cannot be checked", async () => {
      mock.method(fsDeps, "existsSync", (path: string) => {
        if (path === "/test-cwd/.lasso/settings.yaml")
          throw makeErrnoError("EACCES");
        return false;
      });
      actions.terminal.resetStdout();
      await initLocalConfig();
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to check if /test-cwd/.lasso/settings.yaml exists. Error: EACCES${RESET}\n`,
      ]);
      assert.strictEqual(
        testFs._files.has("/test-cwd/.lasso/settings.yaml"),
        false,
      );
    });

    it("prints the error and does not create the local config when its directory cannot be checked", async () => {
      mock.method(fsDeps, "existsSync", (path: string) => {
        if (path === "/test-cwd/.lasso") throw makeErrnoError("EACCES");
        return false;
      });
      actions.terminal.resetStdout();
      await initLocalConfig();
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to check if /test-cwd/.lasso exists. Error: EACCES${RESET}\n`,
      ]);
      assert.strictEqual(
        testFs._files.has("/test-cwd/.lasso/settings.yaml"),
        false,
      );
    });

    it("warns when writing the local config fails", async () => {
      mock.method(fsDeps, "writeFile", () =>
        Promise.reject(new Error("write failed")),
      );
      actions.terminal.resetStdout();
      await initLocalConfig();
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to write the config to /test-cwd/.lasso/settings.yaml${RESET}\n`,
      ]);
    });

    it("prints the error and does not create the global config when it cannot be checked", async () => {
      mock.method(fsDeps, "existsSync", (path: string) => {
        if (path === "/fake-home/.config/lasso/settings.yaml")
          throw makeErrnoError("EACCES");
        return false;
      });
      actions.terminal.resetStdout();
      await initGlobalConfig();
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to check if /fake-home/.config/lasso/settings.yaml exists. Error: EACCES${RESET}\n`,
      ]);
      assert.strictEqual(
        testFs._files.has("/fake-home/.config/lasso/settings.yaml"),
        false,
      );
    });

    it("prints the error and does not create the global config when its directory cannot be checked", async () => {
      mock.method(fsDeps, "existsSync", (path: string) => {
        if (path === "/fake-home/.config/lasso") throw makeErrnoError("EACCES");
        return false;
      });
      actions.terminal.resetStdout();
      await initGlobalConfig();
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to check if /fake-home/.config/lasso exists. Error: EACCES${RESET}\n`,
      ]);
      assert.strictEqual(
        testFs._files.has("/fake-home/.config/lasso/settings.yaml"),
        false,
      );
    });

    it("creates the global config in ~/.config/lasso/settings.yaml", async () => {
      actions.terminal.resetStdout();
      await initGlobalConfig();
      assert.deepStrictEqual(getWrites(), [
        `${PURPLE}⚗ Created the global config at /fake-home/.config/lasso/settings.yaml${RESET}\n`,
      ]);
      assert.strictEqual(
        testFs._files.get("/fake-home/.config/lasso/settings.yaml"),
        `# This config was auto-generated by the /initglobal command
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

`,
      );
      assert.ok(testFs._dirs.has("/fake-home/.config/lasso"));
    });

    it("warns and does not overwrite when the global config already exists", async () => {
      testFs._files.set(
        "/fake-home/.config/lasso/settings.yaml",
        "existing config",
      );
      actions.terminal.resetStdout();
      await initGlobalConfig();
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ The global config already exists at /fake-home/.config/lasso/settings.yaml${RESET}\n`,
      ]);
      assert.strictEqual(
        testFs._files.get("/fake-home/.config/lasso/settings.yaml"),
        "existing config",
      );
    });

    it("warns when writing the global config fails", async () => {
      mock.method(fsDeps, "writeFile", () =>
        Promise.reject(new Error("write failed")),
      );
      actions.terminal.resetStdout();
      await initGlobalConfig();
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to write the config to /fake-home/.config/lasso/settings.yaml${RESET}\n`,
      ]);
    });

    it("warns when the config directory cannot be created", async () => {
      mock.method(fsDeps, "mkdir", () =>
        Promise.reject(new Error("mkdir failed")),
      );
      actions.terminal.resetStdout();
      await initLocalConfig();
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to create the directory: /test-cwd/.lasso${RESET}\n`,
      ]);
    });
  });
});
