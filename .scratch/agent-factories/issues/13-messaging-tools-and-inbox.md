# Messaging tools and inbox

Type: task
Status: resolved
Blocked by: 12

## Goal

Two sessions on one machine exchange durable messages without a channel abstraction.

## Behavior

- `send_message({ recipients, body })` inserts one row for all recipients, records the sender from the running session, and returns the ID.
- An idle session — `isQuestionPending()` — polls every second for rows with `id > last_read_id` whose `recipients` contains its session ID, via `json_each`.
- A batch is injected as one user-role turn, each message stamped with sender and timestamp, printed to the terminal, any typed draft left intact, then the agent runs.
- `last_read_id` advances only after injection succeeds.
- Clean exit removes the session's ID from every `recipients` array and deletes rows left addressed to nobody.
- Messages older than 7 days are deleted at startup.
- A database error prints once and abandons inbox polling for that prompt; the next prompt tries again.

## Acceptance criteria

- Two sessions exchange messages in both directions.
- A message addressed to several sessions reaches each, and one recipient's replies are invisible to the others.
- A session mid-turn receives nothing until it idles, then receives the batch as one turn.
- A failed injection leaves the cursor unchanged, so the messages replay.
- Removing one recipient of a fan-out message leaves it readable by the others; removing the last deletes the row.
- Concurrent senders never produce a partial or interleaved message.
