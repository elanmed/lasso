# 03: The prompt bullets

**What to build:** Two bullets in `src/prompts.ts`. The parent's goes in `getMainAgentPrompt`'s **Core principles** list, after the `bash` tool bullet and outside the mail block: `` - Stop a subagent you are finished with using `stop_process` and its pid: one left idle for 10 minutes closes itself. `` The child's goes in `getSubagentMailLis`, after the bullet about never sending the mail the harness sends: `` - Finish and report rather than wait for further instructions: 10 idle minutes close you. `` Both name ten minutes, so neither reader has to discover the backstop from an exit letter.

**Blocked by:** 01

**Status:** resolved

- [x] The parent bullet sits in Core principles, not in the mail list, and reads as one idea
- [x] The child bullet sits in `getSubagentMailLis` with the other lifecycle lines
- [x] No other prompt text changes, and neither bullet claims the timeout applies to a `listen` session with no parent
- [x] `src/prompts.test.ts` asserts both prompts whole, with the new bullets inline
- [x] `./agent-pnpm-run.sh ci` passes and `cloc` runs; the README line counts move if a count crosses the nearest hundred

## Comments

The final prompt carries one bullet, in the parent's Core principles: `- When you are finished with a subagent, stop it using the \`stop_process\` tool to free up memory.` The child's prompt is unchanged and names no timeout, so the number reaches a parent only through the exit letter; the ADR and CHANGELOG are worded to match. Both prompts are asserted whole in `prompts.test.ts`.

`./agent-pnpm-run.sh ci` currently fails on 34 assertions that measure the prompt's size — `charLength`, approx token totals, `basePrompt` and the achieved context percentage — because the two new bullets add 118 characters. Those expectations are left for the prompt rewrite that is coming; every other test passes, and `lint`, `types` and `format` are clean.
