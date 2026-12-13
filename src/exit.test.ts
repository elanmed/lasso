import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { exit } from "./exit.ts";
import { actions, getState } from "./state.ts";
import { listSessions, registerSession } from "./sessions.ts";
import { startLoadingState } from "./printing.ts";
import {
  makeFakeMcpClient,
  makeFakeRl,
  mockProcessExit,
  mockStdoutWrites,
  mockTmuxCalls,
  mockStderrWrites,
  RED,
  RESET,
  setMcpClients,
  setupTestContext,
} from "./test-helpers.ts";

describe("exit", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("exits with the code it is given", async () => {
    const exitMock = mockProcessExit();

    await assert.rejects(
      exit({ code: 130, isTyped: false }),
      /process.exit called/,
    );

    assert.deepStrictEqual(exitMock.mock.calls[0]?.arguments, [130]);
  });

  it("stops the loading spinner before it exits", async () => {
    mockProcessExit();
    startLoadingState();
    assert.notStrictEqual(getState().terminal.loadingStateTimeout, null);

    await assert.rejects(
      exit({ code: 0, isTyped: false }),
      /process.exit called/,
    );

    assert.strictEqual(getState().terminal.loadingStateTimeout, null);
  });

  it("exits when no readline is open", async () => {
    const exitMock = mockProcessExit();
    assert.strictEqual(getState().terminal.rl, null);

    await assert.rejects(
      exit({ code: 0, isTyped: false }),
      /process.exit called/,
    );

    assert.deepStrictEqual(exitMock.mock.calls[0]?.arguments, [0]);
  });

  it("closes readline, ends the session, closes every mcp server, then exits", async () => {
    const events: string[] = [];
    mock.method(process, "exit", (code: number) => {
      events.push(`exit ${String(code)}`);
      throw new Error("process.exit called");
    });
    actions.terminal.setRl(
      makeFakeRl({
        close: () => {
          events.push("readline");
        },
      }),
    );
    registerSession(getState().session.sessionId);
    setMcpClients({
      clients: {
        alpha: makeFakeMcpClient({
          close: () => {
            events.push("mcp");
            assert.deepStrictEqual(listSessions(), []);
          },
        }),
      },
    });

    await assert.rejects(
      exit({ code: 0, isTyped: false }),
      /process.exit called/,
    );

    assert.deepStrictEqual(events, ["readline", "mcp", "exit 0"]);
    assert.deepStrictEqual(listSessions(), []);
  });

  it("kills the editor pane before it exits", async () => {
    const exitMock = mockProcessExit();
    actions.terminal.setEditorPaneId("%4");
    const calls = mockTmuxCalls([{}]);

    await assert.rejects(
      exit({ code: 0, isTyped: false }),
      /process.exit called/,
    );

    assert.deepStrictEqual(calls, [["kill-pane", "-t", "%4"]]);
    assert.deepStrictEqual(exitMock.mock.calls[0]?.arguments, [0]);
  });

  it("exits silently when the editor pane kill fails", async () => {
    const exitMock = mockProcessExit();
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    actions.terminal.setEditorPaneId("%4");
    mockTmuxCalls([{ error: new Error("can't find pane") }]);

    await assert.rejects(
      exit({ code: 2, isTyped: false }),
      /process.exit called/,
    );

    assert.deepStrictEqual(
      {
        code: exitMock.mock.calls[0]?.arguments,
        stdout: getWrites(),
        stderr: getStderrWrites(),
      },
      { code: [2], stdout: [], stderr: [] },
    );
  });

  it("kills no pane when no pane id is stored", async () => {
    const exitMock = mockProcessExit();
    const calls = mockTmuxCalls([]);

    await assert.rejects(
      exit({ code: 0, isTyped: false }),
      /process.exit called/,
    );

    assert.deepStrictEqual(calls, []);
    assert.deepStrictEqual(exitMock.mock.calls[0]?.arguments, [0]);
  });

  it("prints a failure for every mcp server it cannot close", async () => {
    const getStderrWrites = mockStderrWrites();
    mockProcessExit();
    actions.terminal.setIsHeadless(true);
    setMcpClients({
      clients: {
        alpha: makeFakeMcpClient({
          close: () => Promise.reject(new Error("close failed")),
        }),
        beta: makeFakeMcpClient(),
      },
    });

    await assert.rejects(
      exit({ code: 1, isTyped: false }),
      /process.exit called/,
    );

    assert.deepStrictEqual(getStderrWrites(), [
      `${RED}‼ Failed to close the \`alpha\` mcp server while exiting. Error: close failed${RESET}\n`,
    ]);
  });
});
