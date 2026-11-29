# `commands.test.ts` silently stops running two thirds of the way through

Status: resolved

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

## Answer

The file runs to completion: 316 tests reported (296 declared plus the ~20 `it` calls the
`isPrintableCharacter` cases generate in a loop), 0 failures, in both `node --test <file>` and
the in-process `run({ files })` path.

### Why the file stopped after `pages history and the last turn`

The test after `does not redraw the prompt after paging chat history without a pending question`
— `opens diffs from the last turn in a pager when lastdiff keymap matches…` — bound the
`lastdiff` keymap to `ctrl+d` and emitted that key. `initKeypress` handles `ctrl+d` as the exit
shortcut before it looks at keymaps (`src/commands.ts:2063`), so the keypress called
`onExitRequested` → `exitSession` → `process.exit(0)` (`src/app.ts:1220`).

Nothing failed: the process simply exited mid-run. Under `node --test` the test-runner parent
prints the results it received so far, which is why the run looked like a clean 219-test pass
with the rest of the file skipped. Running the file directly (`node src/commands.test.ts`)
exits with status 0 after the previous test, with no summary at all.

Confirmed by installing a `process.exit` spy with `--import`: the trace ended at
`exitSession (src/app.ts:1220)` ← `src/commands.ts:2076` (`await onExitRequested()`).

The test now binds `ctrl+o`, which no builtin command claims.

### The seven isolation-only failures

All stale rather than broken. Every one of them sits in the region that never ran, so they had
drifted from the implementation:

- pager tests asserting the temp file content did not mock `unlink`, so the file was already
  deleted by the time they asserted (`/editpage`, `/history`, `/commands`, `/config`).
- `handles /sessions command by opening the session list` expected the saved-session pager
  (`# [lasso] Saved sessions`), but `/sessions` pages *live* sessions from the registry; the
  test now registers a session row and expects `# [lasso] Sessions`.
- `/reload` tests mocked one `exec` per diff, but `execGitDiff` runs `delta --version` first,
  and `reloadState` adds a `git rev-parse --is-inside-work-tree` call. Replaced with
  `mockReloadDiffs` in `test-helpers.ts`, which answers by command.
- the `/record` and `/resume` tests predated the `⚗ Transcribing…` line, `transcribeInput`'s
  `Option<string>` return, `sox`'s `stdio[2] = "ignore"`, and `bat` being the default pager.
- `/processes` expected the pre-pager output, and the supervisor registry leaked between tests
  (`resetTestState` now calls `stopAllProcesses`).

### Two product bugs the newly-running tests exposed

- `recordAndTranscribeInput` left `abortControllers.recordProcess` set when the recorder failed
  to spawn, so the app believed a recording was in progress.
- a filtered run of this file never exited, because `wrapToOpenNonBlockingProcess` resumes
  stdin and only the keypress harness ever paused it. The file now pauses stdin in a
  file-level `afterEach`.

### `scripts/check-test-counts.ts`

It used to run each file in-process via `run({ files })`, which never truncated; it now spawns
`node --test --test-reporter=tap <file>` — the same execution mode as `pnpm test` — and reads
the `# tests` line, with a per-file timeout so a hanging file counts as zero reported tests.

The 77-test allowance for `src/commands.test.ts` existed because the gap could not be closed.
Now that it is closed for every file, the baseline mechanism has no work to do, so
`scripts/test-count-baseline.json` and the tolerance it encoded are gone: reported falling
below declared fails the check outright.
