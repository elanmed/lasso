# 01: The layer helpers

**What to build:** `configLayers({ globalConfig, localConfig, cliConfig })`, unexported in `src/config.ts`, returning `get(key)` (`cli ?? local ?? global`, may be `undefined`), `getOrDefault(key)` (`get(key) ?? defaultConfig[key]`), `merge(key)` (default, global, local, cli by spread) and `mergeWithNulls(key)` (the same spread through `filterNulls`). Every chain in `initStateFromConfig` and the `suppressStartupDurations` chain in `initStateFirst` uses it, so the file holds 3 `??` tokens instead of 56. Behaviour is unchanged: the same keys resolve to the same values, the same messages are appended in the same order.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] `configLayers` sits at the top of `config.ts` with the four accessors, unexported
- [x] The 24 chains in `initStateFromConfig` name a key instead of writing the precedence, including the 4 map merges and the 3 three-layer keys
- [x] `initStateFirst` resolves `suppressStartupDurations` through the same accessors
- [x] `src/config.test.ts` covers cli over local, local over global, global over default, a default applying when no layer sets the key, a three-layer key staying `undefined`, a `null` deleting an inherited map entry, and `keymaps`/`mcps` merging without deletion
- [x] `./agent-pnpm-run.sh ci` passes with no expected string changed

## Comments

`configLayers({ globalConfig, localConfig, cliConfig })` sits above `filterNulls` with three accessors, not four: `get`, `getOrDefault` and `merge`. `mergeWithNulls` went when `mcps` and `keymaps` became nullable too (see 02's comments), so every map now strips a `null` entry and one accessor covers all four.

`get` and `getOrDefault` are generic over `keyof Config` with no cast. `merge` keeps one: `filterNulls` needs the entry type with `| null` stripped, which is `NonNullable<NonNullable<Config[K]>[string]>` under the `LayerMapKey` alias, and `keymaps` needs `DefaultedConfig["keymaps"]` at the one call site because the defaulted schema requires `edit`.

Behaviour is unchanged and no expected string changed: 1,480 tests passed before the map nullability landed, and the README's counts moved from ~11,000/~25,300 to ~10,900/~25,600 (10,948 and 25,596 from `cloc`).
