# Where the report hook lives, and how it fails

Type: grilling
Status: resolved
Blocked by: 02

## Question

Which seam emits the harness notes, and what happens when sending fails? Candidates: `turn.ts`'s tool callbacks (`onToolExecutionStart` for the ack, `onToolExecutionEnd` for changes), the end of `runTurn` for the finish note, or a single `reportToParent` in `inbox.ts` called from the turn. Resolve: mail-write failure must not fail a turn or a tool call, read-only sessions must not report file changes they cannot make, and the hook must not add transcript entries or print for a `--silent` child.

## Known facts

- Storage functions catch their own errors, print them and return `null` or `false`, so a failed send is already non-fatal if the caller ignores the result.
- `turn.ts` owns the model call and its callbacks; `inbox.ts` owns mail reading and delivery; `mail.ts` owns sending. A new write path is a third home to choose between.
- A session id is available as `getState().session.sessionId`; the parent id comes from `LASSO_PARENT_SESSION_ID`.

## Comments

Grilling, 2026-11-30. Split from 02 so the event list is settled before the seam is chosen; the turn already owns the tool callbacks and the end of the turn, which makes it the shortest path but the widest module.

## Answer

**Blocking marker.** A `--blocking` flag joins `--read-only` and `--silent`: `runSubagentTask` passes it, `CliOptions` carries it, and `applyCliOptions` puts it in state. A Session with a parent ID and that state writes no Mail.

**Home.** One `reportToParent` helper in `mail.ts`, beside `sendMail`, so sending stays in one module. It resolves the parent ID from `LASSO_PARENT_SESSION_ID` and the blocking state from state, and sends nothing when either says not to.

**Call sites.** `initInbox` writes the start note after `registerSession`, so the sender's row exists before the parent can answer. `turn.ts` buffers the paths of each `create-update-delete` call from `onToolExecutionEnd` and flushes them at `onStepEnd` as one change note, then writes the end note after the model call settles: `Finished: <answer>` when it returned text, `Failed: <error>` when it did not.

**Selection.** Every `create-update-delete` call that ran counts, successful or failed, because a failed command can still leave changes. Declared intent is not counted; the "announce before you change a file" li already carries intent.

**Failures.** The report result is ignored. Storage already prints a diagnostic to stderr, `--silent` leaves stderr alone, and a refused write would be refused again, so there is no retry, no buffer and no failed Turn.

**Read-only.** A read-only Session cannot make a `create-update-delete` call, so it writes no change notes and needs no special case; its start and end notes still apply.

## Comments

Grilling, 2026-11-30. The `--blocking` flag was chosen over an env var and over inferring from `--wait-for-mail`, so the mode is visible in the process command and cannot go stale if a third launch mode appears. Failing the Turn on a Mail write was rejected: it punishes the child for the parent's database.
