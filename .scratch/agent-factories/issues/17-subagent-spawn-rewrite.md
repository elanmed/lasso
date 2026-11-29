# Subagent spawn rewrite

Type: task
Status: resolved
Blocked by: 14, 15

## Goal

`create_subagent` runs each task as a headless child, replacing the in-process machinery.

## Behavior

- The tool schema is unchanged: a task list, each with `prompt`, `model`, and `access`.
- Each task becomes one headless child with `--model` and, when the access is read-only, `--read-only`; the prompt goes on stdin.
- A child's stdout is that task's result; a non-zero exit is that task's error.
- Tasks run in parallel and one task's failure does not fail the others.
- The in-process `generateText`, per-task tool set, and `toolCallDiffer` handling is deleted; children record their own usage rows.

## Acceptance criteria

- A multi-task call returns one result per task, with each child's stdout verbatim and no decoration.
- A failing child reports its error against its own task while the others still return.
- A read-only task's child has no write tools.
- Aborting the parent's tool call kills the children by process group.
- No `generateText` call remains in the subagent path.
