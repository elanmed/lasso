# A 28-row table over `resolveConfig` proves the layering for every key

Type: task
Status: ready-for-agent
Blocked by: none

## Goal

Every key of `DefaultedConfigSchema` is proven to resolve through the right layer helper — `get`, `getOrDefault`, or `merge` — by one table over `resolveConfig` on plain objects, and a guard keeps that table complete as keys are added.

## Behavior

- The table lives in `src/config.test.ts`, inside `describe("resolveConfig")`. No production file changes.
- One row per key of `DefaultedConfigSchema`, 28 rows: 21 `getOrDefault` keys, the 4 `merge` maps (`pricingPerModel`, `contextWindowPerModel`, `keymaps`, `mcps`), and the 3 `get` keys (`baseURL`, `transcriptionBaseURL`, `usageLimit`).
- A row is `{ name, globalConfig, localConfig, cliConfig, expected }`, with `expected` holding only the keys that row asserts, inlined literally. `globalConfig`/`localConfig`/`cliConfig` default to `{}` at the runner, so a row names only the layers it uses.
- `for (const row of rows) it(row.name, …)` generates one test per row, and each asserts `deepStrictEqual` over the keys `expected` names. `scripts/check-test-counts.ts` only fails when declared exceeds reported, so generating `it` calls in a loop is safe.
- Each row sets a value that differs from `defaultConfig[key]`, and the runner asserts that with `notDeepStrictEqual`, so a row cannot pass by matching the default.
- `subagentModels` is a plain `getOrDefault` row: it sets a non-empty list, because the empty-list fallback to `[model]` is not layering and is already covered elsewhere.
- Each `merge` row layers a new entry in at one layer and nulls a lower-layer entry out, so `filterNulls` is proven by the same row.
- `apiKeyEnv` and `transcriptionApiKeyEnv` rows set the matching variable in `testProcessEnv`, so no missing-key error muddies the row.
- A guard test asserts the table's key set equals `Object.keys(DefaultedConfigSchema.shape)` in both directions, so a key added to the config cannot go unrowed.
- `resolves a key as cli over local over global over default` stays: it proves precedence order, which a per-key row does not.
- The 49 per-key tests the table replaces are untouched at this point.

## Acceptance criteria

- 28 generated tests plus one guard test, and `./agent-pnpm-run.sh test-counts` passes.
- Every row asserts at least one key, and every asserted value differs from `defaultConfig[key]`.
- Flipping `layers.getOrDefault("promptPrefix")` to `layers.get("promptPrefix")` in `resolveConfig` turns a row red. Verified by hand once, then reverted, not committed.
- The guard fails when a row is deleted, and when a key is added to `DefaultedConfigSchema` without a row.
- No test outside `describe("resolveConfig")` changes.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/config.test.ts`
