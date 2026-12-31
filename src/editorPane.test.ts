import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import {
  closeEditorPane,
  initEditorPane,
  openEditorInPane,
  reconcileEditorPane,
  resizeEditorPaneOnTerminalResize,
} from "./editorPane.ts";
import { actions, getState } from "./state.ts";
import {
  mockStdoutWrites,
  mockTmuxCalls,
  setHeldEditorPane,
  setInsideTmux,
  setupTestContext,
  testProcessEnv,
  RESET,
  YELLOW,
} from "./test-helpers.ts";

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
        "trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-T", "editor", "-t", "%4"],
    ]);
    assert.strictEqual(getState().terminal.editorPaneId, "%4");
  });

  it("runs no tmux command when headless", async () => {
    setInsideTmux();
    actions.config.setEditorPaneHeight(10);
    actions.terminal.setIsHeadless(true);
    const getWrites = mockStdoutWrites();
    const calls = mockTmuxCalls([]);

    await initEditorPane();

    assert.deepStrictEqual(
      {
        calls,
        writes: getWrites(),
        editorPaneId: getState().terminal.editorPaneId,
      },
      { calls: [], writes: [], editorPaneId: null },
    );
  });

  it("runs no tmux command and warns nothing when the height is off", async () => {
    setInsideTmux();
    const getWrites = mockStdoutWrites();
    const calls = mockTmuxCalls([]);

    await initEditorPane();

    assert.deepStrictEqual(
      {
        calls,
        writes: getWrites(),
        editorPaneId: getState().terminal.editorPaneId,
      },
      { calls: [], writes: [], editorPaneId: null },
    );
  });

  it("warns that there is no tmux to split in and runs no tmux command", async () => {
    actions.config.setEditorPaneHeight(10);
    const getWrites = mockStdoutWrites();
    const calls = mockTmuxCalls([]);

    await initEditorPane();

    assert.deepStrictEqual(
      {
        calls,
        writes: getWrites(),
        editorPaneId: getState().terminal.editorPaneId,
      },
      {
        calls: [],
        writes: [
          `${YELLOW}▲ The editor pane is off because lasso is not running inside tmux${RESET}\n`,
        ],
        editorPaneId: null,
      },
    );
  });

  it("warns and runs no tmux command when TMUX names no own pane", async () => {
    testProcessEnv._set("TMUX", "/tmp/tmux-1000/default,4242,0");
    actions.config.setEditorPaneHeight(10);
    const getWrites = mockStdoutWrites();
    const calls = mockTmuxCalls([]);

    await initEditorPane();

    assert.deepStrictEqual(
      {
        calls,
        writes: getWrites(),
        editorPaneId: getState().terminal.editorPaneId,
      },
      {
        calls: [],
        writes: [
          `${YELLOW}▲ The editor pane is off because lasso is not running inside tmux${RESET}\n`,
        ],
        editorPaneId: null,
      },
    );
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
        "trap '' INT QUIT; exec tail -f /dev/null",
      ],
    ]);
    assert.strictEqual(getState().terminal.editorPaneId, null);
  });

  it("warns that the window is too short for the split and stores no pane id", async () => {
    setInsideTmux();
    actions.config.setEditorPaneHeight(10);
    const getWrites = mockStdoutWrites();
    const calls = mockTmuxCalls([
      { error: new Error("no space for new pane") },
    ]);

    await initEditorPane();

    assert.deepStrictEqual(getWrites(), [
      `${YELLOW}▲ The editor pane is off because the window is too short to split it${RESET}\n`,
    ]);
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
        "trap '' INT QUIT; exec tail -f /dev/null",
      ],
    ]);
    assert.strictEqual(getState().terminal.editorPaneId, null);
  });
});

