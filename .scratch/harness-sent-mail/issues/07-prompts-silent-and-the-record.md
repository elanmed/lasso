# Shrink the mail lis and land the silent headless run

Type: task
Status: ready-for-agent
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
