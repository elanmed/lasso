# 02: `launch_subagent` takes a sparse config and forwards it as flags

**What to build:** The tool's top-level `model` argument becomes one key of a derived, sparse `config` object, and every entry in it reaches the child as `--<key> <value>` built with the argv layer's own per-key serializer. One subagent can then run on a different provider and key than its parent, while the secret itself stays in the inherited environment.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] `SubagentConfigSchema` is `ConfigSchema.pick({ model, sdkProvider, baseURL, apiKeyEnv, gateway, reasoning, mcps, contextWindowPerModel, pricingPerModel, customSkillDirs, usageLimit })`
- [ ] `config.model` is required and carries the `subagentModels` superRefine; `prompt` and `readOnly` stay top-level
- [ ] `launchSubagentToolSchema` has no top-level `model`
- [ ] `buildSubagentCommand` appends one `--<key> <value>` per entry, serialized by the argv layer's rule and shell-quoted, after `--mode listen` and `--readOnly`
- [ ] An absent or empty `config` produces the same command shape as today
- [ ] No parent config or argv is serialized into the child
- [ ] `subagents.test.ts` covers a three-entry launch, verbatim `apiKeyEnv` string handling, a structured `mcps` entry as one quoted token, and an empty config
- [ ] `tools.test.ts` covers a `config.model` outside `subagentModels`, an unknown key in `config`, a wrong-typed value, and the absence of a top-level `model`
