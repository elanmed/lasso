# Session keyed by its id: `/resume` becomes `/fork`

## Problem Statement

A **Session** answers to two handles. Its session id is what **Mail**, the **Session registry**, `LASSO_SESSION_ID`, `/sessions`, **Subagents** and **Background processes** use. Its start date is what the stored **Conversation** is keyed by: `session_history` holds the start date as its primary key, and `session_messages`, `session_summaries` and `session_transcript` carry foreign keys onto it. So `/resume`, the "Resume this session with ..." hint and every listing speak in timestamps, while everything that actually addresses a **Session** speaks in ids.

The start date was chosen because a timestamp is unique and a cheap lookup key. The cost has come due: the two handles can disagree, four tables are joined on a number that describes none of them, and the value a user must type is a thirteen-digit integer they have to copy out of a pager.

`/resume` has a second problem. It moves the process onto the target **Session**'s identity, which makes revisiting an old conversation indistinguishable from continuing it: the old conversation can only be read by resuming it, and a branch — "start again from this point but leave the original alone" — has no expression. The only way to keep the original is to not resume it.

## Solution

One identity: a **Session** is keyed by its id in state, in the database, in listings and in command arguments. The moment it began survives as `startedAt`, metadata that orders lists and keys nothing.

`/resume` becomes `/fork`, and forking copies. A new **Session** with a fresh id and a fresh `startedAt` receives the source's **Conversation**, summaries and **Transcript**; the source's rows are never written again. Branching is therefore free and repeatable: fork the same conversation twice and two independent branches exist, with the original exactly as it was.

A fork is not a new mechanism. The process can already end one **Session** and begin another, so a fork is a third target for that machinery — end, begin under a new identity, copy — differing from `/new` only in where the conversation comes from. The copy is written at fork time, so the id the user is handed is addressable, forkable and listable before a single message is sent.

The start date is removed from the schema rather than migrated. The repo is pre-1.0 and takes no compatibility shims, so a `pnpm reset-state` script deletes the state directory, and CHANGELOG states the consequence.

## User Stories

1. As a user ending a **Session**, I want to be told to `/fork` with an id I can copy, so that the hint names a command that exists and a handle I see elsewhere.
2. As a user forking, I want the new id to be real the moment it is printed, so that I can mail it, list it or fork it again without sending a message first.
3. As a user forking an earlier conversation, I want the original left untouched, so that coming back to it later gives me what I had.
4. As a user, I want to fork the same conversation twice into two branches, so that I can try two approaches from one point.
5. As a user mid-conversation, I want to fork my own live **Session**, so that I can branch before doing something I might regret.
6. As a user forking, I want to name a **Session** by id or by its position in the list, so that short lists stay quick and long ones stay exact.
7. As a user, I want `/id` to tell me my **Session**'s address, so that I can hand it to another **Session** without paging a list.
8. As a user who forked, I want `/id` to say what I forked from, so that I can tell a branch from an original.
9. As a user reading `/sessions`, I want the **Session** that was active most recently first, so that ordering follows activity rather than age.
10. As a user reading bare `/fork`, I want the newest conversation first and labelled with its id, so that I can find and copy the id I need.
11. As a user passing a start date, I want a clear rejection, so that I learn the handle changed instead of landing in a wrong **Session**.
12. As a user whose database predates the change, I want one documented command to reset it, so that I am not left with a store that half-works.
13. As a user running that command, I want it to print every path it removed, so that I can see my conversations are gone.
14. As a user, I want the docs to say fork and to stop saying resume, so that I do not look for a command that no longer exists.
15. As a user forking, I want the source's **Mail** and registry row untouched, so that a branch cannot steal another **Session**'s letters.

## Implementation Decisions

**The id is the key.** `session_history` becomes `session_id TEXT PRIMARY KEY` with `started_at INTEGER NOT NULL`; `session_messages`, `session_summaries` and `session_transcript` reference `session_id` with `ON DELETE CASCADE`, and their indexes follow. `session_start_date` exists nowhere. The DDL is rewritten rather than migrated: `CREATE TABLE IF NOT EXISTS` cannot narrow an existing table, and adding a rebuild-and-copy pass for a pre-1.0 store buys a migration habit the repo has not taken on.

**No guard against an old database.** Opening a store written before this change leaves the old tables in place, and because `session_history` already carried a `session_id` column most reads appear to work until a write needs the uniqueness the old schema lacks. The script is the documented answer; the code does not detect and refuse.

**The timestamp is metadata.** State holds `startedAt` rather than `sessionStartDate`, `SavedSession` holds `startedAt`, and every storage function takes a session id instead of a start date. `printSessionStartDate` becomes `printForkHint`.

