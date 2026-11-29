# Rename the subagent launch tools after their mode

Status: ready-for-agent

## Problem

The two launch tools are named after accidents of their history: `launch_subagent` for the non-blocking kind, `create_subagent` for the blocking kind. Neither name says which mode it launches, so the model has to read both descriptions to tell them apart. There is also no tool for stopping a non-blocking subagent, even though its process id is already in the caller's hand.

## Decision

Name each tool after the mode of **Subagent** it launches, using the two modes **Subagent** already has in `GLOSSARY.md`:

- `launch_blocking_subagent` (was `create_subagent`) — still takes an array of tasks and still waits for every result.
- `launch_non_blocking_subagent` (was `launch_subagent`) — still returns a process id immediately.
- `stop_non_blocking_subagent` (new) — takes the process id `launch_non_blocking_subagent` returned and calls `stopProcess` (`src/supervisor.ts:163`).

`stop_non_blocking_subagent` is deliberately an explicit alias over `stop_process`, not a separate mechanism. Its description must say so, so the model learns one signal path rather than two.

The process id stays the shared currency between the tools: `read_process_output`, `stop_process` and `list_processes` all accept the id that `launch_non_blocking_subagent` returns.

## Naming

Tool keys:

- `launch_subagent` → `launch_non_blocking_subagent`
- `create_subagent` → `launch_blocking_subagent`
- `stop_non_blocking_subagent` — new

TypeScript symbols that expose them, renamed to match:

- `launchSubagentTools` → `nonBlockingSubagentTools` (holds both launch and stop)
- `createSubagentTools` → `blockingSubagentTools`
- `launchSubagent` → `launchNonBlockingSubagent` (`src/subagents.ts`)
- `createSubagentTool` → `launchBlockingSubagentTool`, `createSubagentToolSchema` → `launchBlockingSubagentToolSchema`, `CreateSubagentTool` → `LaunchBlockingSubagentTool` (`src/tools.ts`)
- `stopNonBlockingSubagent` — new, in `src/tools.ts` next to the launch tools

`runSubagentTask`, `SubagentTask` and `SubagentTaskResult` keep their names: they describe what runs, not which mode launched it.

## Files

- `src/tools.ts` — the three tool keys, the toolset names, the `processIdSchema` description (`src/tools.ts:800` currently names only `run_in_background`), the new stop tool.
- `src/subagents.ts` — `launchNonBlockingSubagent`.
- `src/app.ts` — the tool-print switch case for the blocking subagent.
- `README.md` — the tool list, including the read-only table row that says `create_subagent` is not offered.
- `src/tools.test.ts`, `src/commands.test.ts`, `src/app.test.ts` — assertions and printed-tool expectations carrying the old names.

## Domain recording

- `GLOSSARY.md`: extend the **Subagent** entry to say a non-blocking subagent's launch returns a **Background process** id that the process tools accept, and that stopping it is that same signal path.
- `docs/adr/0002-one-subagent-term-two-modes.md`: amend the Consequences line that reads "The launch tool is `launch_subagent`, not `launch_worker`" to name `launch_non_blocking_subagent` and its blocking and stop counterparts. The decision in that ADR is unchanged; only the surface names moved, so this is an amendment rather than a superseding ADR.

## Out of scope

- `stop_blocking_subagent`: a blocking subagent is awaited inside its own tool call, so there is no id to hold while it runs.
- Stopping by session id (`list_sessions` → process id). The alias takes the process id the caller already has.
- Rewriting closed history under `.scratch/agent-factories/`; its map, spec and issues are a record of what was built, not a live reference.

## Verification

- Each renamed tool appears under its new key in the tool set and in the `/tools` pager output.
- `stop_non_blocking_subagent` stops a running non-blocking subagent via `stopProcess` and reports an error for an id that is not running.
- Read-only sessions still get neither the launch nor the stop tools (`src/tools.ts:907`).
