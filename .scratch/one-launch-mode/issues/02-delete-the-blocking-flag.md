# Delete the blocking flag

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

`--blocking` and the state it sets are gone, so every child reports to its parent.

## Behavior

- `cli.ts`: `blocking` leaves the option map, `CliOptions`, and `parseCliOptions`; `cli.test.ts` drops its cases.
- `headless.ts`: `applyCliOptions` no longer calls `actions.terminal.setIsBlocking`.
- `state.ts`: `terminal.isBlocking` leaves the interface, the initial state, and `actions.setIsBlocking`; `state.test.ts` matches.
- `mail.ts`: `reportToParent` loses its `getState().terminal.isBlocking` guard and keeps the no-parent guard.
- `oneshot` stays a human-facing mode: a plain `lasso --mode oneshot` run has no parent session id, so it reports nothing without needing a flag. Nothing spawns it with a parent any more.

## Acceptance criteria

- `--blocking` is rejected as an unknown option.
- A child started with `LASSO_PARENT_SESSION_ID` set sends its `Started.` and `Finished: …` reports with no flag needed.
- A session without a parent sends no report, asserted through `reportToParent`.
