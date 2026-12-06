# 01: End a Session mid-process

**What to build:** One call that ends the running **Session**, usable without exiting the process, and an exit path that is just that call followed by the process exiting. Nothing the user sees changes yet: quitting still deregisters the session, kills its background processes and subagents, and prints `Resume this session with /resume <startDate>`.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] One call ends a **Session**: deregisters its **Session registry** row, stops its heartbeat, kills its **Background processes** and **Subagents**, and prints the resume hint naming its start date when that session has history
- [x] Printing the resume hint is skipped for a **Session** that never wrote history
- [x] Exiting the process performs that call and then exits, and still ends the process exactly once when two exit paths race
- [x] Registry deregistration, heartbeat stop and process killing are no longer three separate process-exit listeners
- [x] Tests cover the end call on a **Session** with background processes and with and without history, and the exit path still ends the session

## Comments

2026-12-06 — Implemented. `endSession({ isTyped })` in `sessions.ts` clears the heartbeat, deletes the registry row, stops every supervised process and prints the resume hint only when `hasSessionHistory(sessionStartDate)` is true, guarded by `state.session.hasEnded` so two exit paths end the session once. `startSessionHeartbeat` records its timer on `state.session.heartbeatTimeout` so the end can clear it; `initInbox` registers the single `process.once("exit")` that calls `endSession`, and `main`'s failure path calls it instead of printing the hint. `exitSession` is now "end the session, close MCP, exit". Tests: `hasSessionHistory` in `storage.test.ts`, `endSession` in `sessions.test.ts`, the exit-hint behaviour in `app.test.ts`, and the headless SIGTERM row deletion keeps passing through the moved listener.
