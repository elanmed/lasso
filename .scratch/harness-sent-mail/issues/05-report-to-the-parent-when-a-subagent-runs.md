# Report to the parent when a subagent runs

Type: task
Status: resolved
Blocked by: 02, 03, 04

## Goal

The Harness writes the **Mail** notes that the prompt currently asks the **Agent** to write: a start note, one note per **Turn** step that changed files, and one note when the **Turn** ends. A **Blocking subagent** writes none.

## Behaviour

- `reportToParent(text: string)`: one helper in `mail.ts` beside `sendMail`. It sends one note to the parent when the session has a parent ID and is not blocking, and does nothing otherwise. Returns `true | false`; every caller ignores the result.
- Parent ID comes from `LASSO_PARENT_SESSION_ID`. Blocking comes from new state: `CliOptions.blocking`, a `--blocking` flag passed by `runSubagentTask`, put into state by `applyCliOptions`.
- Start: `initInbox` sends `Started.` after `registerSession`, so the sender's row exists first.
- Changes: `turn.ts` buffers the `filePaths` of every `bash` **Tool** call whose input has `fileSystemAccessType: "create-update-delete"`, successful or failed, taken from `onToolExecutionEnd`, and flushes the buffer at `onStepEnd` as one note: `Changed a.ts, b.ts, c.ts.`, listing every path of the step. No note when the buffer is empty.
- End: after the model call settles, `Finished: <text>` on success and `Failed: <message>` on failure, the message forced to a single line.
- Read-only sessions write no change notes because they cannot make those calls; their start and end notes still apply.

## Acceptance criteria

- A non-blocking subagent sends `Started.` before its first step, one change note per step that touched files, and one end note.
- A step with four changed files names all four paths.
- A failed Tool call that declared paths still contributes them.
- A failed **Turn** sends `Failed: …` and the child keeps waiting for Mail.
- A blocking subagent sends nothing, even with a parent ID.
- A session with no parent ID sends nothing.
- Mail write failure leaves the **Turn** and the **Tool** call unaffected.
- Tests cover the above in `mail.test.ts`, `turn.test.ts`, `inbox.test.ts`, `headless.test.ts` and `subagents.test.ts`.

## Files

- `src/mail.ts`, `src/turn.ts`, `src/inbox.ts`, `src/cli.ts`, `src/state.ts`, `src/headless.ts`, `src/subagents.ts`, and their tests
- `src/tools.ts` — the stop and launch descriptions once 06 lands
## Comments

2026-11-30 — Implemented. `mail.reportToParent` sends one note to `LASSO_PARENT_SESSION_ID` and nothing without a parent or from a `--blocking` session; `initInbox` sends `Started.` after registering; `turn.ts` collects `filePaths` from every `create-update-delete` bash call through `tools.getChangedFilePaths`, flushes them at `onStepEnd` as one `Changed …` note and writes `Finished: …` / `Failed: …` after the model call settles. `--blocking` reaches state through `CliOptions` and `applyCliOptions`, and the blocking launch passes it. An empty answer reports `Finished.`. Tests in `mail`, `inbox`, `turn`, `headless`, `cli` and `subagents`.
Review, 2026-11-30 — a two-axis review moved four things: the note wording now lives beside `reportToParent` as `reportStarted` / `reportChangedFiles` / `reportFinished` / `reportFailed`, so a wording change edits one file; a read-only session no longer reports changes it cannot make; `buildSubagentCommand` takes `mode` instead of the impossible `blocking`/`waitForMail` pair; and the flag is in the README table. `Finished.` for an empty answer and the `Set` dedupe of paths are deliberate deviations from 03's literal wording, both tested.
