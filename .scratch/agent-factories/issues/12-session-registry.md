# Session registry

Type: task
Status: resolved
Blocked by: 11

## Goal

Make sessions discoverable and give liveness an honest source.

## Behavior

- A session inserts its `sessions` row at startup with `cwd`, `started_at`, `pid`, and `parent_session_id` from the environment when present.
- A timer refreshes `last_alive_at` every 15 seconds, independent of polling and of whether a turn is running.
- A session counts as alive while `last_alive_at` is under 60 seconds old.
- `list_sessions` returns session ID, cwd, last heartbeat, and parent.
- Clean exit deletes the row.

## Acceptance criteria

- A started session appears in `list_sessions` with its cwd and parent.
- A session blocked in a long turn stays alive past 60 seconds.
- A session whose heartbeats stop reads as gone after 60 seconds.
- Exiting removes the row, and a heartbeat timer never keeps the process alive on its own.
