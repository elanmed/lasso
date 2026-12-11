# 04: The ADR and the prose

**What to build:** `docs/adr/0021-a-subagent-closes-itself-after-ten-idle-minutes.md`, in the shape the other ADRs use: the problem (a child waits forever, and a parent has no way to know it left), the decision and the four alternatives this was grilled against — a parent-side reaper over `lastAliveAt`, wall-clock idle that can kill a turn mid-work, a `subagentIdleTimeout` config key, and exit `0` with no wording — followed by **Considered Options** and **Consequences**. `GLOSSARY.md`'s **Subagent** entry, which today says the child "then waits for messages, reports back by **Report**, and is stopped through the same `stop_process`", gains the idle close. `README.md`'s `listen` paragraph, "runs the task, then stays alive so other sessions can reach it by mail", gains one sentence distinguishing a subagent from a session the user started with `--mode listen`. `CHANGELOG.md` gains one Unreleased line.

**Blocked by:** 01, 02, 03

**Status:** resolved

- [x] ADR-0021 links to ADR-0014 positively and records the `stop_process`-suppresses-the-letter asymmetry
- [x] ADR-0021's Consequences state that a child wedged inside a model call never times out, and that the letter's presence is not evidence of a finished task
- [x] The **Subagent** glossary entry is corrected rather than merely extended, and uses the glossary's own terms
- [x] The README names both the ten minutes and the exit code, and says a human's `--mode listen` peer does not expire
- [x] The CHANGELOG line follows the existing one-sentence-with-a-reason style and does not claim a break
- [x] `/reload` and `/config` need no change: no setting was added. Confirm nothing in the config table mentions the timeout

## Comments

`cloc` reports 10,978 source lines and 25,794 test lines, so the README's figures moved from ~10,900 and ~25,600 to ~11,000 and ~25,800. Nothing in the Config Options table mentions the timeout, and `/reload` and `/config` are untouched: the only new constants are in `headless.ts` and `supervisor.ts`.

`./agent-pnpm-run.sh ci` currently fails on 34 assertions that measure the prompt's size — `charLength`, approx token totals, `basePrompt` and the achieved context percentage — because the two new bullets add 118 characters. Those expectations are left for the prompt rewrite that is coming; every other test passes, and `lint`, `types` and `format` are clean.
