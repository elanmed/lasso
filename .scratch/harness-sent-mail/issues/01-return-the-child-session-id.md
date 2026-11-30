# Return the child session id from a non-blocking launch

Type: grilling
Status: resolved

## Question

A parent cannot mail the child it just launched. `launch_non_blocking_subagent` returns only a supervisor process id, `send_mail` addresses **Sessions**, and the child generates its own session id at startup, so the id exists only after the child registers. `list_sessions` lists every session with `sessionId`, `cwd`, `parentSessionId`, `lastAliveAt` and `isAlive`, but nothing marks which row is the caller, so a parent cannot even say "my id" to filter its children.

How should a launcher learn the session id of the child it started, and how should a parent see its own children afterwards? Options: (a) the launcher presets the child's session id (an env var read in state initialisation) and returns it alongside the process id, e.g. `<processId> <sessionId>`; (b) leave the launch result alone and add a `parent` recipient alias in `send_mail` plus an `isSelf` flag on `list_sessions`; (c) prompt-only: tell the parent to poll `list_sessions` and guess the newest session whose `parent_session_id` matches an id it does not know.

## Known facts

- `subagents.ts` already sets `LASSO_PARENT_SESSION_ID` in the child's env, and `sessions.ts` records it as `parent_session_id`. The sessions table also stores `pid`.
- The child's session id is `getShortId()` at state initialisation; nothing passes an id in.
- `send_mail` recipients are raw session id strings; no aliases, no process ids.

## Comments

Grilling, 2026-11-30. The launch result was argued to be the right place: deterministic, no polling, no ambiguity with several children. Deferred as its own issue, with (c) noted as the long-term shape and "after it should be able to tell from `list_sessions`" as the follow-on requirement. Until this lands, the ack/report loop is one-way: the child can reach the parent, the parent cannot answer.

## Answer

The launcher chooses the child's session ID. It passes the ID in an env var that state initialisation reads, the same way `LASSO_PARENT_SESSION_ID` already travels, and the child registers with that ID instead of generating one.

`launch_non_blocking_subagent` returns a JSON object: `{"processId": "1", "sessionId": "abc"}`. This matches `read_process_output`, which already returns several facts as JSON, and it spares the Agent from splitting a string before it calls `stop_non_blocking_subagent`. The launch description states that the result carries both IDs, and the stop description says "the process id from the launch result".

`list_sessions` does not change. The launch result answers the question the parent asks, `parentSessionId` is still in the output for a child whose ID was lost, and a **Resume** allocates a new session ID with no children, so a self-filter would find nothing.

## Comments

Grilling, 2026-11-30. Presetting the ID was chosen over polling `list_sessions` because it is deterministic at launch time and unambiguous with several children. The JSON result was chosen over `1 abc` and over two labelled lines because it needs no parsing. Reporting stays one-way until this lands: the child can reach the parent, the parent cannot answer.
