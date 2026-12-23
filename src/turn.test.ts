import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import type { ModelMessage, ToolSet } from "ai";
import { getSystemContent } from "./tokens.ts";
import { cancelApiStreamForSteering } from "./commands.ts";
import { actions, getState } from "./state.ts";
import { defaultConfig } from "./schemas.ts";
import {
  addParentSessionRow,
  getParentMailBodies,
  makeBashWriteCall,
  setupTestContext,
  getCapturedMessages,
  getToolExecutionEndCallback,
  testFs,
  mockExecaCalls,
  mockFailingDatabase,
  mockStdoutWrites,
  BLUE,
  RESET,
  YELLOW,
  GREY,
  BOLD,
  BOLD_RESET,
  makeGenerateTextResult,
  completeGenerateTextStep,
  failGenerateTextStep,
  mockGenerateText,
  makeMcpTool,
  makeFakeRl,
  getPrepareStep,
  makeMockUsage,
  testProcessEnv,
  makeAbortError,
  PURPLE,
  RED,
  mockBackgroundSpawn,
  mockProcessKill,
  makeSubagentLaunchInput,
} from "./test-helpers.ts";
import { aiDeps } from "./deps.ts";
import { sendMail } from "./mail.ts";
import { registerSession } from "./sessions.ts";
import { listNewMail, loadSessionHistory } from "./storage.ts";
import { resolveInterruptWithEditorContent, runTurn } from "./turn.ts";
import { listProcesses } from "./supervisor.ts";
import type { ToolCall } from "./tools.ts";

function getCapturedTool(
  options: Record<string, unknown> | undefined,
  name: string,
): ToolSet[string] {
  assert.ok(options !== undefined, `Expected generateText call for ${name}`);
  const tools = options["tools"] as ToolSet | undefined;
  assert.ok(tools !== undefined, `Expected tools in generateText options`);
  const tool = tools[name];
  assert.ok(
    tool !== undefined,
    `Expected tool ${name} in generateText options`,
  );
  return tool;
}

async function executeTurnTool(
  options: Record<string, unknown>,
  name: string,
  input: Record<string, unknown>,
) {
  const tool = getCapturedTool(options, name);
  const execute = tool.execute as (
    input: Record<string, unknown>,
    callOptions: { abortSignal: AbortSignal },
  ) => Promise<unknown>;
  return execute(input, {
    abortSignal: options["abortSignal"] as AbortSignal,
  });
}

async function expectChildSurvivesAbortedTurn({
  cancelForSteering,
}: {
  cancelForSteering: boolean;
}) {
  const { children } = mockBackgroundSpawn({ pid: 4_242 });
  const signals = mockProcessKill();
  mock.method(
    aiDeps,
    "generateText",
    async (options: Record<string, unknown>) => {
      await executeTurnTool(
        options,
        "launch_subagent",
        makeSubagentLaunchInput("port the parser", "subagent-model"),
      );
      if (cancelForSteering) cancelApiStreamForSteering();
      return failGenerateTextStep(options, makeAbortError());
    },
  );

  await runTurn("hello");

  assert(children[0] !== undefined);
  assert.deepStrictEqual(signals, []);
  assert.deepStrictEqual(
    listProcesses().map(({ isRunning }) => isRunning),
    [true],
  );
}

function getCapturedToolNames(options: Record<string, unknown> | undefined) {
  const tools = options?.["tools"];
  assert.ok(typeof tools === "object" && tools !== null, "Expected tools");
  return Object.keys(tools);
}

function getToolExecutionStartCallback(options: Record<string, unknown>) {
  return options["onToolExecutionStart"] as (arg: {
    toolCall: ToolCall;
  }) => Promise<void>;
}

function mockGenerateTextCapturingPrepareSteps(
  capturedMessages: ModelMessage[][],
) {
  let stepNumber = 0;
  return mock.method(
    aiDeps,
    "generateText",
    async (options: Record<string, unknown>) => {
      const prepareStep = getPrepareStep(options);
      if (prepareStep !== undefined) {
        capturedMessages.push((await prepareStep({ stepNumber })).messages);
        stepNumber = stepNumber + 1;
      }
      return makeGenerateTextResult();
    },
  );
}

