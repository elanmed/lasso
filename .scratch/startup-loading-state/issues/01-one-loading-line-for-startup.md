# 01: One loading line for startup

**What to build:** Starting Lasso shows a single rotating line — `<frame> Loading… (type to queue a message)` — for the whole of initialization, instead of a block of per-item labels printed up front. The ellipsis degrades to ASCII when the session is ascii-only. Frames and frame duration come from config, so the line starts after configuration is applied. The line clears when initialization ends, and nothing reports a per-item startup duration any more.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] During the first initialization the screen shows one line containing a rotating configured frame, `Loading…` and `(type to queue a message)`
- [ ] No per-item startup labels or durations are printed, and the per-item timing loggers, their log-id/label mapping and the logger argument threaded through MCP and filesystem initialization are gone
- [ ] The loading state takes a required label argument: the startup call passes the hint line, and every existing caller passes none, leaving turn-time spinners unchanged
- [ ] An ascii-only session renders the ellipsis as ASCII
- [ ] Configuration read time is not covered by the line: it appears once configuration has been applied
- [ ] The line is erased when initialization finishes, leaving no spinner frame on screen
- [ ] A headless session prints nothing during initialization
