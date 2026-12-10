# Migrate the delta probe and the diff pipeline

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

The `delta` probe and the `git diff … | delta` pipeline get their output and their exit code from execa's result object, so `printing.ts` stops guessing at `error.code` being present.

## Behavior

- `src/printing.ts:588-590` becomes `tryCatchAsync(execa("delta", ["--version"]))`; `isDeltaAvailable` is still its `.ok`.
- `src/printing.ts:599-601` becomes `execa(command, { shell: true, cwd: os.tmpdir(), reject: false, stripFinalNewline: false })`. `reject: false` is the point of the ticket: execa hands back the same object for a failing exit as for a successful one.
- The classification keeps today's thresholds, read from the result instead of a caught error: `exitCode === undefined` (a spawn failure) is an error; with delta, `exitCode > 1` is an error; without delta, `exitCode` in `[2, 127, 128]` or above `128` is an error. Anything else is "the files differ" and its `stdout` is returned.
- `src/printing.test.ts` moves `mockExecCalls` at `:988-1158` onto `mockExecaCalls`, expressing the failures as `fakeExecaError({ exitCode })` rather than a bare `Error` with a `code` property, and `src/turn.test.ts:794` and `:989` move with it because the file-change diff is rendered through this pipeline.

## Acceptance criteria

- `exitCode: 1` with delta available returns the diff on `stdout` and throws nothing; `exitCode: 2` throws the result.
- Without delta, `exitCode: 1` still returns the diff while `exitCode: 2`, `127`, `128` and `129` throw.
- A spawn failure (`exitCode: undefined`) throws.
- The recorded calls are `delta --version` and the pipeline, in that order, the second with `cwd: os.tmpdir()`.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/printing.ts`
- `src/printing.test.ts`, `src/turn.test.ts`
