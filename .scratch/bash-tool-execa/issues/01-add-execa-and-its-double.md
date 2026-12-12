# Add execa and its test double

Type: task
Status: ready-for-agent

## Goal

`deps.ts` can hand out `execa` and `execaSync`, and a test can fake one subprocess — promise, `pid`, `kill`, streams, `nodeChildProcess` — without touching `node:child_process`.

## Behavior

- `package.json` gains `"execa": "^10.2.1"` under `dependencies`, and `pnpm install` updates `pnpm-lock.yaml`. execa is ESM-only and needs Node `>=22`, which `engines` already states.
- `src/deps.ts` exports `execa` and `execaSync` beside the existing `exec`, `execFile`, `spawn` and `spawnSync`, which stay until ticket 13.
- `src/test-helpers.ts` gains `fakeExecaError({ message, exitCode, signal, isMaxBuffer, stdout, stderr })`, returning an `Error` carrying execa's shape: `shortMessage`, `failed`, `isTerminated`, `isMaxBuffer`, and the captured output.
- `src/test-helpers.ts` gains `fakeExecaSubprocess({ result, error, pid })`, returning the native promise execa returns with `pid`, `kill`, `stdin`, `stdout`, `stderr`, `stdio`, `all` and `nodeChildProcess` assigned onto it. It is the only place the "native promise plus execa properties" cast is written.
- `src/test-helpers.ts` gains `mockExecaCalls(calls, commands?, onCall?)`, the execa counterpart of `mockExecCalls`: an array of `{ stdout, stderr }` or `{ error }`, mocked onto `deps.execa`, recording the command argument.
- Both helpers are reachable from `setupTestContext()`, so a test that calls it needs no extra mock set-up.

## Acceptance criteria

- `mockExecaCalls([{ stdout: "hi\n" }])` makes a call site resolve `{ stdout: "hi\n", stderr: "", exitCode: 0 }` and records the command.
- `mockExecaCalls([{ error: fakeExecaError({ message: "Command failed with exit code 1: exit 1", exitCode: 1 }) }])` rejects with that object.
- `fakeExecaSubprocess({ result: { stdout: "" } })` exposes `pid`, `kill` and `nodeChildProcess`, so a caller can await the promise and signal the process.
- No production file outside `deps.ts` and `package.json` changes.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `package.json`, `pnpm-lock.yaml`
- `src/deps.ts`
- `src/test-helpers.ts`
