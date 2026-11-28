## Destination

A working, local Lasso capability where a main Agent launches and supervises asynchronous non-blocking subagents that run headless Lasso in separate sessions. Non-blocking subagents can coordinate by exchanging messages with other sessions; the parent can inspect status, stop non-blocking subagents, and clean them up on exit.

## Notes

Domain: Lasso. Consult `codebase-design` for module boundaries and `domain-modeling` when concepts change. This effort includes implementation; this charting session only plans. Non-blocking subagents run locally, inherit the parent process's working directory and environment, and use standard Lasso configuration and tools. Jenkins polling is an example workload, not part of this effort.

## Decisions so far

- [Headless Lasso invocation contract](issues/01-headless-lasso-invocation-contract.md): a non-blocking subagent is one long-lived headless Lasso process that runs its task, then waits for messages.
- [Headless CLI contract](issues/08-headless-cli-contract.md): four flags, silent stdout/stderr split, `create_subagent` reduced to a spawn wrapper.
- [Usage storage in SQLite](issues/09-usage-storage-in-sqlite.md): usage joins the messaging database, WAL, startup pruning; the lockfile infrastructure is deleted.
- [Background process tools](issues/10-background-process-tools.md): one supervisor behind `run_in_background`, `read_process_output`, `stop_process`, and `list_processes`.
- [Subagent launch contract](issues/03-subagent-launch-contract.md): `launch_subagent` builds the headless command and hands it to the same supervisor; non-blocking subagent identity lives in the `sessions` table.
- [Subagent status and shutdown contract](issues/04-subagent-status-and-shutdown-contract.md): status is passive at process and session level; no exit notification, no retries; graceful-then-forceful stop.
- [Shared-workspace coordination](issues/06-shared-workspace-coordination.md): coordination is social — no locks or worktrees; the convention is injected into each non-blocking subagent's task.
- [Session messaging contract](issues/02-session-messaging-contract.md): no channels; session-addressed messages in one machine-wide SQLite database, with fan-out, an idle-poll inbox, and inferred liveness. Ticket 05 is obsolete because SQLite replaces the file layout and locking.

## Implementation

Spec: [spec.md](spec.md)

- [11](issues/11-sqlite-foundation.md): SQLite foundation, usage migration, lockfile removal.
- [12](issues/12-session-registry.md): session registry, heartbeat, liveness.
- [13](issues/13-messaging-tools-and-inbox.md): messaging tools and the idle-poll inbox.
- [14](issues/14-headless-cli.md): headless CLI and its stdout/stderr contract.
- [15](issues/15-process-supervisor.md): process supervisor and its four tools.
- [16](issues/16-launch-subagent.md): `launch_subagent` and the coordination instruction.
- [17](issues/17-subagent-spawn-rewrite.md): `create_subagent` rewrite on the supervisor.
- [18](issues/18-wait-for-messages-loop.md): `--wait-for-messages` loop.
- [19](issues/19-human-facing-slash-commands.md): live `/sessions`, saved list under `/resume`, printed `/processes`.

## Not yet specified

- Incremental reads of background process output keyed on a byte cursor, deferred from 10.

## Out of scope

- Jenkins-specific polling or integration; it was only an example workload.
- Channels; messaging addresses sessions directly.
