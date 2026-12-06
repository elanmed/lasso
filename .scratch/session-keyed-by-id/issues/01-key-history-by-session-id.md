# 01: Session history is keyed by the session id

**What to build:** One identity for a stored **Conversation**. `session_history` is keyed by `session_id` instead of by a start date, the three child tables reference it, and the timestamp it carries is metadata named `started_at`. In memory the start date stops being a field called `sessionStartDate`: state, `SavedSession` and every storage function take `startedAt` and a session id.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `session_history` declares `session_id TEXT PRIMARY KEY` and `started_at INTEGER NOT NULL`; `session_start_date` is gone from the schema
- [ ] `session_messages`, `session_summaries` and `session_transcript` reference `session_id` with `ON DELETE CASCADE`, and their three indexes follow
- [ ] `sessions` gains `forked_from_session_id`, nullable, and `insertSession` writes it
- [ ] `loadSessionHistory`, `hasSessionHistory`, `insertSessionHistoryMessages`, `replaceSessionHistory`, `replaceSessionMessagesAndSummaries` and the history-deletion query are keyed by session id
- [ ] `SavedSession` and `listSavedSessions` / `listSessionHistoriesWithPreviews` speak in `{ sessionId, startedAt }`
- [ ] State holds `startedAt` and `actions.session.setStartedAt`; `conversation.ts` passes the session id rather than a start date
- [ ] Tests: a history written and read back by id, two sessions whose histories stay separate, the cascade removing children, and the saved-session list

## Comments
