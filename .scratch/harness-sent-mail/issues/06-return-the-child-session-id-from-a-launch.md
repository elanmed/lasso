# Return the child session ID from a launch

Type: task
Status: resolved
Blocked by: 01

## Goal

A parent **Session** holds the session ID of the **Subagent** it launched, from the moment of launch, so it can send it **Mail**.

## Behaviour

- State initialisation uses an env var for the session ID when one is present, and generates an ID as today when it is not.
- `launchNonBlockingSubagent` chooses the child's session ID, passes it in that env var beside `LASSO_PARENT_SESSION_ID`, and returns `{"processId":"<id>","sessionId":"<id>"}` as JSON.
- `launch_non_blocking_subagent`'s description says the result carries both IDs; `stop_non_blocking_subagent`'s description says "the process id from the launch result".
- `list_sessions` is unchanged.

## Acceptance criteria

- A launched child registers under the session ID the parent received.
- The launch result parses as JSON with `processId` and `sessionId`.
- A session started without the env var still generates a unique ID.
- `subagents.test.ts` covers the env and the result; `tools.test.ts` covers both descriptions.

## Comments

Grilling, 2026-11-30. The launch description changes the tool string, so the token fixtures in `commands.test.ts` move with it.
## Comments

2026-11-30 — Implemented. `createInitialState` takes `LASSO_SESSION_ID` when it is set, `launchNonBlockingSubagent` chooses the child's id, passes it beside the parent id and returns `{"processId":"…","sessionId":"…"}`; the launch, stop and shared process-id descriptions say so; `list_sessions` is unchanged. Tests: `state.test.ts` (env id), `subagents.test.ts` (env and result), `tools.test.ts` (result and env), plus the tool-list token fixtures in `commands.test.ts`.
