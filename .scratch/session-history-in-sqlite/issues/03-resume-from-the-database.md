# Resume from the database

Type: task
Status: ready-for-agent

## Goal

`/resume` lists and restores saved sessions from rows.

## Behavior

- `state.session.sessionFiles: SessionFileInfo[]` becomes `savedSessions: SavedSession[]`, with `SavedSession = { sessionStartDate, sessionId }`.
- `listSessionFiles()` becomes `listSavedSessions()`, called in the same startup pass and stored on the same action.
- `resumeFromSessionFile(absolutePath)` becomes `resumeFromSession(sessionStartDate)`: `loadSessionHistory`, then `restoreConversation`, then mark the request input tokens stale. Returns `true | false`.
- `pageSavedSessions()` reads `listSessionHistoriesWithPreviews()` once instead of parsing a file per session; the page's output keeps its `- **<idx>**: <startDate>` line and its five bullets per session.
- `/resume <startDate|index>` resolves against `savedSessions` exactly as it resolved against `sessionFiles`: the start date or the zero-based index, newest first.
- `deleteExpiredSessionFiles` is gone; `deleteExpiredWebpageFiles` stays.
- Resuming keeps today's behaviour of writing nothing until the resumed session's first message.

## Acceptance criteria

- `/resume` with no arguments pages each saved session's start date and the first five transcript entries, and prints `No sessions` when there are none.
- `/resume <startDate>` and `/resume <index>` restore the same conversation, with `deepStrictEqual` on messages, summaries and transcript.
- Resuming a start date with no rows prints the existing "No conversation found" error.
- A saved session that only contains an interrupt entry still pages, with no bullets.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/state.ts`, `src/session.ts`, `src/commands.ts`, `src/app.ts`
- `src/commands.test.ts`, `src/session.test.ts`, `src/app.test.ts`, `src/state.test.ts`
- `src/test-helpers.ts` — `addSessionFile` becomes a helper that writes a session's rows
