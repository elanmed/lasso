# Background process tools

Type: grilling
Status: resolved

## Question

What tools let the agent start a bash command that outlives the turn, and check on it later, given that the bash tool runs to completion under a timeout?

## Answer

Four tools over one supervisor:

- `run_in_background({ command })` spawns a detached bash command, drains its stdout and stderr continuously, and returns a process ID.
- `read_process_output({ id })` returns the captured output plus whether the process is still running and, once exited, its exit code.
- `stop_process({ id })` sends SIGTERM to the process group, then SIGKILL after a grace period.
- `list_processes()` lists supervised processes so an ID the agent forgot can be recovered; without it a lost ID is an orphan.

Output is held in memory, not on disk, which matches the rule that background processes die with the parent: a per-stream ring buffer of the last 1 MB, dropping from the front. `read_process_output` returns the whole buffer each time; incremental reads keyed on a byte cursor are a follow-up, not this version.

Every background process is killed on parent exit, through the same process-group kill path as `stop_process`, so there is one shutdown behaviour rather than three.

`launch_subagent` ([03](03-subagent-launch-contract.md)) is sugar over `run_in_background` and adds nothing else.
