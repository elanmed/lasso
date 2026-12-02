# The registry records the task and the access scope

A **Session registry** row described where a Session runs and whether it is alive: `cwd`, `started_at`, `last_alive_at`, `pid`, `parent_session_id`. It said nothing about what the Session was asked to do, so a parent holding three live children could not tell them apart except by `cwd`, and a reader of the list had to go back to the **Tool** result that launched a child to learn its task.

The registry now carries two more columns, both written once at registration and never changed: `prompt`, the task a **Subagent** was launched with and `NULL` for a **Session** with no task, and `is_read_only`, the access scope, `0` when the Session was launched with none.

`unreadMailCount` is added to the row and is derived, not stored, from `mail` and `sessions.last_read_id`.

No model. A model column was considered and rejected: `setModel` changes the model during a run, so a registry row would be correct only if every change wrote back, and a value that is sometimes right is worse than a value that is absent.

## Considered Options

- **Keep the task in memory only** — the launcher already holds it. Rejected: the launcher's memory dies with the launch call, and `list_sessions` reads the registry, so a global list could never show a task it does not store.
- **Send the task as **Mail** to the parent** — no schema change. Rejected: the task is a property of the child, not a note, and it would be purged after a week along with the mail.
- **Store the model too** — one more column, and the row would answer "which model is this child on". Rejected for the reason above: it is mutable state, and the row cannot keep up without a new write path.

## Consequences

Two columns that never change, so there is no update path to keep true and no staleness to explain. `prompt` is `NULL` on rows written before this change and on every plain Session, so readers treat `NULL` as "no task" rather than "unknown".

`list_sessions` and `list_subagents` share one row shape, and the difference between them narrows to scope and the joined `process` object. The spec is [`.scratch/list-subagents/spec.md`](../../.scratch/list-subagents/spec.md).