describe("reconcileEditorPane", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("resizes a held pane to the configured height", async () => {
    setHeldEditorPane(20, "%4");
    const calls = mockTmuxCalls([{}]);

    await reconcileEditorPane();

    assert.deepStrictEqual(
      { calls, editorPaneId: getState().terminal.editorPaneId },
      {
        calls: [["resize-pane", "-t", "%4", "-y", "20"]],
        editorPaneId: "%4",
      },
    );
  });

  it("swallows a failing resize and keeps the pane id", async () => {
    setHeldEditorPane(20, "%4");
    mockTmuxCalls([{ error: new Error("can't find pane") }]);

    await reconcileEditorPane();

    assert.strictEqual(getState().terminal.editorPaneId, "%4");
  });

  it("splits and titles a pane when the height is on and no pane is held", async () => {
    setInsideTmux();
    actions.config.setEditorPaneHeight(10);
    const calls = mockTmuxCalls([{ stdout: "%4\n" }, {}]);

    await reconcileEditorPane();

    assert.deepStrictEqual(
      { calls, editorPaneId: getState().terminal.editorPaneId },
      {
        calls: [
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
            "trap '' INT QUIT; exec tail -f /dev/null",
          ],
          ["select-pane", "-T", "editor", "-t", "%4"],
        ],
        editorPaneId: "%4",
      },
    );
  });

  it("warns on every reload that cannot split the window", async () => {
    setInsideTmux();
    actions.config.setEditorPaneHeight(10);
    const getWrites = mockStdoutWrites();
    const calls = mockTmuxCalls([
      { error: new Error("no space for new pane") },
      { error: new Error("no space for new pane") },
    ]);

    await reconcileEditorPane();
    await reconcileEditorPane();

    assert.deepStrictEqual(getWrites(), [
      `${YELLOW}▲ The editor pane is off because the window is too short to split it${RESET}\n`,
      `${YELLOW}▲ The editor pane is off because the window is too short to split it${RESET}\n`,
    ]);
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
        "trap '' INT QUIT; exec tail -f /dev/null",
      ],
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
        "trap '' INT QUIT; exec tail -f /dev/null",
      ],
    ]);
    assert.strictEqual(getState().terminal.editorPaneId, null);
  });

  it("warns that there is no tmux to split in and runs no tmux command", async () => {
    actions.config.setEditorPaneHeight(10);
    const getWrites = mockStdoutWrites();
    const calls = mockTmuxCalls([]);

    await reconcileEditorPane();

    assert.deepStrictEqual(
      {
        calls,
        writes: getWrites(),
        editorPaneId: getState().terminal.editorPaneId,
      },
      {
        calls: [],
        writes: [
          `${YELLOW}▲ The editor pane is off because lasso is not running inside tmux${RESET}\n`,
        ],
        editorPaneId: null,
      },
    );
  });

  it("kills the pane and forgets it when the height is turned off", async () => {
    setInsideTmux();
    actions.terminal.setEditorPaneId("%4");
    const calls = mockTmuxCalls([{}]);

    await reconcileEditorPane();

    assert.deepStrictEqual(
      { calls, editorPaneId: getState().terminal.editorPaneId },
      { calls: [["kill-pane", "-t", "%4"]], editorPaneId: null },
    );
  });

  it("runs no tmux command and prints nothing when the height is off and no pane is held", async () => {
    setInsideTmux();
    const getWrites = mockStdoutWrites();
    const calls = mockTmuxCalls([]);

    await reconcileEditorPane();

    assert.deepStrictEqual(
      { calls, writes: getWrites() },
      { calls: [], writes: [] },
    );
  });

  it("runs no tmux command when headless", async () => {
    setInsideTmux();
    actions.config.setEditorPaneHeight(10);
    actions.terminal.setIsHeadless(true);
    const getWrites = mockStdoutWrites();
    const calls = mockTmuxCalls([]);

    await reconcileEditorPane();

    assert.deepStrictEqual(
      {
        calls,
        writes: getWrites(),
        editorPaneId: getState().terminal.editorPaneId,
      },
      { calls: [], writes: [], editorPaneId: null },
    );
  });
});

