import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { stringifyTools } from "./tools.ts";
import {
  getSystemContent,
  getToolsContentStr,
  getApproxRequestInputTokens,
  resolveRequestInputTokens,
  getMaxNumberSummaries,
  getDefaultedContextWindow,
  getPrettyTokensByArea,
  getRequestInputOverheadTokensApprox,
  getRequestInputOverheadStr,
  getRequestInputCharLength,
  stringifyMessages,
  getTokensByArea,
  printLargeContextOverheadWarning,
  getApproxTokensFromMessages,
  getPrettyContextWindowUsage,
  strToApproxTokens,
  formatTokenCountAside,
  formatTokenRangeAside,
  approxTokensToCharLen,
  orApproxTokens,
} from "./tokens.ts";
import { actions, getState } from "./state.ts";
import { processDeps } from "./deps.ts";
import { getMainAgentPrompt } from "./prompts.ts";
import {
  setupTestContext,
  mockStdoutWrites,
  testProcessEnv,
  setTokenBreakdownMcps,
  setTokenBreakdownSkills,
  RESET,
  YELLOW,
  subagentPromptExpectation,
} from "./test-helpers.ts";

describe("token utilities", () => {
  it("approximates tokens by splitting character length by 3", () => {
    assert.deepStrictEqual(
      [
        strToApproxTokens(""),
        strToApproxTokens("abc"),
        strToApproxTokens("abcdef"),
        strToApproxTokens("abcdefg"),
      ],
      [0, 1, 2, 2],
    );
  });

  it("formats token counts and ranges", () => {
    assert.deepStrictEqual(
      [formatTokenCountAside("abc"), formatTokenRangeAside("abc", "abcdef")],
      ["_(1 tokens)_", "_(1-2 tokens)_"],
    );
  });

  it("converts approximate token counts to character lengths", () => {
    assert.deepStrictEqual(
      [
        approxTokensToCharLen(0),
        approxTokensToCharLen(1),
        approxTokensToCharLen(250),
      ],
      [0, 3, 750],
    );
  });

  it("prefers supplied token usage over the approximation", () => {
    assert.deepStrictEqual(
      [orApproxTokens(7, "one two three"), orApproxTokens(undefined, "abcdef")],
      [7, 2],
    );
  });
});

describe("strToApproxTokens", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  it("uses cached request input usage to calibrate the approximation", () => {
    actions.usage.setRequestInputTokens(10);
    actions.usage.setRequestInputTokensCharLength(6);
    actions.usage.setRequestInputTokensStale(false);

    assert.deepStrictEqual(
      [strToApproxTokens("abc"), strToApproxTokens("abcdef")],
      [5, 10],
    );
  });

  it("uses the default approximation when the cache cannot calibrate it", () => {
    actions.usage.setRequestInputTokens(10);
    actions.usage.setRequestInputTokensStale(false);
    assert.strictEqual(strToApproxTokens("abcdef"), 2);

    actions.usage.setRequestInputTokensCharLength(6);
    actions.usage.setRequestInputTokens(0);
    assert.strictEqual(strToApproxTokens("abcdef"), 2);
  });
});

