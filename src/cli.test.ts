import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { getCliOptionsOrExit, getFlagValueStr, parseCliArgs } from "./cli.ts";
import { ConfigSchema, type Config } from "./schemas.ts";
import {
  mockProcessExit,
  mockStderrWrites,
  mockStdoutWrites,
  setupTestContext,
} from "./test-helpers.ts";

function assertHelpExit(argv: string[]) {
  const getWrites = mockStdoutWrites();
  const getStderrWrites = mockStderrWrites();
  const exitMock = mockProcessExit();

  assert.throws(() => getCliOptionsOrExit(argv), /process.exit called/);

  assert.deepStrictEqual(exitMock.mock.calls[0]?.arguments, [0]);
  assert.deepStrictEqual(getWrites(), [
    `Flags:
  --model
  --baseURL
  --sdkProvider
  --apiKeyEnv
  --transcriptionSdkProvider
  --transcriptionApiKeyEnv
  --transcriptionModel
  --transcriptionBaseURL
  --gateway
  --pricingPerModel
  --contextWindowPerModel
  --keymaps
  --skillGlobs
  --slashCommandGlobs
  --contextFileGlobs
  --subagentModels
  --loadingStateFrameDuration
  --loadingStateFrames
  --promptPrefix
  --suppressConfigWarnings
  --asciiOnly
  --suppressStartupDurations
  --suppressToolEditDiffs
  --editOnType
  --editorPaneHeight
  --dingOnIdle
  --dingCommand
  --dingDelay
  --messageQueueDelimiter
  --reasoning
  --mcps
  --spendTracking
  --mode
  --readOnly
  --help
`,
  ]);
  assert.deepStrictEqual(getStderrWrites(), []);
}

