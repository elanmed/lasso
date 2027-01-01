import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import type { ModelMessage } from "ai";
import type { ModelMessage as SchemasModelMessage } from "./schemas.ts";
import { getActiveHarnessTools } from "./tools.ts";
import { strToApproxTokens } from "./tokens.ts";
import { actions, getState } from "./state.ts";
import { getUnsummarizedMessages } from "./conversation.ts";
import { markdownFence, stringify } from "./utils.ts";
import {
  getConversationSummaryPrompt,
  getMergeSummariesPrompt,
} from "./prompts.ts";
import {
  setupTestContext,
  mockStdoutWrites,
  BLUE,
  RESET,
  makeGenerateTextResult,
  completeGenerateTextStep,
  failGenerateTextStep,
  makeMcpTool,
  makeFakeRl,
  getCapturedMessages,
  makeMockUsage,
  makeAbortError,
  mockGenerateTextResults,
  mockSetInterval,
  mockClearInterval,
} from "./test-helpers.ts";
import { aiDeps } from "./deps.ts";
import { runTurn } from "./turn.ts";
import {
  getConversationSummary,
  getMergedSummaries,
  maybeCompact,
  splitMessagesToCompact,
  summarizeConversation,
} from "./compaction.ts";

function assertChunkLayout(
  messages: SchemasModelMessage[],
  chunkLengths: number[],
) {
  const chunks = splitMessagesToCompact(messages);
  assert.deepStrictEqual(
    chunks.map((chunk) => chunk.length),
    chunkLengths,
  );
  assert.deepStrictEqual(chunks.flat(), messages);
}

function getCapturedMessageContent(
  options: Record<string, unknown> | undefined,
) {
  const content = getCapturedMessages(options)[0]?.content;
  assert.ok(typeof content === "string", "Expected string content");
  return content;
}

function makeToolCallMessages(
  toolCalls: { toolCallId: string; resultContents: string[] }[],
): SchemasModelMessage[] {
  return [
    {
      role: "assistant",
      content: toolCalls.map(({ toolCallId }) => ({
        type: "tool-call",
        toolCallId,
        toolName: "bash",
        input: { command: "ls" },
      })),
    },
    ...toolCalls.flatMap(({ toolCallId, resultContents }) =>
      resultContents.map((content) => ({
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId,
            toolName: "bash",
            output: { type: "text", value: content },
          },
        ],
      })),
    ),
  ];
}

