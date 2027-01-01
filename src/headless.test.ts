import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { applyCliOptions, readStdin, runHeadlessAndExit } from "./headless.ts";
import type { CliOptions } from "./cli.ts";
import { getState } from "./state.ts";
import { listSessions } from "./sessions.ts";
import { getGlobalConfigPath } from "./paths.ts";
import { aiDeps, processDeps } from "./deps.ts";
import { sendMail } from "./mail.ts";
import { listNewMail } from "./storage.ts";
import {
  addParentSessionRow,
  completeGenerateTextStep,
  failGenerateTextStep,
  getPrepareStep,
  getToolExecutionEndCallback,
  makeGenerateTextResult,
  mockGenerateTextResults,
  mockProcessExit,
  mockSetInterval,
  mockSetTimeout,
  mockStderrWrites,
  mockStdoutWrites,
  mockTmuxCalls,
  RED,
  RESET,
  getParentMailBodies,
  makeBashWriteCall,
  mockGenerateText,
  setupTestContext,
  testConfig,
  testFs,
  testProcessArgv,
  testProcessEnv,
  waitUntil,
} from "./test-helpers.ts";

function expectSigtermExit() {
  assert.throws(() => {
    process.emit("SIGTERM");
  }, /process.exit called/);
}

function makeCliOptions(overrides: Partial<CliOptions> = {}) {
  return {
    mode: "oneshot" as const,
    readOnly: false,
    cliConfig: {},
    ...overrides,
  };
}

function mockHeadlessTask() {
  testFs._files.set(
    getGlobalConfigPath(),
    JSON.stringify({ ...testConfig, sdkProvider: "anthropic" }),
  );
  mock.method(processDeps.stdin, "readAll", () => Promise.resolve("do it"));
  mock.method(aiDeps, "generateText", () =>
    Promise.resolve(makeGenerateTextResult({ text: "the answer" })),
  );
}

function setupReportingChildRun() {
  testFs._files.set(
    getGlobalConfigPath(),
    JSON.stringify({ ...testConfig, sdkProvider: "anthropic" }),
  );
  mockStdoutWrites();
  mockProcessExit();
  testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
  addParentSessionRow();
  mock.method(processDeps.stdin, "readAll", () => Promise.resolve("do it"));
}

describe("applyCliOptions", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("marks the session headless in oneshot mode", () => {
    applyCliOptions(makeCliOptions());

    assert.strictEqual(getState().terminal.isHeadless, true);
  });

  it("marks the session read-only when asked", () => {
    applyCliOptions(makeCliOptions({ readOnly: true }));

    assert.strictEqual(getState().terminal.isReadOnly, true);
  });

  it("marks a listening session silent", () => {
    applyCliOptions(makeCliOptions({ mode: "listen" }));

    assert.strictEqual(getState().terminal.isSilent, true);
  });
});

describe("readStdin", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("returns everything written to stdin", async () => {
    mock.method(processDeps.stdin, "readAll", () => Promise.resolve("do it"));

    assert.strictEqual(await readStdin(), "do it");
  });
});

