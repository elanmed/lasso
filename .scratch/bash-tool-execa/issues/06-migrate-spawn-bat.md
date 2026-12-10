# Migrate spawnBat to execaSync

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

The synchronous `bat` render reads as `execaSync`, and its result type stays whatever the renderers already handle.

## Behavior

- `src/printing.ts:641-652` becomes `tryCatch(() => execaSync("bat", [...baseBatFlags(), ...markdownBatFlags, "--paging=never", "-"], { input, encoding: "utf8", stripFinalNewline: false }))`.
- `execaSync` accepts `input` and `encoding` and rejects the async-only options, so nothing else about the call changes; the returned object's `stdout` replaces `spawnSync`'s.
- Every caller of `spawnBat` keeps its `.ok`/`.value.stdout` handling. If `spawnBat`'s return type has to change, change it once there rather than widening the callers.
- `mockExecaSync(calls)` joins `test-helpers.ts` beside `mockExecaCalls`, array-based in the same way, because the async double cannot stand in for the synchronous call.

## Acceptance criteria

- A successful render returns the same string as today for the same `input`, trailing newline included.
- A missing `bat` returns the failure branch the callers already handle, with nothing thrown past `tryCatch`.
- The recorded call is `bat` with the base flags, the markdown flags, `--paging=never` and `-`.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/printing.ts`
- `src/printing.test.ts`
- `src/test-helpers.ts`
