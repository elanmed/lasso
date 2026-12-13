import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { closeEditorPane, initEditorPane } from "./editorPane.ts";
import { actions, getState } from "./state.ts";
import {
  mockTmuxCalls,
  setupTestContext,
  testProcessEnv,
} from "./test-helpers.ts";

function setInsideTmux({ paneId = "%3" }: { paneId?: string } = {}) {
  testProcessEnv._set("TMUX", "/tmp/tmux-1000/default,4242,0");
  testProcessEnv._set("TMUX_PANE", paneId);
}

describe("initEditorPane", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("splits a blank pane below lasso's own and titles it", async () => {
    setInsideTmux();
    actions.config.setEditorPaneHeight(10);
    const calls = mockTmuxCalls([{ stdout: "%4\n" }, {}]);

    await initEditorPane();

    assert.deepStrictEqual(calls, [
      [
        "split-window",
        "-v",
        "-l",
        "10",
        "-d",
        "-P",
        "-F",
        "#{pane_id}",
        "-t",
        "%3",
        "trap '' INT QUIT; exec sleep infinity",
      ],
      ["select-pane", "-T", "editor", "-t", "%4"],
    ]);
    assert.strictEqual(getState().terminal.editorPaneId, "%4");
  });

  it("runs no tmux command when the height is off", async () => {
    setInsideTmux();
    const calls = mockTmuxCalls([]);

    await initEditorPane();

    assert.deepStrictEqual(calls, []);
    assert.strictEqual(getState().terminal.editorPaneId, null);
  });

  it("runs no tmux command outside tmux", async () => {
    actions.config.setEditorPaneHeight(10);
    const calls = mockTmuxCalls([]);

    await initEditorPane();

    assert.deepStrictEqual(calls, []);
    assert.strictEqual(getState().terminal.editorPaneId, null);
  });

  it("runs no tmux command when TMUX names no own pane", async () => {
    testProcessEnv._set("TMUX", "/tmp/tmux-1000/default,4242,0");
    actions.config.setEditorPaneHeight(10);
    const calls = mockTmuxCalls([]);

    await initEditorPane();

    assert.deepStrictEqual(calls, []);
    assert.strictEqual(getState().terminal.editorPaneId, null);
  });

  it("runs no tmux command when TMUX is empty", async () => {
    testProcessEnv._set("TMUX", "");
    testProcessEnv._set("TMUX_PANE", "%3");
    actions.config.setEditorPaneHeight(10);
    const calls = mockTmuxCalls([]);

    await initEditorPane();

    assert.deepStrictEqual(calls, []);
    assert.strictEqual(getState().terminal.editorPaneId, null);
  });

  it("stores no pane id when the split prints no pane", async () => {
    setInsideTmux();
    actions.config.setEditorPaneHeight(10);
    const calls = mockTmuxCalls([{ stdout: " \n" }]);

    await initEditorPane();

    assert.deepStrictEqual(calls, [
      [
        "split-window",
        "-v",
        "-l",
        "10",
        "-d",
        "-P",
        "-F",
        "#{pane_id}",
        "-t",
        "%3",
        "trap '' INT QUIT; exec sleep infinity",
      ],
    ]);
    assert.strictEqual(getState().terminal.editorPaneId, null);
  });

  it("stores no pane id when the split fails", async () => {
    setInsideTmux();
    actions.config.setEditorPaneHeight(10);
    mockTmuxCalls([{ error: new Error("no space for new pane") }]);

    await initEditorPane();

    assert.strictEqual(getState().terminal.editorPaneId, null);
  });
});

describe("closeEditorPane", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("kills the pane and forgets it", async () => {
    actions.terminal.setEditorPaneId("%4");
    const calls = mockTmuxCalls([{}]);

    await closeEditorPane();

    assert.deepStrictEqual(calls, [["kill-pane", "-t", "%4"]]);
    assert.strictEqual(getState().terminal.editorPaneId, null);
  });

  it("runs no tmux command when no pane id is stored", async () => {
    const calls = mockTmuxCalls([]);

    await closeEditorPane();

    assert.deepStrictEqual(calls, []);
  });

  it("swallows a failing kill", async () => {
    actions.terminal.setEditorPaneId("%4");
    mockTmuxCalls([{ error: new Error("can't find pane") }]);

    await closeEditorPane();

    assert.strictEqual(getState().terminal.editorPaneId, null);
  });
});
