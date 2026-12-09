# 03: ADR, README, CHANGELOG and counts

**What to build:** The standing constraint gets a home, the two new settings appear where the other settings are documented, the tool-surface break is called out, and the README line counts are re-measured.

**Blocked by:** 02

**Status:** resolved

- [x] `docs/adr/0020-config-names-the-secret-never-holds-it.md` records the rule (a config file, an argv flag and a tool argument carry a variable name, never a value), the precedence, and the launcher forwarding only the name
- [x] The README settings table documents `apiKeyEnv` and `transcriptionApiKeyEnv` with their defaults
- [x] The README `launch_subagent` section shows `config` and no longer a top-level `model`
- [x] `CHANGELOG.md` records the new keys and the breaking tool-surface change
- [x] `./agent-pnpm-run.sh cloc` is run and both README figures updated if either crossed a hundred boundary
- [x] `./agent-pnpm-run.sh ci` passes

## Comments

`docs/adr/0020-config-names-the-secret-never-holds-it.md` states the rule in the form the wrong version looks like a convenience: a config file, an argv flag and a tool argument carry the name of an environment variable, never its value. It records why an `apiKey` key is the option that must not be taken, the `cli ?? local ?? global ?? default` precedence the two keys resolve through, that there is no second chance at a read site, that `ConfigSchema` being a `strictObject` is what rejects a key in a file, and the `SubagentConfigSchema` pick that forwards only names, with the 171 → 4,063 token cost of that pick in Consequences. `GLOSSARY.md` gains nothing, as the spec says: `apiKeyEnv` is a settings key, not a domain term.

The README's Config Options table gains `apiKeyEnv` and `transcriptionApiKeyEnv` with their defaults and the Overwrite behaviour they already had, the complete `settings.yaml` example lists both with `# default`, and the paragraph above the table now says a missing key is reported against the variable you configured. The Environment Variables table's `LASSO_API_KEY` row says it is the default name that `apiKeyEnv` renames. The Subagents section shows `launch_subagent({ prompt, config, readOnly })` and says what `config` is: sparse, `model` required and drawn from `subagentModels`, every entry forwarded as `--<key> <value>`, nothing the parent resolved passed down, and `apiKeyEnv` as the way one subagent runs on another provider's key.

`CHANGELOG.md` gains two bullets: the two keys with their defaults, layers and flags, and a **Breaking** one for `launch_subagent`'s top-level `model` moving into `config`.

`cloc` reports 11,005 source lines and 25,320 test lines, so the README's ~11,000 and ~25,300 are current and unchanged in this ticket. `./agent-pnpm-run.sh ci` passes with 1,480 tests.
