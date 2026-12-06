# Session history tables and their storage functions

Type: task
Status: resolved

## Goal

`lasso.db` holds a **Conversation** and **Transcript** as rows, with the functions that read and write them.

## Behavior

- `src/storage.ts` — the schema gains the four tables from the spec with `ON DELETE CASCADE` from the children to `session_history`, and `PRAGMA foreign_keys = ON` is set beside `journal_mode` and `busy_timeout`.
- `insertSessionHistoryMessages({ sessionStartDate, sessionId, messages, transcript })` — one transaction: `INSERT OR IGNORE` the parent, insert each message with its `role` and its JSON, insert each transcript entry with `createdAt`, `role` and `message`. Returns `true | false`.
- `replaceSessionHistoryMessages({ sessionStartDate, messages })` and `replaceSessionHistorySummaries({ sessionStartDate, summaries })` — delete this session's rows, then insert; each in one transaction.
- `loadSessionHistory(sessionStartDate)` — `{ messages, summaries, transcript } | null`, children ordered by `id`, `null` when the session has no parent row.
- `listSavedSessions()` — `{ sessionStartDate, sessionId }[]`, newest first, from `session_history`.
- `listSessionHistoriesWithPreviews()` — `{ sessionStartDate, sessionId, previews: { role, message }[] }[]`, newest first, five transcript entries per session, `interruptContent` filtered out, in one query.
- `deleteSessionHistory(sessionStartDate)` — one delete of the parent row; `true | false`.
- `deleteExpiredSessionHistory(createdAtBefore)` — one delete of every parent older than the cutoff; returns the number deleted.
- Every function catches its errors, prints them through `print.error`, and returns the `value | null` or `true | false` the spec's callers need.
- Unparseable message JSON is skipped with one `print.error` rather than failing the whole load.

## Acceptance criteria

- A message written with a tool-call `content` array loads back `deepStrictEqual` to what was written.
- A session's messages, summaries and transcript load in insertion order after a replace, never interleaved with another session's rows.
- Two sessions written alternately keep their own rows.
- `deleteSessionHistory` removes the parent and every child row.
- `deleteExpiredSessionHistory` removes only sessions older than the cutoff and reports the count.
- `listSavedSessions` returns newest first.
- The previews query returns five entries per session, skips the interrupt entry, and does not read another session's entries.
- `loadSessionHistory` returns `null` for a start date with no rows.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/storage.ts` — schema, functions
- `src/storage.test.ts` — a `session history` describe beside `mail`, `sessions` and `usage`
- `src/test-helpers.ts` — a helper that writes a session's history for the tests that need an existing session

## Answer

`lasso.db` holds `session_history` and its three children, with `ON DELETE CASCADE` and `PRAGMA foreign_keys = ON` beside the other pragmas. `insertSessionHistoryMessages` appends messages and transcript entries in one transaction after `INSERT OR IGNORE`ing the parent, whose `created_at` is the start date so the one-day retention matches the files'; `replaceSessionHistory` writes all three lists for a session in one transaction, which is how a first write or a resumed conversation lands. `replaceSessionMessagesAndSummaries` writes compaction's messages and summaries in one transaction, and both replace functions create the parent when nothing was appended yet, because the children's foreign key needs it. `loadSessionHistory`, `listSavedSessions` and `listSessionHistoriesWithPreviews` read, the preview taken in one query with `row_number()` and interrupt entries filtered in SQL; `deleteSessionHistory` and `deleteExpiredSessionHistory` delete. A message whose JSON does not parse is skipped with one `print.error`.
