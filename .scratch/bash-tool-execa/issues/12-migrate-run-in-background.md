# Migrate run_in_background

Type: task
Status: ready-for-agent
Blocked by: 01, 07

## Goal

The last `spawn` call site moves to `execa` with every one of its opt-outs explicit, so `node:child_process` has no remaining user in `src/`.

## Behavior

- `src/supervisor.ts:93-109` becomes `const subprocess = execa(command, { shell: "/bin/bash", detached: true, cleanup: false, buffer: false, stdio: …same array…, env, reject: false })`, keeping the `stdin === undefined` split between `["ignore", "pipe", "pipe"]` and `["pipe", "pipe", "pipe"]`.
- `cleanup: false` is stated even though `detached: true` already skips execa's parent-exit hook, so the intent survives a future `detached` change.
- `buffer: false` keeps the 1 MiB `OutputStream` ring buffer the only record of output; execa's `maxBuffer` does not apply and is not passed.
- `pid` is still the public handle and `stop_process` still signals `-pid` from another tool call through `processDeps.kill`, so `subprocess.kill()` goes unused here.
- `unref()` is reached as `subprocess.nodeChildProcess.unref()`; the promise is swallowed (`subprocess.catch(() => {})`) because the exit notification is our own `onExit`/mail, not execa's settlement.
- Every event and stream stays on the native child: `subprocess.nodeChildProcess.on("data")`, `.on("exit")`, `.on("close")`. execa contributes the spawn call and the error normalisation, nothing else.

## Acceptance criteria

- A backgrounded `sleep 0.1` still returns its `pid`, records its output, and mails its owner when it ends.
- `read_process_output` answers after the process exits.
- `stop_process` kills the group and mails nothing.
- The returned `pid` is the same value as `subprocess.pid`, and `nodeChildProcess.unref()` was called on it.
- No unhandled rejection when the promise settles as failed.
- The recorded options are `{ shell: "/bin/bash", detached: true, cleanup: false, buffer: false, stdio: …, reject: false }`.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/supervisor.ts`
- `src/supervisor.test.ts`
- `src/tools.test.ts` if the `run_in_background` wiring is covered there
