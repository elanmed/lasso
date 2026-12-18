# /reload applies a changed `editorPaneHeight`

Type: task
Status: ready-for-agent
Blocked by: none

## Goal

Changing `editorPaneHeight` and reloading leaves the tmux editor pane matching the config the reload applied: created when it was off and is now on, resized when it is already there, closed when it is turned off.

## Behavior

- `src/editorPane.ts` gains an exported reconcile function — the pane's answer to a config that may have changed — and `src/app.ts` calls it from `initStateRepeatable` in the same `Promise.all` as `initMcpState()` and `initStateFromFs()`, after the config is applied.
- It reads the height from `getState().config.editorPaneHeight` and the pane from `getState().terminal.editorPaneId`, and takes exactly one of four paths:
  - Headless, or the height is `null` with no pane id: nothing, and no tmux call.
  - The height is `null` and a pane id is held: `closeEditorPane()`, which kills the pane and clears the id, so a later editor open falls back to the full-screen path.
  - The height is set and no pane id is held: the same split-and-title path `initEditorPane` takes at startup, including its warning when `TMUX` is unset and its warning when the split is refused, both printed again on each reload that still cannot place the pane.
  - The height is set and a pane id is held: `tmux resize-pane -t <id> -y <height>`, with failures swallowed so a pane that vanished under lasso does not fail the reload.
- The height is not remembered in state, so a reload of a live pane issues its `resize-pane` even when the height did not change.
- Only `initState` calls `initEditorPane`; the reconcile path never re-splits a pane whose id is still held, so a session cannot end up with two editor panes.
- `closeEditorPane` and `openEditorInPane` keep their current shape, and `src/exit.ts` is untouched.

## Acceptance criteria

- With no pane id and `editorPaneHeight: 10` inside tmux, a reload runs `["split-window", "-v", "-l", "10", "-d", "-P", "-F", "#{pane_id}", "-t", "%3", "trap '' INT QUIT; exec tail -f /dev/null"]` then `["select-pane", "-T", "editor", "-t", "%4"]`, and stores `%4`.
- With pane `%4` held and `editorPaneHeight` reloaded to `20`, a reload runs exactly `[["resize-pane", "-t", "%4", "-y", "20"]]` and the pane id stays `%4`.
- With pane `%4` held and `editorPaneHeight` reloaded to `null`, a reload runs exactly `[["kill-pane", "-t", "%4"]]`, leaves the pane id `null`, and a later editor open takes the full-screen path.
- With `editorPaneHeight` set and `TMUX` unset, a reload makes no tmux call and prints the not-inside-tmux warning once.
- A reload with `editorPaneHeight: null` and no pane id makes no tmux call and prints nothing.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/editorPane.ts`
- `src/editorPane.test.ts`
- `src/app.ts`
- `src/app.test.ts`
