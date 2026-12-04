# Mail the owner when a background process ends

Type: task
Status: resolved

## Goal

A **Background process** that ends on its own mails the **Session** that started it, so the **Agent** learns of it without polling. A process the parent stopped stays silent, and so does one killed by the parent's own exit.

## Behavior

- `RunInBackgroundOptions` gains `ownerSessionId: string` and `onExit: (ended: EndedProcess) => void`, both required, so every call site states whose process it is and what happens when it ends.
- `SupervisedProcess` gains `ownerSessionId` and `stopRequested`. `ProcessOutput` gains `signal: string | null`, read from the second argument of the child's `exit` event, because a killed process has a null exit code and the letter has to say what killed it.
- `stopProcess` sets `stopRequested` on the record before it signals, and `stopAllProcesses` sets it on every record before it kills them.
- `onExit` fires from `child.on("close")`, after `resolveExited`, and only when `stopRequested` is false. A clean exit sends; a `stop_process` and a parent teardown do not.
- `EndedProcess` carries `pid`, `kind`, `command`, `exitCode`, `signal` and the captured output. The callback formats its own body, because a **Subagent**'s spawn command is a machine line and its **Session** id is what the parent addresses it by.
- `mail.ts` gains `reportProcessExit({ ownerSessionId, body })` beside `reportToParent`, which sends a letter from `ownerSessionId` to `[ownerSessionId]`. It returns `true` when the row is written and `false` when storage fails, and it prints no letter into any **Turn**.
- `tools.ts` passes `ownerSessionId: getState().session.sessionId` and an `onExit` whose body is ``Process 12345 "pnpm test" exited with code 1.``, ``Process 12345 "pnpm test" was killed by signal SIGKILL.``, or ``Process 12345 "pnpm test" exited with code 0.``
- `subagents.ts` passes the parent's session id and an `onExit` whose body is ``Subagent ab12cd (pid 12345) exited with code 1.`` or ``Subagent ab12cd (pid 12345) was killed by signal SIGKILL.`` A child that crashes after its `Finished:` **Report** is the case the letter exists for; one the parent stops sends nothing.
- No output is inlined. The supervisor keeps its record after exit, so `read_process_output` still answers on a dead `pid`.

## Acceptance criteria

- A command that exits `0` writes one `mail` row from the owner to the owner, body ``Process <pid> "sleep 0.1" exited with code 0.``
- A command that exits `1` writes `... exited with code 1.`; one killed by `SIGKILL` writes `... was killed by signal SIGKILL.`
- `stop_process` on a supervised command writes no `mail` row, and `stopAllProcesses` writes none for any record.
- A subagent that exits `1` writes ``Subagent <sessionId> (pid <pid>) exited with code 1.``
- A failing `insertMail` prints its diagnostic and leaves `onExit` returning cleanly: the child's exit is not an error path and no **Turn** fails.
- `src/supervisor.test.ts` covers the four exit shapes and the two suppressions; `src/mail.test.ts` covers both body formats; `./agent-pnpm-run.sh ci` passes.

## Files

- `src/supervisor.ts` — options, record fields, `stopRequested`, `signal`, the `onExit` call on `close`
- `src/supervisor.test.ts`
- `src/tools.ts` — the `run_in_background` call site and its body format
- `src/tools.test.ts`
- `src/subagents.ts` — the `launchSubagent` call site and its body format
- `src/subagents.test.ts`
- `src/mail.ts` — `reportProcessExit`
- `src/mail.test.ts`

## Comments

Built in one vertical slice per exit shape. `EndedProcess` carries `stdout` and `stderr` flat rather than nesting a `ProcessOutput`, so the record has one source for each value and no field repeats itself; the signal is read from the second argument of the child's `exit` event and stored on the record, which is what `read_process_output` now reports too. `onExit` fires from `close` after `resolveExited`, guarded by `stopRequested`, which both `stopProcess` and `stopAllProcesses` set before they signal — a requested stop and a parent teardown are therefore silent, and a clean `0` is not.

The letter's wording lives in `mail.ts` beside `reportChangedFiles` and `reportFinished`, because that module already owns what a Report says; `formatProcessExitBody` and `formatSubagentExitBody` differ only in their subject, so `tools.ts` and `subagents.ts` pass an `onExit` that supplies the subject it alone knows — the quoted command, or the child's session id and pid. `reportProcessExit` is the one place that writes the self-addressed row, and a failing insert prints its diagnostic and returns false, which the callback ignores: the exit path never throws.

`startBackgroundProcess` in `test-helpers.ts` now defaults `ownerSessionId` and `onExit`, so the existing supervisor tests state only what they exercise.