**Two relations, two columns.** `sessions.parent_session_id` keeps its meaning — the **Session** that spawned this process, subagent lineage, read from `LASSO_PARENT_SESSION_ID`. A fork records its source in a new `sessions.forked_from_session_id`, null for anything that was not forked. "Who spawned me" and "whose conversation I copied" are different questions and get different answers, so `/sessions` and `list_sessions` keep showing spawn lineage while `/id` reports the fork source.

**A fork is a switch with a fresh identity.** End the departing **Session**, begin a new one with `getShortId()` and `startedAt = Date.now()`, then take the snapshot: from state when the source is the **Session** the process is already in, because memory is ahead of what is persisted, and from storage otherwise. The snapshot is then written through the existing `replaceSessionHistory`, which already writes the parent row and all three child tables in one transaction; afterwards the conversation counts as persisted. No new storage function is introduced, and a fork that is never used still exists.

**A fork may target a live Session, including the caller's own.** Both refusals `/resume` carried are deleted — "already in session", which under fork is a coherent request, and "is running as", which protected an in-place write a fork never makes.

**Arguments: exact id or index.** A bare number is an index into the list bare `/fork` prints; anything else must equal an id exactly. A start date is rejected with an error naming the new handle. Prefix matching is not implemented.

**Naming.** `/resume` leaves the command table and `/fork` takes its place, with no alias — the same treatment `/clear` got when it became `/new`. The end-of-session hint prints `Fork this session with /fork <id>`.

**`/id`.** Prints the current session id, and ` (forked from <id>)` when the **Session** records a fork source. It reads state, never the database.

**Ordering.** `/sessions` orders by `last_alive_at` descending, live rows above dead ones, so the most recently active **Session** is first; `startedAt` is written once and never re-stamped by a fork. Bare `/fork` orders by `started_at` descending, which puts the **Session** just left at the top by construction.

**Reset.** `scripts/reset-state.ts`, run as `pnpm reset-state`, deletes the state directory whole — `lasso.db` with its journals, `webpages/` and `debug/` — prints every path it removes, exits non-zero when the directory is absent, and never touches the global config directory or `.lasso/` in the working directory.

**Mail and usage are untouched.** A fork is a new id, so it gets a new mailbox and no mail cursor; letters queued for the source stay with the source. Fork zeroes the per-session counters the way every switch does, and nothing in SQLite attributes spend to a **Session**.

## Testing Decisions

A good test states observable behaviour — what the user sees printed, or what reads back out of storage — and never reaches into the fork's internals. It asserts whole objects and whole strings rather than individual fields, and compares stored rows through the storage seam rather than by SQL.

Seam: the **Slash command** handlers, driven through the existing test context that supplies one in-memory SQLite database, a fake filesystem and a fake environment. `/fork` is called as a command, then observed through state, printed output, and `loadSessionHistory` / `listSavedSessions` read-backs. No test drives the interactive loop, and none exercises process exit beyond the end-of-session call.

Module coverage: storage (history written and read by id, two sessions kept apart, the cascade on delete, the saved-session list in both orders), the session module (fork to a new identity from state and from storage, the source unchanged, forking twice, the persisted-at-fork flag), the commands module (bare `/fork`'s output, an id argument, an index argument, a rejected date, `/id` with and without a fork source, `/sessions` ordering), and the reset script (files removed, output printed, absent directory, config directory untouched).

Prior art: the existing tests for a session switch, for resuming, for the registry's register/deregister pair, and `scripts/copy-server.test.ts` for a script with its own test file.

## Out of Scope

- Migrating an existing database, or detecting one.
- Prefix matching of session ids, or any completion of them.
- Keeping `/resume` as an alias, or any command that continues a **Session** in place.
- Deleting, archiving or marking the source **Session** of a fork.
- Changes to `/history`, which stays the live **Transcript**.
- Forking in headless mode, or any headless change.
- Attributing token usage or cost to a **Session** in SQLite.
- Moving **Mail**, its cursor, or the registry row to the fork.
- Changes to `/new`, subagents, background processes or MCP connections.

## Further Notes

Recorded as [ADR-0017](../../docs/adr/0017-a-session-is-keyed-by-its-id.md), which supersedes the "the start date is the key rather than the session id" decision in [ADR-0015](../../docs/adr/0015-session-history-lives-in-the-database.md) and amends the **Resume** sentence in [ADR-0016](../../docs/adr/0016-a-session-is-an-identity-a-process-hosts.md). `GLOSSARY.md` gains **Fork**, rewrites **Resume**, and stops defining a **Session** by its start date. The originating issue is [issue.md](./issue.md).

Removing a documented command and a stored key is breaking, so CHANGELOG records both and README's command table gains `/fork` and `/id` while losing `/resume`. The reset instruction belongs in the CHANGELOG entry, not only in the script.
