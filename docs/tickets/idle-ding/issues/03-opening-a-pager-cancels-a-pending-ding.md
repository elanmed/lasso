# Opening a pager cancels a pending ding

Type: task
Status: ready-for-agent
Blocked by: 01 (an idle ding sounds after a turn ends)

## Goal

A pager opening says what a keypress says — a human is here — so opening one cancels a pending **Idle ding** outright rather than deferring it until the pager closes. An answer long enough to open the Output view therefore never dings; a **Mail turn**, which prints without a pager, still does.

## Behavior

- The cancel runs where a pager view opens, before the pager is spawned, so a ding pending when the pager opens cannot fire while the user is reading.
- Nothing re-arms the ding when the pager closes.
- A slash command whose view pages cancels a pending ding the same way the Output view does.

## Acceptance criteria

- A turn whose answer is long enough to open the Output view, with the pager closing after the delay has elapsed, writes no BEL.
- A prompt slash command whose view opens the pager cancels a pending ding.
- A mail turn that prints without a pager still writes BEL after the delay unless a keypress beats it.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/printing.ts`
- `src/printing.test.ts`
- `src/ding.ts`
