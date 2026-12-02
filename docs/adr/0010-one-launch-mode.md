# One subagent launch mode

Delegated work had two launch modes. A blocking **Subagent** answered its parent inside the **Tool** call that launched it and never sent a **Report**; a non-blocking one handed back a **Background process** id at once, outlived its first **Turn** and reported by **Mail**. Only the inline answer earned the second mode, and it cost a fork in every layer: two launch tools, a `--blocking` CLI flag read by `reportToParent`, a suppressed-report special case, and a child that was handed the raw task on stdin and so never received the subagent instructions. Every subagent is now non-blocking: `launch_subagent` starts one task in `listen` mode and returns its process id and session id immediately, the answer reaches the parent as the harness's `Finished: …` **Report**, and the parent aggregates on its next **Turn**.

## Considered Options

- **Keep blocking for parallel fan-out** — the batch tool returned N answers as one synchronous result, which is what `/code-review`'s foreground aggregation was written against. Rejected: it buys one tool call and one aggregation step, and pays for them with a second launch path, a second prompt shape and a CLI flag that exists to suppress reporting.
- **Add a `wait_for_subagent` tool** — blocking under a new name. A step that waits is precisely what the mode existed for, so nothing is removed.
- **Poll `read_process_output` instead of ending the Turn** — turns a push into a busy-poll the model gets wrong, and it still cannot read the child's answer: listen mode writes nothing to stdout.
- **Auto-exit a child once it reports `Finished` with an empty inbox** — no leak, no reaping, but no steering either, and a `send_mail` racing the exit lands on a session gone from the registry, losing the note silently. Children linger instead; the leak is bounded by the supervisor.
- **Interrupt kills the children it launched** — rejected. The steering keymap aborts a model call on a routine path, so it would take out children mid-edit for no reason.

## Consequences

A fan-out now spans two **Turns**: launch, end the turn, then synthesise when the `Finished` notes land. Every child is a live supervised process holding a model context until `stop_process` or the parent's exit, so a parent that launches and forgets is the failure mode to watch for. One task per launch, so parallel work is N tool calls with N id pairs. Nothing a **Turn** does — Ctrl-C included — stops a child; only `stop_process` and the exit of the parent **Session**, which the supervisor already reaps, do. This supersedes [ADR-0002](./0002-one-subagent-term-two-modes.md) and removes the `--blocking` case recorded in [ADR-0009](./0009-harness-writes-the-reports.md); `.agents/skills/code-review`'s foreground-aggregation step is written async to match.
