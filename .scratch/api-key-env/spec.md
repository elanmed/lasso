# API keys are named by config, never held by it

## Problem Statement

The provider API key is read from a hardcoded `LASSO_API_KEY`, in one place that builds the language model (`config.ts:53`) and one that reports it missing (`config.ts:399`); transcription has the same pair for `LASSO_TRANSCRIPTION_API_KEY` (`config.ts:104`, `commands.ts:1251`). A user whose key already exists under another name — in 1Password, direnv, a CI secret, a shared config across machines — has to copy it into a second environment variable and keep the two in sync.

The alternative of putting the key value in a settings file is worse than it looks: `.lasso/settings.yaml` is not gitignored, `/config` and the `/reload` diff print the applied config to a pager, and a value in a file is a value in a shell history of its own. So the settings file must never be able to hold the secret.

The narrower motivation is subagents. A spawned subagent inherits the parent's whole environment and reads the same two config files, so it has no way to run against a different provider's key: `launch_subagent` can pick a model, but nothing can pick a key.

## Solution

**The config names the variable; the environment holds the value.** `apiKeyEnv` and `transcriptionApiKeyEnv` are ordinary config keys holding an environment variable name, defaulting to `"LASSO_API_KEY"` and `"LASSO_TRANSCRIPTION_API_KEY"`. They resolve through the normal precedence and are read at the two existing read sites, whose error messages name the resolved variable rather than the hardcoded one. No key value ever travels through a config file, an argv flag or a tool argument.

**argv carries the name too.** `--apiKeyEnv FOO` is not a special flag: it is the `apiKeyEnv` schema key surfacing as a flag like every other key.

**A subagent can be pointed elsewhere.** `launch_subagent` loses its top-level `model` argument and gains one sparse, derived `config` argument, whose entries the launcher forwards to the child as `--<key> <value>`. A child spawned with `config: { apiKeyEnv: "ANTHROPIC_KEY", sdkProvider: "anthropic", model: "…" }` resolves its key from `ANTHROPIC_KEY`, which it inherits from the parent's environment. Only the name crosses the process boundary.

## User Stories

1. As a user whose key lives under a name I chose, I want to point Lasso at that name, so that I don't duplicate the secret into `LASSO_API_KEY`.
2. As a user, I want `/config` to show the variable name in effect, so that I can see why a key isn't being picked up.
3. As a user, I want a missing key's error to name the variable I configured, so that it doesn't send me to a variable I stopped using.
4. As a user, I want to rename both provider and transcription keys the same way, so that I don't learn two conventions.
5. As a user running one session against a different key, I want `--apiKeyEnv FOO`, so that I can switch without editing a file.
6. As a user, I want the settings file to have no way to hold a key value, so that sharing or committing it cannot leak a secret.
7. As an agent, I want `launch_subagent` to take a sparse config, so that one subagent can run on a different provider and key without rewriting the parent's files.
8. As an agent, I want to keep choosing a model per subagent from the allowed list, so that a launch still names a model nobody else picked by accident.
9. As an agent, I want an invalid config key or value in my launch to fail the tool call, so that a typo doesn't silently spawn a child on defaults.
10. As a reader, I want the reason a secret never lives in config recorded, so that "just add `apiKey`" doesn't get reinvented.

## Implementation Decisions

**Two new schema keys, two defaults.** `apiKeyEnv` and `transcriptionApiKeyEnv` are `z.string().min(1).optional()` in `ConfigSchema` and required in `DefaultedConfigSchema`, with `defaultConfig` values `"LASSO_API_KEY"` and `"LASSO_TRANSCRIPTION_API_KEY"`. They resolve as `cli ?? local ?? global ?? default` inside `initStateFromConfig` beside `model` and `sdkProvider`, and are stored on state through the existing setters.

**The read sites stop naming a variable.** `getLanguageModel` reads `processDeps.env.get(getState().config.apiKeyEnv)` and `getTranscriptionProvider` reads `processDeps.env.get(getState().config.transcriptionApiKeyEnv)`; `assertAtBuildtime` narrowing is unchanged. The startup check at `config.ts:399` and the recording warning at `commands.ts:1251` interpolate the resolved name, and their suggested `export …` line uses it.

**There is no fallback to `LASSO_API_KEY` when a name is set.** A configured name that resolves to nothing is an error naming that variable. The default is the only fallback, and it is a value in `defaultConfig`, not a second chance at a read site.

**Nothing renders or accepts a key value.** No `apiKey` key exists in `ConfigSchema`; because the schema is a `strictObject`, adding one to a file is rejected rather than ignored. `/config` shows a variable name, which is not a secret and needs no redaction.

