# Three lists, one registry, one supervisor

There were two lists. `list_sessions` read the **Session registry**: every Session on the machine, alive or dead. `list_processes` read memory in one process: the **Background processes** this Session started. Neither could say which Session owned a Background process, and a **Subagent** — one object with a Session id for **Mail** and a process handle for stopping — fell through the gap. A parent that lost the launch result had no way to find its child's handle again.

There are three lists now, and the split is by question:

- `list_sessions` — who exists, machine-wide, durable.
- `list_processes` — what did I start, this Session only, from memory.
- `list_subagents` — how is my delegation going: the Session row joined to its process row.

`list_processes` keeps every row, Subagent or not, and gains `kind`. Nothing is hidden from it, because it is the supervisor's own inventory and an **Agent** that lost a handle must be able to find it there. `list_subagents` is the same registry row shape with one added `process` object, so the seam between the two sources is the row's own structure.

The supervisor stays per process. No list crosses Sessions, and none shows another Session's processes.

## Considered Options

- **One merged list** — one Tool returning Sessions with their processes nested. Rejected: it is machine-wide, so it would have to show processes of Sessions whose supervisor memory it cannot read, and would publish rows nobody can act on.
- **Move the process registry into the database** — then any Session could see, and stop, any process, and a runaway grandchild would be visible. Rejected for now: it turns a per-process map into shared mutable state, needs a heartbeat and a reaper to clear rows for processes that died with their Session, and it is a separate decision from showing an Agent what it can address.
- **Filter Subagents out of `list_processes`** — each kind owns one list, no duplication. Rejected: it hides a handle behind a second call, and a Subagent *is* a Background process, so the two lists would disagree about what a process is.
- **`list_sessions` as the only list, with a process object on every row** — no third Tool. Rejected: most rows would carry `process: null`, every plain Session would pay for a join it has no use for, and the human page for delegation would be a filter over the global page.

## Consequences

An **Agent** finds a child's `pid` and its `sessionId` in one call. Duplication is accepted: one Subagent appears in three lists, and `kind` says which rows are also a Subagent so the duplication is legible rather than accidental. `model`, `prompt`, `isReadOnly` and `unreadMailCount` live on the Session row, so `/subagents` and `/sessions` differ only by scope and the joined process block.

`/subagents` is a third **Slash command**, because a delegation with a process state is a question a human asks while it runs, and no other page shows it. The seams are in [ADR-0011](./0011-pid-is-the-background-process-handle.md) and [ADR-0012](./0012-registry-records-the-task-and-access-scope.md); the spec is [`.scratch/list-subagents/spec.md`](../../.scratch/list-subagents/spec.md).
