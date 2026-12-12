# Route typed `/edit` and typed `/paste` through the wrapper

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

The typed forms of `/edit` and `/paste` get the same gate, stdout muting and fence handling as the keypress forms, instead of hand-rolling the non-blocking state.

## Behavior

- `src/commands.ts:117-119` (`edit.onTyped`) and `src/commands.ts:177-181` (`paste.onTyped`) call `spawnAndReadEditorContent` between an unmatched `setIsNonBlockingProcessOngoing(true)` / `setIsNonBlockingProcessOngoing(false)` pair, so they never pause stdin, never mute stdout and never touch the fence.
- Both call `wrapToOpenNonBlockingProcess` instead, closing the gate, and lose their own state toggles. `paste.onTyped` passes `{ includeClipboardSuffix: true }` through the callback the way `paste.onKeypress` already does at `src/commands.ts:193-196`.

## Acceptance criteria

- The typed `/edit` and typed `/paste` paths leave `isNonBlockingProcessOngoing` false afterwards, exactly as the keypress paths do.
- Keys typed during either typed path are discarded rather than appearing at the next prompt.
- Output printed while either typed path runs is buffered and flushed on return, as it is for the keypress paths.
- The recorded argument to `wrapToOpenNonBlockingProcess` is the same shape the keypress paths use.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/commands.ts`
- `src/commands.test.ts`
