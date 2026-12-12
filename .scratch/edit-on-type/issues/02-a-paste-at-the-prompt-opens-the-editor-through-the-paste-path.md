# A paste at the prompt opens the editor through the paste path

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

With `editOnType` on, a bracketed paste at the prompt opens the editor with the clipboard appended, exactly as typing `/paste` does, and the pasted characters do not reach either readline or the next prompt.

## Behavior

- Node delivers a bracketed paste as a keypress named `paste-start`, the pasted characters as ordinary keypresses, and a `paste-end`. `paste-start` carries no character, so it never matches the printable branch.
- `initKeypress` handles `paste-start` under the same flag, running the action the `paste` command's keypress form runs: the wrapper around `spawnAndReadEditorContent`, with `includeClipboardSuffix`, and the same fence and question handling after it returns.
- The characters between `paste-start` and `paste-end` arrive while the non-blocking guard is already set, so they spawn no second editor, and the stdin gate has already discarded them before readline.
- With the flag off, `paste-start` falls through untouched and readline handles the paste as it does today.

## Acceptance criteria

- With `editOnType` on, `paste-start` spawns the editor once and the temp file it is given holds the clipboard content and its suffix.
- With `editOnType` on, the keypresses that follow `paste-start` spawn no further editor and leave `rl.line` empty.
- No line reaches readline's history from a paste in this mode.
- With `editOnType` off, `paste-start` spawns nothing and readline keeps its current paste handling.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/commands.ts`
- `src/commands.test.ts`
- `src/test-helpers.ts`