describe("turn", () => {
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

  describe("runTurn", () => {
    describe("runs the turn", () => {
      it("registers the api stream abort controller only while the model runs", async () => {
        let apiStreamDuringCall: AbortController | null = null;
        mockGenerateText(async () => {
          apiStreamDuringCall = getState().abortControllers.apiStream;
          return Promise.resolve(makeGenerateTextResult());
        });

        await runTurn("hello");

        assert.notStrictEqual(apiStreamDuringCall, null);
        assert.strictEqual(getState().abortControllers.apiStream, null);
        assert.strictEqual(getState().usage.apiStartTime, 0n);
        assert.strictEqual(getState().usage.apiEndTime, 0n);
      });

      it("records the last user message", async () => {
        await runTurn("hello");

        assert.strictEqual(getState().conversation.lastUserMessage, "hello");
      });

      it("keeps the last user message across a turn with no user input", async () => {
        await runTurn("hello");

        await runTurn(null);

        assert.strictEqual(getState().conversation.lastUserMessage, "hello");
      });
    });

    describe("sends the request", () => {
      it("returns text on success", async () => {
        const text = await runTurn("hello");
        assert.strictEqual(text, "response text");
        assert.deepStrictEqual(getState().conversation.transcript, [
          { timestamp: 0, role: "assistant", message: "response text" },
        ]);
      });

      it("does not compact an oversized active user message in prepareStep", async () => {
        actions.config.setContextWindowPerModel({
          "claude-sonnet-4-20250514": 100_000,
        });
        const userInput = "x".repeat(300_000);
        let preparedMessages: ModelMessage[] | undefined;
        const generateTextCalls: Record<string, unknown>[] = [];
        mock.method(
          aiDeps,
          "generateText",
          async (options: Record<string, unknown>) => {
            generateTextCalls.push(options);
            const prepareStep = getPrepareStep(options);
            if (prepareStep !== undefined) {
              preparedMessages = (await prepareStep({ stepNumber: 0 }))
                .messages;
            }
            return makeGenerateTextResult();
          },
        );

        await runTurn(userInput);

        assert.deepStrictEqual(preparedMessages, [
          { role: "user", content: userInput },
        ]);
        assert.strictEqual(generateTextCalls.length, 1);
      });

      it("includes new user input when deciding whether to compact in the first prepareStep", async () => {
        actions.config.setContextWindowPerModel({
          "claude-sonnet-4-20250514": 100_000,
        });
        actions.conversation.setMessages([
          { role: "user", content: "previous question" },
          { role: "assistant", content: "previous answer" },
        ]);
        actions.usage.setRequestInputTokens(94_950);
        actions.usage.setRequestInputTokensStale(false);
        const userInput = "x".repeat(300);
        let preparedMessages: ModelMessage[] | undefined;
        mock.method(
          aiDeps,
          "generateText",
          async (options: Record<string, unknown>) => {
            const prepareStep = getPrepareStep(options);
            if (prepareStep === undefined) {
              return makeGenerateTextResult({
                text: "previous turn summary",
                usage: makeMockUsage({ outputTokens: 5 }),
              });
            }
            preparedMessages = (await prepareStep({ stepNumber: 0 })).messages;
            return makeGenerateTextResult();
          },
        );

        await runTurn(userInput);

        assert.deepStrictEqual(preparedMessages, [
          { role: "assistant", content: "previous turn summary" },
          { role: "user", content: userInput },
        ]);
      });

      it("keeps current-turn tool messages when the next prepareStep checks compaction", async () => {
        actions.config.setContextWindowPerModel({
          "claude-sonnet-4-20250514": 100_000,
        });
        actions.conversation.setMessages([
          { role: "user", content: "previous question" },
          { role: "assistant", content: "previous answer" },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        let compactionCalls = 0;
        const preparedMessages: ModelMessage[][] = [];
        mock.method(
          aiDeps,
          "generateText",
          async (options: Record<string, unknown>) => {
            const prepareStep = getPrepareStep(options);
            if (prepareStep === undefined) {
              compactionCalls += 1;
              return makeGenerateTextResult({
                text: "previous turn summary",
                usage: makeMockUsage({ outputTokens: 5 }),
              });
            }

            preparedMessages.push(
              (await prepareStep({ stepNumber: 0 })).messages,
            );
            await completeGenerateTextStep(
              options,
              makeGenerateTextResult({
                text: "",
                usage: makeMockUsage({ inputTokens: 96_000, outputTokens: 5 }),
                responseMessages: [
                  { role: "assistant", content: "tool call" },
                  { role: "tool", content: "tool result" },
                ],
              }),
            );
            preparedMessages.push(
              (await prepareStep({ stepNumber: 1 })).messages,
            );
            return makeGenerateTextResult();
          },
        );

        await runTurn("current question");

        assert.strictEqual(compactionCalls, 1);
        assert.deepStrictEqual(preparedMessages, [
          [
            { role: "assistant", content: "previous turn summary" },
            { role: "user", content: "current question" },
          ],
          [
            { role: "assistant", content: "previous turn summary" },
            { role: "user", content: "current question" },
            { role: "assistant", content: "tool call" },
            { role: "tool", content: "tool result" },
          ],
        ]);
      });

      it("prepares compacted messages before each model step", async () => {
        actions.config.setContextWindowPerModel({
          "claude-sonnet-4-20250514": 100_000,
        });
        actions.conversation.setMessages([
          { role: "user", content: "previous question" },
          { role: "assistant", content: "previous answer" },
        ]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        let preparedMessages: ModelMessage[] | undefined;
        mock.method(
          aiDeps,
          "generateText",
          async (options: Record<string, unknown>) => {
            const prepareStep = getPrepareStep(options);
            if (prepareStep !== undefined) {
              preparedMessages = (await prepareStep({ stepNumber: 0 }))
                .messages;
              return makeGenerateTextResult();
            }
            return makeGenerateTextResult({
              text: "previous turn summary",
              usage: makeMockUsage({ outputTokens: 5 }),
            });
          },
        );

        await runTurn("current question");

        assert.deepStrictEqual(preparedMessages, [
          { role: "assistant", content: "previous turn summary" },
          { role: "user", content: "current question" },
        ]);
      });

      it("passes harness and MCP tools to generateText", async () => {
        const mcpTool = makeMcpTool();
        actions.mcp.setClientsAndToolSets({}, { first: { mcp_tool: mcpTool } });
        let capturedOptions: Record<string, unknown> | undefined;
        mockGenerateText(async (options: Record<string, unknown>) => {
          capturedOptions = options;
          return Promise.resolve(makeGenerateTextResult());
        });

        await runTurn("hello");

        assert.strictEqual(
          getCapturedTool(capturedOptions, "mcp_tool"),
          mcpTool,
        );
        assert.deepStrictEqual(getCapturedToolNames(capturedOptions), [
          "web_fetch_html",
          "web_fetch_json",
          "load_skill",
          "bash",
          "read_image",
          "mcp_list_resources",
          "mcp_read_resource",
          "send_mail",
          "list_sessions",
          "run_in_background",
          "read_process_output",
          "stop_process",
          "list_processes",
          "list_subagents",
          "launch_subagent",
          "mcp_tool",
        ]);
      });

      it("passes the timeouts and stop condition to generateText", async () => {
        let capturedOptions: Record<string, unknown> | undefined;
        mockGenerateText(async (options: Record<string, unknown>) => {
          capturedOptions = options;
          return Promise.resolve(makeGenerateTextResult());
        });

        await runTurn("hello");

        assert.deepStrictEqual(capturedOptions?.["timeout"], {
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
        assert.strictEqual(typeof capturedOptions["stopWhen"], "function");
      });

      it("passes the configured reasoning to generateText", async () => {
        const captured: Record<string, unknown>[] = [];
        mockGenerateText(async (options: Record<string, unknown>) => {
          captured.push(options);
          return Promise.resolve(makeGenerateTextResult());
        });

        await runTurn("hello");
        assert.strictEqual(captured[0]?.["reasoning"], "provider-default");

        actions.config.setReasoning("high");
        await runTurn("hello");
        assert.strictEqual(captured[1]?.["reasoning"], "high");
      });

      it("passes anthropic cache control when the gateway is not opencode", async () => {
        let capturedOptions: Record<string, unknown> | undefined;
        mockGenerateText(async (options: Record<string, unknown>) => {
          capturedOptions = options;
          return Promise.resolve(makeGenerateTextResult());
        });

        await runTurn("hello");

        assert.deepStrictEqual(capturedOptions?.["providerOptions"], {
          anthropic: { cacheControl: { type: "ephemeral" } },
        });
      });

      it("passes opencode provider options to generateText", async () => {
        let capturedOptions: Record<string, unknown> | undefined;
        mockGenerateText(async (options: Record<string, unknown>) => {
          capturedOptions = options;
          return Promise.resolve(makeGenerateTextResult());
        });
        actions.config.setGateway("opencode");

        await runTurn("hello");

        assert.deepStrictEqual(capturedOptions?.["providerOptions"], {
          openai: { store: false },
          anthropic: { cacheControl: { type: "ephemeral" } },
        });
      });

      it("passes system content to generateText", async () => {
        const systemContent = getSystemContent();
        let capturedInstructions: string | undefined;
        mock.method(aiDeps, "generateText", (opts: Record<string, unknown>) => {
          capturedInstructions = opts["instructions"] as string;
          return makeGenerateTextResult();
        });

        await runTurn("hello");

        assert.strictEqual(capturedInstructions, systemContent);
      });

      it("includes previous messages in request", async () => {
        actions.conversation.setMessages([
          {
            role: "user",
            content: "previous",
          },
          {
            role: "assistant",
            content: "response",
          },
        ]);
        let capturedOpts: Record<string, unknown> | undefined;
        mock.method(aiDeps, "generateText", (opts: Record<string, unknown>) => {
          capturedOpts = opts;
          return makeGenerateTextResult();
        });

        await runTurn("hello");

        assert.deepStrictEqual(getCapturedMessages(capturedOpts), [
          { role: "user", content: "previous" },
          { role: "assistant", content: "response" },
          { role: "user", content: "hello" },
        ]);
      });
    });

    describe("tracks token usage", () => {
      it("marks request input tokens stale on non-abort error", async () => {
        actions.usage.setRequestInputTokens(50);
        actions.usage.setRequestInputTokensStale(false);
        mock.method(aiDeps, "generateText", () =>
          Promise.reject(new Error("network error")),
        );
        const text = await runTurn("hello");
        assert.strictEqual(text, null);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 50,
          stale: true,
          charLength: 0,
        });
      });

      it("leaves the stored token value untouched when marking stale on abort", async () => {
        actions.usage.setRequestInputTokens(50);
        actions.usage.setRequestInputTokensStale(false);
        const err = makeAbortError();
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) =>
            failGenerateTextStep(options, err),
        );
        const text = await runTurn("hello");
        assert.strictEqual(text, null);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 50,
          stale: true,
          charLength: 0,
        });
      });

      it("appends usage and messages on success", async () => {
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) =>
            completeGenerateTextStep(
              options,
              makeGenerateTextResult({
                usage: makeMockUsage({
                  inputTokens: 42,
                  outputTokens: 7,
                  cacheReadTokens: 3,
                  cacheWriteTokens: 1,
                }),
                responseMessages: [
                  { role: "assistant", content: "tool call" },
                  { role: "tool", content: "tool result" },
                ],
              }),
            ),
        );
        await runTurn("hello");
        assert.deepStrictEqual(getState().usage.modelUsageForSession, {
          "claude-sonnet-4-20250514": [
            {
              inputTokens: 42,
              outputTokens: 7,
              cacheReadTokens: 3,
              cacheWriteTokens: 1,
              date: 0,
            },
          ],
        });
        assert.deepStrictEqual(getState().usage.modelUsageForSpendWindow, {});
        assert.deepStrictEqual(getState().conversation.summaries, []);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "user", content: "hello" },
          { role: "assistant", content: "tool call" },
          { role: "tool", content: "tool result" },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 49,
          stale: false,
          charLength: 21161,
        });
      });

      it("persists tool-only steps without adding empty transcript entries", async () => {
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) =>
            completeGenerateTextStep(
              options,
              makeGenerateTextResult({
                text: "",
                usage: makeMockUsage({ inputTokens: 12, outputTokens: 2 }),
                responseMessages: [
                  { role: "assistant", content: "tool call" },
                  { role: "tool", content: "tool result" },
                ],
              }),
            ),
        );

        const text = await runTurn("hello");

        assert.strictEqual(text, "");
        assert.deepStrictEqual(getState().conversation.transcript, []);
        assert.deepStrictEqual(
          loadSessionHistory(getState().session.sessionId),
          {
            messages: [
              { role: "user", content: "hello" },
              { role: "assistant", content: "tool call" },
              { role: "tool", content: "tool result" },
            ],
            summaries: [],
            transcript: [],
          },
        );
      });

      it("sets tokens to input plus output tokens on each call", async () => {
        await runTurn("first");
        assert.strictEqual(getState().usage.requestInputTokens.value, 15);

        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) =>
            completeGenerateTextStep(
              options,
              makeGenerateTextResult({
                usage: makeMockUsage({ inputTokens: 14, outputTokens: 3 }),
                responseMessages: [{ role: "assistant", content: "answer" }],
              }),
            ),
        );
        await runTurn("second");
        assert.deepStrictEqual(getState().conversation.summaries, []);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "user", content: "first" },
          { role: "user", content: "second" },
          { role: "assistant", content: "answer" },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 17,
          stale: false,
          charLength: 21153,
        });
      });

      it("re-baselines tokens from usage when stale after model switch", async () => {
        actions.conversation.setMessages([
          {
            role: "user",
            content: "existing",
          },
        ]);
        actions.usage.setRequestInputTokens(100);
        actions.usage.setRequestInputTokensStale(true);
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) =>
            completeGenerateTextStep(
              options,
              makeGenerateTextResult({
                usage: makeMockUsage({ inputTokens: 50, outputTokens: 5 }),
                responseMessages: [{ role: "assistant", content: "answer" }],
              }),
            ),
        );
        await runTurn("hello");
        assert.deepStrictEqual(getState().conversation.summaries, []);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "user", content: "existing" },
          { role: "user", content: "hello" },
          { role: "assistant", content: "answer" },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 55,
          stale: false,
          charLength: 21155,
        });
      });

      it("uses final step usage for request input tokens when it differs from top-level usage", async () => {
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) =>
            completeGenerateTextStep(
              options,
              makeGenerateTextResult({
                usage: makeMockUsage({ inputTokens: 100, outputTokens: 10 }),
                finalStepUsage: makeMockUsage({
                  inputTokens: 14,
                  outputTokens: 3,
                }),
                responseMessages: [{ role: "assistant", content: "answer" }],
              }),
            ),
        );
        await runTurn("hello");
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 17,
          stale: false,
          charLength: 21118,
        });
      });

      it("approximates missing final step output tokens from the text", async () => {
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) =>
            completeGenerateTextStep(
              options,
              makeGenerateTextResult({
                finalStepUsage: makeMockUsage({
                  inputTokens: 50,
                  outputTokens: undefined,
                }),
                responseMessages: [{ role: "assistant", content: "answer" }],
              }),
            ),
        );
        await runTurn("hello");
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 54,
          stale: false,
          charLength: 21118,
        });
      });
    });

    describe("handles temp files and diffs", () => {
      it("resets the tool edit diffs at the start of the turn", async () => {
        actions.conversation.appendToolEditDiff({
          fileName: "/old.ts",
          diffStdout: "old diff",
        });
        mockGenerateText(() => Promise.resolve(makeGenerateTextResult()));
        await runTurn("hello");
        assert.deepStrictEqual(getState().conversation.toolEditDiffs, []);
      });

      it("creates temp file on tool call start for writing bash tools", async () => {
        testFs._files.set("/test/file.txt", "original content");
        mock.method(
          aiDeps,
          "generateText",
          async (opts: Record<string, unknown>) => {
            const onStart = getToolExecutionStartCallback(opts);
            await onStart({
              toolCall: makeBashWriteCall(["/test/file.txt"]),
            });
            return makeGenerateTextResult();
          },
        );
        await runTurn("edit file");
        assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.txt"), true);
      });

      it("does not create temp file for read-only bash tools", async () => {
        mock.method(
          aiDeps,
          "generateText",
          async (opts: Record<string, unknown>) => {
            const onStart = getToolExecutionStartCallback(opts);
            await onStart({
              toolCall: {
                toolName: "bash",
                toolCallId: "call-3",
                input: {
                  fileSystemAccessType: "read",
                  command: "ls",
                },
              },
            });
            return makeGenerateTextResult();
          },
        );
        await runTurn("run command");
        assert.strictEqual(
          testFs._files.has("/tmp/lasso-test-uuid.txt"),
          false,
        );
      });

      it("prints diff and cleans up on tool call finish success", async () => {
        const getWrites = mockStdoutWrites();
        testFs._files.set("/test/file.txt", "modified content");
        mock.method(
          aiDeps,
          "generateText",
          async (opts: Record<string, unknown>) => {
            const onStart = getToolExecutionStartCallback(opts);
            const onFinish = getToolExecutionEndCallback(opts);
            await onStart({
              toolCall: makeBashWriteCall(["/test/file.txt"]),
            });
            await onFinish({
              toolCall: makeBashWriteCall(["/test/file.txt"]),
              toolOutput: { type: "tool-result" },
            });
            return makeGenerateTextResult();
          },
        );
        mockExecaCalls([{ stdout: "delta 0.18.2" }, { stdout: "+added line" }]);
        await runTurn("edit file");
        assert.deepStrictEqual(getWrites(), [
          `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}write${RESET}\n`,
          "\n",
          `${GREY}━━ ${BOLD}File change: /test/file.txt${BOLD_RESET} ━━${RESET}\n`,
          `+added line\n\n`,
        ]);
        assert.strictEqual(
          testFs._files.has("/tmp/lasso-test-uuid.txt"),
          false,
        );
      });

      it("cleans up without printing diff on tool call finish failure", async () => {
        testFs._files.set("/test/file.txt", "content");
        mock.method(
          aiDeps,
          "generateText",
          async (opts: Record<string, unknown>) => {
            const onStart = getToolExecutionStartCallback(opts);
            const onFinish = getToolExecutionEndCallback(opts);
            await onStart({
              toolCall: makeBashWriteCall(["/test/file.txt"]),
            });
            await onFinish({
              toolCall: makeBashWriteCall(["/test/file.txt"]),
              toolOutput: { type: "tool-error" },
            });
            return makeGenerateTextResult();
          },
        );
        await runTurn("edit file");
        assert.strictEqual(
          testFs._files.has("/tmp/lasso-test-uuid.txt"),
          false,
        );
      });
    });

    describe("aborted calls", () => {
      it("resolves queued editor input when compaction aborts", async () => {
        actions.terminal.setRl(makeFakeRl());
        actions.terminal.setEditorInputValue("queued input");
        actions.config.setContextWindowPerModel({
          "claude-sonnet-4-20250514": 100_000,
        });
        actions.conversation.setMessages([{ role: "user", content: "prior" }]);
        actions.usage.setRequestInputTokens(96_000);
        actions.usage.setRequestInputTokensStale(false);
        const err = makeAbortError();
        mock.method(
          aiDeps,
          "generateText",
          async (options: Record<string, unknown>) => {
            if (options["instructions"] !== undefined) {
              const prepareStep = getPrepareStep(options);
              await prepareStep?.({ stepNumber: 0 });
            } else {
              getState().abortControllers.apiStream?.abort();
            }
            return failGenerateTextStep(options, err);
          },
        );
        const getWrites = mockStdoutWrites();
        const text = await runTurn("hello");
        assert.strictEqual(text, null);
        assert.strictEqual(
          getState().terminal.editorInputValue,
          "queued input",
        );
        assert.deepStrictEqual(getWrites(), [
          `${BLUE}Compacting…${RESET}\n`,
          `${YELLOW}▲ You have queued messages!${RESET}\n`,
        ]);
      });

      it("returns null on abort error", async () => {
        const err = makeAbortError();
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) =>
            failGenerateTextStep(options, err),
        );
        const text = await runTurn("hello");
        assert.strictEqual(text, null);
        assert.deepStrictEqual(getState().conversation.summaries, []);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "user", content: "hello" },
          {
            role: "assistant",
            content: "[Interrupted before a response was generated]",
          },
        ]);
        assert.deepStrictEqual(getState().conversation.transcript, [
          {
            timestamp: 0,
            role: "assistant",
            message: "[Interrupted before a response was generated]",
          },
        ]);
        assert.deepStrictEqual(getState().usage.requestInputTokens, {
          value: 0,
          stale: true,
          charLength: 0,
        });
      });

      it("leaves a launched child running when the turn is interrupted", async () => {
        await expectChildSurvivesAbortedTurn({ cancelForSteering: false });
      });

      it("leaves a launched child running when steering cancels the stream", async () => {
        await expectChildSurvivesAbortedTurn({ cancelForSteering: true });
      });

      it("reports steering when the stream is aborted by /steer", async () => {
        const err = makeAbortError();
        mock.method(
          aiDeps,
          "generateText",
          (options: Record<string, unknown>) => {
            cancelApiStreamForSteering();
            return failGenerateTextStep(options, err);
          },
        );
        const getWrites = mockStdoutWrites();

        const text = await runTurn("hello");

        assert.strictEqual(text, null);
        assert.deepStrictEqual(getWrites(), [`${PURPLE}⚗ Steering…${RESET}\n`]);
      });

      it("preserves completed step messages when interrupted", async () => {
        const err = makeAbortError();
        mock.method(
          aiDeps,
          "generateText",
          async (options: Record<string, unknown>) => {
            await completeGenerateTextStep(
              options,
              makeGenerateTextResult({
                text: "completed step 1",
                responseMessages: [
                  { role: "assistant", content: "completed step 1" },
                ],
              }),
            );
            await completeGenerateTextStep(
              options,
              makeGenerateTextResult({
                text: "completed step 2",
                responseMessages: [
                  { role: "assistant", content: "completed step 2" },
                ],
              }),
            );
            return failGenerateTextStep(options, err);
          },
        );

        const text = await runTurn("hello");

        assert.strictEqual(text, null);
        assert.deepStrictEqual(getState().conversation.messages, [
          { role: "user", content: "hello" },
          { role: "assistant", content: "completed step 1" },
          { role: "assistant", content: "completed step 2" },
          {
            role: "assistant",
            content: "[Interrupted before a response was generated]",
          },
        ]);
        assert.deepStrictEqual(getState().conversation.transcript, [
          { timestamp: 0, role: "assistant", message: "completed step 1" },
          { timestamp: 0, role: "assistant", message: "completed step 2" },
          {
            timestamp: 0,
            role: "assistant",
            message: "[Interrupted before a response was generated]",
          },
        ]);
      });
    });

    describe("reports to the parent", () => {
      beforeEach(() => {
        registerSession("test-uuid");
        addParentSessionRow();
        testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
        mock.method(Date, "now", () => 1_000);
      });

      it("reports the files a step changed, once per step", async () => {
        mockExecaCalls([{ stdout: "delta 0.18.2" }, { stdout: "" }]);
        mock.method(
          aiDeps,
          "generateText",
          async (options: Record<string, unknown>) => {
            const onChange = getToolExecutionEndCallback(options);
            await onChange({
              toolCall: makeBashWriteCall([
                "/test/a.txt",
                "/test/b.txt",
                "/test/c.txt",
                "/test/d.txt",
              ]),
              toolOutput: { type: "tool-result" },
            });
            await onChange({
              toolCall: makeBashWriteCall(["/test/d.txt"]),
              toolOutput: { type: "tool-result" },
            });
            return completeGenerateTextStep(
              options,
              makeGenerateTextResult({ text: "response text" }),
            );
          },
        );

        await runTurn("edit files");

        assert.deepStrictEqual(getParentMailBodies("parent-session"), [
          "Changed /test/a.txt, /test/b.txt, /test/c.txt, /test/d.txt.",
          "Finished: response text",
        ]);
      });

      it("reports the files of a failed tool call", async () => {
        mock.method(
          aiDeps,
          "generateText",
          async (options: Record<string, unknown>) => {
            const onChange = getToolExecutionEndCallback(options);
            await onChange({
              toolCall: makeBashWriteCall(["/test/a.txt"]),
              toolOutput: { type: "tool-error" },
            });
            return completeGenerateTextStep(options, makeGenerateTextResult());
          },
        );

        await runTurn("edit file");

        assert.deepStrictEqual(getParentMailBodies("parent-session"), [
          "Changed /test/a.txt.",
          "Finished: response text",
        ]);
      });

      it("reports nothing for a step that changed no files", async () => {
        mock.method(
          aiDeps,
          "generateText",
          async (options: Record<string, unknown>) => {
            const onChange = getToolExecutionEndCallback(options);
            await onChange({
              toolCall: {
                toolName: "bash",
                toolCallId: "call-1",
                input: {
                  fileSystemAccessType: "read",
                  command: "ls",
                },
              },
              toolOutput: { type: "tool-result" },
            });
            return completeGenerateTextStep(options, makeGenerateTextResult());
          },
        );

        await runTurn("list files");

        assert.deepStrictEqual(getParentMailBodies("parent-session"), [
          "Finished: response text",
        ]);
      });

      it("reports a failed turn", async () => {
        mock.method(aiDeps, "generateText", () =>
          Promise.reject(new Error("api down")),
        );

        await runTurn("hello");

        assert.deepStrictEqual(getParentMailBodies("parent-session"), [
          "Failed: api down",
        ]);
      });

      it("keeps the turn when the report cannot be written", async () => {
        mockFailingDatabase();
        mock.method(
          aiDeps,
          "generateText",
          async (options: Record<string, unknown>) => {
            await getToolExecutionEndCallback(options)({
              toolCall: makeBashWriteCall(["/test/a.txt"]),
              toolOutput: { type: "tool-result" },
            });
            return completeGenerateTextStep(
              options,
              makeGenerateTextResult({ text: "response text" }),
            );
          },
        );

        assert.strictEqual(await runTurn("hello"), "response text");
        assert.deepStrictEqual(listNewMail("parent-session"), null);
      });

      it("reports an empty answer without a trailing colon", async () => {
        mock.method(aiDeps, "generateText", () =>
          Promise.resolve(makeGenerateTextResult({ text: "" })),
        );

        await runTurn("hello");

        assert.deepStrictEqual(getParentMailBodies("parent-session"), [
          "Finished.",
        ]);
      });

      it("reports no changes from a read-only session", async () => {
        actions.terminal.setIsReadOnly(true);
        mock.method(
          aiDeps,
          "generateText",
          async (options: Record<string, unknown>) => {
            await getToolExecutionEndCallback(options)({
              toolCall: makeBashWriteCall(["/test/a.txt"]),
              toolOutput: { type: "tool-result" },
            });
            return completeGenerateTextStep(
              options,
              makeGenerateTextResult({ text: "response text" }),
            );
          },
        );

        await runTurn("try to edit");

        assert.deepStrictEqual(getParentMailBodies("parent-session"), [
          "Finished: response text",
        ]);
      });
    });

    describe("delivers mail", () => {
      beforeEach(() => {
        registerSession("test-uuid");
      });

      it("leaves the last user message alone when it stages a mail letter", async () => {
        await runTurn("hello");
        mock.method(Date, "now", () => 1_000);
        sendMail({
          senderSessionId: "other-session",
          recipients: ["test-uuid"],
          body: "how goes it",
        });
        const preparedMessages: ModelMessage[][] = [];
        mockGenerateTextCapturingPrepareSteps(preparedMessages);

        await runTurn(null);

        assert.deepStrictEqual(preparedMessages, [
          [
            { role: "user", content: "hello" },
            {
              role: "user",
              content:
                "other-session at 1970-01-01T00:00:01.000Z:\nhow goes it",
            },
          ],
        ]);
        assert.strictEqual(getState().conversation.lastUserMessage, "hello");
      });

      it("sends no user message for a wake turn", async () => {
        const preparedMessages: ModelMessage[][] = [];
        mockGenerateTextCapturingPrepareSteps(preparedMessages);

        await runTurn(null);

        assert.deepStrictEqual(preparedMessages, [[]]);
        assert.deepStrictEqual(getState().conversation.messages, []);
      });

      it("delivers mail that arrives mid-turn at the next step boundary", async () => {
        mock.method(Date, "now", () => 1_000);
        sendMail({
          senderSessionId: "other-session",
          recipients: ["test-uuid"],
          body: "how goes it",
        });
        const preparedMessages: ModelMessage[][] = [];
        mock.method(
          aiDeps,
          "generateText",
          async (options: Record<string, unknown>) => {
            const prepareStep = getPrepareStep(options);
            if (prepareStep === undefined) return makeGenerateTextResult();

            preparedMessages.push(
              (await prepareStep({ stepNumber: 0 })).messages,
            );
            await completeGenerateTextStep(
              options,
              makeGenerateTextResult({
                text: "",
                responseMessages: [{ role: "assistant", content: "tool call" }],
              }),
            );
            sendMail({
              senderSessionId: "third-session",
              recipients: ["test-uuid"],
              body: "a later note",
            });
            preparedMessages.push(
              (await prepareStep({ stepNumber: 1 })).messages,
            );
            return makeGenerateTextResult();
          },
        );

        await runTurn("hello");

        assert.deepStrictEqual(preparedMessages, [
          [
            { role: "user", content: "hello" },
            {
              role: "user",
              content:
                "other-session at 1970-01-01T00:00:01.000Z:\nhow goes it",
            },
          ],
          [
            { role: "user", content: "hello" },
            {
              role: "user",
              content:
                "other-session at 1970-01-01T00:00:01.000Z:\nhow goes it",
            },
            { role: "assistant", content: "tool call" },
            {
              role: "user",
              content:
                "third-session at 1970-01-01T00:00:01.000Z:\na later note",
            },
          ],
        ]);
      });

      it("appends one user message for a mid-turn batch from different senders", async () => {
        mock.method(Date, "now", () => 1_000);
        sendMail({
          senderSessionId: "other-session",
          recipients: ["test-uuid"],
          body: "first",
        });
        sendMail({
          senderSessionId: "third-session",
          recipients: ["test-uuid"],
          body: "second",
        });
        const preparedMessages: ModelMessage[][] = [];
        mockGenerateTextCapturingPrepareSteps(preparedMessages);

        await runTurn("hello");

        assert.deepStrictEqual(preparedMessages, [
          [
            { role: "user", content: "hello" },
            {
              role: "user",
              content: `other-session at 1970-01-01T00:00:01.000Z:
first

third-session at 1970-01-01T00:00:01.000Z:
second`,
            },
          ],
        ]);
        assert.deepStrictEqual(listNewMail("test-uuid"), []);
      });

      it("does not deliver a failed turn's batch again", async () => {
        mock.method(Date, "now", () => 1_000);
        sendMail({
          senderSessionId: "other-session",
          recipients: ["test-uuid"],
          body: "first",
        });
        mock.method(
          aiDeps,
          "generateText",
          async (options: Record<string, unknown>) => {
            const prepareStep = getPrepareStep(options);
            if (prepareStep !== undefined) {
              await prepareStep({ stepNumber: 0 });
            }
            return failGenerateTextStep(options, new Error("api down"));
          },
        );

        assert.strictEqual(await runTurn(null), null);

        const preparedMessages: ModelMessage[][] = [];
        mockGenerateTextCapturingPrepareSteps(preparedMessages);

        await runTurn("again");

        assert.deepStrictEqual(preparedMessages, [
          [
            {
              role: "user",
              content: "other-session at 1970-01-01T00:00:01.000Z:\nfirst",
            },
            { role: "user", content: "again" },
          ],
        ]);
      });
    });
  });
});

