# Gate stdin while an external process owns the terminal

## Problem

An editor launched from `LASSO_EDIT` in a tmux split pane leaves the lasso pane focusable. Keys typed there during the editor session are not echoed (readline writes through `mutedStdout`, which drops output while `isNonBlockingProcessOngoing`), but they queue in the pane's pty and arrive at readline in one burst when the editor returns.

## What the experiments showed

Driven against a real pty, three candidate mechanisms:

- `rl.pause()` plus a discard listener on `stdin`: the discard listener receives each chunk and **readline buffers it anyway** (`rl.line === "abc"`). Readline does not ignore input while paused, so pausing cannot keep keys away from the prompt.
- `stdin.pause()` alone: nothing reads, the bytes queue in the pty and flush on resume. This is the behaviour being reported.
- A gate: `stdin.on("data")` forwards chunks into a `PassThrough` that is readline's input, and drops them while the gate is closed. `rl.line === ""` throughout, and a swallowed Enter resolves nothing.

The gate is the mechanism. `rl.pause()` stops gating input for the whole app.

## Decisions

- The fix lives in lasso, unconditional, no config flag. `LASSO_EDIT` and the tmux wrapper are untouched.
- Keys typed while the gate is closed are discarded, so Enter cannot submit and ctrl-c/ctrl-z cannot abort an invisible target. The pane is fully inert.
- The `-- Input --` fence is erased when the gate closes and the prompt is redrawn when it opens, matching the mail-wake shape.
- The stdin gate stays open for `/record`, which needs readline to receive the Enter that stops a recording. Gate state and discard are one knob, not two.
- `!cmd` closes the gate too, replacing its `rl.pause()`/`rl.resume()`. Without that, the gate would buffer shell keystrokes and dump them into the next prompt — a leak `rl.pause()` did not have.
- Typed `/edit` and typed `/paste` currently bypass `wrapToOpenNonBlockingProcess` and hand-roll the state toggles, so they never pause or mute at all. They go through the wrapper.

## Known gaps, deliberately out of scope

- `openWithPager` (~20 call sites) is not wrapped: no gate, no mute. Any pager run in a split has the same queue-and-flush. Wrapping it changes when pager output appears relative to streaming tokens, which is a separate change with a much larger blast radius.
- `/record` keeps its current queue-and-flush, because its Enter has to reach readline.

## Tickets

- `01` — the gate and the fence, for callers that already use the wrapper.
- `02` — route typed `/edit` and typed `/paste` through the wrapper. Blocked by `01`.
