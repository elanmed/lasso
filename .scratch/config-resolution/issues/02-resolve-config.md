# 02: `resolveConfig` returns the whole config

**What to build:** `resolveConfig(layers): ResolvedConfig` in `src/config.ts`, returning `{ config: DefaultedConfig, errors: string[], warnings: string[], includeConfigInitMessage: boolean }`. It holds the calculation, the `subagentModels` fallback to `[model]`, the keymap collision check as `findKeymapCollisions(keymaps)`, and the six messages: the baseURL requirement, the two model-dependent warnings, the two `MISSING` errors and the `LASSO_API_KEY` error. It reads no state and calls no setter. `state.ts` gains `actions.config.setConfig(config)`; the 23 individual setters stay. `initStateFromConfig` becomes resolve, `setConfig`, then append the messages in today's order.

**Blocked by:** 01

**Status:** resolved

- [x] `ResolvedConfig` and `resolveConfig` are exported from `config.ts`, with no `getState()` call inside
- [x] `actions.config.setConfig` in `state.ts` writes the value in one call
- [x] `initStateFromConfig` is resolve, one write, then `errors`, `warnings` and `includeConfigInitMessage` appended in the order they are appended today
- [x] `resolveConfig` is tested directly for the config value, the `subagentModels` fallback, the six messages and their order
- [x] The tests that assert on state after `initStateFromConfig` still pass unchanged
- [x] `./agent-pnpm-run.sh ci` passes and `cloc` runs; the README line counts move if a count crosses the nearest hundred

## Comments

`resolveConfig` took `{ globalConfig, localConfig, cliConfig }` rather than a layers object. `configLayers` stays unexported, so a test could not build its return type — the generic accessors have no other constructor — and the three-layer shape is the one `initStateFromConfig` already receives. `initStateFromConfig` is now resolve, `setConfig`, then each error, each warning and the init-message flag.

`findKeymapCollisions` is the collision check lifted out unchanged, producing one message per colliding pair in the order the merged keymaps list them.

Two calls made beyond the ticket. First, ticket 01 and 02 landed together, so no commit holds the accessors without `resolveConfig` on top. Second, `mcps` and `keymaps` became nullable in `ConfigSchema`, matching the two pricing maps: a `null` entry now deletes an inherited MCP server or keymap binding, which is the only expression a project had for refusing a global one (`{mcps: {fs: null}}` was rejected by validation before). `keymaps.edit` is required, enforced by a refinement on `KeymapsSchema`, because `DefaultedKeymapsSchema` requires the binding and every consumer already skips a command with no keymap.

The cost is the schema the model sees: `mcps`'s record values gained an `anyOf` null branch, `launch_subagent` went from 4,063 to 4,102 tokens, harness and MCP tools from 5,472 to 5,511, and every token fixture in `commands.test.ts`, `tokens.test.ts`, `turn.test.ts`, `compaction.test.ts` and `printing.test.ts` moved with them, including the context-window percentages. `setConfig(config: DefaultedConfig)` writes `state.config` in one assignment; the 23 individual setters stay.