describe("state", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext({ model: null, sdkProvider: null });
  });

  describe("system content", () => {
    it("getSystemContent joins prompt, context, and skills with blank lines", () => {
      actions.content.setContextStr("ctx body");
      actions.content.setAvailableSkillsStr("skills body");
      assert.strictEqual(
        getSystemContent(),
        `${getMainAgentPrompt({ mcpClients: {}, subagentModels: [] })}

ctx body

skills body`,
      );
    });

    it("getSystemContent gives a read-only session with a parent the read-only subagent prompt", () => {
      testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
      actions.terminal.setIsReadOnly(true);
      actions.content.setContextStr("ctx body");
      actions.content.setAvailableSkillsStr("skills body");
      assert.strictEqual(
        getSystemContent(),
        `${subagentPromptExpectation({
          roleLi:
            "- You are a read-only subagent. Although you have access to the `bash` tool, you must NOT use it to perform any modifications to the file system.",
          mcpServersLis: "No available MCP servers",
          includeWrite: false,
        })}\n\nctx body\n\nskills body`,
      );
    });

    it("getSystemContent gives a read-write session with a parent the read-write subagent prompt", () => {
      testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
      actions.content.setContextStr("ctx body");
      actions.content.setAvailableSkillsStr("skills body");
      assert.strictEqual(
        getSystemContent(),
        `${subagentPromptExpectation({
          roleLi: "- You are a subagent with read-write access.",
          mcpServersLis: "No available MCP servers",
          includeWrite: true,
        })}\n\nctx body\n\nskills body`,
      );
    });

    it("getToolsContentStr returns the stringified tools", () => {
      assert.strictEqual(getToolsContentStr(), stringifyTools());
    });
  });
});

describe("getRequestInputOverheadTokensApprox", () => {
  beforeEach(() => {
    setupTestContext();
    actions.content.setContextStr("abc");
  });

  it("sums the approx of system content and tools", () => {
    assert.strictEqual(getRequestInputOverheadTokensApprox(), 7077);
  });

  it("takes tools into account when computing the input overhead approx", () => {
    assert.strictEqual(getApproxRequestInputTokens(), 7077);
  });

  it("combines system content and tools for input overhead", () => {
    assert.strictEqual(
      getRequestInputOverheadStr(),
      getSystemContent() + getToolsContentStr(),
    );
  });
});

describe("stringifyMessages", () => {
  it("serializes messages as compact json", () => {
    assert.strictEqual(
      stringifyMessages([{ role: "user", content: "hello" }]),
      '[{"role":"user","content":"hello"}]',
    );
  });

  it("omits reasoning content", () => {
    assert.strictEqual(
      stringifyMessages([
        {
          role: "assistant",
          content: [
            { type: "text", text: "Answer" },
            { type: "reasoning", text: "Private reasoning" },
          ],
        },
      ]),
      '[{"role":"assistant","content":[{"type":"text","text":"Answer"},"[reasoning omitted]"]}]',
    );
  });
});

describe("getRequestInputCharLength", () => {
  beforeEach(() => {
    setupTestContext();
    actions.content.setContextStr("abc");
    actions.conversation.setMessages([{ role: "user", content: "hello" }]);
  });

  it("counts serialized messages and input overhead characters", () => {
    assert.strictEqual(getRequestInputCharLength(), 21267);
  });
});

describe("getApproxRequestInputTokens", () => {
  beforeEach(() => {
    setupTestContext();
    actions.content.setContextStr("abc");
  });

  it("sums messages approx with the system instructions approx", () => {
    actions.conversation.setMessages([{ role: "user", content: "hello" }]);
    assert.strictEqual(getApproxRequestInputTokens(), 7088);
  });
});

describe("resolveRequestInputTokens", () => {
  beforeEach(() => {
    setupTestContext();
    actions.content.setContextStr("abc");
  });

  it("returns the cached request input tokens when not stale", () => {
    actions.usage.setRequestInputTokens(50);
    actions.usage.setRequestInputTokensStale(false);
    assert.strictEqual(resolveRequestInputTokens(), 50);
  });

  it("starts with the token cache marked stale", () => {
    assert.strictEqual(getState().usage.requestInputTokens.stale, true);
  });

  it("returns the approx request input tokens when stale", () => {
    actions.usage.setRequestInputTokens(50);
    actions.usage.setRequestInputTokensStale(true);
    assert.strictEqual(resolveRequestInputTokens(), 7077);
  });
});

function setTokenBreakdownContextEntries() {
  actions.content.setContextEntries([
    { filePath: "/test-cwd/AGENTS.md", content: "123456", source: "cwd" },
    {
      filePath: "/fake-home/.config/lasso/context/AGENTS.md",
      content: "123",
      source: "global",
    },
    { filePath: "/test-cwd/docs/AGENTS.md", content: "", source: "glob" },
  ]);
}

