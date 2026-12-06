# 01: Session history is keyed by the session id

**What to build:** One identity for a stored **Conversation**. `session_history` is keyed by `session_id` instead of by a start date, the three child tables reference it, and the timestamp it carries is metadata named `started_at`. In memory the start date stops being a field called `sessionStartDate`: state, `SavedSession` and every storage function take `startedAt` and a session id.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] `session_history` declares `session_id TEXT PRIMARY KEY` and `started_at INTEGER NOT NULL`; `session_start_date` is gone from the schema
- [x] `session_messages`, `session_summaries` and `session_transcript` reference `session_id` with `ON DELETE CASCADE`, and their three indexes follow
- [x] `sessions` gains `forked_from_session_id`, nullable, and `insertSession` writes it
- [x] `loadSessionHistory`, `hasSessionHistory`, `insertSessionHistoryMessages`, `replaceSessionHistory`, `replaceSessionMessagesAndSummaries` and the history-deletion query are keyed by session id
- [x] `SavedSession` and `listSavedSessions` / `listSessionHistoriesWithPreviews` speak in `{ sessionId, startedAt }`
- [x] State holds `startedAt` and `actions.session.setStartedAt`; `conversation.ts` passes the session id rather than a start date
- [x] Tests: a history written and read back by id, two sessions whose histories stay separate, the cascade removing children, and the saved-session list

## Comments

Implemented. `session_history` is `(session_id TEXT PRIMARY KEY, started_at INTEGER NOT NULL)`, the three child tables and their indexes reference `session_id`, and every history function takes the id: `ensureSessionHistoryParent` carries `startedAt` only to seed a new parent row. State holds `startedAt`, `SavedSession` is `{ sessionId, startedAt }`, `sessions` gained `forked_from_session_id` (nullable, written by `insertSession`), and `deleteExpiredSessionHistory` prunes by `started_at`. `deleteExpiredWebpageFiles` prunes against `Date.now()`, since the session start it compared to was the process's own clock read at startup. Tests cover a write read back by id, two sessions kept apart, the cascade, both saved-session orders, and the fixtures moved from a date to an id through `addSavedSession`/`addSavedSessionRows`/`addStoredSession`, which now take `sessionId` first.
