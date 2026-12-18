# An idle ding sounds after a turn ends

Type: task
Status: ready-for-agent
Blocked by: none

## Goal

An interactive run sounds an **Idle ding** a configurable delay after a **Turn** ends, cancelled by the next turn starting, so a burst of turns makes one sound after the last of them and a user away from the terminal is told the session is idle. See ADR `0023-an-idle-ding-is-armed-at-turn-end.md`.

## Behavior

- Three new config keys, each resolved through the existing layers with its derived flag: `dingOnIdle` (boolean, default `true`), `dingCommand` (non-empty string or `null`, default `null`), `dingDelay` (non-negative integer ms, default `3000`). A negative or non-integer `dingDelay` and an empty `dingCommand` are rejected by validation.
- `src/ding.ts` holds the pending timer and exposes the cancel and the arm. `null` `dingCommand` writes BEL to stdout; a string spawns that command through `execaDeps.execa`, and a failed spawn prints its error through `print.error` rather than being swallowed.
- `runInteractive` in `src/index.ts` is the only caller: cancel immediately before `runTurn`, arm immediately after it returns. The `continue`s for empty input, a missing config and a `type: "none"` outcome are not turns and cancel nothing.
- A turn starting before the timer fires cancels the ding; the later turn arms its own on its end. A turn that never ends never dings.
- The timer is `unref()`ed, matching the mail poller's idle clock, so a pending ding cannot hold the process open.
- No session that is nobody's terminal ever arms a ding: the listen loop, subagents and headless runs do not go through `runInteractive`.
- `dingOnIdle: false` means no BEL and no spawn.
- The README config table lists the three keys.

## Acceptance criteria

- Starting an interactive run with defaults over a turn that ends and nothing else happening writes BEL three seconds later, exactly once.
- A second turn starting before the delay elapses writes no BEL at the original deadline, and writes BEL three seconds after that second turn ends.
- A turn ending with a cancelled interrupt or a failed model call arms the same ding as a successful one.
- `dingCommand` set to a command spawns it instead of writing BEL; a command that rejects prints one error and does not interrupt the loop.
- `dingOnIdle: false` writes no BEL and spawns nothing.
- A `dingDelay` of `-1` or `1.5` and a `dingCommand` of `""` fail config validation, and `dingDelay` of `0` is accepted and dings immediately.
- A listen, subagent or headless run writes no BEL and spawns nothing.
- A process that exits with a ding pending exits without waiting for the timer.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/ding.ts`
- `src/ding.test.ts`
- `src/schemas.ts`
- `src/config.ts`
- `src/index.ts`
- `src/config.test.ts`
- `src/index.test.ts`
- `README.md`