describe("runHeadlessAndExit", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("runs with the model argv supplies", async () => {
    const exitMock = mockProcessExit();
    mockHeadlessTask();
    testProcessArgv._set(["--model", "flag-model"]);

    await assert.rejects(
      runHeadlessAndExit(makeCliOptions()),
      /process.exit called/,
    );

    assert.deepStrictEqual(exitMock.mock.calls[0]?.arguments, [0]);
    assert.strictEqual(getState().config.model, "flag-model");
  });

  it("writes the answer to stdout and exits zero", async () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    const exitMock = mockProcessExit();
    mockHeadlessTask();

    await assert.rejects(
      runHeadlessAndExit(makeCliOptions()),
      /process.exit called/,
    );

    assert.deepStrictEqual(getWrites(), ["the answer"]);
    assert.deepStrictEqual(getStderrWrites(), []);
    assert.deepStrictEqual(exitMock.mock.calls[0]?.arguments, [0]);
    assert.strictEqual(getState().config.model, "claude-sonnet-4-6");
  });

  it("runs no tmux command even with an editor pane height set", async () => {
    mockProcessExit();
    mockHeadlessTask();
    testFs._files.set(
      getGlobalConfigPath(),
      JSON.stringify({
        ...testConfig,
        sdkProvider: "anthropic",
        editorPaneHeight: 10,
      }),
    );
    testProcessEnv._set("TMUX", "/tmp/tmux-1000/default,4242,0");
    testProcessEnv._set("TMUX_PANE", "%3");
    const calls = mockTmuxCalls([]);

    await assert.rejects(
      runHeadlessAndExit(makeCliOptions()),
      /process.exit called/,
    );

    assert.deepStrictEqual(calls, []);
  });

  it("reports only its finish when a step changed files", async () => {
    setupReportingChildRun();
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
          makeGenerateTextResult({ text: "the answer" }),
        );
      },
    );

    await assert.rejects(
      runHeadlessAndExit(makeCliOptions()),
      /process.exit called/,
    );

    assert.deepStrictEqual(getParentMailBodies("parent-session"), [
      "Finished: the answer",
    ]);
  });

  it("sends no mail until a silent child's turn ends, then its finish", async () => {
    setupReportingChildRun();
    mockGenerateText(async (options: Record<string, unknown>) => {
      const result = await completeGenerateTextStep(
        options,
        makeGenerateTextResult({ text: "the answer" }),
      );
      assert.deepStrictEqual(getParentMailBodies("parent-session"), []);
      return result;
    });

    await assert.rejects(
      runHeadlessAndExit(makeCliOptions()),
      /process.exit called/,
    );

    assert.deepStrictEqual(getParentMailBodies("parent-session"), [
      "Finished: the answer",
    ]);
  });

  it("registers the headless session under its parent, then ends it", async () => {
    mockProcessExit();
    mockHeadlessTask();
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
    let sessionsWhileRunning: ReturnType<typeof listSessions> = [];
    mockGenerateText(async (options: Record<string, unknown>) => {
      sessionsWhileRunning = listSessions();
      return await completeGenerateTextStep(
        options,
        makeGenerateTextResult({ text: "the answer" }),
      );
    });

    await assert.rejects(
      runHeadlessAndExit(makeCliOptions()),
      /process.exit called/,
    );

    assert.deepStrictEqual(sessionsWhileRunning, [
      {
        sessionId: "test-uuid",
        cwd: "/test-cwd",
        parentSessionId: "parent-session",
        lastAliveAt: 0,
        isAlive: true,
        isSelf: true,
        prompt: null,
        isReadOnly: false,
        unreadMailCount: 0,
      },
    ]);
    assert.deepStrictEqual(listSessions(), []);
  });

  it("sends the stdin task as the first user message, not in the subagent prompt", async () => {
    mockProcessExit();
    mockHeadlessTask();
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
    let capturedMessages: unknown;
    let capturedInstructions = "";
    mockGenerateText((options: Record<string, unknown>) => {
      capturedMessages = options["messages"];
      capturedInstructions = options["instructions"] as string;
      return Promise.resolve(makeGenerateTextResult({ text: "the answer" }));
    });

    await assert.rejects(
      runHeadlessAndExit(makeCliOptions()),
      /process.exit called/,
    );

    assert.deepStrictEqual(capturedMessages, [
      { role: "user", content: "do it" },
    ]);
    assert.doesNotMatch(capturedInstructions, /do it/);
    assert.match(
      capturedInstructions,
      /^- You are a subagent with read-write access\.$/m,
    );
  });
});

