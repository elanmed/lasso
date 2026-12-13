# Open the editor in the pane

Type: task
Status: ready-for-agent

## Goal

Every way of reaching the editor — a printable keypress at the prompt, the `edit` keymap, `/edit`, the typed-edit path, the paste path — opens the user's editor on the temp file inside the pane below lasso, puts the focus there, waits for it to close, puts the focus back, and leaves the pane blank again. The draft comes back into lasso exactly as it does today.

## Behavior

- Prefactor first: `spawnAndReadEditorContent` in `src/commands.ts` keeps the temp-file dance but hands the running of the command to a function that takes the resolved command string and returns when the editor is done. The full-screen path is that function with `stdio: "inherit"`; nothing about `getEditCommand`, the mtime comparison, the trim comparison or `setEditorInputValue` moves.
- `src/editorPane.ts` gains an open and a close. Open runs `tmux respawn-pane -k -t <id> '<editCommand>; tmux wait-for -S <channel>'`, then `select-pane -t <id>`, then blocks on `tmux wait-for <channel>`. Close runs `respawn-pane -k -t <id> <placeholder>`, then `select-pane -t <own pane>`.
- The command string is resolved by `getEditCommand` in lasso's own process and passed whole into the pane, so `$EDITOR`, `$LASSO_EDIT` and `__FILE__` keep their current meaning; the pane's own environment is the tmux server's and is never asked to expand anything.
- The channel is `lasso-editor-<pane id without the %>-<generation>`, where the generation is a counter in the terminal slice incremented per open. `tmux wait-for -S` queues a signal, so a generation is what stops a signal left over from an earlier dead lasso from waking this open.
- Focus returns to the pane named by `TMUX_PANE`. A failing `select-pane` while returning is swallowed; waiting to open and the editor's own exit are unaffected by where the focus is.
- The stdin gate and `bufferedStdoutWhileEditorOpen` behaviour stay as they are for the full-screen path: keys typed into lasso's pane while the editor is open are discarded, and the prompt fence is erased and redrawn around the edit.
- Any caller of `spawnAndReadEditorContent` keeps its current shape, including the `includeClipboardSuffix` option.

## Acceptance criteria

- Opening the editor runs, in order, `["respawn-pane", "-k", "-t", "%4", "nvim '/tmp/lasso-editor-abc.md'; tmux wait-for -S lasso-editor-4-1"]`, `["select-pane", "-t", "%4"]`, `["wait-for", "lasso-editor-4-1"]`, then `["respawn-pane", "-k", "-t", "%4", "trap '' INT QUIT; exec sleep infinity"]` and `["select-pane", "-t", "%3"]`.
- A second open in the same run uses generation `2`, and the generation survives nothing else — it is not reset by a `/new`.
- A signal already queued for this open's channel does not skip the wait: the wait returns and the placeholder is restored after the editor exits, never before the respawn.
- An editor that changes nothing returns `null` and restores the placeholder and the focus.
- An editor that empties the file returns `null` and leaves `editorInputValue` as it was, as today.
- A draft containing the message-queue delimiter still splits into a queue after an edit made in the pane.
- With no pane id in state, `spawnAndReadEditorContent` takes the full-screen path and calls `execaDeps.execa` with no tmux command.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/commands.ts`
- `src/commands.test.ts`
- `src/editorPane.ts`
- `src/editorPane.test.ts`
- `src/state.ts`
- `src/state.test.ts`
- `src/app.ts`
- `src/app.test.ts`