const flagCases: { argv: string[]; cliConfig: Partial<Config> }[] = [
  { argv: ["--model", "flag-model"], cliConfig: { model: "flag-model" } },
  {
    argv: ["--baseURL", "https://flag.example.com/v1?a=b#frag"],
    cliConfig: { baseURL: "https://flag.example.com/v1?a=b#frag" },
  },
  { argv: ["--sdkProvider", "openai"], cliConfig: { sdkProvider: "openai" } },
  {
    argv: ["--apiKeyEnv", "FLAG_API_KEY"],
    cliConfig: { apiKeyEnv: "FLAG_API_KEY" },
  },
  {
    argv: ["--transcriptionSdkProvider", "google"],
    cliConfig: { transcriptionSdkProvider: "google" },
  },
  {
    argv: ["--transcriptionApiKeyEnv", "FLAG_TRANSCRIPTION_API_KEY"],
    cliConfig: { transcriptionApiKeyEnv: "FLAG_TRANSCRIPTION_API_KEY" },
  },
  {
    argv: ["--transcriptionModel", "flag-transcription-model"],
    cliConfig: { transcriptionModel: "flag-transcription-model" },
  },
  {
    argv: ["--transcriptionBaseURL", "https://flag-transcription.example.com"],
    cliConfig: {
      transcriptionBaseURL: "https://flag-transcription.example.com",
    },
  },
  { argv: ["--gateway", "opencode"], cliConfig: { gateway: "opencode" } },
  {
    argv: [
      "--pricingPerModel",
      '{"flag-model":{"inputPerMillion":1,"outputPerMillion":2}}',
    ],
    cliConfig: {
      pricingPerModel: {
        "flag-model": { inputPerMillion: 1, outputPerMillion: 2 },
      },
    },
  },
  {
    argv: ["--contextWindowPerModel", '{"flag-model":200000}'],
    cliConfig: { contextWindowPerModel: { "flag-model": 200000 } },
  },
  {
    argv: ["--keymaps", '{"edit":{"name":"e","ctrl":true}}'],
    cliConfig: { keymaps: { edit: { name: "e", ctrl: true } } },
  },
  {
    argv: ["--slashCommandGlobs", '{"include":["/flag/commands/**/*.md"]}'],
    cliConfig: { slashCommandGlobs: { include: ["/flag/commands/**/*.md"] } },
  },
  {
    argv: ["--contextFileGlobs", '{"include":["/flag/AGENTS.md"]}'],
    cliConfig: { contextFileGlobs: { include: ["/flag/AGENTS.md"] } },
  },
  {
    argv: ["--skillGlobs", '{"include":["/flag/skills"]}'],
    cliConfig: { skillGlobs: { include: ["/flag/skills"] } },
  },
  {
    argv: ["--subagentModels", '["flag-subagent-model"]'],
    cliConfig: { subagentModels: ["flag-subagent-model"] },
  },
  {
    argv: ["--loadingStateFrameDuration", "50"],
    cliConfig: { loadingStateFrameDuration: 50 },
  },
  {
    argv: ["--loadingStateFrames", '["a","b"]'],
    cliConfig: { loadingStateFrames: ["a", "b"] },
  },
  { argv: ["--promptPrefix", "> "], cliConfig: { promptPrefix: "> " } },
  {
    argv: ["--suppressConfigWarnings", "true"],
    cliConfig: { suppressConfigWarnings: true },
  },
  { argv: ["--asciiOnly", "false"], cliConfig: { asciiOnly: false } },
  {
    argv: ["--suppressStartupDurations", "true"],
    cliConfig: { suppressStartupDurations: true },
  },
  {
    argv: ["--suppressToolEditDiffs", "true"],
    cliConfig: { suppressToolEditDiffs: true },
  },
  {
    argv: ["--editOnType", "true"],
    cliConfig: { editOnType: true },
  },
  {
    argv: ["--editorPaneHeight", "10"],
    cliConfig: { editorPaneHeight: 10 },
  },
  {
    argv: ["--dingOnIdle", "true"],
    cliConfig: { dingOnIdle: true },
  },
  {
    argv: ["--dingCommand", "afplay /System/Library/Sounds/Glass.aiff"],
    cliConfig: { dingCommand: "afplay /System/Library/Sounds/Glass.aiff" },
  },
  {
    argv: ["--dingDelay", "500"],
    cliConfig: { dingDelay: 500 },
  },
  {
    argv: ["--messageQueueDelimiter", ";;"],
    cliConfig: { messageQueueDelimiter: ";;" },
  },
  { argv: ["--reasoning", "high"], cliConfig: { reasoning: "high" } },
  {
    argv: ["--mcps", '{"flag":{"type":"stdio","command":"flag-mcp"}}'],
    cliConfig: { mcps: { flag: { type: "stdio", command: "flag-mcp" } } },
  },
  {
    argv: ["--spendTracking", '{"window":"1h","dollarLimit":5}'],
    cliConfig: { spendTracking: { window: "1h", dollarLimit: 5 } },
  },
];

describe("getFlagValueStr", () => {
  it("returns a string value verbatim", () => {
    assert.strictEqual(getFlagValueStr("yes"), "yes");
  });

  it("serializes a structured value as one YAML token", () => {
    assert.strictEqual(
      getFlagValueStr({ fs: { type: "stdio", command: "node" } }),
      "fs:\n  type: stdio\n  command: node",
    );
  });
});

