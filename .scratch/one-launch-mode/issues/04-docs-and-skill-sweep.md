# Docs and skill sweep

Type: task
Status: resolved
Blocked by: 01, 02

## Goal

The README, the CHANGELOG and the skill that aggregates subagent results all describe one launch mode.

## Behavior

- `README.md`: the tool list names `launch_subagent` once and drops the other two; the `--blocking` row leaves the options table; the **Blocking** / **Non-blocking** prose becomes one section saying a child runs `listen`, returns its ids at once, reports by mail, and is stopped with `stop_process`; the `/processes` row and the reporting paragraph lose their blocking clauses.
- `CHANGELOG.md` records the removal: one launch tool, the flag gone, results by mail.
- `.agents/skills/code-review/SKILL.md` step 4 stops saying "in the foreground": it issues both launches, ends its turn, and aggregates when both reports land.
- No other skill assumes an inline result; `.scratch/` history is left alone.

## Acceptance criteria

- No `--blocking` and no `launch_blocking_subagent` / `launch_non_blocking_subagent` / `stop_non_blocking_subagent` remains in `README.md`, `src/`, or `.agents/skills/`.
- `code-review`'s step 4 describes launching both reviews, ending the turn, and aggregating on the reports.

## Comments

One deliberate exception to the acceptance criterion above: `--blocking` stays in `src/cli.test.ts`, as the assertion that the flag is now rejected as an unknown option (ticket 02's criterion). The string appears there as a rejected input, not as a supported flag.
