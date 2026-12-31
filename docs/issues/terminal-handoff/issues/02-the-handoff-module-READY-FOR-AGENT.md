# 02: A handoff module lends the terminal

**What to build:** `src/handoff.ts` with `handOffTerminal(cb, stdinGate)`, `isTerminalLoaned()`, `startLoadingState()` and `stopLoadingState()`. The body of `wrapToOpenNonBlockingProcess` becomes `handOffTerminal`, the loading state moves out of `printing.ts` into the module, and the loan flag leaves `state.terminal`. The editor, pager and `/record` call `handOffTerminal`; `runUserInput`'s hand-rolled close-gate and pause become one call; `printing.ts` asks the module whether to hold a line and when to pause the spinner.

**Blocked by:** `01` (the spinner needs `getUnicodeChar` without importing `printing.ts`)

**Status:** ready-for-agent

- [ ] `handOffTerminal(cb, "close")` stops the spinner, closes the gate and pauses stdin before the callback and resumes, reopens a tick later, flushes held output and restarts the spinner after it
- [ ] `handOffTerminal(cb, "keep-open")` leaves the gate and stdin alone; the recorder's prompt still receives Enter
- [ ] A `!` shell command closes the gate and pauses stdin through the module and still aborts on Ctrl-C
- [ ] A line printed while a handoff is live arrives after the callback returns
- [ ] Keys typed while the gate is shut are dropped, and still dropped for the tick after resume
- [ ] `state.terminal` no longer has `isNonBlockingProcessOngoing` or its action, and no module reads it
- [ ] A headless run still prints no spinner frames and still hands off
