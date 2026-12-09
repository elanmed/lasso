# Session, process and subagent lists

**Status:** resolved

The harness shows three lists, and each answers a different question.

- `list_sessions` shows every **Session** on the machine, alive or dead. It reads the **Session registry**, so it survives a restart.
- `list_processes` shows the **Background processes** this **Session** started. It reads memory inside one process, so it does not survive a restart.
- `list_subagents` shows this Session's **Subagents**. It is the only list that joins both sources: a **Session** row together with the **Background process** that runs it.

No list crosses Sessions. Another Session's Background processes are never shown, alive or dead, because no process can reach another process's supervisor.

This is written against the shape that [`one-launch-mode`](../one-launch-mode/spec.md) leaves behind: `launch_subagent` is the single launcher, every **Subagent** is non-blocking, and `launch_blocking_subagent` and `stop_non_blocking_subagent` are gone. The reasoning for the three lists is in [ADR-0013](../../docs/adr/0013-three-lists-one-registry-one-supervisor.md); the process handle is [ADR-0011](../../docs/adr/0011-pid-is-the-background-process-handle.md); the registry columns are [ADR-0012](../../docs/adr/0012-registry-records-the-task-and-access-scope.md).

## `list_sessions`: every Session

One row per **Session** in the registry, ordered by `started_at`. Global and durable.

- `sessionId` — the address **Mail** uses.
- `parentSessionId` — the launching Session, or `null` for a top-level Session. This is how a Session finds its children.
- `cwd` — where the Session runs, and the usual way to tell two children apart.
- `lastAliveAt` — epoch milliseconds of the last heartbeat.
- `isAlive` — whether that heartbeat is under 60 seconds old.
- `prompt` — the task given at launch, or `null` when the Session has no task.
- `isReadOnly` — `false` for a Session that was not launched with an access scope.
- `unreadMailCount` — notes addressed to this Session that its mail cursor has not passed.

A dead Session stays in the list. That is what makes `unreadMailCount` worth showing: a count above zero on an `isAlive: false` row is mail that will be purged unread.

## `list_processes`: this Session's Background processes

One row per process this Session started, including its Subagents, in launch order.

- `pid` — the handle every process **Tool** accepts. Also the value `ps` shows.
- `command` — the command line that was started.
- `kind` — `command` or `subagent`.
- `startedAt` — epoch milliseconds.
- `isRunning` — whether the process still runs.
- `exitCode` — the exit code once it stops, `null` while it runs.

`kind` has two values because a blocking **Subagent** cannot be observed: the launcher waits for it before the **Agent** gets its next **Turn**, so its row never appears in a list the model reads.

## `list_subagents`: this Session's Subagents, joined

The same row shape as `list_sessions`, limited to the Subagents this Session launched, with one added value: `process`. A Subagent's own Subagents are not here — they are its Background processes, in its own supervisor, and only it can list or stop them.

Everything outside `process` comes from the **Session registry**. Everything inside it is the matching `list_processes` row, so the seam is readable at a glance.

- `process.pid` — the handle for the process **Tools**.
- `process.startedAt` — epoch milliseconds.
- `process.isRunning` — whether the child still runs.
- `process.exitCode` — the exit code once it stops, `null` while it runs.

`command` is left out of `process`: it is the harness's own `node … --mode listen` invocation, not a task. A Subagent whose process has already been evicted shows `process: null`.

## Example

`list_sessions`:

```json
[
  { "sessionId": "Qd8vB2mX1pR7aK3", "parentSessionId": null, "cwd": "/mounted/lasso", "lastAliveAt": 1747999700000, "isAlive": false, "prompt": null, "isReadOnly": false, "unreadMailCount": 2 },
  { "sessionId": "k3Qd8vB2mX1pR7", "parentSessionId": null, "cwd": "/mounted/lasso", "lastAliveAt": 1748000120000, "isAlive": true, "prompt": null, "isReadOnly": false, "unreadMailCount": 0 },
  { "sessionId": "vB2mX1pR7aK3Qd", "parentSessionId": "k3Qd8vB2mX1pR7", "cwd": "/mounted/lasso", "lastAliveAt": 1748000115000, "isAlive": true, "prompt": "Investigate how the supervisor reaps background processes", "isReadOnly": true, "unreadMailCount": 1 },
  { "sessionId": "R7aK3QdvB2mX1p", "parentSessionId": "k3Qd8vB2mX1pR7", "cwd": "/mounted/lasso", "lastAliveAt": 1748000112000, "isAlive": false, "prompt": "Draft the /subagents docs section", "isReadOnly": false, "unreadMailCount": 1 }
]
```

`list_processes`:

```json
[
  { "pid": 47990, "command": "pnpm build", "kind": "command", "startedAt": 1747999800000, "isRunning": false, "exitCode": 1 },
  { "pid": 48102, "command": "pnpm dev", "kind": "command", "startedAt": 1748000000000, "isRunning": true, "exitCode": null },
  { "pid": 48213, "command": "node dist/index.js --mode listen --model deepseek-v4.1-flash --read-only", "kind": "subagent", "startedAt": 1748000030000, "isRunning": true, "exitCode": null },
  { "pid": 48377, "command": "node dist/index.js --mode listen --model deepseek-v4.1-flash", "kind": "subagent", "startedAt": 1748000040000, "isRunning": false, "exitCode": 1 }
]
```

