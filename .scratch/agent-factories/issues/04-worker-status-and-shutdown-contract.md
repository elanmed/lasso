# Worker status and shutdown contract

Type: grilling
Status: resolved
Blocked by: 03

## Question

Given the agreed read-only status and separate stop operation, what exact lifecycle states and output limits should status expose for exit code and captured stdout/stderr? Resolve unexpected child-process exits and ensure stopping is graceful first, then forceful; Workers are cleaned up when the parent exits, and failures are not automatically retried.

## Answer

Worker status is passive. There is no worker-specific status tool and no lifecycle state machine: a worker has exactly two observable states, running and exited, and both are read on demand at two levels.

- Process level: `list_processes` and `read_process_output` from [10](10-background-process-tools.md) report whether the process is running, its exit code once it has exited, and the last 1 MB of each stream.
- Session level: `sessions.last_alive_at` reports the worker's Lasso session, which counts as gone once it is more than 60 seconds stale.

An unexpected exit is not injected into the parent's conversation and is not retried. The terminal prints a one-line notice when a supervised process exits, and the parent learns the rest when it next looks: a dead worker stops heartbeating, so the sessions table already answers "is it still there". Adding an exit channel would give two ways to learn the same fact.

Stopping is graceful first: SIGTERM to the process group, SIGKILL after a grace period, through the same path `stop_process` uses. When the parent exits, every worker is killed by that path, and a worker's session row is deleted on clean exit, which clears its inbox cursor.
