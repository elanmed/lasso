# Fall back to the full-screen editor once

Type: task
Status: ready-for-agent

## Goal

Whether the pane never arrives or disappears mid-session, lasso says so exactly once and keeps working: the editor covers the screen for the rest of the run, and lasso never re-splits to get its pane back.

## Behavior

- Startup refusal: when `editorPaneHeight` is set but `TMUX` is unset, or the split itself rejects, `src/editorPane.ts` leaves no pane id in state and lasso prints one warning naming the reason — no tmux to split in, or a window too short for the split. Everything else about the run is unchanged.
- Mid-session loss: an open finds the pane gone or a tmux command rejects. The failure is detected by the commands themselves rejecting rather than by a separate liveness probe, so a dead pane costs no extra round trip. On the first such failure lasso clears the pane id, prints one warning saying the editor pane is gone and the editor will cover the screen, and runs that open through the full-screen path.
- After either, the pane is never recreated, re-split, or resurrected, and no further warning is printed: the warning describes a state, not each failed attempt.
- A failing `kill-pane` on exit, with an id that no longer exists, stays silent — it is cleanup of something already gone, not a failure worth telling the user about.
- The rest of the pane's lifetime is untouched: `/new`, `/fork` and `/reload` neither recreate nor kill it, because the pane's lifetime is the process.

## Acceptance criteria

- With the height set and `TMUX` unset, no tmux command runs and one warning is printed before the first prompt.
- With the height set and `split-window` rejecting, one warning is printed, no pane id is stored, and the editor opens full-screen.
- With a pane id in state and `respawn-pane` rejecting, one warning is printed, `editorPaneId` becomes `null`, that open runs the full-screen path, and a second open prints no further warning.
- After the fallback, exiting runs no `kill-pane`.
- A `kill-pane` that rejects during exit prints nothing and does not change the exit code.
- `/new` with a live pane runs no tmux command at all.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/editorPane.ts`
- `src/editorPane.test.ts`
- `src/commands.ts`
- `src/commands.test.ts`
- `src/state.ts`
- `src/state.test.ts`
- `src/exit.ts`
- `src/exit.test.ts`
