# Run the bash tool through execa

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

`executeBashTool` calls `execa` itself, so the process group, the output cap and the error shape are the library's, and the model sees the same success payload and the same abort and cap sentences as today.

## Behavior

- `src/tools.ts:137-141`: `childProcessDeps.exec(bashCommand, { shell: "/bin/bash", signal })` and the follow-up `bashPromise.child.stdin?.end()` become one call — `execa(bashCommand, { shell: "/bin/bash", encoding: "buffer", maxBuffer: 1024 * 1024, stdin: "ignore", killDescendants: true, cancelSignal: signal })`. The command string is the file argument and `shell` is the interpreter, which is `/bin/bash -c "<command>"`, as today.
- `encoding: "buffer"` keeps the cap counting bytes, which is what moved us off string length in the first place; `maxBuffer: 1024 * 1024` keeps today's `exec` default explicit rather than inheriting execa's 100 MB. `result.stdout` and `result.stderr` are therefore `Uint8Array`s and are decoded with `.toString("utf8")` before `stringify`.
- The payload loses the one trailing newline execa strips by default where `exec` kept it; the tests expect the stripped value.
- `stdin: "ignore"` replaces ending the child's stdin: a command that reads stdin must not wait for input that cannot arrive.
- `killDescendants: true` puts the child in its own process group on Unix and signals the group on every kill path, so a command that forks a daemon no longer survives the tool call. Nothing in `tools.ts` tracks processes; this is new behaviour, not a preservation.
- A pre-spawn abort still refuses before spawning: `if (signal !== undefined && signal.aborted)` returns the `getTimeoutError(signal)` message when there is one, and throws `DOMException("This operation was aborted", "AbortError")` otherwise. execa spawns and then kills when `cancelSignal` is already aborted, so the guard is what keeps a cancelled call side-effect free.
- The failure branch keeps its shape and its two exceptions: a failure caused by the signal is detected from execa's `isCanceled`/`isTerminated` (with `isAbortError` still accepted) and mapped through `getTimeoutError`, `isMaxBuffer` returns the existing `stdout maxBuffer length exceeded` text, and any other failure returns `error.message` — which for an ordinary non-zero exit is execa's own `Command failed with exit code 1: exit 1`.
- The success branch is unchanged: `stringify({ stdout, stderr }, { space: 0 })` and `isError: false`.
- Accepting execa's settlement as-is means `echo done; sleep 30 &` waits for the grandchild to release the pipes. That is today's `exec` behaviour, and it is the one known regression risk of this ticket.

## Acceptance criteria

- `echo hi` returns `{"stdout":"hi","stderr":""}` with `isError: false`; `echo error >&2` returns `{"stdout":"","stderr":"error"}`.
- `exit 1` returns `isError: true` and a content matching `Command failed with exit code 1: exit 1`.
- Aborting mid-command returns the `getTimeoutError` text and throws nothing; a pre-aborted signal records no call at all.
- Output past 1 MiB returns `isError: true` with `stdout maxBuffer length exceeded`.
- The recorded options are `{ shell: "/bin/bash", encoding: "buffer", maxBuffer: 1048576, stdin: "ignore", killDescendants: true, reject: false }` plus `cancelSignal` when a signal is passed.
- `git diff --stat` for this ticket touches `src/tools.ts` and `src/tools.test.ts` only.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/tools.ts`
- `src/tools.test.ts`
