## Problem Statement

Starting Lasso prints a block of labels — one per configured MCP server, plus context files, skills and slash commands — and then rewrites each line, one at a time, to append how long that item took. The block is long, the per-item numbers say little about how long the user actually waited, and the whole apparatus is machinery in service of a number nobody reads. The user wants startup to say one thing: that it is starting, that typing will queue a message, and how long it took.

## Solution

Startup shows a single line for the whole of initialization — a rotating frame, the word `Initializing…`, and a hint that typing queues a message. When initialization finishes, that line is erased and one line takes its place: `Initialized in 412.123ms`, coloured by how long it took. Per-item startup durations and their labels are gone.

## User Stories

1. As a Lasso user, I want startup to show a single line rather than one line per startup item, so that a slow startup does not flood my terminal with noise.
2. As a Lasso user, I want that line to show something moving, so that I can tell a slow MCP server from a hung process.
3. As a Lasso user, I want the line to say how long startup actually took, so that I have one number instead of many.
4. As a Lasso user, I want the duration colour-coded, so that a startup that is unusually slow is obvious without reading the number.
5. As a Lasso user, I want the loading line to tell me I can type, so that I can draft my first message while startup finishes.
6. As a Lasso user, I want that hint to be true, so that a keypress during startup opens the editor and my draft becomes my first input.
7. As a Lasso user, I want the loading line to reappear after I close the editor during startup, so that the rest of startup does not look like a hang.
8. As a Lasso user, I want the loading line erased when startup ends, so that nothing on screen still says "loading" once it is done.
9. As a Lasso user, I want the spinner frames and frame duration I configured to apply to the startup line, so that it matches the spinner I see during a turn.
10. As a Lasso user with `suppressStartupDurations` set, I want the loading line still to show, so that I keep the liveness signal without the timing.
11. As a Lasso user with `suppressStartupDurations` set, I want no duration line printed at all, so that my screen carries only what I asked for.
12. As a Lasso user with `asciiOnly` set, I want the ellipsis to degrade to ASCII, so that the startup line renders correctly in my terminal.
13. As a Lasso user reloading configuration mid-session, I want the same line and duration around the reload, so that reload reports itself the way startup does.
14. As a user running Lasso headless, I want nothing added to stdout, so that the machine-readable output stays clean.
15. As a Lasso user, I want the existing startup warnings (missing config, large context overhead, MCP failures) unchanged, so that removing per-item output does not remove real diagnostics.
16. As a maintainer, I want the per-item timing machinery deleted rather than left unused, so that the next change to startup has less to work around.

## Implementation Decisions

- The parallel and serial startup timing loggers are deleted, along with the log-id/label mapping, the label block printed up front, and the logger argument threaded through MCP initialisation and filesystem initialisation. No startup item reports its own duration.
- The existing loading state (the spinner) is reused for startup: same configured frames, same configured frame duration, same erase-on-stop behaviour. It gains a required label argument that is rendered after the frame character; the startup call passes the `Initializing… (type to queue a message)` label, and every existing caller passes none, so turn-time spinners are unchanged.
- The ellipsis in the label is produced through the existing ASCII-degradation helper, so ascii-only sessions get `Loading...`.
- One timer covers the whole of initialization. It starts immediately after configuration is applied — so the configured frames and frame duration are in effect from the first frame, and configuration read time is excluded from the reported duration — and stops when initialization completes.
- When initialization finishes, the loading line is erased and a single line is printed beneath it carrying the total duration, coloured with the existing duration thresholds, formatted with microseconds and whole milliseconds.
- `suppressStartupDurations` keeps its name and meaning: the loading line still runs, only the total duration line is suppressed.
- Restoring the loading state after an editor closes becomes a question of whether a loading state is wanted rather than whether an API stream is running: it is restored when a stream is ongoing or when the session is still initializing.
- Both the first initialization and the reload path behave identically, so a reload prints its own duration line.
- Headless sessions are untouched: no loading line, no timer, nothing added to stdout.

## Testing Decisions

- Good tests here assert observable output: the bytes written to stdout while a startup runs, not which helper produced them.
- The primary seam is the existing initialization seam — the first initialization and the reload path as driven in the app tests — since both already run against fake deps and a stubbed stdout. Duration assertions go through the existing fake clock/`hrtime` mocking so the printed number is deterministic.
- The loading state's own seam (start with a label, erase on stop) is covered where the spinner is already tested, including the labelled and unlabelled cases and the ASCII-degraded label.
- The editor-close restart is covered where the loading state's restart-after-editor behaviour is already asserted.
- The tests for the deleted loggers are deleted with them; no replacement asserts on per-item durations.

## Out of Scope

- Per-server or per-item startup reporting of any kind, including surfacing which MCP server is slow.
- Liveness feedback during a turn: the spinner there keeps its current label-less form.
- Changing what startup warnings say or when they print.
- Any change to the configuration surface beyond `suppressStartupDurations` keeping its documented meaning.

## Further Notes

- The distinction between initializing (the input gate) and the loading state (the spinner) is now recorded in `GLOSSARY.md`; the label text depends on the gate being what makes typing open the editor.
- Startup warnings continue to print after initialization, so they appear below the duration line.
