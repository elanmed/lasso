# Migrate the user shell

Type: task
Status: ready-for-agent
Blocked by: 01, 07

## Goal

The `$ command` feature spawns the user's shell through `execa`, with the terminal inherited and an abort that still reaches the child — and it sets the conventions for the pager, the editor and the recorder.

## Behavior

- `src/app.ts:675-679`: `childProcessDeps.spawn(userShell, userShellArgs, { stdio: "inherit", signal })` plus `await once(userProcess, "exit")` becomes `await execa(userShell, userShellArgs, { stdio: "inherit", cancelSignal: signal, reject: false })`.
- `reject: false` is the convention the next three tickets copy: today a non-zero exit is ignored, and only `once`'s rejection reported a spawn failure. A shell that exits non-zero stays silent.
- `cancelSignal` sends the same SIGTERM that `spawn`'s `signal` did, and adds `forceKillAfterDelay`, so a shell that ignores SIGTERM is escalated to SIGKILL instead of outliving the turn.
- The `zsh` `+m` argument and the readline pause/resume around the call are untouched.
- `src/app.test.ts:140-160`'s local spawn fake becomes a thin wrapper over `fakeExecaSubprocess`; the assertions on the command, the arguments and `stdio: "inherit"` keep their shape.

## Acceptance criteria

- `zsh` is spawned as `["-i", "+m", "-c", userInput]` and every other shell as `["-i", "-c", userInput]`, with `stdio: "inherit"`.
- An abort kills the child and the promise settles; nothing is thrown into the turn.
- A shell exiting `1` prints no error.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/app.ts`
- `src/app.test.ts`
