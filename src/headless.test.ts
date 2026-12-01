import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { applyCliOptions, readStdin, runHeadlessAndExit } from "./headless.ts";
import { getState } from "./state.ts";
import { listSessions } from "./sessions.ts";
import { getGlobalConfigPath } from "./paths.ts";
import { aiDeps, processDeps } from "./deps.ts";
import { sendMail } from "./mail.ts";
import { listNewMail } from "./storage.ts";
import {
  completeGenerateTextStep,
  expectSigtermExit,
  failGenerateTextStep,
  getPrepareStep,
  getToolExecutionEndCallback,
  makeCliOptions,
  makeGenerateTextResult,
  mockGenerateTextResults,
  mockHeadlessTask,
  mockProcessExit,
  mockSetInterval,
  mockStderrWrites,
  mockStdoutWrites,
  RED,
  RESET,
  getParentMailBodies,
  makeBashWriteCall,
  setupTestContext,
  testConfig,
  testFs,
  testProcessEnv,
  waitUntil,
} from "./test-helpers.ts";

describe("applyCliOptions", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("marks the session headless", () => {
    applyCliOptions(makeCliOptions({ model: null }));

    assert.strictEqual(getState().terminal.isHeadless, true);
  });

  it("marks the session read-only when asked", () => {
    applyCliOptions(makeCliOptions({ model: null, readOnly: true }));

    assert.strictEqual(getState().terminal.isReadOnly, true);
  });

  it("marks the session silent when asked", () => {
    applyCliOptions(makeCliOptions({ model: null, silent: true }));

    assert.strictEqual(getState().terminal.isSilent, true);
  });

  it("sets the model when one is given", () => {
    applyCliOptions(makeCliOptions({ model: "other-model" }));

    assert.strictEqual(getState().config.model, "other-model");
  });

  it("leaves the configured model alone when none is given", () => {
    applyCliOptions(makeCliOptions({ model: null }));

    assert.strictEqual(getState().config.model, "main-model");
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
    assert.strictEqual(getState().config.model, "main-model");
  });

  it("writes nothing to stdout when the run is silent", async () => {
    const getWrites = mockStdoutWrites();
    const exitMock = mockProcessExit();
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
    mockHeadlessTask();

    await assert.rejects(
      runHeadlessAndExit(makeCliOptions({ silent: true })),
      /process.exit called/,
    );

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(exitMock.mock.calls[0]?.arguments, [0]);
    assert.deepStrictEqual(getParentMailBodies("parent-session"), [
      "Started.",
      "Finished: the answer",
    ]);
  });

  it("reports its start, its changes and its finish to the parent", async () => {
    testFs._files.set(
      getGlobalConfigPath(),
      JSON.stringify({ ...testConfig, sdkProvider: "anthropic" }),
    );
    mockStdoutWrites();
    mockProcessExit();
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
    mock.method(processDeps.stdin, "readAll", () => Promise.resolve("do it"));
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
      "Started.",
      "Changed /test/a.txt.",
      "Finished: the answer",
    ]);
  });

  it("reports nothing as a blocking subagent", async () => {
    mockStdoutWrites();
    mockProcessExit();
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
    mockHeadlessTask();

    await assert.rejects(
      runHeadlessAndExit(makeCliOptions({ blocking: true })),
      /process.exit called/,
    );

    assert.deepStrictEqual(listNewMail("parent-session"), []);
  });

  it("registers the headless session under its parent", async () => {
    mockProcessExit();
    mockHeadlessTask();
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");

    await assert.rejects(
      runHeadlessAndExit(makeCliOptions()),
      /process.exit called/,
    );

    assert.deepStrictEqual(listSessions(), [
      {
        sessionId: "test-uuid",
        cwd: "/test-cwd",
        parentSessionId: "parent-session",
        lastAliveAt: 0,
        isAlive: true,
      },
    ]);
  });
});

describe("runHeadlessAndExit with wait-for-mail", () => {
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

  it("answers each mail batch after its task, with only the answers on stdout", async () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();
    mockGenerateTextResults([{ text: "the answer" }, { text: "the reply" }]);
    const callbacks = mockSetInterval();
    sendMail({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "how goes it",
    });

    runHeadlessAndExit(makeCliOptions({ waitForMail: true })).catch(
      () => undefined,
    );
    await waitUntil(() => callbacks.length === 2);

    assert.deepStrictEqual(getWrites(), ["the answer"]);

    const poll = callbacks[1];
    assert(poll !== undefined);
    poll();
    await waitUntil(() => getWrites().length === 2);

    assert.deepStrictEqual(getWrites(), ["the answer", "the reply"]);
    assert.deepStrictEqual(getStderrWrites(), []);
    expectSigtermExit();
  });

  it("writes no mail answer to stdout when the child is silent", async () => {
    const getWrites = mockStdoutWrites();
    mockProcessExit();
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
    mockGenerateTextResults([{ text: "the answer" }, { text: "the reply" }]);
    const callbacks = mockSetInterval();
    sendMail({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "how goes it",
    });

    runHeadlessAndExit(
      makeCliOptions({ silent: true, waitForMail: true }),
    ).catch(() => undefined);
    await waitUntil(() => callbacks.length === 2);

    const poll = callbacks[1];
    assert(poll !== undefined);
    poll();
    await waitUntil(() => getParentMailBodies("parent-session")?.length === 3);

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getParentMailBodies("parent-session"), [
      "Started.",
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

    runHeadlessAndExit(makeCliOptions({ waitForMail: true })).catch(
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

    runHeadlessAndExit(makeCliOptions({ waitForMail: true })).catch(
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

    assert.deepStrictEqual(getWrites(), ["the answer"]);
    assert.deepStrictEqual(getStderrWrites(), [`${RED}‼ api down${RESET}\n`]);
    expectSigtermExit();
  });

  it("keeps serving mail when its task turn failed", async () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();
    mockGenerateTextResults([new Error("api down"), { text: "the reply" }]);
    const callbacks = mockSetInterval();
    sendMail({
      senderSessionId: "other-session",
      recipients: ["test-uuid"],
      body: "how goes it",
    });

    runHeadlessAndExit(makeCliOptions({ waitForMail: true })).catch(
      () => undefined,
    );
    await waitUntil(() => callbacks.length === 2);
    const poll = callbacks[1];
    assert(poll !== undefined);
    poll();
    await waitUntil(() => getWrites().length === 1);

    assert.deepStrictEqual(getWrites(), ["the reply"]);
    assert.deepStrictEqual(getStderrWrites(), [`${RED}‼ api down${RESET}\n`]);
    expectSigtermExit();
  });
});
