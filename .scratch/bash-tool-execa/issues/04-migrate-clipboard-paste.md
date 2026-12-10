# Migrate the clipboard paste command

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

The clipboard read behind paste goes through `execa`, and the pasted text arrives exactly as it does today.

## Behavior

- `src/commands.ts:628` replaces `tryCatchAsync(childProcessDeps.exec(pasteCmd))` with `tryCatchAsync(execa(pasteCmd, [], { shell: true, stripFinalNewline: false }))`, because `pasteCmd` is a platform command line (`pbpaste`, `xclip -selection clipboard -o`) rather than a file and arguments.
- The result's `stdout` is what gets inserted, so `stripFinalNewline: false` is what keeps a trailing newline reaching the input the way it does now.
- `src/commands.test.ts` moves its paste assertions from `mockExecCalls` at `:1572` to `mockExecaCalls`.

## Acceptance criteria

- `stdout: "clip\n"` inserts `clip\n`, not `clip`.
- A rejected command leaves the input untouched and prints the same error as today.
- The recorded call is the platform command line.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/commands.ts`
- `src/commands.test.ts`
