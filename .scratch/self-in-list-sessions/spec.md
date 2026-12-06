# Telling the caller which row is the caller

`list_sessions` returns every live **Session** on the machine as one row each, and a **Session** reading that list has no way to tell which row is itself. The human view already does: `pageLiveSessions()` compares every row against `getState().session.sessionId` and prints ` (this session)` after a match. The model-facing row has no equivalent, so an **Agent** asked "how many other sessions are running" has to know its own id from somewhere else — usually its own prompt, which it may not have — and a `parentSessionId` is only a hint, because a top-level session and its children both appear in the same flat list.

That gap is the whole of this spec. It is one field on one row shape.

## The field

`SessionSummary` gains `isSelf: boolean`, set by `toSessionSummary` from the row it is building and the caller's id, which it takes as an argument beside the `now` it already takes. `listSessions()` supplies `getState().session.sessionId`.

`isSelf` over every row, rather than a lone `selfSessionId` beside the list, because the list is what a reader iterates: a per-row flag is read in the same expression as `sessionId`, needs no second lookup, and cannot go stale against a row that was filtered out.

Rejected: computing the flag inside `list_sessions`'s `execute` and leaving `SessionSummary` alone. That keeps `sessions.ts` free of caller identity, but it puts a second copy of the same rule next to the one `pageLiveSessions` already holds, and the two would drift the first time the marker moves.

Rejected: sorting the caller's row first. Order belongs to the listing (`last_alive_at`), and a marker survives a reader who filters the list before reading it.

## Both readers use it

`pageLiveSessions()` keeps its ` (this session)` marker but reads it from `isSelf` instead of comparing ids, so the comparison exists once, in `toSessionSummary`.

The `list_sessions` description says the caller's own row is marked, because a field the model is never told about is a field it does not use.

## Out of scope

- `list_subagents` and `list_processes`. Both list only what the caller owns — its children and its processes — so every row is already relative to the caller and a marker would be noise.
- `parentSessionId`, which answers a different question: which session started this one, not which row is this one.
- Telling a **Subagent** which row is its parent. It knows the id it was given.
- Adding the caller's id to the tool result as a separate field. A reader that wants its own id can take it from the marked row.

## Tickets

- **01** Mark the caller's own row in `list_sessions` — `isSelf` on `SessionSummary`, `pageLiveSessions` reading it, description and test updates. No blockers.
