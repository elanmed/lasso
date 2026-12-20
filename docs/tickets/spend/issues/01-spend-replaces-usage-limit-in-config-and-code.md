# `spendTracking` replaces `usageLimit` in config and code

Type: task
Status: resolved
Blocked by: none

## Goal

The config key `usageLimit` becomes `spendTracking`, and its fields `duration` and `dollarAmount` become `window` and `dollarLimit`, so the config and the code speak the **Spend**, **Spend window** and **Dollar limit** vocabulary of `GLOSSARY.md`. See ADR `0024-spend-is-a-window-with-an-optional-dollar-limit.md`.

## Behavior

- `spendTracking` is a Config key with a required `window` (the existing duration grammar) and a required `dollarLimit` (a number); `usageLimit` is no longer a key and is rejected as an unknown key.
- The argv layer derives one flag per config key, so `--spendTracking` is the flag for it.
- Types, state, actions and helpers rename with the vocabulary: `SpendTrackingSchema` and `SpendTracking`, `state.config.spendTracking`, `actions.config.setSpendTracking`, `isSpendTrackingDisabled`, and `state.usage.modelUsageForSpendWindow` with its setter and the two sync functions.
- The missing-pricing warning reads `Spend tracking is disabled because there is no \`pricingPerModel\` entry for the current model \`<model>\``.
- Both display surfaces keep their current wording: the status line `$X in session, $Y of $Z limit` and `/usage` `- <window> window: $Y of $Z limit`.
- Tracking, deleting entries older than `window`, and adding up across concurrent sessions are unchanged.
- The subagent config picks `spendTracking` in place of `usageLimit`, so a forwarded child receives `--spendTracking`.
- README already documents the new key and is not touched.

## Acceptance criteria

- `spendTracking: { window: "12h", dollarLimit: 100 }` validates and resolves through the config layers; `usageLimit` fails validation as an unknown key.
- A `spendTracking` missing `window` or missing `dollarLimit` fails validation.
- `--spendTracking` on argv supplies the key as a config layer.
- With no `pricingPerModel` entry for the current model, startup warns with the `Spend tracking is disabled` sentence and tracks no window spend.
- The status line and `/usage` print the `of $<dollarLimit> limit` wording, measured over the `window` value.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/schemas.ts`
- `src/config.ts`
- `src/state.ts`
- `src/usage.ts`
- `src/commands.ts`
- `src/tools.ts`
- `src/cli.test.ts`
- `src/config.test.ts`
- `src/state.test.ts`
- `src/usage.test.ts`
- `src/commands.test.ts`
- `src/subagents.test.ts`
