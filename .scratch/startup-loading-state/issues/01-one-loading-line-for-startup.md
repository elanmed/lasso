# 01: One loading line for startup

**What to build:** Starting Lasso shows a single rotating line — `<frame> Initializing… (type to queue a message)` — for the whole of initialization, instead of a block of per-item labels printed up front. The ellipsis degrades to ASCII when the session is ascii-only. Frames and frame duration come from config, so the line starts after configuration is applied. The line clears when initialization ends, and nothing reports a per-item startup duration any more.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] During the first initialization the screen shows one line containing a rotating configured frame, `Initializing…` and `(type to queue a message)`
- [x] No per-item startup labels or durations are printed, and the per-item timing loggers, their log-id/label mapping and the logger argument threaded through MCP and filesystem initialization are gone
- [x] The loading state takes a required label argument: the startup call passes the hint line, and every existing caller passes none, leaving turn-time spinners unchanged
- [x] An ascii-only session renders the ellipsis as ASCII
- [x] Configuration read time is not covered by the line: it appears once configuration has been applied
- [x] The line is erased when initialization finishes, leaving no spinner frame on screen
- [x] A headless session prints nothing during initialization

## Comments

2026-12-02 — Implemented. `startLoadingState` takes a required label, `startInitializingLoadingState` writes `Initializing… (type to queue a message)` through `getUnicodeChar`, and the per-item loggers, the log-id to label mapping and the `performanceLogger` argument threaded through `initMcpState` and `initStateFromFs` are gone. The label is derived from `isInitializing`, so it is not stored: a print or an editor visit recomputes the same line, and a reload, which is not initializing, gets a bare spinner. The ascii degradation is `~`, the map's existing ellipsis replacement, not `...`.
