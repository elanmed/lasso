# One subagent term, two modes

_Status: superseded by [ADR-0010](./0010-one-launch-mode.md)._

Delegated work had two names: **Subagent** for the kind whose **Tool** call waits for a result, and **Worker** for the kind that keeps running after its first turn and reports by **Mail**. They are the same thing — a headless child Lasso process with a model, an access scope, and a parent **Session** — so **Worker** is gone and a **Subagent** is either blocking or non-blocking.

## Considered Options

- **Keep both terms** — they describe delivery, not identity, so two words implied two mechanisms where there is one launch path and one supervisor.
- **Name the modes sync and async** — reads like a library API rather than an agent relationship.

## Consequences

The subagent tools are `launch_non_blocking_subagent`, `launch_blocking_subagent` and `stop_non_blocking_subagent`, not `launch_worker`, and the glossary lists Worker under `_Avoid_`. The distinction now lives in prose: a non-blocking subagent is the one that waits for mail after its first turn.
