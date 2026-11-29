# `commands.test.ts` silently stops running two thirds of the way through

Status: ready-for-agent

## Problem

`src/commands.test.ts` declares 296 tests. Run as a child process — which is how `pnpm test` (`CI=true node --test`) runs it — only 219 report, and everything after line ~3649 is skipped without a failure or a warning.

The last test to run is `does not redraw the prompt after paging chat history without a pending question`, inside `initKeypress` → `pages history and the last turn`. Never executed:

- the rest of `initKeypress`
- `steerCommand`
- the whole `resolveSlashCommand` suite (~50 tests, the resolver for every built-in slash command)
- `getStrFromAssistantContent`

Each of these passes when selected with `--test-name-pattern`, so the tests themselves are not broken; only a full-file run truncates.

`scripts/check-test-counts.ts` does not catch this, because it runs the file **in-process** via `run({ files })`, where nothing truncates — it reports `every declared test ran`. The check compares a method that works against a method that does not, so the existing baseline (`src/commands.test.ts: 77`, the gap the check was added to police) hides the real regression instead of surfacing it.

## Evidence

```
$ grep -c '\bit(' src/commands.test.ts
296
$ timeout 100 node --test src/commands.test.ts 2>&1 | grep -E "ℹ (tests|pass|fail)"
ℹ tests 219
ℹ pass 219
ℹ fail 0
```

Identical on `HEAD` (265 reported before this count's own test was added), so it predates the slash command descriptor work.

## Separately, but nearby

Seven `resolveSlashCommand` tests fail when run in isolation with `--test-name-pattern`, also on `HEAD` — mostly pager/temp-file assertions (`handles /editpage command by opening the current editor input in a pager`, `handles /sessions command by opening the session list`, `handles /history command…`, `handles /commands command…`, `handles /config command…`, `handles /tokens command`, `handles /resume with a session start date`). A filtered run then hangs and ends with `Promise resolution is still pending but the event loop has already resolved`. These may share a cause with the truncation or may be independent; whoever picks this up should establish that first.

## Acceptance criteria

- A full-file run of `src/commands.test.ts` reports all 296 declared tests, with no truncation, in both `node --test <file>` (child process) and the in-process `run()` path the count checker uses.
- The cause is identified and written down: why does the file stop after `pages history and the last turn`?
- `scripts/check-test-counts.ts` uses the same execution mode as `pnpm test`, so a truncation it is supposed to catch cannot hide behind an in-process run.
- The baseline entry for `src/commands.test.ts` drops to `0` once everything runs.
- The seven isolation-only failures are either fixed or recorded in the baseline with a reason.
