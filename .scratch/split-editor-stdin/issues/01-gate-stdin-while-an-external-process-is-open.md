# Gate stdin while an external process owns the terminal

Type: task
Status: ready-for-agent

## Goal

Keys typed into the lasso pane while an editor owns the terminal are discarded instead of queuing in the pty and bursting into readline when the editor returns.

## Behavior

- `src/app.ts:375` `initReadline` stops handing `stdin` to readline. It creates a `PassThrough` as readline's input, and a single `stdin` `data` listener forwards each chunk into it, dropping the chunk while the gate is closed. `initStdin`'s `stdin.setRawMode(true)` and `emitKeypressEvents(stdin)` stay on `stdin`, so lasso's own `keypress` listeners are unaffected.
- The terminal slice of `state.ts` gains a gate flag with actions to open and close it. The `stdin` forwarder reads that flag, nothing else.
- `src/printing.ts:538` `wrapToOpenNonBlockingProcess` takes its stdin behaviour as a required argument rather than a `pauseStdin` default. Closing the gate replaces `stdin.pause()`; the editor and paste callers close it, `/record`'s call at `src/commands.ts:425` leaves it open.
- Closing the gate erases the prompt fence via `erasePromptFence()` (`src/printing.ts:307`). Opening it redraws a pending question via `redrawPendingQuestion()` (`src/commands.ts`), matching what the pager commands do after returning.
- `src/app.ts:665` `runUserInput` closes the gate for the duration of the user's shell instead of calling `rl.pause()`/`rl.resume()`.
- `rl.pause()` no longer appears anywhere as an input-gating mechanism.

## Acceptance criteria

- With a question pending and the gate closed, typed printable keys, Enter, ctrl-c and ctrl-z all leave `rl.line` empty and leave the pending `rl.question` unresolved.
- Opening the gate leaves `rl.line` empty; nothing typed while it was closed reappears.
- A partially typed line at the prompt still reaches the editor's initial content, as it does today.
- Opening an external editor erases the `-- Input --` fence, and returning redraws the prompt line.
- A `!cmd` at the prompt discards keys typed while the shell runs; the next prompt is empty afterwards.
- `/record` still stops on Enter, because its gate stays open.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/app.ts`
- `src/app.test.ts`
- `src/printing.ts`
- `src/printing.test.ts`
- `src/commands.ts`
- `src/commands.test.ts`
- `src/state.ts`
- `src/state.test.ts`
- `src/test-helpers.ts`