describe("parseCliArgs", () => {
  it("returns the interactive defaults with no arguments", () => {
    assert.deepStrictEqual(parseCliArgs([]), {
      mode: "interactive",
      readOnly: false,
      cliConfig: {},
    });
  });

  it("reads oneshot mode", () => {
    assert.deepStrictEqual(parseCliArgs(["--mode", "oneshot"]), {
      mode: "oneshot",
      readOnly: false,
      cliConfig: {},
    });
  });

  it("reads listen mode", () => {
    assert.deepStrictEqual(parseCliArgs(["--mode", "listen"]), {
      mode: "listen",
      readOnly: false,
      cliConfig: {},
    });
  });

  it("reads interactive mode", () => {
    assert.deepStrictEqual(parseCliArgs(["--mode", "interactive"]), {
      mode: "interactive",
      readOnly: false,
      cliConfig: {},
    });
  });

  it("reads the value of --model", () => {
    assert.deepStrictEqual(parseCliArgs(["--model", "other-model"]), {
      mode: "interactive",
      readOnly: false,
      cliConfig: { model: "other-model" },
    });
  });

  it("reads flags and the model in any order", () => {
    assert.deepStrictEqual(
      parseCliArgs([
        "--readOnly",
        "--model",
        "other-model",
        "--mode",
        "listen",
      ]),
      {
        mode: "listen",
        readOnly: true,
        cliConfig: { model: "other-model" },
      },
    );
  });

  it("reads --readOnly", () => {
    assert.deepStrictEqual(parseCliArgs(["--readOnly"]), {
      mode: "interactive",
      readOnly: true,
      cliConfig: {},
    });
  });

  it("returns null for the old --read-only spelling", () => {
    assert.strictEqual(parseCliArgs(["--read-only"]), null);
  });

  it("parses a flag of its own name for every config key", () => {
    for (const { argv, cliConfig } of flagCases) {
      const options = parseCliArgs(argv);
      if (options === null) assert.fail(`${String(argv[0])} did not parse`);
      assert.deepStrictEqual(options.cliConfig, cliConfig);
    }
  });

  it("has a flag case for every config key and no others", () => {
    assert.deepStrictEqual(
      flagCases.map(({ argv }) => argv[0]?.slice(2)).sort(),
      Object.keys(ConfigSchema.shape).sort(),
    );
  });

  it("keeps a string value verbatim rather than reading it as YAML", () => {
    assert.deepStrictEqual(
      parseCliArgs([
        "--model",
        "007",
        "--promptPrefix",
        "> ",
        "--messageQueueDelimiter",
        "true",
      ]),
      {
        mode: "interactive",
        readOnly: false,
        cliConfig: {
          model: "007",
          promptPrefix: "> ",
          messageQueueDelimiter: "true",
        },
      },
    );
  });

  it("reads a null token for a nullable key as null", () => {
    assert.deepStrictEqual(parseCliArgs(["--editorPaneHeight", "null"]), {
      mode: "interactive",
      readOnly: false,
      cliConfig: { editorPaneHeight: null },
    });
  });

  it("reads a string key as YAML when its own schema rejects the token", () => {
    assert.deepStrictEqual(parseCliArgs(["--messageQueueDelimiter", " x"]), {
      mode: "interactive",
      readOnly: false,
      cliConfig: { messageQueueDelimiter: "x" },
    });
  });

  it("takes a structure as one token", () => {
    assert.deepStrictEqual(
      parseCliArgs([
        "--skillGlobs",
        '{"include":["/a","/b"]}',
        "--mcps",
        '{"fs":{"type":"stdio","command":"node"}}',
      ]),
      {
        mode: "interactive",
        readOnly: false,
        cliConfig: {
          skillGlobs: { include: ["/a", "/b"] },
          mcps: { fs: { type: "stdio", command: "node" } },
        },
      },
    );
  });

  it("reads a boolean and a number from their tokens", () => {
    assert.deepStrictEqual(
      parseCliArgs([
        "--asciiOnly",
        "false",
        "--loadingStateFrameDuration",
        "100",
      ]),
      {
        mode: "interactive",
        readOnly: false,
        cliConfig: { asciiOnly: false, loadingStateFrameDuration: 100 },
      },
    );
  });

  it("returns null for a bare boolean config flag", () => {
    assert.strictEqual(parseCliArgs(["--asciiOnly"]), null);
  });

  it("returns null for a value the schema rejects", () => {
    assert.strictEqual(parseCliArgs(["--reasoning", "bogus"]), null);
  });

  it("returns null for an unparseable structure", () => {
    assert.strictEqual(parseCliArgs(["--mcps", '{"fs":']), null);
  });

  it("returns null for an unknown mode", () => {
    assert.strictEqual(parseCliArgs(["--mode", "serve"]), null);
  });

  it("returns null for a missing mode value", () => {
    assert.strictEqual(parseCliArgs(["--mode"]), null);
  });

  it("returns null for an unknown flag", () => {
    assert.strictEqual(parseCliArgs(["--bogus"]), null);
  });

  it("returns null for the removed --blocking flag", () => {
    assert.strictEqual(parseCliArgs(["--blocking"]), null);
  });

  it("returns null for a missing model value", () => {
    assert.strictEqual(parseCliArgs(["--model"]), null);
  });

  it("returns null for a flag consumed as the model value", () => {
    assert.strictEqual(parseCliArgs(["--model", "--mode"]), null);
  });

  it("returns null for a positional argument", () => {
    assert.strictEqual(parseCliArgs(["--mode", "listen", "task.txt"]), null);
  });
});

