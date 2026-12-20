# `spendTracking` with no `dollarLimit` shows spend in the window

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

A **Spend window** with no **Dollar limit** is valid and reports the spend inside it rather than against a limit: the status line says `$12.34 in 12h` and `/usage` says `- 12h window: $12.34`.

## Behavior

- `dollarLimit` is optional; `window` stays required.
- With `dollarLimit`, both display surfaces are the ticket 01 forms.
- Without `dollarLimit`, the status line appends `, $Y in <window>` using the config's window string verbatim (`12h`, `60m`), and `/usage` prints `- <window> window: $Y`, with the `of $Z limit` clause dropped.
- The rolling window still totals and deletes old entries when there is no `dollarLimit`; the limit only ever changes the wording.
- `isSpendTrackingDisabled` is true only when `spendTracking` is unset or the current model has no pricing.

## Acceptance criteria

- `spendTracking: { window: "12h" }` validates, and a `spendTracking` with no `window` still fails.
- With no `dollarLimit`, the status line reads `$2.10 in session, $12.34 in 12h` and `/usage` reads `- 12h window: $12.34`.
- With `dollarLimit`, the status line reads `$2.10 in session, $12.34 of $100 limit` and `/usage` reads `- 12h window: $12.34 of $100 limit`.
- Usage from concurrent sessions sums into the cap-less window, and entries older than the window are excluded.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/schemas.ts`
- `src/usage.ts`
- `src/commands.ts`
- `src/config.test.ts`
- `src/usage.test.ts`
- `src/commands.test.ts`
