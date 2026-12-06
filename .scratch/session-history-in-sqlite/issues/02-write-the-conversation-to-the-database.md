# Write the conversation to the database

Type: task
Status: resolved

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

## Answer

`conversation.ts` persists through `storage.ts` and touches no files: `appendConversation`, `compactConversation` and `resetConversation` are synchronous and each writes its delta or its replacement. `persist`, `initSessionFile`, `parseSessionFile`, `resumeFromSessionFile`, `deleteExpiredSessionFiles`, `getSessionDir`, `SessionFileSchema` and `state.session.sessionFilePath` are gone, and `initStateFromFs` prunes with `deleteExpiredSessionHistory(oneDayAgo)` and caches `listSavedSessions()`. The conversation state carries one flag saying whether this session has written its history yet: while it is unset, `appendConversation` replaces the session's rows with the whole conversation, so a resumed session's first append writes the restored rows (and summaries) instead of stacking them behind abandoned rows — the whole-conversation write a single file used to give for free. `interruptContent` moved to `schemas.ts` so `storage.ts` can filter it without a cycle.