describe("resizeEditorPaneOnTerminalResize", () => {
  const windowHeightCall = (paneId: string) => [
    "display-message",
    "-p",
    "-t",
    paneId,
    "#{window_height}",
  ];

  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("resizes a held pane to the configured height on a window resize", async () => {
    setHeldEditorPane(4, "%4");
    const calls = mockTmuxCalls([{ stdout: "40\\n" }, {}]);

    await resizeEditorPaneOnTerminalResize();

    assert.deepStrictEqual(
      {
        calls,
        tmuxWindowHeight: getState().terminal.tmuxWindowHeight,
        editorPaneId: getState().terminal.editorPaneId,
      },
      {
        calls: [windowHeightCall("%4"), ["resize-pane", "-t", "%4", "-y", "4"]],
        tmuxWindowHeight: 40,
        editorPaneId: "%4",
      },
    );
  });

  it("issues no resize-pane when the window kept its height", async () => {
    setHeldEditorPane(4, "%4");
    mockTmuxCalls([{ stdout: "40\\n" }, {}, { stdout: "40\\n" }]);

    await resizeEditorPaneOnTerminalResize();
    const calls = mockTmuxCalls([{ stdout: "40\\n" }]);
    await resizeEditorPaneOnTerminalResize();

    assert.deepStrictEqual(
      { calls, tmuxWindowHeight: getState().terminal.tmuxWindowHeight },
      { calls: [windowHeightCall("%4")], tmuxWindowHeight: 40 },
    );
  });

  it("resizes again when the window height changes again", async () => {
    setHeldEditorPane(4, "%4");
    mockTmuxCalls([{ stdout: "40\\n" }, {}]);
    await resizeEditorPaneOnTerminalResize();

    const calls = mockTmuxCalls([{ stdout: "50\\n" }, {}]);
    await resizeEditorPaneOnTerminalResize();

    assert.deepStrictEqual(
      {
        calls,
        tmuxWindowHeight: getState().terminal.tmuxWindowHeight,
        editorPaneId: getState().terminal.editorPaneId,
      },
      {
        calls: [windowHeightCall("%4"), ["resize-pane", "-t", "%4", "-y", "4"]],
        tmuxWindowHeight: 50,
        editorPaneId: "%4",
      },
    );
  });

  it("issues no resize-pane while an editor is open in the pane", async () => {
    setHeldEditorPane(4, "%4");
    actions.terminal.setIsEditorOpen(true);
    const calls = mockTmuxCalls([{ stdout: "40\\n" }]);

    await resizeEditorPaneOnTerminalResize();

    assert.deepStrictEqual(
      {
        calls,
        tmuxWindowHeight: getState().terminal.tmuxWindowHeight,
        editorPaneId: getState().terminal.editorPaneId,
      },
      {
        calls: [windowHeightCall("%4")],
        tmuxWindowHeight: 40,
        editorPaneId: "%4",
      },
    );
  });

  it("issues no tmux call when no pane is held", async () => {
    setInsideTmux();
    actions.config.setEditorPaneHeight(4);
    const calls = mockTmuxCalls([]);

    await resizeEditorPaneOnTerminalResize();

    assert.deepStrictEqual(
      { calls, editorPaneId: getState().terminal.editorPaneId },
      { calls: [], editorPaneId: null },
    );
  });

  it("issues no tmux call when the height is off", async () => {
    setInsideTmux();
    actions.terminal.setEditorPaneId("%4");
    const calls = mockTmuxCalls([]);

    await resizeEditorPaneOnTerminalResize();

    assert.deepStrictEqual(
      { calls, editorPaneId: getState().terminal.editorPaneId },
      { calls: [], editorPaneId: "%4" },
    );
  });

  it("issues no tmux call when headless", async () => {
    setHeldEditorPane(4, "%4");
    actions.terminal.setIsHeadless(true);
    const calls = mockTmuxCalls([]);

    await resizeEditorPaneOnTerminalResize();

    assert.deepStrictEqual(
      { calls, editorPaneId: getState().terminal.editorPaneId },
      { calls: [], editorPaneId: "%4" },
    );
  });

  it("resizes when the window height cannot be read", async () => {
    setHeldEditorPane(4, "%4");
    const calls = mockTmuxCalls([{ error: new Error("no server") }, {}]);

    await resizeEditorPaneOnTerminalResize();

    assert.deepStrictEqual(
      {
        calls,
        tmuxWindowHeight: getState().terminal.tmuxWindowHeight,
        editorPaneId: getState().terminal.editorPaneId,
      },
      {
        calls: [windowHeightCall("%4"), ["resize-pane", "-t", "%4", "-y", "4"]],
        tmuxWindowHeight: null,
        editorPaneId: "%4",
      },
    );
  });

  it("swallows a failing resize, keeps the pane id and prints nothing", async () => {
    setHeldEditorPane(4, "%4");
    const getWrites = mockStdoutWrites();
    const calls = mockTmuxCalls([
      { stdout: "40\\n" },
      { error: new Error("can't resize") },
    ]);

    await resizeEditorPaneOnTerminalResize();

    assert.deepStrictEqual(
      {
        calls,
        writes: getWrites(),
        editorPaneId: getState().terminal.editorPaneId,
      },
      {
        calls: [windowHeightCall("%4"), ["resize-pane", "-t", "%4", "-y", "4"]],
        writes: [],
        editorPaneId: "%4",
      },
    );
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

describe("openEditorInPane", () => {
  beforeEach(() => {
    setupTestContext();
    setInsideTmux();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("opens the editor in the pane, waits for it, then restores the placeholder and the focus", async () => {
    const calls = mockTmuxCalls([{}, {}, {}, {}, {}]);

    const result = await openEditorInPane(
      "%4",
      "nvim '/tmp/lasso-editor-abc.md'",
    );

    assert.strictEqual(result, null);
    assert.deepStrictEqual(calls, [
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap 'tmux wait-for -S lasso-editor-4-1' HUP; nvim '/tmp/lasso-editor-abc.md'; tmux wait-for -S lasso-editor-4-1; trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-t", "%4"],
      ["wait-for", "lasso-editor-4-1"],
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-t", "%3"],
    ]);
  });

  it("shrinks the pane back to the configured height when the editor exits", async () => {
    actions.config.setEditorPaneHeight(10);
    const calls = mockTmuxCalls([{}, {}, {}, {}, {}, {}]);

    const result = await openEditorInPane(
      "%4",
      "vi '/tmp/lasso-editor-abc.md'",
    );

    assert.strictEqual(result, null);
    assert.deepStrictEqual(calls, [
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap 'tmux wait-for -S lasso-editor-4-1' HUP; vi '/tmp/lasso-editor-abc.md'; tmux wait-for -S lasso-editor-4-1; trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-t", "%4"],
      ["wait-for", "lasso-editor-4-1"],
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["resize-pane", "-t", "%4", "-y", "10"],
      ["select-pane", "-t", "%3"],
    ]);
  });

  it("swallows a failing shrink back to the configured height", async () => {
    actions.config.setEditorPaneHeight(10);
    const calls = mockTmuxCalls([
      {},
      {},
      {},
      {},
      { error: new Error("can't resize") },
      {},
    ]);

    const result = await openEditorInPane(
      "%4",
      "vi '/tmp/lasso-editor-abc.md'",
    );

    assert.strictEqual(result, null);
    assert.deepStrictEqual(calls, [
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap 'tmux wait-for -S lasso-editor-4-1' HUP; vi '/tmp/lasso-editor-abc.md'; tmux wait-for -S lasso-editor-4-1; trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-t", "%4"],
      ["wait-for", "lasso-editor-4-1"],
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["resize-pane", "-t", "%4", "-y", "10"],
      ["select-pane", "-t", "%3"],
    ]);
  });

  it("restores the placeholder and the focus only after the wait returns", async () => {
    const calls = mockTmuxCalls([{}, {}, {}, {}, {}]);

    await openEditorInPane("%4", "vi '/tmp/lasso-editor-abc.md'");

    assert.deepStrictEqual(
      calls.map(([command]) => command),
      [
        "respawn-pane",
        "select-pane",
        "wait-for",
        "respawn-pane",
        "select-pane",
      ],
    );
  });

  it("marks the editor open while it is open and clears the mark afterwards", async () => {
    const flagsDuringCalls: boolean[] = [];
    mockTmuxCalls([{}, {}, {}, {}, {}], () => {
      flagsDuringCalls.push(getState().terminal.isEditorOpen);
    });

    await openEditorInPane("%4", "vi '/tmp/lasso-editor-abc.md'");

    assert.deepStrictEqual(
      { flagsDuringCalls, isEditorOpen: getState().terminal.isEditorOpen },
      {
        flagsDuringCalls: [true, true, true, true, true],
        isEditorOpen: false,
      },
    );
  });

  it("numbers the channel by tick", async () => {
    const calls = mockTmuxCalls([{}, {}, {}, {}, {}, {}, {}, {}, {}, {}]);

    await openEditorInPane("%4", "vi '/tmp/lasso-editor-abc.md'");
    await openEditorInPane("%4", "vi '/tmp/lasso-editor-abc.md'");

    assert.deepStrictEqual(calls, [
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap 'tmux wait-for -S lasso-editor-4-1' HUP; vi '/tmp/lasso-editor-abc.md'; tmux wait-for -S lasso-editor-4-1; trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-t", "%4"],
      ["wait-for", "lasso-editor-4-1"],
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-t", "%3"],
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap 'tmux wait-for -S lasso-editor-4-2' HUP; vi '/tmp/lasso-editor-abc.md'; tmux wait-for -S lasso-editor-4-2; trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-t", "%4"],
      ["wait-for", "lasso-editor-4-2"],
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-t", "%3"],
    ]);
  });

  it("returns the failure message and leaves the pane alone when the respawn rejects", async () => {
    const calls = mockTmuxCalls([{ error: new Error("pane is dead") }]);

    const result = await openEditorInPane(
      "%4",
      "vi '/tmp/lasso-editor-abc.md'",
    );

    assert.deepStrictEqual(
      { result, calls, isEditorOpen: getState().terminal.isEditorOpen },
      {
        result: "pane is dead",
        calls: [
          [
            "respawn-pane",
            "-k",
            "-t",
            "%4",
            "trap 'tmux wait-for -S lasso-editor-4-1' HUP; vi '/tmp/lasso-editor-abc.md'; tmux wait-for -S lasso-editor-4-1; trap '' INT QUIT; exec tail -f /dev/null",
          ],
        ],
        isEditorOpen: false,
      },
    );
  });

  it("returns the failure message when the wait rejects", async () => {
    const calls = mockTmuxCalls([
      {},
      {},
      { error: new Error("no such channel") },
    ]);

    const result = await openEditorInPane(
      "%4",
      "vi '/tmp/lasso-editor-abc.md'",
    );

    assert.deepStrictEqual(
      { result, calls, isEditorOpen: getState().terminal.isEditorOpen },
      {
        result: "no such channel",
        calls: [
          [
            "respawn-pane",
            "-k",
            "-t",
            "%4",
            "trap 'tmux wait-for -S lasso-editor-4-1' HUP; vi '/tmp/lasso-editor-abc.md'; tmux wait-for -S lasso-editor-4-1; trap '' INT QUIT; exec tail -f /dev/null",
          ],
          ["select-pane", "-t", "%4"],
          ["wait-for", "lasso-editor-4-1"],
        ],
        isEditorOpen: false,
      },
    );
  });

  it("returns the failure message when the placeholder cannot be restored", async () => {
    const calls = mockTmuxCalls([{}, {}, {}, { error: new Error("no pane") }]);

    const result = await openEditorInPane(
      "%4",
      "vi '/tmp/lasso-editor-abc.md'",
    );

    assert.deepStrictEqual(
      { result, calls, isEditorOpen: getState().terminal.isEditorOpen },
      {
        result: "no pane",
        calls: [
          [
            "respawn-pane",
            "-k",
            "-t",
            "%4",
            "trap 'tmux wait-for -S lasso-editor-4-1' HUP; vi '/tmp/lasso-editor-abc.md'; tmux wait-for -S lasso-editor-4-1; trap '' INT QUIT; exec tail -f /dev/null",
          ],
          ["select-pane", "-t", "%4"],
          ["wait-for", "lasso-editor-4-1"],
          [
            "respawn-pane",
            "-k",
            "-t",
            "%4",
            "trap '' INT QUIT; exec tail -f /dev/null",
          ],
        ],
        isEditorOpen: false,
      },
    );
  });

  it("swallows a failing select-pane while focus moves into the pane", async () => {
    const calls = mockTmuxCalls([{}, { error: new Error("nope") }, {}, {}, {}]);

    const result = await openEditorInPane(
      "%4",
      "vi '/tmp/lasso-editor-abc.md'",
    );

    assert.strictEqual(result, null);
    assert.deepStrictEqual(calls, [
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap 'tmux wait-for -S lasso-editor-4-1' HUP; vi '/tmp/lasso-editor-abc.md'; tmux wait-for -S lasso-editor-4-1; trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-t", "%4"],
      ["wait-for", "lasso-editor-4-1"],
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-t", "%3"],
    ]);
  });

  it("swallows a failing select-pane while focus returns", async () => {
    const calls = mockTmuxCalls([{}, {}, {}, {}, { error: new Error("nope") }]);

    const result = await openEditorInPane(
      "%4",
      "vi '/tmp/lasso-editor-abc.md'",
    );

    assert.strictEqual(result, null);
    assert.deepStrictEqual(calls, [
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap 'tmux wait-for -S lasso-editor-4-1' HUP; vi '/tmp/lasso-editor-abc.md'; tmux wait-for -S lasso-editor-4-1; trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-t", "%4"],
      ["wait-for", "lasso-editor-4-1"],
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-t", "%3"],
    ]);
  });

  it("restores the placeholder without moving focus when TMUX_PANE names no own pane", async () => {
    testProcessEnv._set("TMUX_PANE", "");
    const calls = mockTmuxCalls([{}, {}, {}, {}]);

    const result = await openEditorInPane(
      "%4",
      "vi '/tmp/lasso-editor-abc.md'",
    );

    assert.strictEqual(result, null);
    assert.deepStrictEqual(calls, [
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap 'tmux wait-for -S lasso-editor-4-1' HUP; vi '/tmp/lasso-editor-abc.md'; tmux wait-for -S lasso-editor-4-1; trap '' INT QUIT; exec tail -f /dev/null",
      ],
      ["select-pane", "-t", "%4"],
      ["wait-for", "lasso-editor-4-1"],
      [
        "respawn-pane",
        "-k",
        "-t",
        "%4",
        "trap '' INT QUIT; exec tail -f /dev/null",
      ],
    ]);
  });
});
