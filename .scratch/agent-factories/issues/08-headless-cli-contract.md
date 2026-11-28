# Headless CLI contract

Type: grilling
Status: resolved
Blocked by: 02

## Question

What does Lasso expose on the command line so that a headless session can run a task, delegate to subagents, and act as a non-blocking subagent?

## Answer

Four flags, long-form only:

- `--headless`: non-interactive; the task arrives on stdin; the process exits when that turn ends.
- `--model <name>`: the model to run.
- `--read-only`: gates the tool set down to today's read-only subagent tools — bash restricted to read access, no file-writing tools, no nested `create_subagent`.
- `--wait-for-messages`: after its turn ends, stay alive and poll the inbox, running a turn per batch. Implies `--headless` rather than erroring.

**Output.** stdout carries the final answer and nothing else. stdout is undecorated so a caller can redirect it. stderr carries `print.warning` and `print.error` only: tool prints, diffs, and loading states are suppressed in headless mode.

**Subagents.** `create_subagent` stays as the agent-facing API, but becomes a thin wrapper: one headless child per task, `--model` and `--read-only` derived from the task, stdout collected as that task's result. The in-process `generateText` and diff machinery behind it goes away. A child's resource usage is recorded by the child itself, in the `usage` table ([09](09-usage-storage-in-sqlite.md)).

**Lifecycle.** An interrupt in the parent kills its children by process group, and a child dies if the parent exits without cleaning up, so no child keeps spending after the parent has moved on.

**Known costs.** Subagents now pay process startup (config, MCP connections) instead of starting in-memory, their token spend crosses a process boundary before reaching the usage cap, and their file edits no longer produce diffs in the parent's UI — a deliberate trade for one launch path shared by blocking and non-blocking subagents.
