# Shrink the mail lis and land the silent headless run

Type: task
Status: resolved
Blocked by: 05, 06

## Goal

With the harness reporting, the prompt only carries what the model must still do: read mail, never poll, and treat mail as the way to steer and be steered. The ack/change/finish lis leave the subagent prompt, and the parent's "ask it to acknowledge…" li becomes "the harness reports for it".

## Behaviour

- The base agent li that asks a launched subagent to acknowledge, report each change and report its finish becomes: the Harness mails you when a subagent starts, changes files and finishes; do not ask it for reports, and mail it to steer it.
- The subagent prompt drops its three "mail your parent when…" lis, keeps its parent-ID li, and gains: mail your parent only to ask or to steer.
- `--silent` is added to every non-blocking launch and documented in the README flag table, so a launched child writes nothing to stdout and its `Finished` note is the only copy of its answer.
- ADR `0009-harness-writes-the-reports.md` records the decision, `GLOSSARY.md` gains **Report** and states that a blocking subagent never sends one, and the Mail contract ticket gains a pointer.

## Known facts

- `--silent` was drafted once and discarded with the rest of the local changes: it needs `cli.ts`, `state.ts`, `printing.ts` and `subagents.ts`, forces headless mode, and mutes `print.headless` only, leaving stderr and the interactive UI alone.
- `getSubagentPrompt` takes `parentSessionId` and lands on the child's stdin; blocking launches get only the no-mail note.

## Comments

Grilling, 2026-11-30. Parked deliberately: this is the last ticket, because every rewording before then churns the token fixtures in `tokens`, `compaction`, `printing`, `turn` and `commands`.

## Answer

2026-12-01 — Implemented.

**Prompt.** The base agent's **Mail** li gains a sub-li: the harness mails the parent when a subagent starts, changes files and finishes, so the parent does not ask for reports and mails the child to steer it. The subagent prompt loses its report-at-the-end-of-turn duty, keeps announce-before-you-change and read-your-inbox-before-touching, and gains the parent's session id with one rule: mail it only to ask or to steer, because the harness reports the child's start, changes and finish for it. `getSubagentPrompt` takes `parentSessionId` and `launchNonBlockingSubagent` passes `getState().session.sessionId`.

**`--silent`.** `CliOptions.silent` and the `--silent` flag imply `--headless`; `applyCliOptions` puts it in `terminal.isSilent`, and `print.headless` returns before writing, leaving stderr and the interactive printer untouched. Every non-blocking launch carries it, so a launched child writes nothing to stdout.

**Docs.** ADR `0009-harness-writes-the-reports.md`, a **Report** entry in `GLOSSARY.md` that says a **Blocking subagent** never sends one, the README flag table and the subagent and mail sections, and a pointer from the Mail contract ticket.

Deviations, deliberate, because the ticket's premises predate the tree:

- The subagent prompt had one combined mail li, not three, and no parent-ID li: the child learned only its parent's env var, which no prompt named. The li is added rather than kept, and the ask-or-steer rule rides with it so the child knows who to mail.
- No "never mail a blocking subagent" li existed to keep, and the blocking launch never received the subagent prompt at all. `reportToParent` refuses a `--blocking` session, so nothing can arrive; the rule stays in ADR 0009 rather than in a prompt the blocking path never reads.
- The base agent's li had no acknowledge-and-report clause to replace, so the new guidance is an indented sub-li under **Mail** rather than a rewrite.

Tests: `prompts.test.ts` for both prompts, `cli.test.ts` for the flag and its implied headless mode, `headless.test.ts` for state, for a silent task run that writes nothing to stdout yet still reports `Started.` and `Finished: …`, and for a silent child whose mail answers reach the parent as `Finished: …` notes instead of stdout, `printing.test.ts` for the muted printer with stderr intact, `subagents.test.ts` and `tools.test.ts` for the launch command. The shared headless setup and the context-overhead warning text moved into `test-helpers.ts`. The prompt growth moved the token fixtures in `tokens`, `commands`, `compaction`, `turn` and `printing`.
