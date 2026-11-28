# Wait-for-messages loop

Type: task
Blocked by: 13, 14

## Goal

A headless process that finishes its task stays alive to serve its inbox.

## Behavior

- With `--wait-for-messages`, the process runs the stdin task to completion, then idles.
- While idle it polls its inbox every second, and each batch runs a turn whose answer goes to stdout.
- The heartbeat keeps running throughout.
- The process exits on SIGTERM, deleting its session row.

## Acceptance criteria

- A headless non-blocking subagent with `--wait-for-messages` runs its task, then answers a message it receives afterwards, with only the answers on stdout.
- Each batch produces exactly one turn.
- SIGTERM during idle exits cleanly and removes the session row.
- A non-blocking subagent never exits on its own after finishing its task.
