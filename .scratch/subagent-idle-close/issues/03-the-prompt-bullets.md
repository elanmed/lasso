# 03: The prompt bullets

**What to build:** Two bullets in `src/prompts.ts`. The parent's goes in `getMainAgentPrompt`'s **Core principles** list, after the `bash` tool bullet and outside the mail block: `` - Stop a subagent you are finished with using `stop_process` and its pid: one left idle for 10 minutes closes itself. `` The child's goes in `getSubagentMailLis`, after the bullet about never sending the mail the harness sends: `` - Finish and report rather than wait for further instructions: 10 idle minutes close you. `` Both name ten minutes, so neither reader has to discover the backstop from an exit letter.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] The parent bullet sits in Core principles, not in the mail list, and reads as one idea
- [ ] The child bullet sits in `getSubagentMailLis` with the other lifecycle lines
- [ ] No other prompt text changes, and neither bullet claims the timeout applies to a `listen` session with no parent
- [ ] `src/prompts.test.ts` asserts both prompts whole, with the new bullets inline
- [ ] `./agent-pnpm-run.sh ci` passes and `cloc` runs; the README line counts move if a count crosses the nearest hundred
