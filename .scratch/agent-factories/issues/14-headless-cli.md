# Headless CLI

Type: task
Blocked by: --

## Goal

A non-interactive entry point that runs one task and reports its answer on stdout.

## Behavior

- Flags: `--headless`, `--model <name>`, `--read-only`, `--wait-for-messages` (implies `--headless`). Long-form only.
- The task is read from stdin; the process exits when the turn ends.
- `--read-only` selects today's read-only subagent tool set: bash restricted to read access, no write tools, no nested `create_subagent`.
- stdout carries the final answer only. stderr carries warnings and errors only; tool prints, diffs, and loading states are suppressed.

## Acceptance criteria

- `--headless` with a task on stdin prints only the answer between the first and last byte of stdout.
- Warnings and errors appear on stderr and nowhere else.
- `--wait-for-messages` alone behaves as `--headless --wait-for-messages`.
- `--read-only` removes every write-capable tool, and bash rejects write access.
- `--model` selects the model, and an unknown flag exits with a clear error.
