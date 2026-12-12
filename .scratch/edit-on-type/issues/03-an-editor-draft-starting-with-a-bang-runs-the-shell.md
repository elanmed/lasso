# An editor draft starting with a bang runs the shell

Type: task
Status: ready-for-agent
Blocked by: None (can start immediately)

## Goal

A single-line editor draft that starts with `!` runs the user's shell, prints the same `$ cmd` line the readline form prints, and is never sent to the model — with `editOnType` on or off, and while lasso initializes.

## Behavior

- `resolveEditorInput` checks the parsed draft with `shouldExecuteUserInput` and runs `executeUserInput`, the path the readline branch already uses, instead of returning the draft as a message.
- A draft that starts with `!` and runs onto a second line stays a message: readline can never produce a newline, and the shell is not the right home for one.
- No transcript entry is appended for a consumed `!` draft, so the transcript matches what the readline path records.
- The drafts queued behind a message-queue delimiter are unaffected: each is checked as `resolveEditorInput` reaches it, so `!cmd` in one queue slot runs and the next slot still arrives.

## Acceptance criteria

- A draft of `!echo hi` runs the user's shell, and the printed line is the same blue `$` and grey `echo hi` the readline form prints.
- The conversation gains no user message for that draft, and therefore no turn runs for it.
- The same draft behaves the same way while initializing, and with `editOnType` both on and off.
- A draft of `echo !hi` is still sent to the model as one message.
- A multi-line draft whose first line starts with `!` is still sent as one message.
- A draft of `hello` then the delimiter then `!echo hi` sends `hello` as one message and runs the shell for the second slot.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/app.ts`
- `src/app.test.ts`
- `src/test-helpers.ts`