async function resolveInterruptWithAnswer(answer: string) {
  actions.terminal.setEditorInputValue("queued input");
  actions.terminal.setRl(
    makeFakeRl({ question: () => Promise.resolve(answer) }),
  );
  await resolveInterruptWithEditorContent();
}

describe("resolveInterruptWithEditorContent", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  let getWrites: () => string[];

  beforeEach(() => {
    setupTestContext();
    getWrites = mockStdoutWrites();
  });

  it("waits for enter and clears the interrupt controller", async () => {
    const prompts: string[] = [];
    let questionOptions: { signal: AbortSignal } | undefined;
    actions.config.setKeymaps({
      ...defaultConfig.keymaps,
      edit: { name: "e", ctrl: true },
    });
    actions.terminal.setRl(
      makeFakeRl({
        question: (prompt: string, options: { signal: AbortSignal }) => {
          prompts.push(prompt);
          questionOptions = options;
          return Promise.resolve("");
        },
      }),
    );

    await resolveInterruptWithEditorContent();

    assert(questionOptions !== undefined);
    assert.equal(questionOptions.signal.aborted, false);
    assert.equal(getState().abortControllers.interruptWithEditorContent, null);
    assert.deepStrictEqual(getWrites(), [
      `${YELLOW}▲ You have queued messages!${RESET}\n`,
    ]);
    assert.deepStrictEqual(prompts, [
      'Edit ({"name":"e","ctrl":true}), c(lear), or <CR> to continue: ',
    ]);
  });

  it("clears queued editor input when c is entered", async () => {
    await resolveInterruptWithAnswer("c");
    assert.strictEqual(getState().terminal.editorInputValue, null);
  });

  it("clears queued editor input when clear is entered", async () => {
    await resolveInterruptWithAnswer("clear");
    assert.strictEqual(getState().terminal.editorInputValue, null);
  });

  it("keeps queued editor input when the answer is not c or clear", async () => {
    await resolveInterruptWithAnswer("e");
    assert.strictEqual(getState().terminal.editorInputValue, "queued input");
  });

  it("returns normally when interrupted", async () => {
    actions.terminal.setRl(
      makeFakeRl({
        question: () => {
          const error = makeAbortError("interrupted");
          return Promise.reject(error);
        },
      }),
    );

    await resolveInterruptWithEditorContent();

    assert.equal(getState().abortControllers.interruptWithEditorContent, null);
  });

  it("prints the error when the question fails for a reason other than abort", async () => {
    actions.terminal.setRl(
      makeFakeRl({
        question: () => Promise.reject(new Error("boom")),
      }),
    );

    await resolveInterruptWithEditorContent();

    assert.equal(getState().abortControllers.interruptWithEditorContent, null);
    assert.deepStrictEqual(getWrites(), [
      `${YELLOW}▲ You have queued messages!${RESET}\n`,
      `${RED}‼ boom${RESET}\n`,
    ]);
  });
});