describe("compaction", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext({ model: "claude-sonnet-4-20250514" });
    actions.config.setBaseURL("https://api.anthropic.com");
    actions.content.setContextStr("");
    actions.content.setAvailableSkillsStr("");
    mock.method(aiDeps, "generateText", (options: Record<string, unknown>) =>
      completeGenerateTextStep(options, makeGenerateTextResult()),
    );
  });

  describe("maybeCompact", () => {
    beforeEach(() => {
      actions.config.setContextWindowPerModel({
        "claude-sonnet-4-20250514": 100_000,
      });
    });

    describe("decides with approximated tokens", () => {
      it("returns early when below the compact threshold", async () => {
        actions.conversation.setMessages([{ role: "user", content: "hi" }]);
        actions.usage.setRequestInputTokens(60_000);
        actions.usage.setRequestInputTokensStale(false);
        let called = false;
        mock.method(aiDeps, "generateText", () => {
          called = true;
          return Promise.resolve(makeGenerateTextResult());
        });
        await maybeCompact({
          userInput: "hi",
          abortSignal: new AbortController().signal,
        });
        assert.strictEqual(called, false);
        assert.deepStrictEqual(getState().conversation.summaries, []);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "user", content: "hi" },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 60_000,
          stale: false,
          charLength: 0,
        });
      });

      it("uses approximated tokens when stale to decide compaction", async () => {
        const longUserContent = "a".repeat(300_000);
        actions.conversation.setMessages([
          {
            role: "user",
            content: longUserContent,
          },
          { role: "user", content: "q".repeat(45_000) },
        ]);
        actions.usage.setRequestInputTokens(0);
        actions.usage.setRequestInputTokensStale(true);
        let capturedOpts: Record<string, unknown> | undefined;
        mock.method(aiDeps, "generateText", (opts: Record<string, unknown>) => {
          capturedOpts = opts;
          return Promise.resolve(
            makeGenerateTextResult({
              text: "compacted summary",
              usage: makeMockUsage(),
            }),
          );
        });
        const getMessages = () => getCapturedMessages(capturedOpts);
        await maybeCompact({
          userInput: "hi",
          abortSignal: new AbortController().signal,
        });
        assert.strictEqual(getMessages().length, 1);
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "compacted summary", compactedAt: 0, tokens: 25_000 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "compacted summary" },
          { role: "user", content: "q".repeat(45_000) },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 47_086,
          stale: false,
          charLength: 66276,
        });
      });

      it("returns early when approximated tokens are below the compact threshold only even when stale", async () => {
        const longUserContent = "a".repeat(20_000);
        actions.conversation.setMessages([
          {
            role: "user",
            content: longUserContent,
          },
          { role: "user", content: "current question" },
        ]);
        actions.usage.setRequestInputTokens(2_000);
        actions.usage.setRequestInputTokensStale(true);
        let called = false;
        mock.method(aiDeps, "generateText", () => {
          called = true;
          return Promise.resolve(makeGenerateTextResult());
        });
        await maybeCompact({
          userInput: "hi",
          abortSignal: new AbortController().signal,
        });
        assert.strictEqual(called, false);
        assert.deepStrictEqual(getState().conversation.summaries, []);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "user", content: longUserContent },
          { role: "user", content: "current question" },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 2_000,
          stale: true,
          charLength: 0,
        });
      });

      it("includes the system prompt in the stale approximation when deciding compaction", async () => {
        const systemContent = "s".repeat(100_000);
        actions.content.setContextStr(systemContent);
        const longUserContent = "a".repeat(190_000);
        const rawTailContent = "q".repeat(45_000);
        actions.conversation.setMessages([
          {
            role: "user",
            content: longUserContent,
          },
          { role: "user", content: rawTailContent },
        ]);
        actions.usage.setRequestInputTokens(0);
        actions.usage.setRequestInputTokensStale(true);
        let called = false;
        mock.method(aiDeps, "generateText", () => {
          called = true;
          return Promise.resolve(
            makeGenerateTextResult({ output: { compacted: "" } }),
          );
        });
        await maybeCompact({
          userInput: "hi",
          abortSignal: new AbortController().signal,
        });
        const systemContentTokensApprox = strToApproxTokens(systemContent);
        assert.strictEqual(strToApproxTokens(longUserContent) < 95_000, true);
        assert.strictEqual(
          strToApproxTokens(longUserContent) +
            strToApproxTokens(rawTailContent) <
            95_000,
          true,
        );
        assert.strictEqual(
          strToApproxTokens(longUserContent) +
            strToApproxTokens(rawTailContent) +
            systemContentTokensApprox >=
            95_000,
          true,
        );
        assert.strictEqual(called, true);
      });

      it("includes the tools in the stale approximation when deciding compaction", async () => {
        const longUserContent = "a".repeat(237_000);
        const rawTailContent = "q".repeat(45_000);
        actions.conversation.setMessages([
          {
            role: "user",
            content: longUserContent,
          },
          { role: "user", content: rawTailContent },
        ]);
        actions.usage.setRequestInputTokens(0);
        actions.usage.setRequestInputTokensStale(true);
        let called = false;
        mock.method(aiDeps, "generateText", () => {
          called = true;
          return Promise.resolve(
            makeGenerateTextResult({ output: { compacted: "" } }),
          );
        });
        await maybeCompact({
          userInput: "hi",
          abortSignal: new AbortController().signal,
        });
        const toolsTokensApprox = strToApproxTokens(
          stringify(getActiveHarnessTools(), { space: 0 }),
        );
        assert.strictEqual(strToApproxTokens(longUserContent) < 95_000, true);
        assert.strictEqual(
          strToApproxTokens(longUserContent) +
            strToApproxTokens(rawTailContent) <
            95_000,
          true,
        );
        assert.strictEqual(
          strToApproxTokens(longUserContent) +
            strToApproxTokens(rawTailContent) +
            toolsTokensApprox >=
            95_000,
          true,
        );
        assert.strictEqual(called, true);
      });

      it("excludes image and file parts from the stale approximation", async () => {
        actions.conversation.setMessages([
          {
            role: "user",
            content: [
              {
                type: "file",
                mediaType: "image/png",
                data: "a".repeat(300_000),
              },
              { type: "text", text: "after image" },
            ],
          },
        ]);
        actions.usage.setRequestInputTokens(0);
        actions.usage.setRequestInputTokensStale(true);
        let called = false;
        mock.method(aiDeps, "generateText", () => {
          called = true;
          return Promise.resolve(makeGenerateTextResult());
        });
        await maybeCompact({
          userInput: "hi",
          abortSignal: new AbortController().signal,
        });
        assert.strictEqual(called, false);
      });
    });

    describe("compacts the conversation", () => {
      it("applies compaction after summarizing every chunk", async () => {
        actions.config.setContextWindowPerModel({
          "claude-sonnet-4-20250514": 40_000,
        });
        const messages = [
          { role: "user", content: "first: " + "a".repeat(60_000) },
          { role: "assistant", content: "second: " + "b".repeat(60_000) },
          { role: "user", content: "q".repeat(18_000) },
        ];
        actions.conversation.setMessages(messages);
        const messagesDuringCalls = [messages, messages, messages];
        actions.usage.setRequestInputTokens(39_000);
        actions.usage.setRequestInputTokensStale(false);
        const calls: Record<string, unknown>[] = [];
        mockGenerateTextResults(
          [
            {
              text: "chunk summary one",
              usage: makeMockUsage({ outputTokens: 11 }),
            },
            {
              text: "chunk summary two",
              usage: makeMockUsage({ outputTokens: 12 }),
            },
            {
              text: "merged chunk summary",
              usage: makeMockUsage({ outputTokens: 13 }),
            },
          ],
          (opts, resultIdx) => {
            calls.push(opts);
            const expectedMessages = messagesDuringCalls[resultIdx];
            assert(expectedMessages !== undefined);
            assert.deepStrictEqual(
              getState().conversation.messages,
              expectedMessages,
            );
          },
        );

        await maybeCompact({
          userInput: "",
          abortSignal: new AbortController().signal,
        });

        assert.deepStrictEqual(getState().conversation.summaries, [
          {
            compacted: "merged chunk summary",
            compactedAt: 0,
            tokens: 13,
          },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "merged chunk summary" },
          { role: "user", content: "q".repeat(18_000) },
        ]);
        const mergeCall = calls[2];
        assert(mergeCall !== undefined);
        assert.deepStrictEqual(getCapturedMessages(mergeCall), [
          {
            role: "user",
            content: getMergeSummariesPrompt({
              targetCharLen: 15_000,
              summaries: markdownFence(
                "json",
                '["chunk summary one","chunk summary two"]',
              ),
            }),
          },
        ]);
      });

      it("includes mcp tools in the tokens after compaction", async () => {
        actions.mcp.setClientsAndToolSets(
          {},
          { first: { mcp_tool: makeMcpTool() } },
        );
        actions.conversation.setMessages([
          { role: "user", content: "hi" },
          { role: "user", content: "q".repeat(45_000) },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        mock.method(aiDeps, "generateText", () =>
          Promise.resolve(
            makeGenerateTextResult({
              text: "compacted summary",
              usage: makeMockUsage(),
            }),
          ),
        );
        await maybeCompact({
          userInput: "hi",
          abortSignal: new AbortController().signal,
        });
        const withMcpTools = strToApproxTokens(
          stringify(
            { ...getActiveHarnessTools(), mcp_tool: makeMcpTool() },
            { space: 0 },
          ),
        );
        const withoutMcpTools = strToApproxTokens(
          stringify(getActiveHarnessTools(), { space: 0 }),
        );
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "compacted summary", compactedAt: 0, tokens: 25_000 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "compacted summary" },
          { role: "user", content: "q".repeat(45_000) },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 47_113,
          stale: false,
          charLength: 66356,
        });
        assert.strictEqual(withMcpTools > withoutMcpTools, true);
      });

      it("does not compact the current user turn during a model step", async () => {
        const messages = [
          { role: "user", content: "previous question" },
          { role: "assistant", content: "previous answer" },
          { role: "user", content: "q".repeat(45_000) },
        ];
        actions.conversation.setMessages(messages);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        const intervalCallbacks = mockSetInterval();
        mockClearInterval(intervalCallbacks);
        let capturedOptions: Record<string, unknown> | undefined;
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) => {
            capturedOptions = options;
            return Promise.resolve(
              makeGenerateTextResult({
                text: "previous turn summary",
                usage: makeMockUsage({ outputTokens: 5 }),
              }),
            );
          },
        );

        await maybeCompact({
          userInput: "",
          abortSignal: new AbortController().signal,
        });

        assert.strictEqual(intervalCallbacks.length, 0);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "previous turn summary" },
          { role: "user", content: "q".repeat(45_000) },
        ]);
        const compactMessage = getCapturedMessages(capturedOptions)[0];
        assert(compactMessage !== undefined);
        assert.strictEqual(
          compactMessage.content,
          `## [lasso] Compact conversation

- Compact the following conversation.
- Summarize into exactly two sections: "## Key facts" and "## Everything else".
- Key facts are details that must survive all future compactions, such as decisions, file paths, task state, and user preferences.
- Write "## Key facts" as a flat bullet list of short, self-contained facts.
- When the maximum length is tight, cut from "## Everything else" and never from "## Key facts."
- Output a plain-text prose summary, not JSON or a code fence.
- Output a maximum of 15000 characters.

\`\`\`json
{"role":"user","content":"previous question"}
{"role":"assistant","content":"previous answer"}
\`\`\``,
        );
      });

      it("compacts after an API response pushes tokens over the threshold", async () => {
        mockGenerateTextResults([
          {
            text: "answer text",
            usage: makeMockUsage({ inputTokens: 96_000, outputTokens: 1_000 }),
            responseMessages: [{ role: "assistant", content: "answer text" }],
          },
          {
            text: "compacted summary",
            usage: makeMockUsage(),
          },
        ]);

        actions.conversation.setMessages([
          { role: "user", content: "previous question" },
          { role: "assistant", content: "previous answer" },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        const text = await runTurn("hi");
        assert.strictEqual(text, "answer text");
        actions.conversation.setMessages([
          ...getState().conversation.messages,
          { role: "user", content: "q".repeat(45_000) },
        ]);
        await maybeCompact({
          userInput: "",
          abortSignal: new AbortController().signal,
        });

        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "compacted summary", compactedAt: 0, tokens: 25_000 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "compacted summary" },
          { role: "user", content: "q".repeat(45_000) },
        ]);
      });

      it("compacts the conversation when above the threshold", async () => {
        actions.conversation.setMessages([
          { role: "user", content: "hi" },
          { role: "user", content: "q".repeat(45_000) },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        let capturedOpts: Record<string, unknown> | undefined;
        mock.method(aiDeps, "generateText", (opts: Record<string, unknown>) => {
          capturedOpts = opts;
          return Promise.resolve(
            makeGenerateTextResult({
              text: "compacted summary",
              usage: makeMockUsage(),
            }),
          );
        });
        const getMessages = () => getCapturedMessages(capturedOpts);
        await maybeCompact({
          userInput: "hi",
          abortSignal: new AbortController().signal,
        });
        assert.strictEqual(getMessages().length, 1);
        const capturedMessage = getMessages()[0];
        assert(capturedMessage !== undefined);
        assert.strictEqual(
          capturedMessage.content,
          `## [lasso] Compact conversation

- Compact the following conversation.
- Summarize into exactly two sections: "## Key facts" and "## Everything else".
- Key facts are details that must survive all future compactions, such as decisions, file paths, task state, and user preferences.
- Write "## Key facts" as a flat bullet list of short, self-contained facts.
- When the maximum length is tight, cut from "## Everything else" and never from "## Key facts."
- Output a plain-text prose summary, not JSON or a code fence.
- Output a maximum of 15000 characters.

\`\`\`json
{"role":"user","content":"hi"}
\`\`\``,
        );
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "compacted summary", compactedAt: 0, tokens: 25_000 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "compacted summary" },
          { role: "user", content: "q".repeat(45_000) },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 47_086,
          stale: false,
          charLength: 66276,
        });
        assert.deepStrictEqual(getState().usage.modelUsageForSession, {
          "claude-sonnet-4-20250514": [
            {
              inputTokens: 0,
              outputTokens: 25_000,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              date: 0,
            },
          ],
        });
      });

      it("compacts when the user input pushes tokens over the threshold", async () => {
        actions.conversation.setMessages([
          { role: "user", content: "hi" },
          { role: "user", content: "q".repeat(45_000) },
        ]);
        actions.usage.setRequestInputTokens(95_000);
        actions.usage.setRequestInputTokensStale(false);
        let capturedOpts: Record<string, unknown> | undefined;
        mock.method(aiDeps, "generateText", (opts: Record<string, unknown>) => {
          capturedOpts = opts;
          return Promise.resolve(
            makeGenerateTextResult({
              text: "compacted summary",
              usage: makeMockUsage(),
            }),
          );
        });

        // 300 chars ≈ 100 tokens, pushing 95_000 over the 0.95 trigger (95_000 tokens).
        const getMessages = () => getCapturedMessages(capturedOpts);
        await maybeCompact({
          userInput: "x".repeat(300),
          abortSignal: new AbortController().signal,
        });

        assert.strictEqual(getMessages().length, 1);
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "compacted summary", compactedAt: 0, tokens: 25_000 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "compacted summary" },
          { role: "user", content: "q".repeat(45_000) },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 47_086,
          stale: false,
          charLength: 66276,
        });
      });

      it("compacts against the default context window when the model has none configured", async () => {
        actions.config.setContextWindowPerModel({});
        actions.conversation.setMessages([
          { role: "user", content: "hi" },
          { role: "user", content: "q".repeat(60_000) },
        ]);
        actions.usage.setRequestInputTokens(122_000);
        actions.usage.setRequestInputTokensStale(false);
        mock.method(aiDeps, "generateText", () =>
          Promise.resolve(
            makeGenerateTextResult({
              text: "compacted summary",
              usage: makeMockUsage(),
            }),
          ),
        );
        await maybeCompact({
          userInput: "hi",
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "compacted summary", compactedAt: 0, tokens: 25_000 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "compacted summary" },
          { role: "user", content: "q".repeat(60_000) },
        ]);
      });

      it("resets messages before the turn so the summary and new user input are both sent", async () => {
        actions.conversation.setMessages([
          { role: "user", content: "old" },
          { role: "user", content: "q".repeat(45_000) },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        const calls: ModelMessage[][] = [];
        mockGenerateTextResults(
          [
            {
              text: "compacted summary",
              usage: makeMockUsage({ outputTokens: 25 }),
            },
            {
              text: "answer text",
              usage: makeMockUsage({ outputTokens: 25 }),
              responseMessages: [{ role: "assistant", content: "answer text" }],
            },
          ],
          (opts) => {
            calls.push(opts["messages"] as ModelMessage[]);
          },
        );
        await maybeCompact({
          userInput: "new input",
          abortSignal: new AbortController().signal,
        });
        await runTurn("new input");
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "compacted summary", compactedAt: 0, tokens: 25 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "compacted summary" },
          { role: "user", content: "q".repeat(45_000) },
          { role: "user", content: "new input" },
          { role: "assistant", content: "answer text" },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 25,
          stale: false,
          charLength: 66393,
        });
        const compactionCall = calls[0];
        assert(compactionCall !== undefined);
        assert.deepStrictEqual(compactionCall, [
          {
            role: "user",
            content: `## [lasso] Compact conversation

- Compact the following conversation.
- Summarize into exactly two sections: "## Key facts" and "## Everything else".
- Key facts are details that must survive all future compactions, such as decisions, file paths, task state, and user preferences.
- Write "## Key facts" as a flat bullet list of short, self-contained facts.
- When the maximum length is tight, cut from "## Everything else" and never from "## Key facts."
- Output a plain-text prose summary, not JSON or a code fence.
- Output a maximum of 15000 characters.

\`\`\`json
{"role":"user","content":"old"}
\`\`\``,
          },
        ]);
        const apiCall = calls[1];
        assert(apiCall !== undefined);
        assert.deepStrictEqual(apiCall, [
          { role: "assistant", content: "compacted summary" },
          { role: "user", content: "q".repeat(45_000) },
          { role: "user", content: "new input" },
        ]);
      });
    });

    describe("keeps a raw tail", () => {
      const sevenMessageConversation: ModelMessage[] = [
        { role: "user", content: "first question" },
        { role: "assistant", content: "first answer" },
        { role: "user", content: "second question" },
        { role: "assistant", content: "second answer" },
        { role: "user", content: "a".repeat(30_000) },
        { role: "assistant", content: "third answer" },
        { role: "user", content: "b".repeat(20_000) },
      ];

      it("keeps the turns whose total reaches the raw tail share raw", async () => {
        actions.conversation.setMessages(sevenMessageConversation);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        mockGenerateTextResults([
          { text: "compacted summary", usage: makeMockUsage() },
        ]);
        await maybeCompact({
          userInput: "",
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "compacted summary", compactedAt: 0, tokens: 25_000 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "compacted summary" },
          { role: "user", content: "a".repeat(30_000) },
          { role: "assistant", content: "third answer" },
          { role: "user", content: "b".repeat(20_000) },
        ]);
      });

      it("summarises only the messages before the boundary", async () => {
        actions.conversation.setMessages(sevenMessageConversation);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        let capturedOpts: Record<string, unknown> | undefined;
        mockGenerateTextResults(
          [{ text: "compacted summary", usage: makeMockUsage() }],
          (opts) => {
            capturedOpts = opts;
          },
        );
        await maybeCompact({
          userInput: "",
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getCapturedMessages(capturedOpts), [
          {
            role: "user",
            content: getConversationSummaryPrompt({
              targetCharLen: 15_000,
              conversation: markdownFence(
                "json",
                [
                  '{"role":"user","content":"first question"}',
                  '{"role":"assistant","content":"first answer"}',
                  '{"role":"user","content":"second question"}',
                  '{"role":"assistant","content":"second answer"}',
                ].join("\n"),
              ),
            }),
          },
        ]);
      });

      it("keeps a turn that straddles the share whole and summarises its predecessor", async () => {
        actions.conversation.setMessages([
          { role: "user", content: "first question" },
          { role: "assistant", content: "first answer" },
          { role: "user", content: "b".repeat(26_000) },
          { role: "assistant", content: "second answer" },
          { role: "user", content: "c".repeat(20_000) },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        mockGenerateTextResults([
          { text: "compacted summary", usage: makeMockUsage() },
        ]);
        await maybeCompact({
          userInput: "",
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "compacted summary" },
          { role: "user", content: "b".repeat(26_000) },
          { role: "assistant", content: "second answer" },
          { role: "user", content: "c".repeat(20_000) },
        ]);
      });

      it("keeps a newest turn larger than the share raw whole", async () => {
        actions.conversation.setMessages([
          { role: "user", content: "first question" },
          { role: "assistant", content: "first answer" },
          { role: "user", content: "q".repeat(60_000) },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        mockGenerateTextResults([
          { text: "compacted summary", usage: makeMockUsage() },
        ]);
        await maybeCompact({
          userInput: "",
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "compacted summary", compactedAt: 0, tokens: 25_000 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "compacted summary" },
          { role: "user", content: "q".repeat(60_000) },
        ]);
      });

      it("counts the raw tail in the tokens recorded after compaction", async () => {
        actions.conversation.setMessages([
          { role: "user", content: "first question" },
          { role: "assistant", content: "first answer" },
          { role: "user", content: "a".repeat(30_000) },
          { role: "assistant", content: "third answer" },
          { role: "user", content: "b".repeat(20_000) },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        mockGenerateTextResults([
          { text: "compacted summary", usage: makeMockUsage() },
        ]);
        await maybeCompact({
          userInput: "",
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 48_777,
          stale: false,
          charLength: 71_351,
        });
      });

      it("summarises a formerly raw tail at a later compaction", async () => {
        actions.config.setContextWindowPerModel({
          "claude-sonnet-4-20250514": 100_000,
        });
        const messages = [
          { role: "user", content: "first question" },
          { role: "assistant", content: "first answer" },
          { role: "user", content: "a".repeat(30_000) },
          { role: "assistant", content: "second answer" },
          { role: "user", content: "b".repeat(20_000) },
        ];
        mockGenerateTextResults([
          { text: "first summary", usage: makeMockUsage({ outputTokens: 11 }) },
          {
            text: "second summary",
            usage: makeMockUsage({ outputTokens: 12 }),
          },
        ]);
        const firstCompaction = await summarizeConversation({
          messages,
          summaries: [],
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(firstCompaction, {
          summaries: [
            { compacted: "first summary", compactedAt: 0, tokens: 11 },
          ],
          messages: [
            { role: "assistant", content: "first summary" },
            { role: "user", content: "a".repeat(30_000) },
            { role: "assistant", content: "second answer" },
            { role: "user", content: "b".repeat(20_000) },
          ],
        });
        const secondCompaction = await summarizeConversation({
          messages: [
            { role: "assistant", content: "first summary" },
            { role: "user", content: "a".repeat(30_000) },
            { role: "assistant", content: "second answer" },
            { role: "user", content: "b".repeat(20_000) },
            { role: "user", content: "c".repeat(46_000) },
          ],
          summaries: [
            { compacted: "first summary", compactedAt: 0, tokens: 11 },
          ],
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(secondCompaction, {
          summaries: [
            { compacted: "first summary", compactedAt: 0, tokens: 11 },
            { compacted: "second summary", compactedAt: 0, tokens: 12 },
          ],
          messages: [
            { role: "assistant", content: "first summary" },
            { role: "assistant", content: "second summary" },
            { role: "user", content: "c".repeat(46_000) },
          ],
        });
      });

      it("keeps a longer raw tail on a larger context window", async () => {
        const messages = [
          { role: "user", content: "first question" },
          { role: "assistant", content: "first answer" },
          { role: "user", content: "a".repeat(30_000) },
          { role: "assistant", content: "second answer" },
          { role: "user", content: "b".repeat(30_000) },
          { role: "assistant", content: "third answer" },
          { role: "user", content: "c".repeat(30_000) },
        ];
        mockGenerateTextResults([
          { text: "small window summary", usage: makeMockUsage() },
          { text: "large window summary", usage: makeMockUsage() },
        ]);
        actions.config.setContextWindowPerModel({
          "claude-sonnet-4-20250514": 100_000,
        });
        actions.conversation.setMessages(messages);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        await maybeCompact({
          userInput: "",
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "small window summary" },
          { role: "user", content: "b".repeat(30_000) },
          { role: "assistant", content: "third answer" },
          { role: "user", content: "c".repeat(30_000) },
        ]);
        actions.config.setContextWindowPerModel({
          "claude-sonnet-4-20250514": 200_000,
        });
        actions.conversation.setMessages(messages);
        actions.conversation.setSummaries([]);
        actions.usage.setRequestInputTokens(192_000);
        actions.usage.setRequestInputTokensCharLength(0);
        actions.usage.setRequestInputTokensStale(false);
        await maybeCompact({
          userInput: "",
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "large window summary" },
          { role: "user", content: "a".repeat(30_000) },
          { role: "assistant", content: "second answer" },
          { role: "user", content: "b".repeat(30_000) },
          { role: "assistant", content: "third answer" },
          { role: "user", content: "c".repeat(30_000) },
        ]);
      });
    });

    describe("keeps messages on failure", () => {
      it("keeps unsummarized messages when a later chunk summary fails", async () => {
        actions.config.setContextWindowPerModel({
          "claude-sonnet-4-20250514": 40_000,
        });
        const messages = [
          { role: "user", content: "a".repeat(60_000) },
          { role: "user", content: "b".repeat(60_000) },
          { role: "user", content: "c".repeat(60_000) },
        ];
        actions.conversation.setMessages(messages);
        actions.usage.setRequestInputTokens(39_000);
        actions.usage.setRequestInputTokensStale(false);
        mockGenerateTextResults([
          {
            text: "first summary",
            usage: makeMockUsage({ outputTokens: 11 }),
          },
          new Error("network error"),
        ]);
        await maybeCompact({
          userInput: "",
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "first summary", compactedAt: 0, tokens: 11 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "first summary" },
          ...messages.slice(1),
        ]);
      });

      it("keeps messages when generateText fails", async () => {
        actions.conversation.setMessages([
          { role: "user", content: "hi" },
          { role: "user", content: "current question" },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        mock.method(aiDeps, "generateText", () =>
          Promise.reject(new Error("network error")),
        );
        await maybeCompact({
          userInput: "hi",
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getState().conversation.summaries, []);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "user", content: "hi" },
          { role: "user", content: "current question" },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 96_000,
          stale: false,
          charLength: 0,
        });
      });

      it("leaves queued editor input handling to its caller on abort", async () => {
        const getWrites = mockStdoutWrites();
        actions.conversation.setMessages([
          { role: "user", content: "hi" },
          { role: "user", content: "q".repeat(45_000) },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        actions.terminal.setRl(makeFakeRl());
        actions.terminal.setEditorInputValue("queued input");
        const abortController = new AbortController();
        const err = makeAbortError();
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) => {
            abortController.abort();
            return failGenerateTextStep(options, err);
          },
        );
        await maybeCompact({
          userInput: "hi",
          abortSignal: abortController.signal,
        });
        assert.strictEqual(
          getState().terminal.editorInputValue,
          "queued input",
        );
        assert.deepStrictEqual(getWrites(), [`${BLUE}Compacting…${RESET}\n`]);
      });

      it("keeps messages on abort error during compaction", async () => {
        const getWrites = mockStdoutWrites();
        actions.conversation.setMessages([
          { role: "user", content: "hi" },
          { role: "user", content: "q".repeat(45_000) },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        const err = makeAbortError();
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) =>
            failGenerateTextStep(options, err),
        );
        await maybeCompact({
          userInput: "hi",
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getState().conversation.summaries, []);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "user", content: "hi" },
          { role: "user", content: "q".repeat(45_000) },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 96_000,
          stale: false,
          charLength: 0,
        });
        assert.deepStrictEqual(getWrites(), [`${BLUE}Compacting…${RESET}\n`]);
      });

      it("aborts the merge when the controller is aborted after summarizing", async () => {
        for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
          actions.conversation.setSummaries([
            ...getState().conversation.summaries,
            { compacted: `summary ${String(i)}`, compactedAt: i, tokens: 100 },
          ]);
          actions.conversation.setMessages([
            ...getState().conversation.messages,
            { role: "assistant", content: `summary ${String(i)}` },
          ]);
        }
        actions.conversation.setMessages([
          ...getState().conversation.messages,
          { role: "assistant", content: "previous answer" },
          { role: "user", content: "hi" },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        const abortController = new AbortController();
        const calls: boolean[] = [];
        mock.method(aiDeps, "generateText", () => {
          const aborted = abortController.signal.aborted;
          calls.push(aborted);
          if (aborted) return Promise.reject(makeAbortError());
          abortController.abort();
          return Promise.resolve(
            makeGenerateTextResult({
              text: "compacted summary",
              usage: makeMockUsage({ outputTokens: 20 }),
            }),
          );
        });
        await maybeCompact({
          userInput: "hi",
          abortSignal: abortController.signal,
        });
        assert.deepStrictEqual(calls, [false, true]);
        assert.deepStrictEqual(
          getState().conversation.summaries.map(({ compacted }) => compacted),
          [
            "summary 1",
            "summary 2",
            "summary 3",
            "summary 4",
            "summary 5",
            "summary 6",
            "summary 7",
            "summary 8",
            "summary 9",
            "summary 10",
            "compacted summary",
          ],
        );
      });
    });

    describe("merges summaries", () => {
      it("merges existing summaries when at the summary max during compaction", async () => {
        for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
          actions.conversation.setSummaries([
            ...getState().conversation.summaries,
            { compacted: `summary ${String(i)}`, compactedAt: i, tokens: 100 },
          ]);
          actions.conversation.setMessages([
            ...getState().conversation.messages,
            { role: "assistant", content: `summary ${String(i)}` },
          ]);
        }
        actions.conversation.setMessages([
          ...getState().conversation.messages,
          { role: "assistant", content: "previous answer" },
          { role: "user", content: "hi" },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        mockGenerateTextResults([
          {
            text: "compacted summary",
            usage: makeMockUsage({ outputTokens: 20 }),
          },
          {
            text: "merged summary",
            usage: makeMockUsage({ outputTokens: 15 }),
          },
        ]);
        await maybeCompact({
          userInput: "hi",
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "merged summary", compactedAt: 0, tokens: 15 },
          { compacted: "summary 3", compactedAt: 3, tokens: 100 },
          { compacted: "summary 4", compactedAt: 4, tokens: 100 },
          { compacted: "summary 5", compactedAt: 5, tokens: 100 },
          { compacted: "summary 6", compactedAt: 6, tokens: 100 },
          { compacted: "summary 7", compactedAt: 7, tokens: 100 },
          { compacted: "summary 8", compactedAt: 8, tokens: 100 },
          { compacted: "summary 9", compactedAt: 9, tokens: 100 },
          { compacted: "summary 10", compactedAt: 10, tokens: 100 },
          { compacted: "compacted summary", compactedAt: 0, tokens: 20 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "merged summary" },
          { role: "assistant", content: "summary 3" },
          { role: "assistant", content: "summary 4" },
          { role: "assistant", content: "summary 5" },
          { role: "assistant", content: "summary 6" },
          { role: "assistant", content: "summary 7" },
          { role: "assistant", content: "summary 8" },
          { role: "assistant", content: "summary 9" },
          { role: "assistant", content: "summary 10" },
          { role: "assistant", content: "compacted summary" },
          { role: "user", content: "hi" },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 7921,
          stale: false,
          charLength: 21365,
        });
      });

      it("keeps the existing summaries when merging fails during compaction", async () => {
        for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
          actions.conversation.setSummaries([
            ...getState().conversation.summaries,
            { compacted: `summary ${String(i)}`, compactedAt: i, tokens: 100 },
          ]);
          actions.conversation.setMessages([
            ...getState().conversation.messages,
            { role: "assistant", content: `summary ${String(i)}` },
          ]);
        }
        actions.conversation.setMessages([
          ...getState().conversation.messages,
          { role: "assistant", content: "previous answer" },
          { role: "user", content: "hi" },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        mockGenerateTextResults([
          {
            text: "compacted summary",
            usage: makeMockUsage({ outputTokens: 20 }),
          },
          new Error("network error"),
        ]);
        await maybeCompact({
          userInput: "hi",
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "summary 1", compactedAt: 1, tokens: 100 },
          { compacted: "summary 2", compactedAt: 2, tokens: 100 },
          { compacted: "summary 3", compactedAt: 3, tokens: 100 },
          { compacted: "summary 4", compactedAt: 4, tokens: 100 },
          { compacted: "summary 5", compactedAt: 5, tokens: 100 },
          { compacted: "summary 6", compactedAt: 6, tokens: 100 },
          { compacted: "summary 7", compactedAt: 7, tokens: 100 },
          { compacted: "summary 8", compactedAt: 8, tokens: 100 },
          { compacted: "summary 9", compactedAt: 9, tokens: 100 },
          { compacted: "summary 10", compactedAt: 10, tokens: 100 },
          { compacted: "compacted summary", compactedAt: 0, tokens: 20 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "summary 1" },
          { role: "assistant", content: "summary 2" },
          { role: "assistant", content: "summary 3" },
          { role: "assistant", content: "summary 4" },
          { role: "assistant", content: "summary 5" },
          { role: "assistant", content: "summary 6" },
          { role: "assistant", content: "summary 7" },
          { role: "assistant", content: "summary 8" },
          { role: "assistant", content: "summary 9" },
          { role: "assistant", content: "summary 10" },
          { role: "assistant", content: "compacted summary" },
          { role: "user", content: "hi" },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 8106,
          stale: false,
          charLength: 21369,
        });
      });
    });
  });

  describe("summarizeConversation", () => {
    it("summarises a tool call together with all of its results", async () => {
      actions.config.setContextWindowPerModel({
        "claude-sonnet-4-20250514": 60_000,
      });
      const messages = [
        { role: "user", content: "first: " + "a".repeat(200_000) },
        ...makeToolCallMessages([
          {
            toolCallId: "call-1",
            resultContents: ["x".repeat(30_000), "y".repeat(30_000)],
          },
        ]),
        { role: "assistant", content: "done" },
        { role: "user", content: "q".repeat(27_000) },
      ];
      const calls: Record<string, unknown>[] = [];
      mockGenerateTextResults(
        [
          {
            text: "chunk summary one",
            usage: makeMockUsage({ outputTokens: 11 }),
          },
          {
            text: "chunk summary two",
            usage: makeMockUsage({ outputTokens: 12 }),
          },
        ],
        (opts) => calls.push(opts),
      );

      const result = await summarizeConversation({
        messages,
        summaries: [],
        abortSignal: new AbortController().signal,
      });

      assert.deepStrictEqual(result, {
        summaries: [
          { compacted: "chunk summary one", compactedAt: 0, tokens: 11 },
          { compacted: "chunk summary two", compactedAt: 0, tokens: 12 },
        ],
        messages: [
          { role: "assistant", content: "chunk summary one" },
          { role: "assistant", content: "chunk summary two" },
          { role: "user", content: "q".repeat(27_000) },
        ],
      });
      assert.strictEqual(calls.length, 2);
      const firstPrompt = getCapturedMessageContent(calls[0]);
      const secondPrompt = getCapturedMessageContent(calls[1]);
      assert.match(
        firstPrompt,
        /\{"role":"user","content":"first: a+"\}\n```$/,
      );
      assert.match(
        secondPrompt,
        /\{"role":"assistant","content":\[\{"type":"tool-call","toolCallId":"call-1","toolName":"bash","input":\{"command":"ls"\}\}\]\}\n\{"role":"tool","content":\[\{"type":"tool-result","toolCallId":"call-1","toolName":"bash","output":\{"type":"text","value":"x+"\}\}\]\}\n\{"role":"tool","content":\[\{"type":"tool-result","toolCallId":"call-1","toolName":"bash","output":\{"type":"text","value":"y+"\}\}\]\}\n\{"role":"assistant","content":"done"\}\n```$/,
      );
    });
  });

  describe("splitMessagesToCompact", () => {
    beforeEach(() => {
      actions.config.setContextWindowPerModel({
        "claude-sonnet-4-20250514": 40_000,
      });
    });

    it("excludes prior summaries and groups messages that fit together", () => {
      const priorSummary = { role: "assistant", content: "prior summary" };
      const messages = [
        { role: "user", content: "first message" },
        { role: "assistant", content: "second message" },
      ];
      actions.conversation.setSummaries([
        { compacted: "prior summary", compactedAt: 1, tokens: 10 },
      ]);
      actions.conversation.setMessages([priorSummary, ...messages]);

      assertChunkLayout(getUnsummarizedMessages(), [2]);
    });

    it("reserves the maximum summary output when calculating the chunk budget", () => {
      const messages = [
        { role: "user", content: "a".repeat(54_000) },
        { role: "assistant", content: "b".repeat(54_000) },
      ];
      actions.conversation.setMessages(messages);

      assertChunkLayout(getUnsummarizedMessages(), [1, 1]);
    });

    it("splits at the token budget without dropping or reordering messages", () => {
      const priorSummary = { role: "assistant", content: "prior summary" };
      const messages = [
        { role: "user", content: "first: " + "a".repeat(60_000) },
        { role: "assistant", content: "second: " + "b".repeat(60_000) },
        { role: "user", content: "third: " + "c".repeat(60_000) },
      ];
      actions.conversation.setSummaries([
        { compacted: "prior summary", compactedAt: 1, tokens: 10 },
      ]);
      actions.conversation.setMessages([priorSummary, ...messages]);

      assertChunkLayout(getUnsummarizedMessages(), [1, 1, 1]);
    });

    it("keeps an oversized first message in one nonempty chunk", () => {
      actions.conversation.setMessages([
        { role: "user", content: "a".repeat(300_000) },
      ]);

      assertChunkLayout(getUnsummarizedMessages(), [1]);
    });

    it("cuts before a tool call instead of between the call and its results", () => {
      const messages = [
        { role: "user", content: "first: " + "a".repeat(120_000) },
        ...makeToolCallMessages([
          {
            toolCallId: "call-1",
            resultContents: ["x".repeat(30_000), "y".repeat(30_000)],
          },
        ]),
        { role: "assistant", content: "done" },
      ];

      assertChunkLayout(messages, [1, 4]);
    });

    it("keeps every result of one tool call in the same chunk", () => {
      const messages = [
        { role: "user", content: "first: " + "a".repeat(60_000) },
        ...makeToolCallMessages([
          {
            toolCallId: "call-1",
            resultContents: ["x".repeat(30_000), "y".repeat(30_000)],
          },
        ]),
      ];

      assertChunkLayout(messages, [1, 3]);
    });

    it("gives an oversized tool call and its results a chunk of their own", () => {
      const messages = [
        ...makeToolCallMessages([
          { toolCallId: "call-1", resultContents: ["x".repeat(120_000)] },
        ]),
        { role: "assistant", content: "done" },
      ];

      assertChunkLayout(messages, [2, 1]);
    });

    it("keeps a message with two tool calls and their results in one chunk", () => {
      const messages = [
        { role: "user", content: "hi" },
        ...makeToolCallMessages([
          { toolCallId: "call-1", resultContents: ["one"] },
          { toolCallId: "call-2", resultContents: ["two"] },
        ]),
        { role: "assistant", content: "done" },
      ];

      assertChunkLayout(messages, [5]);
    });
  });

  describe("getConversationSummary", () => {
    beforeEach(() => {
      actions.abortControllers.setApiStream(new AbortController());
      actions.config.setContextWindowPerModel({
        "claude-sonnet-4-20250514": 100_000,
      });
      mock.method(Date, "now", () => 42);
    });

    const usage = makeMockUsage();
    const messageChunk = [
      { role: "user", content: "not yet summarized" },
      { role: "assistant", content: "another message" },
    ];

    const seedConversation = () => {
      actions.conversation.setSummaries([
        { compacted: "prior summary", compactedAt: 1, tokens: 10 },
      ]);
      actions.conversation.setMessages([
        {
          role: "assistant",
          content: "prior summary",
        },
        {
          role: "user",
          content: "not yet summarized",
        },
      ]);
      actions.usage.setRequestInputTokens(85_000);
      actions.usage.setRequestInputTokensStale(false);
    };

    describe("summarizes the conversation", () => {
      it("does not start the loading state while summarizing mid-turn", async () => {
        const intervalCallbacks = mockSetInterval();
        mockClearInterval(intervalCallbacks);
        await getConversationSummary({
          messageChunk,
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(intervalCallbacks, []);
      });

      it("passes maxOutputTokens to generateText", async () => {
        seedConversation();
        let capturedOpts: Record<string, unknown> | undefined;
        mock.method(aiDeps, "generateText", (opts: Record<string, unknown>) => {
          capturedOpts = opts;
          return Promise.resolve(
            makeGenerateTextResult({
              text: "a new summary",
              usage,
            }),
          );
        });

        await getConversationSummary({
          messageChunk,
          abortSignal: new AbortController().signal,
        });

        assert.strictEqual(capturedOpts?.["maxOutputTokens"], 5_000);
      });

      it("passes opencode provider options to generateText", async () => {
        seedConversation();
        let capturedOpts: Record<string, unknown> | undefined;
        mock.method(aiDeps, "generateText", (opts: Record<string, unknown>) => {
          capturedOpts = opts;
          return Promise.resolve(
            makeGenerateTextResult({
              text: "a new summary",
              usage,
            }),
          );
        });
        actions.config.setGateway("opencode");

        await getConversationSummary({
          messageChunk,
          abortSignal: new AbortController().signal,
        });

        assert.deepStrictEqual(capturedOpts?.["providerOptions"], {
          openai: { store: false },
        });
      });

      it("strips image data from tool results in the compact prompt", async () => {
        actions.conversation.setSummaries([]);
        actions.conversation.setMessages([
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
                      data: { type: "data", data: "IMAGEBYTES" },
                      mediaType: "image/png",
                    },
                  ],
                },
              },
            ],
          },
        ]);
        actions.usage.setRequestInputTokens(85_000);
        actions.usage.setRequestInputTokensStale(false);
        let capturedOpts: Record<string, unknown> | undefined;
        mock.method(aiDeps, "generateText", (opts: Record<string, unknown>) => {
          capturedOpts = opts;
          return Promise.resolve(
            makeGenerateTextResult({
              text: "compacted summary",
              usage,
            }),
          );
        });
        const imageMessageChunk = splitMessagesToCompact(
          getUnsummarizedMessages(),
        )[0];
        assert(imageMessageChunk !== undefined);
        await getConversationSummary({
          messageChunk: imageMessageChunk,
          abortSignal: new AbortController().signal,
        });
        const capturedMessage = getCapturedMessages(capturedOpts)[0];
        assert(capturedMessage !== undefined);
        assert.doesNotMatch(JSON.stringify(capturedMessage), /IMAGEBYTES/);
      });

      it("sends the unsummarized messages as a compact prompt to the api", async () => {
        seedConversation();
        let capturedOpts: Record<string, unknown> | undefined;
        mock.method(aiDeps, "generateText", (opts: Record<string, unknown>) => {
          capturedOpts = opts;
          return Promise.resolve(
            makeGenerateTextResult({
              text: "compacted summary",
              usage,
            }),
          );
        });
        const getMessages = () => getCapturedMessages(capturedOpts);
        await getConversationSummary({
          messageChunk,
          abortSignal: new AbortController().signal,
        });
        assert.strictEqual(getMessages().length, 1);
        assert.deepStrictEqual(capturedOpts?.["timeout"], {
          tools: {
            bashMs: 180_000,
            web_fetch_htmlMs: 30_000,
            web_fetch_jsonMs: 30_000,
            load_skillMs: 30_000,
            read_imageMs: 30_000,
            mcp_list_resourcesMs: 30_000,
            mcp_read_resourceMs: 30_000,
          },
        });
        const capturedMessage = getMessages()[0];
        assert(capturedMessage !== undefined);
        assert.strictEqual(
          capturedMessage.content,
          `## [lasso] Compact conversation

- Compact the following conversation.
- Summarize into exactly two sections: "## Key facts" and "## Everything else".
- Key facts are details that must survive all future compactions, such as decisions, file paths, task state, and user preferences.
- Write "## Key facts" as a flat bullet list of short, self-contained facts.
- When the maximum length is tight, cut from "## Everything else" and never from "## Key facts."
- Output a plain-text prose summary, not JSON or a code fence.
- Output a maximum of 15000 characters.

\`\`\`json
{"role":"user","content":"not yet summarized"}
{"role":"assistant","content":"another message"}
\`\`\``,
        );
      });

      it("returns the compacted summary with usage tokens on success", async () => {
        seedConversation();
        mock.method(aiDeps, "generateText", () =>
          Promise.resolve(
            makeGenerateTextResult({
              text: "compacted summary",
              usage,
            }),
          ),
        );
        const result = await getConversationSummary({
          messageChunk,
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(result, {
          compacted: "compacted summary",
          compactedAt: 42,
          tokens: 25_000,
        });
        assert.deepStrictEqual(getState().usage.modelUsageForSession, {
          "claude-sonnet-4-20250514": [
            {
              inputTokens: 0,
              outputTokens: 25_000,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              date: 42,
            },
          ],
        });
      });

      it("falls back to approximated tokens when usage has no outputTokens", async () => {
        seedConversation();
        mock.method(aiDeps, "generateText", () =>
          Promise.resolve(
            makeGenerateTextResult({
              text: "four chars ≈ one token",
              usage: makeMockUsage({ outputTokens: undefined }),
            }),
          ),
        );
        const result = await getConversationSummary({
          messageChunk,
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(result, {
          compacted: "four chars ≈ one token",
          compactedAt: 42,
          tokens: strToApproxTokens("four chars ≈ one token"),
        });
      });
    });

    describe("returns null on failure", () => {
      it("returns null and does not touch messages when generateText fails", async () => {
        seedConversation();
        mock.method(aiDeps, "generateText", () =>
          Promise.reject(new Error("network error")),
        );
        const result = await getConversationSummary({
          messageChunk,
          abortSignal: new AbortController().signal,
        });
        assert.strictEqual(result, null);
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "prior summary", compactedAt: 1, tokens: 10 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "prior summary" },
          { role: "user", content: "not yet summarized" },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 85_000,
          stale: false,
          charLength: 0,
        });
      });

      it("returns null and does not touch messages on abort error", async () => {
        const getWrites = mockStdoutWrites();
        seedConversation();
        const err = makeAbortError();
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) =>
            failGenerateTextStep(options, err),
        );
        const apiStream = getState().abortControllers.apiStream;
        const result = await getConversationSummary({
          messageChunk,
          abortSignal: new AbortController().signal,
        });
        assert.strictEqual(result, null);
        assert.strictEqual(getState().abortControllers.apiStream, apiStream);
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "prior summary", compactedAt: 1, tokens: 10 },
        ]);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "assistant", content: "prior summary" },
          { role: "user", content: "not yet summarized" },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 85_000,
          stale: false,
          charLength: 0,
        });
        assert.deepStrictEqual(getWrites(), []);
      });

      it("leaves queued editor input handling to the caller on abort", async () => {
        seedConversation();
        actions.terminal.setRl(makeFakeRl());
        actions.terminal.setEditorInputValue("queued input");
        const getWrites = mockStdoutWrites();
        const err = makeAbortError();
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) =>
            failGenerateTextStep(options, err),
        );
        const apiStream = getState().abortControllers.apiStream;
        const result = await getConversationSummary({
          messageChunk,
          abortSignal: new AbortController().signal,
        });
        assert.strictEqual(result, null);
        assert.strictEqual(
          getState().terminal.editorInputValue,
          "queued input",
        );
        assert.strictEqual(getState().abortControllers.apiStream, apiStream);
        assert.deepStrictEqual(getWrites(), []);
      });
    });
  });

  describe("getMergedSummaries", () => {
    beforeEach(() => {
      actions.abortControllers.setApiStream(new AbortController());
      actions.config.setContextWindowPerModel({
        "claude-sonnet-4-20250514": 100_000,
      });
      mock.method(Date, "now", () => 42);
    });

    const usage = makeMockUsage();

    const seedSummaries = () => {
      for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
        actions.conversation.setSummaries([
          ...getState().conversation.summaries,
          { compacted: `summary ${String(i)}`, compactedAt: i, tokens: 100 },
        ]);
        actions.conversation.setMessages([
          {
            role: "assistant",
            content: `summary ${String(i)}`,
          },
        ]);
      }
    };

    describe("merges summaries", () => {
      it("does not start the loading state while merging mid-turn", async () => {
        seedSummaries();
        const intervalCallbacks = mockSetInterval();
        mockClearInterval(intervalCallbacks);
        mock.method(aiDeps, "generateText", () =>
          Promise.resolve(
            makeGenerateTextResult({
              text: "merged summary",
              usage,
            }),
          ),
        );

        await getMergedSummaries({
          summaries: getState().conversation.summaries,
          abortSignal: new AbortController().signal,
        });

        assert.deepStrictEqual(intervalCallbacks, []);
      });

      it("returns the existing summaries without calling the api when below the summary max", async () => {
        actions.conversation.setSummaries([
          { compacted: "summary", compactedAt: 1, tokens: 100 },
        ]);
        let called = false;
        mock.method(aiDeps, "generateText", () => {
          called = true;
          return Promise.resolve(makeGenerateTextResult());
        });
        const result = await getMergedSummaries({
          summaries: getState().conversation.summaries,
          abortSignal: new AbortController().signal,
        });
        assert.strictEqual(called, false);
        assert.deepStrictEqual(result, [
          { compacted: "summary", compactedAt: 1, tokens: 100 },
        ]);
      });

      it("merges the two summaries with the smallest largerCompactedAt when at the summary max", async () => {
        seedSummaries();
        let capturedOpts: Record<string, unknown> | undefined;
        mock.method(aiDeps, "generateText", (opts: Record<string, unknown>) => {
          capturedOpts = opts;
          return Promise.resolve(
            makeGenerateTextResult({
              text: "merged summary",
              usage,
            }),
          );
        });
        const getMessages = () => getCapturedMessages(capturedOpts);
        const result = await getMergedSummaries({
          summaries: getState().conversation.summaries,
          abortSignal: new AbortController().signal,
        });
        const capturedMessage = getMessages()[0];
        assert(capturedMessage !== undefined);
        assert.strictEqual(
          capturedMessage.content,
          `## [lasso] Compact summaries

- Merge the following two summaries into one.
- Build "## Key facts" from the union of the key facts in both summaries.
- Keep every existing key fact: you may deduplicate or reword only when needed, but never change their meaning and never delete one.
- If a key fact is superseded by a later one, delete the outdated one.
- Summarize into exactly two sections: "## Key facts" and "## Everything else".
- Key facts are details that must survive all future compactions, such as decisions, file paths, task state, and user preferences.
- Write "## Key facts" as a flat bullet list of short, self-contained facts.
- When the maximum length is tight, cut from "## Everything else" and never from "## Key facts."
- Output a plain-text prose summary, not JSON or a code fence.
- Output a maximum of 15000 characters.

\`\`\`json
["summary 1","summary 2"]
\`\`\``,
        );
        assert.deepStrictEqual(result, [
          { compacted: "merged summary", compactedAt: 42, tokens: 25_000 },
          { compacted: "summary 3", compactedAt: 3, tokens: 100 },
          { compacted: "summary 4", compactedAt: 4, tokens: 100 },
          { compacted: "summary 5", compactedAt: 5, tokens: 100 },
          { compacted: "summary 6", compactedAt: 6, tokens: 100 },
          { compacted: "summary 7", compactedAt: 7, tokens: 100 },
          { compacted: "summary 8", compactedAt: 8, tokens: 100 },
          { compacted: "summary 9", compactedAt: 9, tokens: 100 },
          { compacted: "summary 10", compactedAt: 10, tokens: 100 },
        ]);
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "summary 1", compactedAt: 1, tokens: 100 },
          { compacted: "summary 2", compactedAt: 2, tokens: 100 },
          { compacted: "summary 3", compactedAt: 3, tokens: 100 },
          { compacted: "summary 4", compactedAt: 4, tokens: 100 },
          { compacted: "summary 5", compactedAt: 5, tokens: 100 },
          { compacted: "summary 6", compactedAt: 6, tokens: 100 },
          { compacted: "summary 7", compactedAt: 7, tokens: 100 },
          { compacted: "summary 8", compactedAt: 8, tokens: 100 },
          { compacted: "summary 9", compactedAt: 9, tokens: 100 },
          { compacted: "summary 10", compactedAt: 10, tokens: 100 },
        ]);
        assert.deepStrictEqual(getState().usage.modelUsageForSession, {
          "claude-sonnet-4-20250514": [
            {
              inputTokens: 0,
              outputTokens: 25_000,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              date: 42,
            },
          ],
        });
      });

      it("merges when the summaries reach the max for a 40,000 token context window", async () => {
        actions.config.setContextWindowPerModel({
          "claude-sonnet-4-20250514": 40_000,
        });
        actions.conversation.setSummaries([
          { compacted: "summary 1", compactedAt: 1, tokens: 100 },
          { compacted: "summary 2", compactedAt: 2, tokens: 100 },
        ]);
        mock.method(aiDeps, "generateText", () =>
          Promise.resolve(
            makeGenerateTextResult({
              text: "merged summary",
              usage,
            }),
          ),
        );
        const result = await getMergedSummaries({
          summaries: getState().conversation.summaries,
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(result, [
          { compacted: "merged summary", compactedAt: 42, tokens: 25_000 },
        ]);
      });

      it("does not mutate the existing state summaries when merging", async () => {
        seedSummaries();
        mock.method(aiDeps, "generateText", () =>
          Promise.resolve(
            makeGenerateTextResult({
              text: "merged summary",
              usage,
            }),
          ),
        );
        await getMergedSummaries({
          summaries: getState().conversation.summaries,
          abortSignal: new AbortController().signal,
        });
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "summary 1", compactedAt: 1, tokens: 100 },
          { compacted: "summary 2", compactedAt: 2, tokens: 100 },
          { compacted: "summary 3", compactedAt: 3, tokens: 100 },
          { compacted: "summary 4", compactedAt: 4, tokens: 100 },
          { compacted: "summary 5", compactedAt: 5, tokens: 100 },
          { compacted: "summary 6", compactedAt: 6, tokens: 100 },
          { compacted: "summary 7", compactedAt: 7, tokens: 100 },
          { compacted: "summary 8", compactedAt: 8, tokens: 100 },
          { compacted: "summary 9", compactedAt: 9, tokens: 100 },
          { compacted: "summary 10", compactedAt: 10, tokens: 100 },
        ]);
      });
    });

    describe("chooses the output format", () => {
      it("falls back to approximated tokens when usage has no outputTokens", async () => {
        seedSummaries();
        mock.method(aiDeps, "generateText", () =>
          Promise.resolve(
            makeGenerateTextResult({
              text: "twelve chars ≈ four tokens",
              usage: makeMockUsage({ outputTokens: undefined }),
            }),
          ),
        );
        const result = await getMergedSummaries({
          summaries: getState().conversation.summaries,
          abortSignal: new AbortController().signal,
        });
        const mergedSummary = result[0];
        assert(mergedSummary !== undefined);
        assert.strictEqual(
          mergedSummary.tokens,
          strToApproxTokens("twelve chars ≈ four tokens"),
        );
      });
    });

    describe("returns existing summaries on failure", () => {
      it("keeps the existing summaries when generateText fails", async () => {
        seedSummaries();
        mock.method(aiDeps, "generateText", () =>
          Promise.reject(new Error("network error")),
        );
        const result = await getMergedSummaries({
          summaries: getState().conversation.summaries,
          abortSignal: new AbortController().signal,
        });
        assert.strictEqual(result, getState().conversation.summaries);
        assert.deepStrictEqual(getState().conversation.summaries, [
          { compacted: "summary 1", compactedAt: 1, tokens: 100 },
          { compacted: "summary 2", compactedAt: 2, tokens: 100 },
          { compacted: "summary 3", compactedAt: 3, tokens: 100 },
          { compacted: "summary 4", compactedAt: 4, tokens: 100 },
          { compacted: "summary 5", compactedAt: 5, tokens: 100 },
          { compacted: "summary 6", compactedAt: 6, tokens: 100 },
          { compacted: "summary 7", compactedAt: 7, tokens: 100 },
          { compacted: "summary 8", compactedAt: 8, tokens: 100 },
          { compacted: "summary 9", compactedAt: 9, tokens: 100 },
          { compacted: "summary 10", compactedAt: 10, tokens: 100 },
        ]);
      });

      it("passes maxOutputTokens to generateText", async () => {
        seedSummaries();
        let capturedOpts: Record<string, unknown> | undefined;
        mock.method(aiDeps, "generateText", (opts: Record<string, unknown>) => {
          capturedOpts = opts;
          return Promise.resolve(
            makeGenerateTextResult({
              text: "merged summary",
              usage,
            }),
          );
        });

        await getMergedSummaries({
          summaries: getState().conversation.summaries,
          abortSignal: new AbortController().signal,
        });

        assert.strictEqual(capturedOpts?.["maxOutputTokens"], 5_000);
      });

      it("passes opencode provider options to generateText", async () => {
        seedSummaries();
        let capturedOpts: Record<string, unknown> | undefined;
        mock.method(aiDeps, "generateText", (opts: Record<string, unknown>) => {
          capturedOpts = opts;
          return Promise.resolve(
            makeGenerateTextResult({
              text: "merged summary",
              usage,
            }),
          );
        });
        actions.config.setGateway("opencode");

        await getMergedSummaries({
          summaries: getState().conversation.summaries,
          abortSignal: new AbortController().signal,
        });

        assert.deepStrictEqual(capturedOpts?.["providerOptions"], {
          openai: { store: false },
        });
      });

      it("returns the existing summaries and leaves the turn's abort controller alone on abort error", async () => {
        seedSummaries();
        const err = makeAbortError();
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) =>
            failGenerateTextStep(options, err),
        );
        const apiStream = getState().abortControllers.apiStream;
        const result = await getMergedSummaries({
          summaries: getState().conversation.summaries,
          abortSignal: new AbortController().signal,
        });
        assert.strictEqual(getState().abortControllers.apiStream, apiStream);
        assert.deepStrictEqual(result, [
          { compacted: "summary 1", compactedAt: 1, tokens: 100 },
          { compacted: "summary 2", compactedAt: 2, tokens: 100 },
          { compacted: "summary 3", compactedAt: 3, tokens: 100 },
          { compacted: "summary 4", compactedAt: 4, tokens: 100 },
          { compacted: "summary 5", compactedAt: 5, tokens: 100 },
          { compacted: "summary 6", compactedAt: 6, tokens: 100 },
          { compacted: "summary 7", compactedAt: 7, tokens: 100 },
          { compacted: "summary 8", compactedAt: 8, tokens: 100 },
          { compacted: "summary 9", compactedAt: 9, tokens: 100 },
          { compacted: "summary 10", compactedAt: 10, tokens: 100 },
        ]);
      });
    });
  });
});
