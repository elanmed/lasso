# A subagent reports only its finish, not each step's changed files

A **Subagent**'s parent got one `Changed a.ts, b.ts.` **Report** per **Turn** step, built from the paths of that step's `create-update-delete` `bash` calls, successful or failed. Those paths say only that something was touched: not what changed — that is the diff the child already saw — and not whether the change matters, which is the parent's judgment to make. So a long turn arrived as a letter per step, and each note landed in the **Mail** batch at the step boundary beside the child's real questions, where the parent had to read both.

`turn.ts` therefore stops collecting changed paths, `reportChangedFiles` is gone from `mail.ts`, and `getDeclaredFilePaths` goes with it, since the note was its only caller. The end of a **Turn** still writes `Finished: <answer>` or `Failed: <message>`, and a child that exits still gets its letter through `reportProcessExit`, so a parent still learns that its child finished, failed, or died. Both prompts drop the sentence promising the per-step note and keep the one that says the harness reports the finish, which is what keeps the model from double-reporting.

## Considered Options

- **Keep the note for paths that did not exist before** — a new file is still not a fact the parent can act on without the diff, and it needs a stat per declared path to know which ones are new.
- **Write the note into the parent's **Transcript** without mailing it** — a second delivery path for a fact the parent does not need, and the parent would read it only when the turn was already over.
- **Let the child's prompt write the note** — rejected by [ADR-0009](./0009-harness-writes-the-reports.md) already: it costs a **Turn**'s tokens per report and fails silently.

## Consequences

A parent no longer sees that a child is editing mid-turn, so a long editing turn is silent until the child finishes, asks, or is checked with `list_subagents`; that was already true of any change the child did not declare a path for. One fewer **Mail** row per changing step, and both prompts lose a sentence.
