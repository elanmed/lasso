# `spend` replaces `usageLimit` in config and code

Type: task
Status: ready-for-agent
Blocked by: none

## Goal

The config key `usageLimit` becomes `spend`, and its fields `duration` and `dollarAmount` become `window` and `dollarLimit`, so the config and the code speak the **Spend**, **Spend window** and **Dollar limit** vocabulary of `GLOSSARY.md`. See ADR `0024-spend-is-a-window-with-an-optional-dollar-limit.md`.

## Behavior

- `spend` is a Config key with a required `window` (the existing duration grammar) and a required `dollarLimit` (a number); `usageLimit` is no longer a key and is rejected as an unknown key.
- The argv layer derives one flag per config key, so `--spend` is the flag for it.
- Types, state, actions and helpers rename with the vocabulary: `SpendSchema` and `Spend`, `state.config.spend`, `actions.config.setSpend`, `isSpendDisabled`, and `state.usage.modelUsageForSpendWindow` with its setter and the two sync functions.
- The missing-pricing warning reads `Spend window is disabled because there is no \`pricingPerModel\` entry for the current model \`<model>\``.
- Both display surfaces keep their current wording: the status line `$X in session, $Y of $Z limit` and `/usage` `- <window> window: $Y of $Z limit`.
- Tracking, deleting entries older than `window`, and adding up across concurrent sessions are unchanged.
- The subagent config picks `spend` in place of `usageLimit`, so a forwarded child receives `--spend`.
- README already documents the new key and is not touched.

## Acceptance criteria

- `spend: { window: "12h", dollarLimit: 100 }` validates and resolves through the config layers; `usageLimit` fails validation as an unknown key.
- A `spend` missing `window` or missing `dollarLimit` fails validation.
- `--spend` on argv supplies the key as a config layer.
- With no `pricingPerModel` entry for the current model, startup warns with the `Spend window is disabled` sentence and tracks no window spend.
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
