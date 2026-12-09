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
  RESET,
  YELLOW,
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
    assert.strictEqual(getRequestInputOverheadTokensApprox(), 6862);
  });

  it("takes tools into account when computing the input overhead approx", () => {
    assert.strictEqual(getApproxRequestInputTokens(), 6862);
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
    assert.strictEqual(getRequestInputCharLength(), 20621);
  });
});

describe("getApproxRequestInputTokens", () => {
  beforeEach(() => {
    setupTestContext();
    actions.content.setContextStr("abc");
  });

  it("sums messages approx with the system instructions approx", () => {
    actions.conversation.setMessages([{ role: "user", content: "hello" }]);
    assert.strictEqual(getApproxRequestInputTokens(), 6873);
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
    assert.strictEqual(resolveRequestInputTokens(), 6862);
  });
});

describe("getTokensByArea", () => {
  beforeEach(() => {
    setupTestContext();
    actions.content.setContextStr("123456789");
    actions.content.setAvailableSkillsStr("1234");
    actions.conversation.setMessages([{ role: "user", content: "hello" }]);
  });

  it("returns the approx areas when the token cache is stale", () => {
    actions.usage.setRequestInputTokensStale(true);
    assert.deepStrictEqual(getTokensByArea(), {
      messages: 11,
      context: 3,
      tools: 5472,
      basePrompt: 1387,
      skills: 1,
    });
  });

  it("returns the approx areas when the cached token count is zero", () => {
    actions.usage.setRequestInputTokensStale(false);
    assert.deepStrictEqual(getTokensByArea(), {
      messages: 11,
      context: 3,
      tools: 5472,
      basePrompt: 1387,
      skills: 1,
    });
  });

  it("uses cached input-to-character ratio when clean", () => {
    actions.usage.setRequestInputTokens(1500);
    actions.usage.setRequestInputTokensCharLength(getRequestInputCharLength());
    actions.usage.setRequestInputTokensStale(false);
    assert.deepStrictEqual(getTokensByArea(), {
      messages: 2,
      context: 0,
      tools: 1193,
      basePrompt: 302,
      skills: 0,
    });
  });
});

describe("getPrettyTokensByArea", () => {
  beforeEach(() => {
    setupTestContext();
    actions.content.setContextStr("123456789");
    actions.content.setAvailableSkillsStr("1234");
    actions.conversation.setMessages([{ role: "user", content: "hello" }]);
  });

  it("returns each area with its approx count when the cache is stale", () => {
    actions.usage.setRequestInputTokensStale(true);
    assert.strictEqual(
      getPrettyTokensByArea(),
      `- Chat messages: 11
- Context files: 3
- Harness and MCP tools: 5,472
- Base system prompt: 1,387
- Skill descriptions: 1`,
    );
  });

  it("returns each area using the cached input-to-character ratio when clean", () => {
    actions.usage.setRequestInputTokens(1500);
    actions.usage.setRequestInputTokensCharLength(getRequestInputCharLength());
    actions.usage.setRequestInputTokensStale(false);
    assert.strictEqual(
      getPrettyTokensByArea(),
      `- Chat messages: 2
- Context files: 0
- Harness and MCP tools: 1,193
- Base system prompt: 302
- Skill descriptions: 0`,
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
      `${YELLOW}▲ The current set of context, skills, and tools is 76.86% of the 100,000 token context window!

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
      assert.strictEqual(result, "68.61% of context window");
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
      assert.strictEqual(result, "68.73% of context window");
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
    assert.strictEqual(result, "68.61% of context window");
  });
});
