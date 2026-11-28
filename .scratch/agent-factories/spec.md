# Agent factories

One Lasso process can launch, supervise, and talk to other Lasso processes. A subagent is a headless Lasso process launched by a parent session: a blocking subagent runs to completion and is read back through its tool result, while a non-blocking subagent runs its task and then waits for mail. Both ride one background process supervisor, and mail plus usage accounting ride one SQLite database.

## Decisions

Nine resolved decision tickets, all in `issues/`. This spec is their collapsed form; the tickets are the record of why.

## Data

One file, `getStateDir()/lasso.db`, opened through `node:sqlite` with `journal_mode=WAL` and `busy_timeout=5000` on every connection.

```
mail(id INTEGER PRIMARY KEY AUTOINCREMENT,
         sender_session_id TEXT NOT NULL,
         recipients TEXT NOT NULL,
         body TEXT NOT NULL,
         created_at INTEGER NOT NULL)

sessions(session_id TEXT PRIMARY KEY,
         cwd TEXT NOT NULL,
         started_at INTEGER NOT NULL,
         last_alive_at INTEGER NOT NULL,
         last_read_id INTEGER NOT NULL DEFAULT 0,
         pid INTEGER,
         parent_session_id TEXT)

usage(id INTEGER PRIMARY KEY AUTOINCREMENT,
      model TEXT NOT NULL,
      input_tokens INTEGER NOT NULL,
      output_tokens INTEGER NOT NULL,
      cache_read_tokens INTEGER NOT NULL,
      cache_write_tokens INTEGER NOT NULL,
      created_at INTEGER NOT NULL)
```

`mail.recipients` is a JSON array of session IDs. `usage.created_at` is indexed.

Usage moves off `usage.json`, with no data migration. `createLockUtils`, `getLockQueue`, `getUsageLogPath`, and `getUsageLogLockPath` are deleted along with their tests.

## Mail

- `send_mail({ recipients, body })` inserts one row addressed to all recipients and returns its ID; the sender is the running session.
- A session registers in `sessions` at startup, heartbeats `last_alive_at` every 15 seconds from its own timer, and is considered gone once that is over 60 seconds stale.
- `list_sessions` reports session ID, cwd, last heartbeat, and parent.
- While idle — `isQuestionPending()` — a session polls every second for rows with `id > last_read_id` whose recipients include it, matched with `json_each` rather than `LIKE`.
- A batch becomes one user-role turn, each item stamped with sender and timestamp, printed to the terminal, drafted input left intact, and the agent runs. `last_read_id` advances only after injection succeeds.
- Clean exit deletes the session row, removes its ID from `recipients`, and deletes mail left addressed to nobody. Mail older than 7 days is purged at startup.

## Headless CLI

- `--headless`: task on stdin, exit when the turn ends.
- `--model <name>`: model to run.
- `--read-only`: today's read-only subagent tool set — bash restricted to read access, no write tools, no nested `create_subagent`.
- `--wait-for-mail`: after the turn, stay alive and poll the inbox, running a turn per batch. Implies `--headless`.

stdout carries the final answer only; stderr carries warnings and errors only. Tool prints, diffs, and loading states are suppressed.

## Process supervisor

One supervisor, four tools: `run_in_background({ command })`, `read_process_output({ id })`, `stop_process({ id })`, `list_processes()`. Output lives in a per-stream in-memory ring buffer capped at the last 1 MB, drained continuously so a chatty child cannot block on a full pipe; `read_process_output` returns the whole buffer plus running state and exit code. Stopping is SIGTERM to the process group then SIGKILL after a grace period, and every supervised process is killed on parent exit by that same path.

## Non-blocking subagents

`launch_subagent({ prompt, model, readOnly? })` constructs `process.execPath`, plus `src/index.ts` when running from source rather than as a compiled binary, then `--headless --wait-for-mail`, `--model`, and `--read-only` when applicable; the prompt goes on stdin. It prepends a standing coordination instruction: announce intended file changes to the parent before making them, and read the inbox before touching a file another non-blocking subagent announced.

Launch returns the supervisor's process ID. Non-blocking subagent identity lives in `sessions` via `pid` and `parent_session_id`. Status is passive at both levels, with no exit notification and no retries. Shared-workspace coordination is social only: no locks, no worktrees, and overlapping edits are an accepted, undetected risk.

## Blocking subagents

`create_subagent` keeps its schema — a task list, each with `model` and `access` — and becomes a thin wrapper: one headless child per task, stdout collected as that task's result, per-task errors preserved. The in-process `generateText` and `toolCallDiffer` machinery behind it is deleted. Children record their own usage rows.

Known costs, accepted: process startup (config, MCP connections), token spend crossing a process boundary before reaching the cap, and no diffs in the parent's UI for subagent edits.

## Human-facing commands

- `/sessions` lists live **Sessions** from the registry — ID, working directory, last heartbeat, liveness, and parent, with the running one marked — paged, ordered by start time, and warning `No live sessions` when the registry is empty.
- The saved-conversation list moves to bare `/resume`, which pages it and resumes nothing; `/resume <index>` and `/resume <timestamp>` keep their meaning.
- `/processes` prints the supervisor's list — process ID, command line, running state, exit code — without paging.
- The human surface is read-only: sending **Mail**, stopping a process, and reading a process's output stay Tool-only.

## Build order

1. SQLite foundation and the usage migration, deleting the lockfile infrastructure.
2. Session registry, heartbeat, and liveness.
3. Mail tools and the idle-poll inbox.
4. Headless CLI and its stdout/stderr contract.
5. Process supervisor and its four tools.
6. `launch_subagent` and the coordination instruction.
7. `create_subagent` rewrite on top of the supervisor.
8. `--wait-for-mail` loop in the headless entry point.
9. `/sessions`, the `/resume` list, and `/processes`.

## Out of scope

- Channels; mail addresses sessions directly.
- Jenkins-specific polling; it was only an example workload.
- Incremental process-output reads keyed on a byte cursor.
- Git worktrees or any enforced write locking.
