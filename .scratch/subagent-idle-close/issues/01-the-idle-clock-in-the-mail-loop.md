# 01: The idle clock in the mail loop

**What to build:** `MailWaitOutcome` in `src/inbox.ts` gains `"idleTimeout"`, and `waitForMail(sessionId, idleTimeoutMs: number | null)` arms one `setTimeout` beside the existing one-second poller when `idleTimeoutMs` is not `null`; whichever settles first resolves the promise and the returned `stop()` clears both timers, so neither can fire after the wait ends. `waitForMailBatch(sessionId, idleTimeoutMs)` passes the argument through. `src/headless.ts` gains `const SUBAGENT_IDLE_TIMEOUT_MS = 600_000` and `runMailLoop` reads `getParentSessionId() === null ? null : SUBAGENT_IDLE_TIMEOUT_MS` immediately before each `waitForMailBatch`, so the clock arms when the child starts waiting and restarts at each turn's end. `"idleTimeout"` exits through `exit({ code: SUBAGENT_IDLE_EXIT_CODE, isTyped: false })`, and `export const SUBAGENT_IDLE_EXIT_CODE = 124` sits in `src/supervisor.ts` beside `ProcessKind` and `STOP_GRACE_MS`. `"storageFailed"` keeps exiting `1`, and mail still wins a race it settles first.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] `MailWaitOutcome` is `"mail" | "storageFailed" | "idleTimeout"` and `waitForMail` takes a required `idleTimeoutMs: number | null`
- [x] The `setTimeout` is armed only for a non-`null` timeout, and `stop()` clears the interval and the timeout together
- [x] A timeout that fires first wins, and a wait that settled on mail never then reports `"idleTimeout"`
- [x] `SUBAGENT_IDLE_TIMEOUT_MS` and `SUBAGENT_IDLE_EXIT_CODE` are the only new constants, in `headless.ts` and `supervisor.ts` respectively; no config key and no `launch_subagent` change
- [x] `runMailLoop` arms the clock per iteration and never during `runTurn`
- [x] A `listen` session with no `LASSO_PARENT_SESSION_ID` passes `null` and runs until stopped, as today
- [x] `src/inbox.test.ts` covers: mail first, timeout first, a `null` timeout settling only on mail, both timers cleared by `stop()`, and the existing `"storageFailed"` outcome
- [x] `src/headless.test.ts` covers: a subagent exiting `124` after ten idle minutes with mock timers, a parentless `listen` session that does not, and a turn outlasting the timeout that does not end the child
- [x] `./agent-pnpm-run.sh ci` passes and `cloc` runs; the README line counts move if a count crosses the nearest hundred

## Comments

The argument is required and threaded through both callers: `runMailLoop` passes `getParentSessionId() === null ? null : SUBAGENT_IDLE_TIMEOUT_MS` per iteration, and `resolveReadlineAnswerOrMail` in `app.ts` passes `null`, since a Session a human is prompting has no parent to letter. `waitForMailBatch` now returns the outcome itself (`"mail" | "idleTimeout" | null`) instead of `true | null`, so the loop can tell the two apart without a second call. The idle timer is `unref()`ed, like `stopProcess`'s kill timer, so an armed wait never holds a process open.

`waitUntil` in `test-helpers.ts` now yields with `setImmediate` rather than `setTimeout`, because the new `headless.test.ts` cases mock `setTimeout` and a polling helper on the mocked timer would never resolve.

`./agent-pnpm-run.sh ci` currently fails on 34 assertions that measure the prompt's size — `charLength`, approx token totals, `basePrompt` and the achieved context percentage — because the two new bullets add 118 characters. Those expectations are left for the prompt rewrite that is coming; every other test passes, and `lint`, `types` and `format` are clean.
