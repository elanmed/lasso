# Simplify the config tests

`config.test.ts` is 3,389 lines and 158 tests. Forty-nine of them prove one rule — `cli ?? local ?? global`, then the default — once per config key, each through `initState` with two mocked config files. `resolveConfig` proves the same rule in a single call on plain objects. The layering moves to a table over `resolveConfig` and the per-key tests go; what `resolveConfig` cannot see stays end-to-end.

Settled by grilling. These are the decisions the tickets below implement.

## Decisions

- **Where the layering is proven** — one table of 28 rows over the exported `resolveConfig`, plain objects, no fs. `configLayers` stays private: it has two callers, and exporting it for a test shrinks the seam being proven to the helper internals while leaving the key→helper wiring — the actual per-key risk — untested.
- **Row shape** — one generated `it` per row, `deepStrictEqual` over the keys the row names, values inlined literally, no interpolation. Not one looped `it` (a failure then has to be hand-labelled), and not the full ~60-line resolved config per row (that is what the existing whole-config test is for).
- **The 28 rows** — one per key of `DefaultedConfigSchema`: 21 `getOrDefault`, 4 `merge` (`pricingPerModel`, `contextWindowPerModel`, `keymaps`, `mcps`), and 3 `get` (`baseURL`, `transcriptionBaseURL`, `usageLimit`). Each row sets a value that differs from `defaultConfig[key]`, and the runner asserts that with `notDeepStrictEqual`, so no row can pass vacuously.
- **Null in the merge rows** — each merge row both layers a new entry in and nulls a lower-layer entry out, so `filterNulls` is proven without the four file-based null tests.
- **Defaults** — proven by the existing `returns the whole config the layers resolve to`, which is left alone. The explicit default tests go, except `defaults both keys to the stock variable names`, which stays because the whole-config test overrides `apiKeyEnv` and so never asserts its default.
- **Completeness guard** — a test asserting the table's key set equals `Object.keys(DefaultedConfigSchema.shape)`, both directions. Precedent: `has a flag case for every config key and no others`.
- **Validation** — folded only where the tests are already a template: `rejects non-boolean values` (4) and `rejects invalid usage limits` (6). The one-offs each assert a distinct path and stay hand-written.
- **The end-to-end floor** — kept through `initState` + mocked fs: file read and read-once reuse, argv→`cliConfig` including a `null` that unsets an entry, schema rejection reaching `initState`, state wiring (debug path, `contextStr`, `skillsStr`, tools content, usage load), printing (warning suppression, message order, `bat` unavailable), `initLocalConfig`/`initGlobalConfig`, and one representative file→layer→state round-trip.
- **Shape** — one file, three slices, `ci` between each. No second test file: no module in this repo has two.
- **Also** — the doubled `setupTestContext()`/`mock.restoreAll()` pair in `describe("config")` goes, and the README's line counts get updated from `cloc`.

## Rejected alternatives

- **Exporting `configLayers` and testing `get`/`getOrDefault`/`merge` directly** — six tests instead of 28, but it proves the helper internals and leaves which helper each key is routed to unproven, which is exactly what the deleted tests leave uncovered.
- **Extending the whole-config fixture until every key is set at a distinct layer** — one 90-line assertion, but a failure names no key.
- **One looped `it` for the table** — the table is one test as far as `node --test` is concerned, so a red run reports the helper, not the key.
- **Tabling all ~25 validation tests** — the seven one-offs (`drops the rest of a settings file whose messageQueueDelimiter is invalid`, `rejects config with an unknown key`, `rejects removing the edit keymap`, the two `usageLimit without …` cases, `rejects an empty variable name`, `rejects an invalid reasoning`) each exercise a different path; a table would obscure more than it saves.
- **Deleting the per-key tests first and trusting the table** — slice 1 lands with the table green *and* the old tests still present, so the guard proves completeness before anything is removed.
- **Keeping the four file-based null-unset tests** — `merge` is tabled; a `null` in JSON and in YAML parse identically, so the file layer adds nothing the row does not prove.

## Expected effect

Roughly −800 lines and 158 declared tests down to 138, while gaining per-key proof of the key→helper wiring that the forty-nine tests never isolated. Both figures are estimates; `cloc` and `test-counts` decide.

## Tickets

- `01` — the 28-row layering table and the completeness guard. No blockers.
- `02` — delete the 49 per-key layering and default tests, and the doubled hook pair. Blocked by `01`.
- `03` — fold the two validation clusters and update the README counts. Blocked by `02`.
