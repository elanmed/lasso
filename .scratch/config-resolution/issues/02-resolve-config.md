# 02: `resolveConfig` returns the whole config

**What to build:** `resolveConfig(layers): ResolvedConfig` in `src/config.ts`, returning `{ config: DefaultedConfig, errors: string[], warnings: string[], includeConfigInitMessage: boolean }`. It holds the calculation, the `subagentModels` fallback to `[model]`, the keymap collision check as `findKeymapCollisions(keymaps)`, and the six messages: the baseURL requirement, the two model-dependent warnings, the two `MISSING` errors and the `LASSO_API_KEY` error. It reads no state and calls no setter. `state.ts` gains `actions.config.setConfig(config)`; the 23 individual setters stay. `initStateFromConfig` becomes resolve, `setConfig`, then append the messages in today's order.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] `ResolvedConfig` and `resolveConfig` are exported from `config.ts`, with no `getState()` call inside
- [ ] `actions.config.setConfig` in `state.ts` writes the value in one call
- [ ] `initStateFromConfig` is resolve, one write, then `errors`, `warnings` and `includeConfigInitMessage` appended in the order they are appended today
- [ ] `resolveConfig` is tested directly for the config value, the `subagentModels` fallback, the six messages and their order
- [ ] The tests that assert on state after `initStateFromConfig` still pass unchanged
- [ ] `./agent-pnpm-run.sh ci` passes and `cloc` runs; the README line counts move if a count crosses the nearest hundred
