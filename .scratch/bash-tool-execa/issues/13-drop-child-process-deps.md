# Drop childProcessDeps

Type: task
Status: ready-for-agent
Blocked by: 02, 03, 04, 05, 06, 07, 08, 09, 10, 11, 12

## Goal

`node:child_process` is imported nowhere in `src/`, `deps.ts` offers one spawning library, and the docs say so.

## Behavior

- `src/deps.ts` loses `exec`, `execFile`, `spawn`, `spawnSync`, the `PromiseExecFile` type, the `promisify(childProcess.execFile)` cast and the `node:child_process` import. `gitLsFiles` becomes `execa("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], …)`, so its bytes-to-string handling stays in `utils.ts` where the `-z` split lives.
- `src/test-helpers.ts` loses `mockExec` and `mockExecCalls`, and `setupTestContext()` no longer stubs `childProcessDeps`.
- `README.md`'s dependency table gains `execa` with its purpose and states the new runtime count; it also keeps the "minimal" claim true by naming what execa replaced.
- `CHANGELOG.md` gains one `Unreleased` bullet: every child process now runs through `execa`, so the bash tool's process group, the 1 MiB cap and the error shapes are the library's, and `node:child_process` is gone from `src/`.
- `./agent-pnpm-run.sh cloc` is run, and the README line counts are updated only if a figure has moved past its nearest hundred.

## Acceptance criteria

- `grep -rn "node:child_process" src` returns nothing.
- `grep -rn "childProcessDeps" src` returns nothing.
- Every test file that used `mockExec`/`mockExecCalls` now uses the execa doubles.
- The README dependency count matches `package.json`, and the line counts match `pnpm cloc`.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/deps.ts`, `src/utils.ts`
- `src/test-helpers.ts` and the test files that used the old doubles
- `README.md`, `CHANGELOG.md`
