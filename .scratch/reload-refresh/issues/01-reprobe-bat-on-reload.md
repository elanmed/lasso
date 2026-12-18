# /reload re-probes whether `bat` is available

Type: task
Status: ready-for-agent
Blocked by: none

## Goal

A reload probes `bat` the way startup does, so a `bat` installed mid-session is picked up and the "not available" warning comes back after a reload instead of being wiped and lost.

## Behavior

- `initStateRepeatable` in `src/app.ts` calls `initBatAvailable()` in its `Promise.all` beside `initMcpState()` and `initStateFromFs()`, matching `initState`.
- `batAvailable` is set from the probe each reload, `true` or `false`, so a `bat` that disappears flips it back off.
- `initBatAvailable` keeps its current shape: one `execa("bat", ["--version"])`, no version parsing, and the missing-`bat` warning appended to the config warnings.
- `reload()` clears the config warnings before it snapshots and re-runs state, so the appended warning is a single fresh message rather than an accumulation; `printMissingConfigWarnings()` after the reload prints it, including on a reload that produced no diff.
- The pager the same reload opens for its diff already reads the new `batAvailable`, because the probe runs inside `reloadState()` and the diff pager opens after it.
- Nothing about `batAvailable`'s effect on `openWithPager` changes.

## Acceptance criteria

- Starting with a `bat` probe that rejects, then reloading with a probe that resolves, leaves `content.batAvailable` true and `content.configWarningMessages` empty.
- Starting with a `bat` probe that resolves, then reloading with a probe that rejects, leaves `content.batAvailable` false and `content.configWarningMessages` holding exactly the one missing-`bat` message.
- A `/reload` whose config, context, skills and commands are unchanged still prints the `Warnings:` block while `bat` is missing.
- `initState` still probes `bat` exactly once at startup.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/app.ts`
- `src/app.test.ts`
