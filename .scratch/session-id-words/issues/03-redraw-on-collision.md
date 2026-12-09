# Redraw the id when the store already holds it

Type: task
Status: resolved
Blocked by: 02

## Goal

A session never registers under an id the store already holds, and the id it registers under is the id it runs with.

## Behavior

- `src/storage.ts`: gains `sessionIdExists(sessionId: string)`, a `runValue` read against `sessions.session_id` returning `true`, `false`, or `null` when the read fails.
- The check is a query rather than a failed insert because `insertSession` reports every failure as one `false` — a primary-key conflict is indistinguishable from a broken database, so a retry driven by its return value would redraw on a locked file.
- `src/sessions.ts`: the registration path redraws while `sessionIdExists` reports the id is taken, and `setState`s the redrawn id before registering, so the running **Session** carries the id that landed in the store.
- An id arriving through `LASSO_SESSION_ID` skips the loop: it is the id a parent is addressing, and redrawing it would break the report the parent waits for.
- A `sessionIdExists` that returns `null` leaves the session registered under the id it started with rather than looping.
- `src/sessions.test.ts`: a stored row collides, registration redraws, the row that lands is the redrawn id, and `getState().session.sessionId` afterwards is that id.
- `src/sessions.test.ts`: an env-supplied id is kept even when the store already holds it.
- `src/storage.test.ts`: `sessionIdExists` is `true` for a stored row, `false` for one never inserted, `null` when the read fails.

## Acceptance criteria

- Two sessions never share a registered id, and a redraw leaves the session's state carrying the id that registered.
- A subagent's `LASSO_SESSION_ID` is never redrawn.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/storage.ts`, `src/storage.test.ts` — `sessionIdExists`
- `src/sessions.ts`, `src/sessions.test.ts` — the redraw loop

## Comments

2026-12-08 — Implemented. `storage.ts` gains `sessionIdExists` (a `runValue` read, so a failed read returns `null`); `sessions.ts` gains `findFreeSessionId`, which redraws while the store holds the id, and `adoptFreeSessionId`, which `setState`s the winner so the running session carries what registered. `startSession` skips the redraw when `LASSO_SESSION_ID` is set, and `switchTo` draws through the same check. Tests: `sessionIdExists` true, false and failing; `startSession` redrawing a stored id and leaving state on the redrawn one; and an env-supplied id kept even when the store already holds it. The failing-database `startSession` test gained the `Failed to check the session id` line its output now carries.

Code review, two findings. **Fixed:** `sessionIdExists` queried only `sessions`, which `releaseSession` empties at exit, so a new session could take the id a finished one still owned in `session_history` — `/fork` then resolved to a conversation the new session never wrote. It now unions `sessions` and `session_history` under one `LIMIT 1`, with a storage case for an id only a finished session held and a `startSession` case for the redraw that follows. That fix made two tests hang, because they persist history under `test-uuid` and then switch sessions while the fixture mock returned `test-uuid` for every draw; both now mock a sequence, and the `/new` one now covers the `switchTo` redraw the Spec axis called untested. **Declined:** a subagent's id is drawn by `launchSubagent` and never checked — at a few thousand stored sessions the odds are around one in a million and the failure is a child that runs unregistered, which was judged not worth the extra query on every launch. The env-skip in `startSession` and the re-read of `LASSO_SESSION_ID` it needs were reviewed and deliberately left.
