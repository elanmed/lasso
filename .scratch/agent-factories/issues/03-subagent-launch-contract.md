# Subagent launch contract

Type: grilling
Status: resolved
Blocked by: 01, 08, 10

## Question

What should the parent Agent provide when starting a non-blocking subagent, and what should launch return? A non-blocking subagent is now a long-lived headless Lasso process ([08](08-headless-cli-contract.md)), so resolve the command it is launched with, the task input, inherited working directory and environment, and the identifier needed for later status and stop operations.

## Answer

A non-blocking subagent is launched by a dedicated `launch_subagent({ prompt, model, readOnly? })` tool, not through the bash tool, whose contract is to run to completion under a timeout while a non-blocking subagent outlives the turn.

The tool constructs the invocation itself: `process.execPath`, plus `src/index.ts` when running from source rather than as a compiled binary, then `--headless --wait-for-messages`, `--model`, and `--read-only` when the task is read-only. The task prompt is fed on stdin.

Launch hands the command to the background process supervisor ([10](10-background-process-tools.md)) and returns that process ID immediately. The supervisor knows nothing about non-blocking subagents; a non-blocking subagent is a background process whose command happens to be Lasso.

Non-blocking subagent identity lives in the `sessions` table, which records each session's `pid` and the `parent_session_id` of its launcher. A parent therefore finds its non-blocking subagents by listing sessions whose `parent_session_id` is its own session ID, and the pid joins that row to the supervisor's process record. Non-blocking subagents inherit the parent's working directory and environment.