**`SubagentConfigSchema` is a pick, not a copy.** It is `ConfigSchema.pick({ model, sdkProvider, baseURL, apiKeyEnv, gateway, reasoning, mcps, contextWindowPerModel, pricingPerModel, customSkillDirs, usageLimit })`, so value types and validators cannot drift from the real schema, and the pick list is the one hand-maintained thing — a new key is added to it deliberately or not at all.

**`model` moves inside `config` and stays required.** `launchSubagentToolSchema` drops its top-level `model` and takes `config: SubagentConfigSchema` where `model` is mandatory and carries the `subagentModels` superRefine currently on `subagentModelSchema`; `readOnly` and `prompt` stay top-level. A launch that sends `config.model` outside the allowed list fails the tool call.

**Every forwarded value uses the argv layer's own serializer.** `subagents.ts` serializes each config entry with the per-key value rule the argv layer derives from the zod node — plain strings verbatim, everything else as one YAML/JSON token — then `shellQuote`s it and appends `--<key> <value>` to the child command. The rule is not restated in the launcher.

**The child still inherits nothing but its environment.** No parent config or argv is serialised into the child's config; the launcher forwards only `--mode listen`, `--readOnly` and the entries the tool call named. What the child resolves for keys the call did not mention comes from its own files and defaults, exactly as for a parent.

**Excluded keys are deliberate.** `subagentModels` (a child runs `subagentSafeTools` and cannot spawn), the three `transcription*` keys (a child records no audio), `customSlashCommandDirs` (slash commands never enter an agent's prompt — they are a pager and editor surface), and the editor/terminal keys (`keymaps`, `promptPrefix`, `loadingStateFrames`, `loadingStateFrameDuration`, `messageQueueDelimiter`, `suppressStartupDurations`, `suppressToolEditDiffs`, `asciiOnly`, `suppressConfigWarnings`).

**Ordering.** This lands after `cli-config-args` 02 (argv is a config layer): that work derives one flag per schema key, so `--apiKeyEnv` and the launcher's `config` → flag mapping exist once, against a single table, instead of a hand-written flag pair to be deleted later.

## Testing Decisions

A good test states the resolved value a session runs with, or the child argv a launch produces, and never re-derives the mapping under test. Expectations are literal whole values compared with `assert.deepStrictEqual`, including the child command string.

`cli.ts` gains nothing to test here: `config.test.ts` already iterates `ConfigSchema.shape` to prove every key is reachable from a flag, and the new keys join that iteration by existing.

`config.test.ts` covers the keys through `initStateFromConfig`: the defaults, a local file naming another variable beating the global one, the CLI layer beating both, and the read paths `getLanguageModel` / `getTranscriptionProvider` resolving against a fake environment where only the configured name is set — plus the missing-key message naming the configured variable.

`subagents.test.ts` covers the child command: the derived command for a launch that passes three config entries, verbatim string handling for `apiKeyEnv`, a structured entry (`mcps`) arriving as one shell-quoted token, and an empty or absent `config` producing the same command as today.

`tools.test.ts` covers rejection: `config.model` outside `subagentModels`, an unknown key inside `config`, and a wrong-typed value, each failing the tool call. The same suite asserts `launch_subagent` has no top-level `model` argument.

Test helpers are extracted rather than duplicated: a builder for a subagent launch input, and a fake environment seeded with one named key, both in `test-helpers.ts`.

## Out of Scope

- Any `apiKey` config key, any redaction of a secret in output, any keychain or secret-manager integration, and any "run this command to fetch the key" field.
- Inheriting the parent's config or argv into a child, or a `--config`/profile mechanism selecting a group of settings.
- Forwarding env vars explicitly to a child: it inherits the parent's environment, which is where a named variable already is.
- Adding the excluded keys to `SubagentConfigSchema`, or warning when a launch sets a key a child cannot use.
- A `/config set`, a runtime key switch, or any new slash command.
- Per-key descriptions in `--help`.

## Further Notes

Recorded as ADR-0020 — "config names the secret, never holds it" — since the constraint has no other home and its wrong version looks like a convenience: the shared rule, the precedence, and the forwarding-only-the-name contract. `GLOSSARY.md` gains nothing; `apiKeyEnv` is a settings key, not a domain term. The README settings table gains both keys and the `launch_subagent` section loses its `model` argument, so both line counts move. `CHANGELOG.md` records `launch_subagent`'s `model` moving into `config` as a breaking change to the tool surface.
