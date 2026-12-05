# Restore normal Ctrl-Z suspend/resume behavior

Status: resolved

## Problem

In an interactive terminal, pressing Ctrl-Z while using lasso prints `^Z` instead of suspending the app.

## Expected behavior

In terminals with job control, Ctrl-Z suspends lasso and returns control to the shell. Running `fg` resumes lasso, restores normal terminal input, and allows the session to continue. Ctrl-Z should not be inserted into or printed as user input.

## Acceptance criteria

- Ctrl-Z suspends lasso in an interactive terminal with job control.
- The shell regains control, and `fg` resumes the existing lasso session.
- After resuming, terminal settings are restored and keyboard input works normally.
- Add automated coverage for the relevant input/signal behavior and verify suspend/resume in a real terminal.

## Answer

The keypress listener in `initStdin` owns Ctrl-Z: it turns raw mode off through `processDeps.stdin.setRawMode`, arms a one-shot `SIGCONT` handler through `processDeps.once` and sends `SIGTSTP` to its own **process group** through `processDeps.kill(0, "SIGTSTP")`, so a launch that puts a wrapper in the job stops the whole job rather than only the node process. Sending to the pid alone was the two-press bug: node stopped, the wrapper kept the terminal, and only the next press - with the terminal back in cooked mode - reached the kernel and stopped the group. On resume that handler turns raw mode back on and calls `redrawPendingQuestion`, so the draft and the prompt line come back. `initSigTstp` also registers a `SIGTSTP` listener on readline, which both stops readline from turning raw mode off and signalling on its own and lets a press that only reaches readline take the same path; a one-tick `isSuspendPending` guard keeps the two listeners from sending a second `SIGTSTP` that would stop the process again the moment `fg` resumes it. `app.ts` calls `initSigTstp` beside `initSigInt`, and `deps.ts` gains `processDeps.stdin.setRawMode`, `processDeps.once` and `processDeps.nextTick` while `processDeps.kill` accepts a signal name.

Verified in a real job-control terminal (bash in a pty), both for a direct launch and for `bash -c "node src/index.ts; echo done"`: one Ctrl-Z stops the job, the shell reports `[1]+ Stopped`, `fg` resumes it, the typed draft is still on the prompt line, later keystrokes append to it, and nothing prints `^Z`.

Left alone: a child that owns the terminal (pager, editor, `!` shell) handles its own Ctrl-Z, an external `kill -TSTP` arrives with lasso's disposition rather than through these listeners, and `bg` resumes into a background write.
