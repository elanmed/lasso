# Write the conversation to the database

Type: task
Status: ready-for-agent

## Goal

`conversation.ts` persists through `storage.ts` and no longer touches the filesystem.

## Behavior

- `persist()` is deleted. Each mutation writes its own delta inside one transaction, as the spec's Writes section says.
- `appendConversation({ messages, transcript })` — `insertSessionHistoryMessages` with the new messages and transcript entries only, keyed on `getState().session.sessionStartDate` and `getState().session.sessionId`.
- `compactConversation({ messages, summaries })` — `replaceSessionHistoryMessages` then `replaceSessionHistorySummaries`.
- `resetConversation()` — `deleteSessionHistory` for this session, then clear the three arrays in state.
- `restoreConversation` keeps its `{ messages, summaries, transcript }` signature.
- `src/session.ts` — `initSessionFile`, `parseSessionFile`, `resumeFromSessionFile` and `deleteExpiredSessionFiles` are deleted; `initStateFromFs` calls `deleteExpiredSessionHistory(oneDayAgo)` instead, and `state.session.sessionFilePath` plus `actions.session.setFilePath` are deleted.
- `src/paths.ts` — `getSessionDir` is deleted once nothing imports it.
- `src/schemas.ts` — `SessionFileSchema` and `SessionFile` are deleted.
- `src/app.ts` — `initSessionFile()` is no longer called at startup.

## Acceptance criteria

- A turn appends rows rather than rewriting a session file; no `fsDeps.writeFile` call remains on the conversation path.
- Compaction replaces messages and summaries and leaves the transcript untouched.
- `/clear` deletes this session's rows and leaves another session's rows alone.
- The startup pass prunes history older than a day and leaves newer sessions.
- The existing turn, compaction and `/clear` tests pass with the fake database, asserting rows rather than file contents.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/conversation.ts`, `src/session.ts`, `src/app.ts`, `src/state.ts`, `src/paths.ts`, `src/schemas.ts`
- `src/conversation.test.ts`, `src/session.test.ts`, `src/app.test.ts`, `src/state.test.ts`, `src/schemas.test.ts`
- `src/test-helpers.ts` — whatever the rewritten tests share