`list_subagents`:

```json
[
  {
    "sessionId": "vB2mX1pR7aK3Qd",
    "parentSessionId": "k3Qd8vB2mX1pR7",
    "cwd": "/mounted/lasso",
    "lastAliveAt": 1748000115000,
    "isAlive": true,
    "prompt": "Investigate how the supervisor reaps background processes",
    "isReadOnly": true,
    "unreadMailCount": 1,
    "process": { "pid": 48213, "startedAt": 1748000030000, "isRunning": true, "exitCode": null }
  },
  {
    "sessionId": "R7aK3QdvB2mX1p",
    "parentSessionId": "k3Qd8vB2mX1pR7",
    "cwd": "/mounted/lasso",
    "lastAliveAt": 1748000112000,
    "isAlive": false,
    "prompt": "Draft the /subagents docs section",
    "isReadOnly": false,
    "unreadMailCount": 1,
    "process": { "pid": 48377, "startedAt": 1748000040000, "isRunning": false, "exitCode": 1 }
  }
]
```

The tools stringify compactly, so real output is one line per call. The examples are indented to be read.

## Tool changes

The process counter is gone, and `pid` is the only process handle ([ADR-0011](../../docs/adr/0011-pid-is-the-background-process-handle.md)).

- `run_in_background` returns a `pid`.
- `read_process_output` takes `{ pid }`.
- `stop_process` takes `{ pid }`.
- `launch_subagent` returns `{ pid, sessionId }`.
- `list_processes` shows `pid` where it showed `id`, and adds `kind`.
- `list_subagents` is new.

## Reused pid

The supervisor keeps a row for a stopped process so `read_process_output` can still answer with an exit code, and that row is keyed by `pid`. The kernel hands out pids sequentially and wraps at `pid_max`, so a later launch can be given the pid of a retained row.

The odds are negligible: a collision needs a full wrap of the namespace during the Session's life, the wrap to land on a retained pid, and that pid to be given to this Session's next launch rather than to anyone else's fork. At 4,194,304 pids and 20 launches against 720,000 machine-wide forks, the chance is about one in 36,000.

The rule is therefore insurance, not policy: a launch that is given a retained pid evicts that row, loses its exit code, and prints one warning line. A launch never fails for a bookkeeping reason, and no retention cap or eviction timer is introduced.

## `unreadMailCount`

Derived, not stored. The mail cursor is `sessions.last_read_id`, advanced by `setLastReadMailId`; recipients are a JSON array. The count is the mail addressed to the Session past that cursor, which is the same predicate `listNewMail` already runs:

```sql
SELECT COUNT(*) FROM mail
WHERE id > COALESCE((SELECT last_read_id FROM sessions WHERE session_id = ?), 0)
  AND EXISTS (SELECT 1 FROM json_each(mail.recipients) WHERE value = ?)
```

It means "not yet delivered", not "not yet understood": the cursor advances when a **Turn** reaches its step boundary, so an alive child still shows a count for mail it is about to take. There is no index on `recipients`, so this is one scan per row — fine for the number of Sessions on one machine, and stated here so nobody mistakes it for a cheap column.

Notes are purged a week after they are sent, so the count on a dead row only falls.

## Registry columns

The registry gains two columns, both written once at registration and never changed:

- `prompt TEXT` — the task, `NULL` for a Session with no task.
- `is_read_only INTEGER` — the access scope the Session was launched with, `0` for a Session launched with no scope.

No `model` column. The model is mutable at runtime (`setModel`), it lives in memory, and a row that can be wrong is worse than a row that does not carry the value.

## `/subagents` page

A third **Slash command** beside `/sessions` and `/processes`, for this Session's Subagents only. Same data as the tool, with the two sources as two labelled blocks:

```markdown
# [lasso] Subagents

## vB2mX1pR7aK3Qd

**session**

- _task_: Investigate how the supervisor reaps background processes
- _read-only_: yes
- _cwd_: /mounted/lasso
- _last heartbeat_: 4 seconds ago
- _alive_: yes
- _undelivered mail_: 1

**process**

- _pid_: 48213
- _started_: 12 minutes ago
- _running_: yes

## R7aK3QdvB2mX1p

**session**

- _task_: Draft the /subagents docs section
- _read-only_: no
- _cwd_: /mounted/lasso
- _last heartbeat_: 7 seconds ago
- _alive_: no
- _undelivered mail_: 1

**process**

- _pid_: 48377
- _started_: 11 minutes ago
- _running_: no
- _exit code_: 1
```

The tools carry epoch milliseconds; the page formats durations. `_alive_: no` beside `_exit code_: 1` is the case the old lists could not express: the child is gone, its mail will never be delivered, and the reason it stopped is on the same page.

## Glossary changes

`GLOSSARY.md` is not edited here; the build ticket does it.

- **Subagent** — launching returns a `pid` and a Session id, not a process id; a Subagent is stopped through the same `stop_process` that stops any **Background process**.
- **Background process** — identified by `pid`, which is also what `ps` shows.

## Non-goals

- No machine-wide process list. The supervisor is per process, and joining across Sessions would need the process registry in the database — a separate decision.
- No nested Session tree. `parentSessionId` gives the edge; a grandchild is one more lookup, not a new shape.
- No model on a Session row.
- No retention cap for stopped processes.
