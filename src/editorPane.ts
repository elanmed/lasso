import { execaDeps, processDeps } from "./deps.ts";
import { actions, getState } from "./state.ts";
import { getMessageFromError, tryCatchAsync } from "./utils.ts";
import { print } from "./printing.ts";

const editorPanePlaceholderCommand = "trap '' INT QUIT; exec tail -f /dev/null";

async function runTmux(args: string[]) {
  return tryCatchAsync(execaDeps.execa("tmux", args));
}

async function resizePane(editorPaneId: string, height: number) {
  await runTmux(["resize-pane", "-t", editorPaneId, "-y", String(height)]);
}

async function getTmuxWindowHeight(paneId: string) {
  const result = await runTmux([
    "display-message",
    "-p",
    "-t",
    paneId,
    "#{window_height}",
  ]);
  if (!result.ok) return null;

  const height = Number.parseInt(result.value.stdout.trim(), 10);
  if (Number.isNaN(height)) return null;

  return height;
}

function getOwnPaneId() {
  const ownPaneId = processDeps.env.get("TMUX_PANE");
  if (ownPaneId === undefined || ownPaneId === "") return null;
  return ownPaneId;
}

function getEditorChannel({
  editorPaneId,
  tick,
}: {
  editorPaneId: string;
  tick: number;
}) {
  return `lasso-editor-${editorPaneId.replace("%", "")}-${String(tick)}`;
}

async function splitEditorPane(height: number) {
  const tmux = processDeps.env.get("TMUX");
  const ownPaneId = getOwnPaneId();
  if (tmux === undefined || tmux === "" || ownPaneId === null) {
    print.warning(
      "The editor pane is off because lasso is not running inside tmux",
    );
    return;
  }

  const splitResult = await runTmux([
    "split-window",
    "-v",
    "-l",
    String(height),
    "-d",
    "-P",
    "-F",
    "#{pane_id}",
    "-t",
    ownPaneId,
    editorPanePlaceholderCommand,
  ]);
  if (!splitResult.ok) {
    print.warning(
      "The editor pane is off because the window is too short to split it",
    );
    return;
  }

  const editorPaneId = splitResult.value.stdout.trim();
  if (editorPaneId === "") return;

  actions.terminal.setEditorPaneId(editorPaneId);

  await runTmux(["select-pane", "-T", "editor", "-t", editorPaneId]);
}

export async function initEditorPane() {
  if (getState().terminal.isHeadless) return;

  const height = getState().config.editorPaneHeight;
  if (height === null) return;

  await splitEditorPane(height);
}

export async function reconcileEditorPane() {
  if (getState().terminal.isHeadless) return;

  const height = getState().config.editorPaneHeight;
  if (height === null) {
    await closeEditorPane();
    return;
  }

  const editorPaneId = getState().terminal.editorPaneId;
  if (editorPaneId === null) {
    await splitEditorPane(height);
    return;
  }

  await resizePane(editorPaneId, height);
}

export async function resizeEditorPaneOnTerminalResize() {
  if (getState().terminal.isHeadless) return;

  const height = getState().config.editorPaneHeight;
  if (height === null) return;

  const editorPaneId = getState().terminal.editorPaneId;
  if (editorPaneId === null) return;

  const tmuxWindowHeight = await getTmuxWindowHeight(editorPaneId);
  if (tmuxWindowHeight !== null) {
    const didWindowResize =
      tmuxWindowHeight !== getState().terminal.tmuxWindowHeight;
    actions.terminal.setTmuxWindowHeight(tmuxWindowHeight);
    if (!didWindowResize) return;
  }

  if (getState().terminal.isEditorOpen) return;

  await resizePane(editorPaneId, height);
}

export async function openEditorInPane(
  editorPaneId: string,
  editCommand: string,
) {
  const tick = actions.terminal.incrementEditorPaneTick();
  const channel = getEditorChannel({ editorPaneId, tick });

  function cleanup() {
    actions.terminal.setIsEditorOpen(false);
  }

  actions.terminal.setIsEditorOpen(true);
  const respawnResult = await runTmux([
    "respawn-pane",
    "-k",
    "-t",
    editorPaneId,
    `trap 'tmux wait-for -S ${channel}' HUP; ${editCommand}; tmux wait-for -S ${channel}; ${editorPanePlaceholderCommand}`,
  ]);
  if (!respawnResult.ok) {
    cleanup();
    return getMessageFromError(respawnResult.error);
  }

  await runTmux(["select-pane", "-t", editorPaneId]);

  const waitResult = await runTmux(["wait-for", channel]);
  if (!waitResult.ok) {
    cleanup();
    return getMessageFromError(waitResult.error);
  }

  const editorPaneMessage = await restoreEditorPane(editorPaneId);
  cleanup();
  return editorPaneMessage;
}

async function restoreEditorPane(editorPaneId: string) {
  const respawnResult = await runTmux([
    "respawn-pane",
    "-k",
    "-t",
    editorPaneId,
    editorPanePlaceholderCommand,
  ]);
  if (!respawnResult.ok) return getMessageFromError(respawnResult.error);

  const height = getState().config.editorPaneHeight;
  if (height !== null) {
    await resizePane(editorPaneId, height);
  }

  const ownPaneId = getOwnPaneId();
  if (ownPaneId === null) return null;

  await runTmux(["select-pane", "-t", ownPaneId]);

  return null;
}

export async function closeEditorPane() {
  const editorPaneId = getState().terminal.editorPaneId;
  if (editorPaneId === null) return;

  actions.terminal.clearEditorPaneId();

  await runTmux(["kill-pane", "-t", editorPaneId]);
}
