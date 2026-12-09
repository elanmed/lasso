# Move the session callers onto the new generator

Type: task
Status: resolved
Blocked by: 02, 03

## Goal

The three places that mint a **Session** draw words; the two places that name a debug log and a temp file keep the twelve base64url characters.

## Behavior

- `src/state.ts:166`: the initial id falls back to `generateSessionId()` instead of `getShortId()`.
- `src/sessions.ts:106`: the `/new` and `/fork` id comes from `generateSessionId()`.
- `src/subagents.ts:78`: a child's id comes from `generateSessionId()`.
- `src/utils.ts`: `getShortId()` is untouched, byte for byte, and keeps its two callers — `debug-<id>.log` in `src/app.ts:335` and `lasso-<prefix>-<id>.<ext>` in `src/paths.ts:15`.
- `src/test-helpers.ts`: `setupTestContext` mocks `randomDeps.sessionId()` to `test-uuid`, so every existing fixture id stands. `mockShortId` is untouched and keeps serving the filename tests. A new `mockSessionId(id)` covers the direct sites that deliberately pick an id.
- No other module changes: mail addressing, the `x-opencode-session` header, supervisor ownership and the subagent environment pass an id where they always passed one; only its spelling changes.

## Acceptance criteria

- A session started with no environment id carries a three-word id; a debug log still lands under `debug-<twelve base64url chars>.log`.
- The ~492 existing `test-uuid` expectations pass unedited.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/state.ts`, `src/sessions.ts`, `src/subagents.ts` — callers
- `src/test-helpers.ts` — the `randomDeps.sessionId` mock and `mockSessionId`
- `src/state.test.ts`, `src/app.test.ts`, `src/subagents.test.ts` — a case each proving which generator the artefacts use

## Comments

2026-12-08 — Implemented. `state.ts`, `sessions.ts` and `subagents.ts` draw through `randomDeps.sessionId()`; `getShortId()` and its two filename callers are untouched. `test-helpers.ts` gains `mockSessionId(id)` and an array-based `mockSessionIds(ids)`, and `setupTestContext` mocks the seam to `test-uuid`, so the existing fixture expectations stand — the 23 `mockShortId` calls in the fork and new-session tests became `mockSessionId`. Split proven by three tests: `state.test.ts` resets state with `mockShortId("random-token")` and `mockSessionId("amber-tiger-lantern")` and sees the word id; `config.test.ts` sees `debug-random-token.log`; `subagents.test.ts` sees the child's `LASSO_SESSION_ID` as the drawn id while the token stays random.
