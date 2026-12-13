import { execaDeps, processDeps } from "./deps.ts";
import { actions, getState } from "./state.ts";
import { tryCatchAsync } from "./utils.ts";

const editorPanePlaceholderCommand = "trap '' INT QUIT; exec sleep infinity";

async function runTmux(args: string[]) {
  return tryCatchAsync(execaDeps.execa("tmux", args));
}

export async function initEditorPane() {
  const height = getState().config.editorPaneHeight;
  if (height === null) return;

  const tmux = processDeps.env.get("TMUX");
  if (tmux === undefined || tmux === "") return;

  const ownPaneId = processDeps.env.get("TMUX_PANE");
  if (ownPaneId === undefined || ownPaneId === "") return;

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
  if (!splitResult.ok) return;

  const editorPaneId = splitResult.value.stdout.trim();
  if (editorPaneId === "") return;

  actions.terminal.setEditorPaneId(editorPaneId);

  await runTmux(["select-pane", "-T", "editor", "-t", editorPaneId]);
}

export async function closeEditorPane() {
  const editorPaneId = getState().terminal.editorPaneId;
  if (editorPaneId === null) return;

  actions.terminal.clearEditorPaneId();

  await runTmux(["kill-pane", "-t", editorPaneId]);
}
