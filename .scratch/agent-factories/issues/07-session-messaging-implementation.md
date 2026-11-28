# Session messaging implementation

Type: task
Status: obsolete
Blocked by: 02

## Goal

Allow any two Lasso sessions on the same machine to exchange durable messages, with no channel abstraction, so a main Agent and its non-blocking subagents can coordinate.

## Behavior

- Open `getStateDir()/lasso.db` through `node:sqlite`, creating the `messages` and `sessions` tables on first use.
- `messages(id INTEGER PRIMARY KEY AUTOINCREMENT, sender_session_id TEXT NOT NULL, recipients TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL)` with `recipients` a JSON array of session IDs.
- `sessions(session_id TEXT PRIMARY KEY, cwd TEXT NOT NULL, started_at INTEGER NOT NULL, last_alive_at INTEGER NOT NULL, last_read_id INTEGER NOT NULL DEFAULT 0, pid INTEGER, parent_session_id TEXT)`.
- A session registers a row at startup and refreshes `last_alive_at` every 15 seconds from its own timer, independent of polling.
- `send_message({ recipients, body })` inserts one row for all recipients and returns its ID; the sender is the running session and cannot be supplied by the agent.
- A read-only tool lists sessions with their ID, working directory, and last activity; a session counts as alive when `last_alive_at` is less than 60 seconds old.
- While idle — `isQuestionPending()` — a session polls every 1 second for rows with `id > last_read_id` whose `recipients` contains its session ID, matched with `json_each`.
- New messages are injected as one user-role turn, each rendered with sender session ID and timestamp, printed to the terminal, and the agent runs immediately; any typed draft is left intact.
- `last_read_id` advances only after injection succeeds.
- On clean exit, delete the session row, remove its ID from `recipients` arrays, and delete message rows left addressed to nobody.
- Delete messages older than 7 days at startup.
- On a database error, print one message and stop polling for the rest of the session.

## Acceptance criteria

- Two sessions registered in the same database exchange messages in both directions, each reading the other's writes.
- A message addressed to several sessions is delivered to each, and one recipient's replies are invisible to the others.
- A session that is mid-turn receives nothing until it next idles, then receives the whole batch as one turn.
- A crashed session is reported as not alive once `last_alive_at` is over 60 seconds old, while a session busy in a long turn stays alive.
- Removing one recipient of a fan-out message leaves it readable by the others, and removing the last recipient deletes the row.
- Concurrent writers never produce a partially written or interleaved message.
- Messages older than 7 days are gone after startup; newer messages and live sessions remain.
- A closed session's row and cursor are gone, and a resumed session starts at cursor 0 as a new address.
- Automated coverage for the schema, the send and list tools, fan-out delivery, cursor advance after injection, heartbeat and liveness, retention, and error handling.

## Answer

Obsolete. Superseded by the implementation tickets in this effort: [11](11-sqlite-foundation.md), [12](12-session-registry.md), and [13](13-messaging-tools-and-inbox.md), which split this work along the build order in [spec.md](../spec.md).
