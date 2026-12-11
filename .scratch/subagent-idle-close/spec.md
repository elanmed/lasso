# A subagent closes itself after ten idle minutes

**Status:** resolved

A **Subagent** that waits ten minutes for **Mail** that never arrives stops waiting. It exits with code `124`, and its parent reads `Subagent <id> (pid N) closed after 10 idle minutes with no mail.` where a child that completed its task sends `exited with code 0`. Nothing reaps it from outside: the child owns the clock and the decision.

The parent's prompt gains the habit that makes the timeout the backstop rather than the mechanism — stop a child you are done with — and states that an untouched child closes itself, so the exit letter is not a surprise. The child's prompt gains the matching half: finish and report, rather than sit waiting for further instructions.

## Who closes

The child. It is the only party that knows what waiting means for itself, it already sits in the mail loop that would have to be watched, and closing from inside reuses the exit letter the parent already handles — `runInBackground`'s `onExit` → `reportProcessExit` → `formatSubagentExitBody` — so a timeout and a finish arrive by the same channel and differ only in what the letter says. A parent-side reaper would have to reconstruct "idle" from `lastAliveAt`, which says the process is alive, not that it received nothing, and it would lose the case that matters most: a parent that has already exited leaves children nobody will reap.

## What idle means

Waiting time only. The clock arms when the child starts waiting for a batch and is cleared when mail arrives, so `runTurn` suspends it and each turn's end restarts ten fresh minutes. A child that spends twenty minutes inside one turn is working; killing it mid-turn can leave a half-edited tree, and that is the worst thing this feature could do. With the clock scoped to the wait, the sentence the prompt can honestly print — ten minutes unanswered — is also what the code measures.

## Which sessions expire

Only **Subagents**: sessions whose `LASSO_PARENT_SESSION_ID` is set. A `listen` session a human started is a peer someone deliberately left running, may be mailed hours later, and has no parent to receive an exit letter, so its death would be silent. The gate is the same environment variable the prompt and the registry already read through `getParentSessionId()`.

## The timeout is a constant

`const SUBAGENT_IDLE_TIMEOUT_MS = 600_000` in `src/headless.ts`, beside the loop that arms it. No config key, no `launch_subagent` schema change: the alternative was a `subagentIdleTimeout` duration string sharing `usageLimit.duration`'s grammar, which would have added a key to every parent request to answer a question nobody has asked yet. A parent that needs a worker to outlive ten quiet minutes mails it, which is the one action that resets the clock.

## The exit code is the signal

The exit letter is the only channel a parent has, and today it reads `Subagent <id> (pid N) exited with code 0.` for a finished child. A timeout must not be readable as a finish, so the child exits with a code of its own and `formatSubagentExitBody` turns that code into words. `124` is what `timeout(1)` exits with, so the meaning is conventional before anyone reads the docs.

The asymmetry this creates is recorded rather than fixed: `stop_process` sets `stopRequested` and suppresses the exit letter, so a parent that stops a child learns nothing from the mail, while a child that times out does write. The letter's presence is therefore not evidence that the task finished, and only its absence is.

## The prompt

Two bullets, one per reader, each in the block where that reader can act on it.

- Parent, in **Core principles**: `` - Stop a subagent you are finished with using `stop_process` and its pid: one left idle for 10 minutes closes itself. `` Not in the mail list: stopping a worker is not a mail behaviour, even though the letter is how the parent meets the timeout.
- Child, in `getSubagentMailLis` beside its existing lifecycle lines: `` - Finish and report rather than wait for further instructions: 10 idle minutes close you. ``

Both carry the number, because a parent that has not been told the timeout exists reads the exit letter as a crash.

## Where the code goes

- `src/inbox.ts` — `MailWaitOutcome` gains `"idleTimeout"`. `waitForMail({ sessionId, idleTimeoutMs })` (`idleTimeoutMs: number | null`) arms the one-second poller as it does today and, when `idleTimeoutMs` is not `null`, one `setTimeout`; whichever settles first resolves the promise, and `stop()` clears both so nothing can fire after the wait is over. `waitForMailBatch({ sessionId, idleTimeoutMs })` passes it through. The argument is required and `null` means never, so no caller inherits a hidden default.
- `src/headless.ts` — `runMailLoop` reads `getParentSessionId() === null ? null : SUBAGENT_IDLE_TIMEOUT_MS` immediately before each `waitForMailBatch`, which is what restarts the clock at a turn's end. `"storageFailed"` keeps exiting `1`; `"idleTimeout"` exits through the existing `exit({ code, isTyped: false })` so the Session is released and every MCP server is closed like any other departure.
- `src/supervisor.ts` — `export const SUBAGENT_IDLE_EXIT_CODE = 124;` beside `ProcessKind` and `STOP_GRACE_MS`. The module already owns how a supervised process ends, and it is the module `mail.ts` imports `EndedProcess` from, so the wording can read the code without adding an import or a cycle.

The child's exit is silent — `listen` runs with `terminal.isSilent` — so the only reader of the code is the parent's letter.

## Testing

- `inbox.test.ts` — mail arriving first wins and the timeout does not fire afterwards; a `null` timeout never settles on its own; `stop()` clears both timers; the outcome for a storage failure is unchanged.
- `headless.test.ts` — a `listen` session with no parent waits indefinitely; a subagent exits `124` once the wait passes the timeout; a turn longer than the timeout does not end the child.
- `mail.test.ts` — code `124` formats as the idle sentence, and every other code keeps `exited with code N`.
- `prompts.test.ts` — both bullets, whole-string assertions over the two prompts.

The timer tests use `node:test`'s mock timers, so the suite does not spend ten minutes.

## Non-goals

- No config key steering the timeout, and no `launch_subagent` argument for it.
- No parent-side reaper, and no change to `stop_process`.
- No expiry for a `listen` session that has no parent.
- No warning letter before the child closes, and no message to the parent that a child is close to timing out.
- No pruning of the parent's supervisor row: a timed-out child leaves `isRunning: false` and `exitCode: 124` in `list_processes`, which is how a parent that missed the letter can still find out.
- No change to [ADR-0014](../../docs/adr/0014-the-harness-mails-the-owner-when-a-background-process-ends.md)'s rule that the harness writes the exit letter: a timeout adds a sentence to it, not a second author.

The decision this document describes is recorded in `docs/adr/0021-a-subagent-closes-itself-after-ten-idle-minutes.md`, and `GLOSSARY.md`, `README.md` and `CHANGELOG.md` are updated to match; all four are ticket `04`.
