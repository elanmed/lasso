# Launch subagent

Type: task
Status: resolved
Blocked by: 14, 15

## Goal

One call starts a non-blocking subagent that runs a task, then waits for mail.

## Behavior

- `launch_subagent({ prompt, model, readOnly? })` builds `process.execPath`, plus `src/index.ts` when running from source rather than as a compiled binary, then `--headless --wait-for-mail`, `--model`, and `--read-only` when applicable.
- The task prompt, prefixed with the coordination instruction, is written to the child's stdin.
- Launch hands the command to the supervisor and returns that process ID immediately.
- The child inherits the parent's working directory and environment, including the parent's session ID for `parent_session_id`.

## Acceptance criteria

- Launching a non-blocking subagent returns before the task completes.
- The non-blocking subagent's row appears in `sessions` with `parent_session_id` set to the launcher's ID and its `pid` matching the supervisor record.
- The injected prompt tells the non-blocking subagent to announce intended file changes and to read its inbox before touching an announced file.
- `--read-only` is passed only when the task is read-only.
- Running from source and running as a compiled binary both build a working command.
