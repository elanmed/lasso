# Report to the parent when a subagent runs

Type: task
Status: ready-for-agent
Blocked by: 02, 03, 04

## Goal

The Harness writes the **Mail** notes that the prompt currently asks the **Agent** to write: a start note, one note per **Turn** step that changed files, and one note when the **Turn** ends. A **Blocking subagent** writes none.

## Behaviour

- `reportToParent(text: string)`: one helper in `mail.ts` beside `sendMail`. It sends one note to the parent when the session has a parent ID and is not blocking, and does nothing otherwise. Returns `true | false`; every caller ignores the result.
- Parent ID comes from `LASSO_PARENT_SESSION_ID`. Blocking comes from new state: `CliOptions.blocking`, a `--blocking` flag passed by `runSubagentTask`, put into state by `applyCliOptions`.
- Start: `initInbox` sends `Started.` after `registerSession`, so the sender's row exists first.
- Changes: `turn.ts` buffers the `filePaths` of every `bash` **Tool** call whose input has `fileSystemAccessType: "create-update-delete"`, successful or failed, taken from `onToolExecutionEnd`, and flushes the buffer at `onStepEnd` as one note: `Changed a.ts, b.ts, c.ts.` At most 3 paths, then `and N more`. No note when the buffer is empty.
- End: after the model call settles, `Finished: <text>` on success and `Failed: <message>` on failure, the message forced to a single line.
- Read-only sessions write no change notes because they cannot make those calls; their start and end notes still apply.

## Acceptance criteria

- A non-blocking subagent sends `Started.` before its first step, one change note per step that touched files, and one end note.
- A step with four changed files names three paths and `and 1 more`.
- A failed Tool call that declared paths still contributes them.
- A failed **Turn** sends `Failed: …` and the child keeps waiting for Mail.
- A blocking subagent sends nothing, even with a parent ID.
- A session with no parent ID sends nothing.
- Mail write failure leaves the **Turn** and the **Tool** call unaffected.
- Tests cover the above in `mail.test.ts`, `turn.test.ts`, `inbox.test.ts`, `headless.test.ts` and `subagents.test.ts`.

## Files

- `src/mail.ts`, `src/turn.ts`, `src/inbox.ts`, `src/cli.ts`, `src/state.ts`, `src/headless.ts`, `src/subagents.ts`, and their tests
- `src/tools.ts` — the stop and launch descriptions once 06 lands
