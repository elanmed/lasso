# Redraw the id when the store already holds it

Type: task
Status: ready-for-agent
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
