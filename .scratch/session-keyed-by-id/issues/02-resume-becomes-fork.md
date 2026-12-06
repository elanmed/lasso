# 02: `/resume` becomes `/fork`, and a fork copies

**What to build:** Continuing an earlier **Conversation** without touching it. `/fork <id>` and `/fork <index>` end the current **Session**, begin a new one with a fresh id and `startedAt`, load the source's **Conversation**, summaries and **Transcript** — from state when the source is the **Session** the process is in, from storage otherwise — and write them under the new id before returning. The source's rows are never written again, and `/resume` disappears from the command table.

**Blocked by:** 01

**Status:** resolved

- [x] `/fork <id>` starts a new **Session** with an id and `startedAt` of its own, and prints both the new id and the id it forked from
- [x] The fork's **Conversation**, summaries and **Transcript** equal the source's, and the source's stored rows are unchanged afterwards
- [x] Forking the **Session** the process is in copies the in-memory conversation, including messages that are not yet persisted
- [x] Forking another **Session** copies its stored history
- [x] The fork is persisted before the command returns, so `loadSessionHistory` and `listSavedSessions` address the new id with no message sent
- [x] The fork's registry row records `forked_from_session_id`, and a session that was not forked records null
- [x] A bare number is an index into the listed sessions and a non-numeric argument must equal an id exactly; a start date is rejected with an error naming the new handle
- [x] Neither refusal survives: the process may fork its own **Session**, and may fork one that is still alive
- [x] The end-of-session hint prints `Fork this session with /fork <id>`
- [x] `/fork` takes `/resume`'s place in the command table and its keypress path, and `/resume` is gone rather than aliased
- [x] Tests: fork from state, fork from storage, fork twice from one source, the source read back unchanged, the persisted-at-fork read-back, an index argument, a rejected date, and the hint string

## Comments

Implemented as `forkSession` in `session.ts`, which reads the snapshot from state when the source is the session the process is in and from `loadSessionHistory` otherwise, then ends, begins with `getShortId()` and `Date.now()` and `forkedFromSessionId: sourceSessionId`, restores, and writes the copy through `replaceSessionHistory` before returning. `fork(args)` matches a session id or an index against the cached list, prints `Forked session: <new> from <source>`, and errors with `No conversation found with session id or index: <arg>`, which is what a start date now gets. Both refusals and `isSessionAlive` (its only caller) are gone.

Review, 2026-12-06 — the two-axis review found the fork was written to the database *after* `beginSession` had cached `savedSessions`, so the id just printed was not in the list bare `/fork` prints and could not be forked in turn: `pnpm reset-state`-era speculation aside, that broke user story 2 outright. The write now happens before `beginSession`, which caches a list that already holds the new row, and `forkSession` hoists `sessionId`/`startedAt` instead of re-reading them out of state, typing the self-snapshot as the exported `SessionHistory`. Tests cover forking a fork (through the command, which is what the cache breaks) and a start-date argument, which resolves to nothing and reports `No conversation found with session id or index`.

The same review removed what the fork made unreachable: `session_mail_cursors` and the durable cursor around it existed so a **Session** that ended and began again under the same id resumed at the right letter, and no id comes back any more, so the copy was written on every read and never read. `setLastReadMailId` and `deleteSessionRecord` are single statements again, `insertSession` leaves `last_read_id` to its column default, the six cursor tests went with the table, and ADR-0016's amendment note records it.

Follow-up — `hasPersistedHistory` outlived its reason. It selected between a whole-conversation `replaceSessionHistory` and an `insertSessionHistoryMessages` delta, and after the write moved ahead of `beginSession` the only thing that set it false was `restoreConversation`, which only `forkSession` calls, after that same write. The flag is gone: `appendConversation` always inserts the delta, `compactConversation` always replaces, and `forkSession` drops the `replaceSessionHistory` return value instead of recording it. The two append tests that modelled a resume into a conversation whose rows already existed went with it, since no key reaches `appendConversation` with rows behind it any more.