describe("getTokensByArea", () => {
  beforeEach(() => {
    setupTestContext();
    setTokenBreakdownContextEntries();
    setTokenBreakdownSkills();
    actions.conversation.setMessages([{ role: "user", content: "hello" }]);
  });

  it("returns the derived area breakdown when the token cache is stale", () => {
    actions.usage.setRequestInputTokensStale(true);
    assert.deepStrictEqual(getTokensByArea(), {
      messages: { total: 11, origins: {} },
      context: {
        total: 3,
        origins: {
          "AGENTS.md (cwd)": 2,
          "Global AGENTS.md": 1,
          "Context globs": 0,
        },
      },
      tools: { total: 5651, origins: { Harness: 5651 } },
      basePrompt: { total: 1418, origins: {} },
      skills: {
        total: 4,
        origins: {
          "Skills (local)": 1,
          "Skills (global)": 2,
          "Skill globs": 0,
          "Agent context files": 1,
        },
      },
    });
  });

  it("returns the derived area breakdown when the cached token count is zero", () => {
    actions.usage.setRequestInputTokensStale(false);
    assert.deepStrictEqual(getTokensByArea(), {
      messages: { total: 11, origins: {} },
      context: {
        total: 3,
        origins: {
          "AGENTS.md (cwd)": 2,
          "Global AGENTS.md": 1,
          "Context globs": 0,
        },
      },
      tools: { total: 5651, origins: { Harness: 5651 } },
      basePrompt: { total: 1418, origins: {} },
      skills: {
        total: 4,
        origins: {
          "Skills (local)": 1,
          "Skills (global)": 2,
          "Skill globs": 0,
          "Agent context files": 1,
        },
      },
    });
  });

  it("uses the cached input-to-character ratio when clean", () => {
    actions.usage.setRequestInputTokens(1500);
    actions.usage.setRequestInputTokensCharLength(3000);
    actions.usage.setRequestInputTokensStale(false);
    assert.deepStrictEqual(getTokensByArea(), {
      messages: { total: 17, origins: {} },
      context: {
        total: 4,
        origins: {
          "AGENTS.md (cwd)": 3,
          "Global AGENTS.md": 1,
          "Context globs": 0,
        },
      },
      tools: { total: 8477, origins: { Harness: 8477 } },
      basePrompt: { total: 2127, origins: {} },
      skills: {
        total: 6,
        origins: {
          "Skills (local)": 1,
          "Skills (global)": 3,
          "Skill globs": 1,
          "Agent context files": 1,
        },
      },
    });
  });

  it("counts each MCP server in configured order", () => {
    setTokenBreakdownMcps();

    assert.deepStrictEqual(getTokensByArea().tools, {
      total: 5672,
      origins: { Harness: 5651, "MCP second": 11, "MCP first": 10 },
    });
  });

  it("counts a read-only session's tools under Harness", () => {
    actions.terminal.setIsReadOnly(true);

    assert.deepStrictEqual(getTokensByArea().tools, {
      total: 923,
      origins: { Harness: 923 },
    });
  });
});

