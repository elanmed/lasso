# Config resolution becomes a value

## Problem Statement

`initStateFromConfig` in `src/config.ts` reads the three config layers one key at a time. For each of 24 keys it writes the same four-source chain by hand: `cliConfig.x ?? localConfig.x ?? globalConfig.x ?? defaultConfig.x`. That is 56 `??` tokens, and the precedence rule — cli beats local beats global beats default — is written 24 times, in whatever order each chain happened to be typed. Three keys stop at the global layer because they have no default. Four keys are maps that layer by spread rather than by `??`, and two of those run `filterNulls` afterwards so a `null` in a higher layer deletes an inherited entry.

The same function then writes state one setter at a time: 25 `actions.config.set*` calls, interleaved with validation. Because the writes and the checks are interleaved, the function also reads state back — `subagentModels` falls back to `getState().config.model`, and the two `MISSING` checks read values the function has just set. So no single place shows the configuration that results, reading the function top to bottom does not tell you the complete config, and the only way to test the precedence order is to run the whole startup path and read state.

`docs/architecture-review.html` names this as item 7, "Make config resolution a value, not a mutation".

## Solution

Two behaviour-neutral tickets.

Ticket 01 gives the layer order one home: an unexported `configLayers({ globalConfig, localConfig, cliConfig })` in `config.ts` with four accessors, and the 25 chains rewritten to use it. The file keeps 3 `??` tokens, all inside `get`.

Ticket 02 makes resolution a value: `resolveConfig(layers)` returns `{ config, errors, warnings, includeConfigInitMessage }`, `state.ts` gains `setConfig`, and `initStateFromConfig` becomes resolve, write once, then append the messages in the order it appends them today.

## Implementation Decisions

**The whole config is set at once.** Resolution calculates a `DefaultedConfig` value and one `actions.config.setConfig` writes it. A staged alternative — keep the 24 setters and only collapse the `??` chains — was rejected because it leaves the mutation seam in place and the file would be refactored twice; the helpers are identical in both, so nothing is written twice here.

**The helpers stay unexported in `config.ts`.** Under whole-config-at-once both consumers, `resolveConfig` and `initStateFirst`, already live in that file, no import cycle needs breaking, and `AGENTS.md` asks for a new module only when no existing one fits. A leaf `configLayers.ts` was the alternative, for a small test file; the cost is one more module with one consumer.

**The layer order is stated once.** `get(key)` is `cli ?? local ?? global`, `getOrDefault(key)` adds `defaultConfig[key]`. Call sites name a key, never a precedence.

**A `null` in a layer map deletes the inherited entry.** `pricingPerModel` and `contextWindowPerModel` keep `filterNulls` semantics, now named `mergeWithNulls` so the rule is visible at the four places it applies. `keymaps` and `mcps` merge by plain spread, as today. It is the only way a local config unsets an inherited model price, so it is behaviour, not an artefact.

**Messages are values.** `resolveConfig` returns `errors`, `warnings` and `includeConfigInitMessage`; it does not touch `actions.content`. `initStateFromConfig` appends them in the order it appends them today, so the existing message assertions still pass. Collection stays inside `resolveConfig` rather than in a second `collectConfigMessages` function, because the messages read intermediate values — `pricingPerModel[model]`, the resolved `subagentModels` — that a second function would have to recalculate.

**The individual setters stay.** `state.test.ts` calls 20 of them and `test-helpers.ts` calls 3 more; they remain the seam tests build a configuration with. `setConfig` is how resolution writes.

**Naming.** `resolveConfig(layers): ResolvedConfig`, both in `config.ts`. `getResolvedConfig` would read as a state read, which it is not; `ResolvedConfig` is one function's return shape, so it does not belong in `schemas.ts`.

## Testing Decisions

Ticket 01 is tested through `initStateFromConfig`, since the helpers are unexported: cli beats local, local beats global, global beats default, a default applies when no layer sets the key, a three-layer key stays `undefined`, a `null` in a layer map deletes an inherited entry, and `keymaps`/`mcps` merge without deletion. Assertions compare the whole resolved value.

Ticket 02 is tested through `resolveConfig` called directly: the returned config, the `subagentModels` fallback to `[model]`, the six messages and their order. `initStateFromConfig` keeps the tests that assert on state.

Both tickets run `./agent-pnpm-run.sh ci`, and neither renames a test or changes an expected string.

## Out of Scope

- `createInitialState` in `state.ts`: it repeats the 24 defaults with 8 `structuredClone` calls and 16 plain assignments, so a key that turns from a scalar into an object needs a clone added by hand. `config: structuredClone(defaultConfig)` removes that judgement, but it is initial state, not resolution.
- Deleting the individual `actions.config.set*` setters.
- Any change to the precedence order, the fallback, the messages or their order.
