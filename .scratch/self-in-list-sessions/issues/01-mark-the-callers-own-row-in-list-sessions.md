# Mark the caller's own row in `list_sessions`

Type: task
Status: resolved

## Goal

The `list_sessions` result marks which row is the calling **Session**, so an **Agent** can count the other sessions without knowing its own id. `/sessions` keeps printing ` (this session)` and derives it from the same field.

## Behavior

- `src/sessions.ts`: `SessionSummary` gains `isSelf: boolean`. `toSessionSummary(record, now, currentSessionId)` sets `isSelf` to `record.sessionId === currentSessionId`, taking the caller's id as a required third argument beside `now`. `listSessions()` passes `getState().session.sessionId`.
- `src/commands.ts`: `pageLiveSessions()` drops its `currentSessionId` const and reads `isSelf` for the marker, so the row prints `- **<id>** (this session)` from the flag instead of comparing ids.
- `src/tools.ts`: the `list_sessions` description states that the caller's own row is marked.
- `src/sessions.test.ts`: a case over two records asserts `isSelf` is `true` for the caller's row and `false` for the other.
- `src/tools.test.ts`: the `list_sessions` case asserts `"isSelf":true` on the calling session's row and `"isSelf":false` on the rest of the JSON.
- `src/commands.test.ts`: the `/sessions` paging case still shows ` (this session)` only against the caller's id.

## Acceptance criteria

- A `list_sessions` result marks exactly one row, the caller's, with `isSelf: true`.
- `/sessions` marks the same row with ` (this session)`.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/sessions.ts` — `SessionSummary.isSelf` and `toSessionSummary`
- `src/commands.ts` — `pageLiveSessions`
- `src/tools.ts` — the tool description
- `src/sessions.test.ts`, `src/tools.test.ts`, `src/commands.test.ts`

## Comments

2026-12-08 — Implemented. `SessionSummary.isSelf` is set by `toSessionSummary` from the caller's id, which it now takes as a required third argument beside `now`; `listSessions()` supplies `getState().session.sessionId` and `listSubagents()` supplies the same, so a child row is always `false`. `pageLiveSessions()` dropped its `currentSessionId` const and reads the flag for its marker. The `list_sessions` description says the caller's row is marked. Tests: `sessions.test.ts` gains a two-record case for the flag beside `isSelf` added to the existing expectations; the `list_sessions` case asserts `isSelf: true` on the caller's row and `false` on a second one; `list_subagents`' json expectation carries the `false`. The description's extra 44 characters moved every hardcoded prompt count in `tokens`, `compaction`, `turn`, `printing` and `commands` tests, and the tools pager's `list_sessions` token count from 66 to 81. Counts re-read: source ~10,400, tests ~23,600.