describe("getPrettyTokensByArea", () => {
  beforeEach(() => {
    setupTestContext();
    setTokenBreakdownContextEntries();
    setTokenBreakdownSkills();
    actions.conversation.setMessages([{ role: "user", content: "hello" }]);
  });

  it("indents origin lines in order and hides zero origins", () => {
    actions.usage.setRequestInputTokensStale(true);
    assert.strictEqual(
      getPrettyTokensByArea(),
      `- Chat messages: 11
- Context files: 3
  - AGENTS.md (cwd): 2
  - Global AGENTS.md: 1
- Harness and MCP tools: 5,651
  - Harness: 5,651
- Base system prompt: 1,418
- Skill descriptions: 4
  - Skills (local): 1
  - Skills (global): 2
  - Agent context files: 1`,
    );
  });

  it("uses the cached input-to-character ratio when clean", () => {
    actions.usage.setRequestInputTokens(1500);
    actions.usage.setRequestInputTokensCharLength(3000);
    actions.usage.setRequestInputTokensStale(false);
    assert.strictEqual(
      getPrettyTokensByArea(),
      `- Chat messages: 17
- Context files: 4
  - AGENTS.md (cwd): 3
  - Global AGENTS.md: 1
- Harness and MCP tools: 8,477
  - Harness: 8,477
- Base system prompt: 2,127
- Skill descriptions: 6
  - Skills (local): 1
  - Skills (global): 3
  - Skill globs: 1
  - Agent context files: 1`,
    );
  });

  it("lists MCP servers under Harness in configured order", () => {
    setTokenBreakdownMcps();

    assert.strictEqual(
      getPrettyTokensByArea(),
      `- Chat messages: 11
- Context files: 3
  - AGENTS.md (cwd): 2
  - Global AGENTS.md: 1
- Harness and MCP tools: 5,672
  - Harness: 5,651
  - MCP second: 11
  - MCP first: 10
- Base system prompt: 1,415
- Skill descriptions: 4
  - Skills (local): 1
  - Skills (global): 2
  - Agent context files: 1`,
    );
  });
});

describe("printLargeContextOverheadWarning", () => {
  beforeEach(() => {
    setupTestContext({ model: "gpt-4" });
    actions.config.setContextWindowPerModel({ "gpt-4": 100_000 });
  });

  it("returns early without a warning when the model has no context window", () => {
    actions.config.setContextWindowPerModel({});
    const getWrites = mockStdoutWrites();
    printLargeContextOverheadWarning();
    assert.deepStrictEqual(getWrites(), []);
  });

  it("does not warn when input overhead is below the dedicated share", () => {
    actions.content.setContextStr("s".repeat(30_000));
    const getWrites = mockStdoutWrites();
    printLargeContextOverheadWarning();
    assert.deepStrictEqual(getWrites(), []);
  });

  it("warns when input overhead reaches the dedicated share", () => {
    actions.content.setContextStr("s".repeat(210_000));
    const getWrites = mockStdoutWrites();
    printLargeContextOverheadWarning();
    assert.deepStrictEqual(getWrites(), [
      `${YELLOW}▲ The current set of context, skills, and tools is 77.08% of the 100,000 token context window!

Lasso reserves 25% of the context window for compacted summaries with the assumption that at most 70% of the context window will be used for input overhead. As is, the input overhead is large enough to break this assumption and, along with any user messages, may breach the llm's context window and cause API calls to be rejected. Consider converting some of your context to skills and minimizing MCP servers.${RESET}
`,
    ]);
  });
});

describe("getDefaultedContextWindow", () => {
  beforeEach(() => {
    setupTestContext({ model: null });
  });

  it("uses the default context window when the model has no configured window", () => {
    assert.strictEqual(getDefaultedContextWindow(), 128_000);
  });

  it("uses the configured context window for the current model", () => {
    actions.config.setModel("test-model");
    actions.config.setContextWindowPerModel({ "test-model": 40_000 });

    assert.strictEqual(getDefaultedContextWindow(), 40_000);
  });
});

describe("getMaxNumberSummaries", () => {
  beforeEach(() => {
    setupTestContext({ model: null });
  });

  it("uses the default context window when the model is missing", () => {
    const result = getMaxNumberSummaries();
    assert.strictEqual(result, 6);
  });

  it("uses the configured context window", () => {
    actions.config.setModel("test-model");
    actions.config.setContextWindowPerModel({ "test-model": 100_000 });
    const result = getMaxNumberSummaries();
    assert.strictEqual(result, 5);
  });

  it("falls back to the default context window", () => {
    actions.config.setModel("test-model");
    const result = getMaxNumberSummaries();
    assert.strictEqual(result, 6);
  });
});

