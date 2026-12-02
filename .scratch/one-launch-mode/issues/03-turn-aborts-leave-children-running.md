# Turn aborts leave children running

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

An interrupted parent **Turn** never stops the children it launched, and that is covered by tests rather than by the absence of code.

## Behavior

- `launch_subagent`'s execute ignores `opts.abortSignal`: a launch with an already-aborted signal still starts the child and returns its ids.
- Cancelling a turn for steering, and aborting it with Ctrl-C, both leave a previously launched child running: no `stopProcess` call reaches it, and it is still listed by `list_processes`. `runSubagentTask`'s abort listener was the only link between the two, so this ticket is regression coverage plus anything that survived ticket 01.
- `stop_process` still stops a launched child, and the parent **Session**'s exit still reaps whatever is left, through `stopAllProcesses`.

## Acceptance criteria

- A test launches a child, aborts the parent turn's model call, and asserts the child was not signalled and still appears in `list_processes`.
- A test asserts `launch_subagent` starts a child even when its `abortSignal` is already aborted.
- A test asserts `stop_process` stops that child.
