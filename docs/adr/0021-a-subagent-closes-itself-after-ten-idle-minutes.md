# A subagent closes itself after ten idle minutes

A **Subagent** waited for **Mail** that never came, and nothing ended it. It stayed a live **Session** and a supervised **Background process**, holding a model context, until `stop_process` or the parent **Session**'s exit, and a parent that finished its **Turn** after launching children — or exited itself — left children nobody would ever stop.

The child now closes itself. It owns the clock and the decision, because it is the only party that knows what waiting means for itself, it already sits in the loop that would have to be watched, and closing from inside reuses the exit letter the parent already handles — `runInBackground`'s `onExit` → `reportProcessExit` → `formatSubagentExitBody` — so a timeout and a finish arrive by one channel and differ only in the sentence. The deadline is `SUBAGENT_IDLE_TIMEOUT_MS`, ten minutes in `headless.ts`, and the child exits `SUBAGENT_IDLE_EXIT_CODE`, `124`, the code `timeout(1)` uses, which `formatSubagentExitBody` turns into `Subagent <id> (pid N) closed after 10 idle minutes with no mail.`

Idle means waiting. The clock arms when the child starts waiting for a batch and is cleared when mail arrives, so `runTurn` suspends it and each **Turn**'s end restarts ten fresh minutes. A child that spends twenty minutes inside one turn is working, and killing it mid-turn can leave a half-edited tree. Scoping the clock to the wait is also what makes the sentence the prompts print honest: ten minutes unanswered is exactly what the code measures.

Only a **Subagent** expires — a Session whose `LASSO_PARENT_SESSION_ID` is set, which `getParentSessionId()` already gates the prompt and the **Session registry** on. A `listen` session a human started is a peer someone deliberately left running, may be mailed hours later, and has no parent to receive an exit letter, so its death would be silent and its absence unexplained.

The letter is [ADR-0014](./0014-the-harness-mails-the-owner-when-a-background-process-ends.md)'s letter: the **Harness** still writes it, and a timeout adds a sentence to it rather than a second author. The asymmetry ADR-0014 recorded is unchanged — `stop_process` sets `stopRequested` and suppresses the letter — so a parent that stops a child learns nothing from **Mail**, while a child that times out does write.

## Considered Options

- **A parent-side reaper over `lastAliveAt`** — no cooperation needed from the child, and one place decides. Rejected: `lastAliveAt` says the process is alive, not that it received nothing, so a reap would land mid-turn; and it loses the case that matters most, a parent that has already exited leaving children nobody will reap.
- **Wall-clock idle** — one timestamp, no per-wait arming. Rejected: it cannot tell waiting from working, and ends a **Turn** mid-edit.
- **A `subagentIdleTimeout` config key** — a duration string sharing `usageLimit.duration`'s grammar. Rejected: it adds a key to every parent request and to `launch_subagent`'s schema to answer a question nobody has asked; a parent that needs a worker to outlive ten quiet minutes mails it, which is the one action that resets the clock.
- **Exit `0` with no wording** — reuse the finish letter and add no code. Rejected: a timeout would then be readable as a finish, which is the one thing the letter exists to distinguish.

## Consequences

The parent's prompt gains one bullet in **Core principles**: when it is finished with a subagent it stops it with `stop_process`, which makes the timeout the backstop rather than the mechanism. The number lives in the letter, so a parent that never read the bullet learns the timeout and its length from the exit letter.

A child wedged inside a model call never times out, because the clock is not armed during a **Turn**: the timeout is a backstop for waiting, not a watchdog for work. A timed-out child leaves its supervisor row `isRunning: false` with `exitCode: 124`, so a parent that missed the letter can still find out from `list_processes`. Nothing is reaped from outside, `stop_process` is unchanged, and a letter's presence is not evidence that a task finished — only its absence is.
