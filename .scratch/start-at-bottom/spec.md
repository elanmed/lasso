# Start at the bottom of the screen

## Problem

lasso prints from wherever the shell left the cursor, so on launch it fills the window top-down and the prompt only reaches the bottom row after the screen is full. The prompt should start on the bottom row and the transcript grow upward from there.

## Where it could live

- **Terminal config**: not possible. WezTerm — like every other terminal — places the cursor wherever the program's writes leave it, so `scrollback_lines`, `window_padding` and cursor style don't help. Only the writer can pad.
- **Shell wrapper**: a `lasso()` function that prints `LINES - 1` newlines before calling `command lasso` gets the same visual result for free, but only when lasso is started from an interactive shell with `$LINES` set — not from `tmux new-window lasso`, a launcher, or a script.
- **lasso itself**: chosen, because it costs about fifteen lines and covers every launch path.

## Decisions

- The pad runs **once at boot**, before the first loading-spinner frame. Bottom anchoring afterwards is a consequence of ordinary scrolling: with the cursor on the last row, each new line pushes the transcript up.
- It writes `"\n".repeat(rows)`, not `rows - 1`. The cursor's starting row is unknown without a `\x1b[6n` query, and `rows` newlines land on the last row from any starting row, at the cost of a little over-scroll.
- **No screen clear.** The command that launched lasso and its output scroll into scrollback rather than vanishing.
- **No re-anchoring on resize or on `fg` after ctrl-z.** tmux keeps a shrinking pane's lines in its own history and restores them when the pane grows, so the transcript stays put; re-padding on every grow would emit a screen of newlines, jump the view and burn scrollback for the one case where the window grows taller than the transcript.
- Headless modes never reach `runInteractive`, so they are untouched.