describe("getApproxTokensFromMessages", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  it("does not count base64 image data in tool results", () => {
    const makeMessages = (data: string) => [
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "call-1",
            toolName: "read_image",
            output: {
              type: "content",
              value: [
                {
                  type: "file",
                  data: { type: "data", data: data },
                  mediaType: "image/png",
                },
              ],
            },
          },
        ],
      },
    ];
    assert.strictEqual(
      getApproxTokensFromMessages(makeMessages("A".repeat(100_000))),
      getApproxTokensFromMessages(makeMessages("B")),
    );
  });
});

describe("getPrettyContextWindowUsage", () => {
  beforeEach(() => {
    setupTestContext();
  });

  describe("calculates the percentage", () => {
    it("falls back to the default context window when the model has none configured", () => {
      actions.config.setModel("unknown-model");
      actions.usage.setRequestInputTokens(1_280);
      actions.usage.setRequestInputTokensStale(false);
      const result = getPrettyContextWindowUsage();
      assert.strictEqual(result, "1% of context window");
    });

    it("returns 0% when no tokens are used", () => {
      actions.config.setModel("test-model");
      actions.config.setContextWindowPerModel({ "test-model": 10_000 });
      const result = getPrettyContextWindowUsage();
      assert.strictEqual(result, "70.76% of context window");
    });

    it("returns the percent of the context window used", () => {
      actions.config.setModel("test-model");
      actions.config.setContextWindowPerModel({ "test-model": 10_000 });
      actions.conversation.setMessages([{ role: "user", content: "hi" }]);
      actions.usage.setRequestInputTokens(5_000);
      actions.usage.setRequestInputTokensStale(false);
      const result = getPrettyContextWindowUsage();
      assert.strictEqual(result, "50% of context window");
    });

    it("rounds partial percents to 3 decimal places", () => {
      actions.config.setModel("test-model");
      actions.config.setContextWindowPerModel({ "test-model": 10_000 });
      actions.conversation.setMessages([{ role: "user", content: "hi" }]);
      actions.usage.setRequestInputTokens(1_666);
      actions.usage.setRequestInputTokensStale(false);
      const result = getPrettyContextWindowUsage();
      assert.strictEqual(result, "16.66% of context window");
    });

    it("returns percents above 100", () => {
      actions.config.setModel("test-model");
      actions.config.setContextWindowPerModel({ "test-model": 10_000 });
      actions.conversation.setMessages([{ role: "user", content: "hi" }]);
      actions.usage.setRequestInputTokens(15_000);
      actions.usage.setRequestInputTokensStale(false);
      const result = getPrettyContextWindowUsage();
      assert.strictEqual(result, "150% of context window");
    });
  });

  describe("token counts", () => {
    it("uses approximated message tokens when tokens are stale", () => {
      actions.config.setModel("test-model");
      actions.config.setContextWindowPerModel({ "test-model": 10_000 });
      actions.conversation.setMessages([{ role: "user", content: "hihoho" }]);
      actions.usage.setRequestInputTokens(5_000);
      actions.usage.setRequestInputTokensStale(true);
      const result = getPrettyContextWindowUsage();
      assert.strictEqual(result, "70.88% of context window");
    });

    it("uses the stored token count when tokens are not stale", () => {
      actions.config.setModel("test-model");
      actions.config.setContextWindowPerModel({ "test-model": 10_000 });
      actions.conversation.setMessages([{ role: "user", content: "hihoho" }]);
      actions.usage.setRequestInputTokens(5_000);
      actions.usage.setRequestInputTokensStale(false);
      const result = getPrettyContextWindowUsage();
      assert.strictEqual(result, "50% of context window");
    });
  });

  it("ignores terminal width", () => {
    mock.method(processDeps.stdout, "getColumns", () => 79);
    actions.config.setModel("test-model");
    actions.config.setContextWindowPerModel({ "test-model": 10_000 });
    const result = getPrettyContextWindowUsage();
    assert.strictEqual(result, "70.76% of context window");
  });
});
