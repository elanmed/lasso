# Mail contract

Type: grilling
Status: resolved

## Question

Given one durable shared channel per effort and explicit read/post operations for the main Agent and non-blocking subagents, what mail semantics should it provide? Resolve mail identity, authorship, ordering, how participants read new or prior mail, and how the channel conveys failures.

## Answer

There is no channel. Mail is direct, between **Sessions**, over one SQLite database shared by every Lasso process on the machine. Mail is addressed to one or more session IDs; delivery fans out, and recipients never see each other's replies.

**Storage.** SQLite at `getStateDir()/lasso.db`, opened through `node:sqlite` (bundled SQLite 3.54.1, no native dependency). Two tables:

- `mail(id INTEGER PRIMARY KEY AUTOINCREMENT, sender_session_id TEXT NOT NULL, recipients TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL)`, where `recipients` is a JSON array of session IDs.
- `sessions(session_id TEXT PRIMARY KEY, cwd TEXT NOT NULL, started_at INTEGER NOT NULL, last_alive_at INTEGER NOT NULL, last_read_id INTEGER NOT NULL DEFAULT 0, pid INTEGER, parent_session_id TEXT)`, where `pid` and `parent_session_id` let a launcher map a non-blocking subagent process to its session row and list its own non-blocking subagents.

Fan-out is one mail row addressed to many sessions, so posting is a single `INSERT`. Closing a session removes its ID from every `recipients` array it appears in and deletes rows left with an empty array; the mail row therefore survives for peers when it was addressed to more than one session.

**Addressing.** A session ID is the address. Resuming a session allocates a new session ID, so a resumed session is a new address that carries no inbox.

**Sending.** A `send_mail({ recipients, body })` tool inserts one mail row for all recipients and returns its ID. Sender is implicit — taken from the running session — so authorship cannot be forged.

**Receiving.** A session polls only while it is idle, defined as `isQuestionPending()`: blocked at the prompt waiting for user input. The poll runs every 1 second and reads rows where `id > last_read_id` and the session ID appears in `recipients` (matched with `json_each`, not `LIKE`). Mail arriving mid-turn wait for the next idle window; there is no mid-turn interrupt.

A batch of new mail is injected as a single user-role turn, each item rendered with its sender session ID and timestamp, and also printed to the terminal so the human can follow an agent run they did not trigger. The agent runs immediately on injection, leaving any typed draft intact. `last_read_id` advances only after injection succeeds, so a crash mid-delivery replays rather than drops.

**Discovery.** Sessions register on startup and are listed with a read-only tool showing session ID, working directory, and last heartbeat. Liveness is inferred, never asserted: nobody marks anyone dead, a peer reads `last_alive_at`. A heartbeat timer refreshes it every 15 seconds independently of polling, so a session blocked in a long turn is not mistaken for a dead one; a session counts as gone once `last_alive_at` is more than 60 seconds old. A clean exit deletes the session row, which clears its cursor in the same statement. There is no idle/busy state — durable mail does not need its receiver to be ready.

**Retention.** Mail older than 7 days are deleted on startup.

**Failures.** If the database is locked, unreadable, or corrupt, Lasso prints one clear error and stops polling for the remainder of that session rather than failing once per second or crashing the session.

**Out of scope.** Channels, live push updates, a delete command, cross-machine delivery, and per-item read receipts (the cursor is the only delivery bookkeeping).

## Comments

- 2026-11-30 — The **Receiving** rule above is superseded by [ADR 0008](../../../docs/adr/0008-deliver-mail-at-the-step-boundary.md). The poller still runs only while idle and still ends the prompt, but it no longer delivers: it starts a **Turn** with no user input of its own, and that Turn's `prepareStep` delivers the batch, so Mail arriving mid-Turn is Delivered at the next step boundary. "There is no mid-turn interrupt" still holds — no step is aborted. Work is tracked in `.scratch/mail-delivery-point/issues/01-deliver-mail-at-the-step-boundary.md`.
- 2026-11-30 — **Sending** is no longer tool-only. A non-blocking **Subagent**'s parent receives harness-written **Reports** (start, changed files per step, finish or failure) without the child's **Agent** writing anything, and a **Blocking subagent** writes and receives none. The mechanism is in [ADR 0009](../../../docs/adr/0009-harness-writes-the-reports.md), and the prompt wording it replaces is tracked in `.scratch/harness-sent-mail/issues/07-prompts-silent-and-the-record.md`.
