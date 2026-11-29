import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import {
  applyCliOptions,
  readStdin,
  runHeadlessAndExit,
  writeAnswer,
} from "./headless.ts";
import { getState } from "./state.ts";
import { listSessions } from "./sessions.ts";
import { getGlobalConfigPath } from "./paths.ts";
import { aiDeps, processDeps } from "./deps.ts";
import {
  makeGenerateTextResult,
  mockProcessExit,
  mockStderrWrites,
  mockStdoutWrites,
  setupTestContext,
  testConfig,
  testFs,
  testProcessEnv,
} from "./test-helpers.ts";

describe("applyCliOptions", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("marks the session headless", () => {
    applyCliOptions({
      headless: true,
      model: null,
      readOnly: false,
      waitForMail: false,
    });

    assert.strictEqual(getState().terminal.isHeadless, true);
  });

  it("marks the session read-only when asked", () => {
    applyCliOptions({
      headless: true,
      model: null,
      readOnly: true,
      waitForMail: false,
    });

    assert.strictEqual(getState().terminal.isReadOnly, true);
  });

  it("sets the model when one is given", () => {
    applyCliOptions({
      headless: true,
      model: "other-model",
      readOnly: false,
      waitForMail: false,
    });

    assert.strictEqual(getState().config.model, "other-model");
  });

  it("leaves the configured model alone when none is given", () => {
    applyCliOptions({
      headless: true,
      model: null,
      readOnly: false,
      waitForMail: false,
    });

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

describe("writeAnswer", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("writes the answer and nothing else", () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();

    writeAnswer("the answer");

    assert.deepStrictEqual(getWrites(), ["the answer"]);
    assert.deepStrictEqual(getStderrWrites(), []);
  });

  it("writes nothing for an empty answer", () => {
    const getWrites = mockStdoutWrites();

    writeAnswer("");

    assert.deepStrictEqual(getWrites(), []);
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
    testFs._files.set(
      getGlobalConfigPath(),
      JSON.stringify({ ...testConfig, sdkProvider: "anthropic" }),
    );
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    const exitMock = mockProcessExit();
    mock.method(processDeps.stdin, "readAll", () => Promise.resolve("do it"));
    mock.method(aiDeps, "generateText", () =>
      Promise.resolve(makeGenerateTextResult({ text: "the answer" })),
    );

    await assert.rejects(
      runHeadlessAndExit({
        headless: true,
        model: "main-model",
        readOnly: false,
        waitForMail: false,
      }),
      /process.exit called/,
    );

    assert.deepStrictEqual(getWrites(), ["the answer"]);
    assert.deepStrictEqual(getStderrWrites(), []);
    assert.deepStrictEqual(exitMock.mock.calls[0]?.arguments, [0]);
    assert.strictEqual(getState().config.model, "main-model");
  });

  it("registers the headless session under its parent", async () => {
    testFs._files.set(
      getGlobalConfigPath(),
      JSON.stringify({ ...testConfig, sdkProvider: "anthropic" }),
    );
    mockProcessExit();
    mock.method(processDeps.stdin, "readAll", () => Promise.resolve("do it"));
    mock.method(aiDeps, "generateText", () =>
      Promise.resolve(makeGenerateTextResult({ text: "the answer" })),
    );
    testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");

    await assert.rejects(
      runHeadlessAndExit({
        headless: true,
        model: "main-model",
        readOnly: false,
        waitForMail: false,
      }),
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