describe("runHeadlessAndExit in listen mode", () => {
  beforeEach(() => {
    setupTestContext();
    testFs._files.set(
      getGlobalConfigPath(),
      JSON.stringify({ ...testConfig, sdkProvider: "anthropic" }),
    );
    mock.method(processDeps.stdin, "readAll", () => Promise.resolve("do it"));
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("runs one turn per mail batch, writing nothing to stdout", async () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();
    const generateText = mockGenerateTextResults([
      { text: "the answer" },
      { text: "the reply" },
    ]);
    const callbacks = mockSetInterval();
    sendMail({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "how goes it",
    });

    runHeadlessAndExit(makeCliOptions({ mode: "listen" })).catch(
      () => undefined,
    );
    await waitUntil(() => callbacks.length === 2);

    const poll = callbacks[1];
    assert(poll !== undefined);
    poll();
    await waitUntil(() => generateText.mock.calls.length === 2);

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getStderrWrites(), []);
    expectSigtermExit();
  });

  it("sends its answers to the parent as letters instead of stdout", async () => {
    const getWrites = mockStdoutWrites();
    mockProcessExit();
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
    addParentSessionRow();
    mockGenerateTextResults([{ text: "the answer" }, { text: "the reply" }]);
    const callbacks = mockSetInterval();
    sendMail({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "how goes it",
    });

    runHeadlessAndExit(makeCliOptions({ mode: "listen" })).catch(
      () => undefined,
    );
    await waitUntil(() => callbacks.length === 2);

    const poll = callbacks[1];
    assert(poll !== undefined);
    poll();
    await waitUntil(() => getParentMailBodies("parent-session")?.length === 2);

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getParentMailBodies("parent-session"), [
      "Finished: the answer",
      "Finished: the reply",
    ]);
    expectSigtermExit();
  });

  it("exits on SIGTERM, deleting its session row", async () => {
    mockStdoutWrites();
    const exitMock = mockProcessExit();
    mockGenerateTextResults([{ text: "the answer" }]);
    const callbacks = mockSetInterval();

    runHeadlessAndExit(makeCliOptions({ mode: "listen" })).catch(
      () => undefined,
    );
    await waitUntil(() => callbacks.length === 2);

    expectSigtermExit();
    assert.deepStrictEqual(exitMock.mock.calls[0]?.arguments, [143]);

    process.emit("exit", 143);

    assert.deepStrictEqual(listSessions(), []);
  });

  it("consumes a batch whose turn failed, running one turn per batch", async () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();
    mockGenerateTextResults([{ text: "the answer" }]);
    const callbacks = mockSetInterval();

    runHeadlessAndExit(makeCliOptions({ mode: "listen" })).catch(
      () => undefined,
    );
    await waitUntil(() => callbacks.length === 2);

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
    sendMail({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "how goes it",
    });

    const poll = callbacks[1];
    assert(poll !== undefined);
    poll();
    await waitUntil(() => getStderrWrites().length === 1);
    await waitUntil(() => listNewMail("test-uuid")?.length === 0);

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getStderrWrites(), [`${RED}‼ api down${RESET}\n`]);
    expectSigtermExit();
  });

  it("keeps serving mail when its task turn failed", async () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();
    const generateText = mockGenerateTextResults([
      new Error("api down"),
      { text: "the reply" },
    ]);
    const callbacks = mockSetInterval();
    sendMail({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "how goes it",
    });

    runHeadlessAndExit(makeCliOptions({ mode: "listen" })).catch(
      () => undefined,
    );
    await waitUntil(() => callbacks.length === 2);
    const poll = callbacks[1];
    assert(poll !== undefined);
    poll();
    await waitUntil(() => generateText.mock.calls.length === 2);

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getStderrWrites(), [`${RED}‼ api down${RESET}\n`]);
    expectSigtermExit();
  });

  it("exits 124 when a subagent waits ten idle minutes for mail", async () => {
    mockStdoutWrites();
    const exitMock = mockProcessExit();
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
    mockGenerateTextResults([{ text: "the answer" }]);
    mockSetInterval();
    const timeouts = mockSetTimeout();

    runHeadlessAndExit(makeCliOptions({ mode: "listen" })).catch(
      () => undefined,
    );
    await waitUntil(() => timeouts.length === 1);

    const fireTimeout = timeouts[0];
    assert(fireTimeout !== undefined);
    fireTimeout();
    await waitUntil(() => exitMock.mock.callCount() === 1);

    assert.deepStrictEqual(exitMock.mock.calls[0]?.arguments, [124]);
  });

  it("never arms the idle clock for a listen session with no parent", async () => {
    mockStdoutWrites();
    mockProcessExit();
    mockGenerateTextResults([{ text: "the answer" }]);
    const callbacks = mockSetInterval();
    const timeouts = mockSetTimeout();

    runHeadlessAndExit(makeCliOptions({ mode: "listen" })).catch(
      () => undefined,
    );
    await waitUntil(() => callbacks.length === 2);

    assert.deepStrictEqual(timeouts, []);
    expectSigtermExit();
  });

  it("does not arm the idle clock during a turn", async () => {
    mockStdoutWrites();
    const exitMock = mockProcessExit();
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
    const callbacks = mockSetInterval();
    const timeouts = mockSetTimeout();
    const timeoutsWhileWorking: number[] = [];
    mockGenerateText(async (options: Record<string, unknown>) => {
      timeoutsWhileWorking.push(timeouts.length);
      return await completeGenerateTextStep(
        options,
        makeGenerateTextResult({ text: "the answer" }),
      );
    });
    sendMail({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "how goes it",
    });

    runHeadlessAndExit(makeCliOptions({ mode: "listen" })).catch(
      () => undefined,
    );
    await waitUntil(() => callbacks.length === 2);

    const poll = callbacks[1];
    assert(poll !== undefined);
    poll();
    await waitUntil(() => timeouts.length === 2);

    assert.deepStrictEqual(timeoutsWhileWorking, [0, 1]);
    assert.strictEqual(exitMock.mock.callCount(), 0);
    expectSigtermExit();
  });
});
