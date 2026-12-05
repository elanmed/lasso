# Session history in SQLite

The **Conversation** and **Transcript** of a **Session** are stored as rows in `lasso.db`, beside **Mail**, usage and the **Session registry**, instead of one JSON file per session.

## Why

- The session file is rewritten in full on every step: a 1 MB file per step for a long conversation.
- A crash mid-write can truncate the file, and with it the whole session.
- `/resume` parses every file to build its previews, so listing costs the size of the history.
- The state directory already holds `lasso.db` with WAL, busy timeout and one pruning story; the file is a second storage path with its own retention code.

## Shape

A parent row per saved session, keyed by the **session start date**, because the session id changes on every resume and the start date is what `/resume` takes:

- `session_history(session_start_date INTEGER PRIMARY KEY, session_id TEXT NOT NULL, created_at INTEGER NOT NULL)`
- `session_messages(session_start_date, id, role, message)` — one row per `ModelMessage`, the message verbatim as JSON, `role` extracted, ordered by `id`
- `session_summaries(session_start_date, id, compacted, compacted_at, tokens)` — one row per **Summary**
- `session_transcript(session_start_date, id, created_at, role, message)` — one row per **Transcript** entry

The children reference the parent with `ON DELETE CASCADE`, so `/clear` and pruning are one delete each. `PRAGMA foreign_keys = ON` joins the pragmas the connection already sets. All of it lives in `storage.ts` with the other SQL.

## Writes

Only the delta is written per step, in one transaction each:

- `appendConversation` — `INSERT OR IGNORE` the parent row, then insert the new messages and the new transcript entries.
- `compactConversation` — replace this session's messages and summaries.
- `resetConversation` (`/clear`) — delete the parent row; the cascade takes the children.

Messages are ordered by their autoincrement `id`, so a replacement keeps the conversation in order without renumbering anything.

Writes stay synchronous: `node:sqlite` is `DatabaseSync` and the rest of `storage.ts` already writes this way, and a per-step delta is a handful of rows.

## Reads

- `listSavedSessions()` returns this machine's saved sessions newest first, read once at startup into `state.session.savedSessions` exactly as `sessionFiles` is today.
- The `/resume` preview is one query: the first five transcript entries per session, interrupt entries filtered out, taken with `row_number() OVER (PARTITION BY session_start_date ORDER BY id)`.
- `loadSessionHistory(sessionStartDate)` returns `{ messages, summaries, transcript }` for `restoreConversation`.
- `/resume <startDate|index>`, `/history`, the command surface and the printed `Resume this session with /resume <startDate>` line are unchanged.

## Retention

One day, unchanged: `deleteExpiredSessionHistory(cutoff)` replaces `deleteExpiredSessionFiles` in the same startup pass. `/clear` deletes this session's history outright.

`session-*.json` files left by an earlier version are ignored. This is pre-1.0, so there is no import, and no code that deletes them.

## Removed

`state.session.sessionFilePath`, `initSessionFile`, `getSessionDir`, `SessionFileSchema`, `parseSessionFile`, `resumeFromSessionFile`, `deleteExpiredSessionFiles`, and the `fsDeps` calls behind them.

## Non-goals

- No `/clear` that starts a new session — that decision is [its own ticket](../clear-starts-a-new-session/issues/01-clear-starts-a-new-session.md).
- No migration, export or import of `session-*.json`.
- No cross-session search, no message-level query tool for the agent.
