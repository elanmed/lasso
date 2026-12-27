# A terminal resize resizes the editor pane

The **Editor pane** is split `editorPaneHeight` rows tall once, at startup, and `/reload` reconciles it with `resize-pane -t <id> -y <height>`. A resize of the terminal window is not reconciled: tmux rescales the panes in proportion, so a ten-row editor pane drifts taller as the terminal grows and slimmer as it shrinks, and the flat row count the user configured comes back only on the next reload or editor close.

## Solution

The existing `stdout` `"resize"` event — the one `initStdout` already mirrors onto `mutedStdout` for the prompt redraw — also issues `resize-pane -t <editorPaneId> -y <editorPaneHeight>`, the command reload runs. The pane holds its configured height for the whole run. The rule is off while headless, while `editorPaneHeight` is `null`, while no pane is held, and while an editor is open in the pane.

## Decisions

- **The configured height, not a share of the window.** A percentage would drift from the flat row count the setting is written in; the reload rule and the resize rule stay one rule.
- **One `resize-pane` per event, no debounce.** Each call is a cheap short-lived process that sets the same height, so the last one wins and the handler carries no timer state.
- **An open editor pauses the rule.** The event fires while lasso is blocked on `wait-for` mid-edit, and moving the pane under the cursor redraws or clips the editor; `restoreEditorPane` re-applies the height as the editor closes, so nothing is lost.
- **Only an open editor pauses it.** The pager, a recording and a pending question leave the rule on: they borrow lasso's own pane, and the blank editor pane below keeps its height.
- **A resize never splits.** No pane held means no call — a window too short at startup stays unsplit (ADR 0022: the lost pane is not repaired) and `editorPaneHeight: null` stays off.
- **A failed resize is swallowed.** A terminal dragged through too-short states makes `resize-pane` fail; keeping the pane id without a warning lets the next event heal it and keeps the display quiet during a drag.
- **Terminal state gains an editor-open flag**, since `editorPaneTick` counts opens but says nothing about whether one is still open.

## Testing Decisions

Tests drive the existing `stdout` `"resize"` / `mutedStdout` seam and the tmux mock, asserting the whole tmux call list and the printed output:

- a resize with a held pane issues one `resize-pane` at the configured height;
- a resize while an editor is open issues no tmux call;
- a resize with no pane held, with `editorPaneHeight: null`, and while headless issues no tmux call;
- a failing `resize-pane` keeps the pane id and prints nothing.

Prior art: the `reconcileEditorPane` suite in the editor pane tests (held pane, failing resize, off height, headless) and the existing readline resize test in the app suite.

## Out of Scope

- Splitting a pane on resize, or otherwise repairing a lost pane.
- Proportional or percentage heights.
- Debouncing or throttling resize events.
- Resizing anything but the editor pane; lasso owns neither its own pane nor the window size.
- Reshaping the pane's width, which tmux already resizes with the window.

## Further Notes

Contradicts ADR 0022's "it never splits, resizes or recreates again: a user who drags the pane to six rows keeps six rows" — worth reopening, since reload already resizes the pane and the terminal resize now follows the configured height too; a manual drag lasts until the next resize or reload. No new glossary term is needed: the change uses the existing **Editor pane** vocabulary and adds no concept.