describe("getCliOptionsOrExit", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("returns the parsed options", () => {
    assert.deepStrictEqual(
      getCliOptionsOrExit(["--mode", "oneshot", "--model", "other-model"]),
      {
        mode: "oneshot",
        readOnly: false,
        cliConfig: { model: "other-model" },
      },
    );
  });

  it("writes an unknown flag to stderr and exits one", () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();

    assert.throws(
      () => getCliOptionsOrExit(["--bogus"]),
      /process.exit called/,
    );

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getStderrWrites(), ["Unknown option '--bogus'\n"]);
  });

  it("writes an unknown mode to stderr and exits one", () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();

    assert.throws(
      () => getCliOptionsOrExit(["--mode", "serve"]),
      /process.exit called/,
    );

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getStderrWrites(), [
      "Unknown mode 'serve': expected interactive, listen or oneshot\n",
    ]);
  });

  it("writes a rejected value to stderr and exits one", () => {
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();

    assert.throws(
      () => getCliOptionsOrExit(["--reasoning", "bogus"]),
      /process.exit called/,
    );

    assert.deepStrictEqual(getStderrWrites(), [
      'Invalid value for `--reasoning`: Invalid option: expected one of "provider-default"|"none"|"minimal"|"low"|"medium"|"high"|"xhigh"\n',
    ]);
  });

  it("prints the help text and exits zero", () => {
    assertHelpExit(["--help"]);
  });

  it("prints the help text rather than failing on an unknown flag", () => {
    assertHelpExit(["--help", "--bogus"]);
  });

  it("prints the help text rather than failing on a rejected value", () => {
    assertHelpExit(["--help", "--reasoning", "bogus"]);
  });

  it("reads --help as the value of another flag", () => {
    assert.deepStrictEqual(parseCliArgs(["--model=--help"]), {
      mode: "interactive",
      readOnly: false,
      cliConfig: { model: "--help" },
    });
  });

  it("does not print help when --help follows a flag awaiting its value", () => {
    const getStderrWrites = mockStderrWrites();
    const exitMock = mockProcessExit();

    assert.throws(
      () => getCliOptionsOrExit(["--model", "--help"]),
      /process.exit called/,
    );

    assert.deepStrictEqual(exitMock.mock.calls[0]?.arguments, [1]);
    assert.deepStrictEqual(getStderrWrites(), [
      "Option '--model' argument is ambiguous. Did you forget to specify the option argument for '--model'? To specify an option argument starting with a dash use '--model=-XYZ'.\n",
    ]);
  });

  it("writes an unparseable value as one stderr line and exits one", () => {
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();

    assert.throws(
      () => getCliOptionsOrExit(["--mcps", '{"fs":']),
      /process.exit called/,
    );

    assert.deepStrictEqual(getStderrWrites(), [
      'Flow map must end with a } at line 1, column 7:  {"fs":       ^ \n',
    ]);
  });

  it("writes a positional argument to stderr and exits one", () => {
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();

    assert.throws(
      () => getCliOptionsOrExit(["--mode", "listen", "task.txt"]),
      /process.exit called/,
    );

    assert.deepStrictEqual(getStderrWrites(), [
      "Unexpected argument 'task.txt'. This command does not take positional arguments\n",
    ]);
  });
});
