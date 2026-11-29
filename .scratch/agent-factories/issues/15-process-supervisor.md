# Process supervisor

Type: task
Status: resolved
Blocked by: --

## Goal

Let the agent run bash that outlives the turn and inspect it later.

## Behavior

- `run_in_background({ command })` spawns a detached bash command and returns a process ID.
- stdout and stderr are drained continuously into per-stream in-memory ring buffers capped at the last 1 MB, dropping from the front.
- `read_process_output({ id })` returns the whole buffers plus running state and, once exited, the exit code.
- `stop_process({ id })` sends SIGTERM to the process group, then SIGKILL after a grace period.
- `list_processes()` lists supervised processes with command, start time, and state.
- Every supervised process is killed on parent exit through the `stop_process` path.

## Acceptance criteria

- A background command keeps running after its tool call returns, and its output is readable afterwards.
- A command producing more than 1 MB keeps only the last 1 MB per stream, with the process still running rather than blocked.
- Exit codes are reported once the process exits.
- `stop_process` terminates a cooperative command with SIGTERM and an ignoring one with SIGKILL.
- Parent exit kills every supervised process, and `list_processes` shows IDs the agent no longer has.
