# Migrate spawnBat to execaSync

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

The synchronous `bat` render reads as `execaSync`, and its result type stays whatever the renderers already handle.

## Behavior

- `src/printing.ts:641-652` becomes `tryCatch(() => execaSync("bat", [...baseBatFlags(), ...markdownBatFlags, "--paging=never", "-"], { input, encoding: "utf8" }))`.
- `execaSync` accepts `input` and `encoding` and rejects the async-only options, so nothing else about the call changes; the returned object's `stdout` replaces `spawnSync`'s.
- `executeBat` keeps its `.ok`/`.value.stdout` handling, and loses its non-zero `status` branch: execaSync throws on a non-zero exit, so `!batResult.ok` covers both a spawn failure and a non-zero exit, each reported with execa's own message. The stderr branch stays.
- `mockSpawnSync` goes: `execaSync` was its only caller left, so `setupTestContext()` stubs `execaSync` to succeed and `mockExecaSyncSuccess()` is the permissive stub a test file whose `beforeEach` restores all mocks can ask for.
- `mockExecaSync(calls)` joins `test-helpers.ts` beside `mockExecaCalls`, array-based in the same way, because the async double cannot stand in for the synchronous call.

## Acceptance criteria

- A successful render prints the `stdout` execaSync returns; it is one trailing newline shorter than `spawnSync` gave.
- A missing `bat` returns the failure branch the callers already handle, with nothing thrown past `tryCatch`.
- The recorded call is `bat` with the base flags, the markdown flags, `--paging=never` and `-`.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/printing.ts`
- `src/printing.test.ts`
- `src/test-helpers.ts`
