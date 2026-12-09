# 01: The layer helpers

**What to build:** `configLayers({ globalConfig, localConfig, cliConfig })`, unexported in `src/config.ts`, returning `get(key)` (`cli ?? local ?? global`, may be `undefined`), `getOrDefault(key)` (`get(key) ?? defaultConfig[key]`), `merge(key)` (default, global, local, cli by spread) and `mergeWithNulls(key)` (the same spread through `filterNulls`). Every chain in `initStateFromConfig` and the `suppressStartupDurations` chain in `initStateFirst` uses it, so the file holds 3 `??` tokens instead of 56. Behaviour is unchanged: the same keys resolve to the same values, the same messages are appended in the same order.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `configLayers` sits at the top of `config.ts` with the four accessors, unexported
- [ ] The 24 chains in `initStateFromConfig` name a key instead of writing the precedence, including the 4 map merges and the 3 three-layer keys
- [ ] `initStateFirst` resolves `suppressStartupDurations` through the same accessors
- [ ] `src/config.test.ts` covers cli over local, local over global, global over default, a default applying when no layer sets the key, a three-layer key staying `undefined`, a `null` deleting an inherited map entry, and `keymaps`/`mcps` merging without deletion
- [ ] `./agent-pnpm-run.sh ci` passes with no expected string changed
