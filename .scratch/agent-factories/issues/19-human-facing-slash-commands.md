# Human-facing slash commands

Type: task
Status: resolved
Blocked by: 15

## Goal

A human can see what the factory is doing without spending a model turn, using the commands that already exist rather than new vocabulary.

## Behavior

- `/sessions` lists live sessions only: one entry per row in the `sessions` table with its ID, working directory, last heartbeat, liveness, and parent, marking the session being run. The list covers every session on the machine, ordered by `started_at`, and pages in the markdown pager. An empty registry warns `No live sessions` without opening the pager.
- The saved-conversation list moves out of `/sessions` and into bare `/resume`, keeping its zero-based newest-first indices. Bare `/resume` is display only: it pages the saved sessions and resumes nothing.
- `/resume <index>` and `/resume <timestamp>` keep their current meaning.
- `/processes` prints the supervisor's list: process ID, command line, running state, and exit code for finished processes. It prints rather than paging, and it lists non-blocking subagents alongside background commands.
- README gains a row for `/processes` and updates the `/resume` row; the `/sessions` row describes the live list.
- The agent-facing `list_sessions` description says `last heartbeat` rather than `last activity`, matching the glossary; its exact token and character expectations move with it.

## Acceptance criteria

- `/sessions` shows a launched non-blocking subagent's row with the launching session as its parent, and marks the launching session.
- `/sessions` warns `No live sessions` and opens no pager when the registry is empty.
- Bare `/resume` pages the saved sessions and leaves the current conversation untouched.
- `/resume 0` and `/resume <timestamp>` resume exactly what they resume today.
- `/processes` prints a running background command as running and a finished one with its exit code.
- `list_sessions` describes a session's `last heartbeat`, and the tool-listing expectations match its new text.
- No command in this ticket sends mail, stops a process, or reads a process's output; those stay agent-only.

## Out of scope

- `/msg`, `/inbox`, and `/stop`: the human surface stays read-only, and mail and stopping remain Tool-only.
- `/id` and `/workers`: the current-session marker and the parent field cover both.
- A human door to `read_process_output`; the list does not show captured output.
- Interactively picking a session to resume, and any argument to `/sessions`.
