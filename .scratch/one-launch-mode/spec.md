# One subagent launch mode

Every **Subagent** is non-blocking. `launch_subagent` starts one task in `listen` mode and returns its process id and session id at once; the answer comes back as the harness's `Finished: …` **Report**, so a fan-out spans two parent **Turns**. Nothing a **Turn** does — Ctrl-C or steering — stops a child; only `stop_process` and the parent **Session**'s exit do.

Settled by grilling; the reasoning and rejected alternatives are in [ADR-0010](../../docs/adr/0010-one-launch-mode.md), which supersedes [ADR-0002](../../docs/adr/0002-one-subagent-term-two-modes.md) and removes the `--blocking` case in [ADR-0009](../../docs/adr/0009-harness-writes-the-reports.md). `GLOSSARY.md` and `docs/adr/` are already updated.

## Tickets

- **01** Collapse to one launch tool — `launch_subagent` in, three tools out, always `listen`. No blockers.
- **02** Delete the blocking flag — `--blocking`, `terminal.isBlocking`, and the suppressed-report guard. Blocked by 01.
- **03** Turn aborts leave children running — regression coverage for steering and Ctrl-C. Blocked by 01.
- **04** Docs and skill sweep — README, CHANGELOG, `code-review`'s foreground step. Blocked by 01, 02.
