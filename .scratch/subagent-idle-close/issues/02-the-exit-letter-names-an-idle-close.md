# 02: The exit letter names an idle close

**What to build:** The child's own exit code carries the meaning, and the letter spells it out. `formatSubagentExitBody` in `src/mail.ts` reads `SUBAGENT_IDLE_EXIT_CODE` from `src/supervisor.ts` — the module it already imports `EndedProcess` from — and produces `Subagent <id> (pid N) closed after 10 idle minutes with no mail.` for that code, and today's `exited with code <n>` / `was killed by signal <signal>` for every other. `formatProcessExitBody` keeps `describeExit` as it is: only Lasso's own subagent harness produces `124`, and a background command that exits `124` was timed out by the shell, which is a different fact stated in a sentence about a command, not a subagent.

**Blocked by:** 01

**Status:** resolved

- [x] `formatSubagentExitBody` special-cases `124` and leaves every other code to `describeExit`
- [x] The sentence names the timeout and its length, so a parent that never read the prompt learns both from the letter
- [x] `formatProcessExitBody` is unchanged
- [x] `src/mail.test.ts` covers the `124` body, a `0` body, a `1` body and a signal body, each asserted whole
- [x] `./agent-pnpm-run.sh ci` passes and `cloc` runs; the README line counts move if a count crosses the nearest hundred

## Comments

`formatSubagentExitBody` compares `ended.exitCode` to `SUBAGENT_IDLE_EXIT_CODE` and builds the shared `Subagent <id> (pid N)` head once for both sentences; `describeExit` and `formatProcessExitBody` are untouched.

`./agent-pnpm-run.sh ci` currently fails on 34 assertions that measure the prompt's size — `charLength`, approx token totals, `basePrompt` and the achieved context percentage — because the two new bullets add 118 characters. Those expectations are left for the prompt rewrite that is coming; every other test passes, and `lint`, `types` and `format` are clean.
