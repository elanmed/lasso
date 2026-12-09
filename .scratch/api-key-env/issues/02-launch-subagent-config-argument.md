# 02: `launch_subagent` takes a sparse config and forwards it as flags

**What to build:** The tool's top-level `model` argument becomes one key of a derived, sparse `config` object, and every entry in it reaches the child as `--<key> <value>` built with the argv layer's own per-key serializer. One subagent can then run on a different provider and key than its parent, while the secret itself stays in the inherited environment.

**Blocked by:** 01

**Status:** resolved

- [x] `SubagentConfigSchema` is `ConfigSchema.pick({ model, sdkProvider, baseURL, apiKeyEnv, gateway, reasoning, mcps, contextWindowPerModel, pricingPerModel, customSkillDirs, usageLimit })`
- [x] `config.model` is required and carries the `subagentModels` superRefine; `prompt` and `readOnly` stay top-level
- [x] `launchSubagentToolSchema` has no top-level `model`
- [x] `buildSubagentCommand` appends one `--<key> <value>` per entry, serialized by the argv layer's rule and shell-quoted, after `--mode listen` and `--readOnly`
- [x] An absent or empty `config` produces the same command shape as today
- [x] No parent config or argv is serialized into the child
- [x] `subagents.test.ts` covers a three-entry launch, verbatim `apiKeyEnv` string handling, a structured `mcps` entry as one quoted token, and an empty config
- [x] `tools.test.ts` covers a `config.model` outside `subagentModels`, an unknown key in `config`, a wrong-typed value, and the absence of a top-level `model`

## Comments

`SubagentConfigSchema` is `ConfigSchema.pick({ model, sdkProvider, baseURL, apiKeyEnv, gateway, reasoning, mcps, contextWindowPerModel, pricingPerModel, customSkillDirs, usageLimit })` extended with `subagentModelSchema`, so `config.model` keeps the `subagentModels` refinement and every other value type is the config schema's own. `launchSubagentToolSchema` is a `strictObject` of `prompt`, `config` and `readOnly`, which is what makes a top-level `model` a rejected unknown key rather than a silently ignored one.

`buildSubagentCommand` appends one `--<key> <value>` per entry after `--mode listen` and `--readOnly`, serializing each value with `getFlagValueStr` from `cli.ts` — the same rule the argv layer parses with, strings verbatim and everything else as one YAML token — and `shellQuote`ing the result. `subagents.ts` restates none of it. `launchSubagent` forwards only the entries the call named: no parent config or argv is serialized into the child.

The cost the spec did not anticipate: `ConfigSchema.pick` carries each key's full JSON schema, and `launch_subagent` went from 171 to 4,063 tokens: its serialized schema is 12,190 characters, 11,682 of them the `config` sub-schema, of which `mcps` alone is 7,593 and `pricingPerModel` 1,403. That is a per-request cost, and it moved every token fixture in `commands.test.ts`, `tokens.test.ts`, `turn.test.ts` and `compaction.test.ts`, plus the context-window percentages they print. Keeping the pick was a deliberate call over exposing a string-keyed record whose `superRefine` runs the same schema, which would have made the tool 765 characters and 255 tokens — a saving of 3,808 — because the pick is what the spec asks for and it keeps the per-key shapes visible to the model.

Tests: `subagents.test.ts` gains a three-entry command, a verbatim string that YAML would reinterpret (`apiKeyEnv: "yes"`), an `mcps` entry as one quoted token, and the empty-config shape; `tools.test.ts` gains a whole-object parse, a missing and an out-of-list `config.model`, an unknown key, a wrongly typed value, and the absence of a top-level `model`; `cli.test.ts` covers `getFlagValueStr` both ways.
