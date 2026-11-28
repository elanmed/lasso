# Headless CLI

Type: task
Status: resolved
Blocked by: --

## Goal

A non-interactive entry point that runs one task and reports its answer on stdout.

## Behavior

- Flags: `--headless`, `--model <name>`, `--read-only`, `--wait-for-mail` (implies `--headless`). Long-form only.
- The task is read from stdin; the process exits when the turn ends.
- `--read-only` selects today's read-only subagent tool set: bash restricted to read access, no write tools, no nested `create_subagent`.
- stdout carries the final answer only. stderr carries warnings and errors only; tool prints, diffs, and loading states are suppressed.

## Acceptance criteria

- `--headless` with a task on stdin prints only the answer between the first and last byte of stdout.
- Warnings and errors appear on stderr and nowhere else.
- `--wait-for-mail` alone behaves as `--headless --wait-for-mail`.
- `--read-only` removes every write-capable tool, and bash rejects write access.
- `--model` selects the model, and an unknown flag exits with a clear error.

## Answer

`parseCliArgs` reads the four flags through `node:util`'s `parseArgs` in strict mode, returning the options or `null`, and `--wait-for-mail` setting `--headless` is applied on top. `getCliOptionsOrExit` turns a null into a message on stderr and exit code 1.

`runHeadless` marks the session headless, initializes state, applies the model after config load so the flag survives it, reads the task from stdin, runs one turn, and writes the answer to stdout with no decoration and no trailing newline. The exit code follows the turn: 0 when it answered, 1 when it did not.

Output splits by printer, not by stream inspection: `buildColorPrint` takes `{ isDiagnostic }`, which only `print.error` and `print.warning` set, so those reach stderr in headless mode while every other print and the loading state are suppressed.

`--read-only` sets `terminal.isReadOnly`, which drops `create_subagent` from `getBaseAgentTools` and makes the bash tool refuse `create-update-delete` commands.

The stay-alive `--wait-for-mail` loop is [18](18-wait-for-mail-loop.md); this ticket only makes the flag imply headless.
