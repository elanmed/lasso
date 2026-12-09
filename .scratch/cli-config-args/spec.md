# Any config value as a CLI flag

## Problem Statement

Configuration has exactly two sources: the global settings file and the local one, read at startup and again on `/reload`. Running one session differently means editing a file and undoing the edit afterwards — there is no way to say "this run, with `reasoning: high`", or "this run, with an extra MCP server", or "this run, with a different usage limit".

`cli.ts` hand-writes three options. Two of them (`--mode`, `--read-only`) name things the config schema does not have, which is right: a mode is per-invocation and read-only is a tool-set narrowing, not settings. The third, `--model`, is a settings key that got special treatment — and that special treatment is wrong in three ways. It is applied *after* `initState`, so the defaulting logic has already run against the file's model: `subagentModels` falls back to `[model]`, the missing-`pricingPerModel` and missing-`contextWindowPerModel` warnings name the file's model, and the `openai-compatible`-requires-`baseURL` check ignores the flag. It is applied only on the headless path, so `lasso --model x` interactively is silently discarded. And it is one of a set that grows by hand, so every new schema key is a flag nobody added.

The flag spellings are also unrelated to the schema's: `--read-only` against a key that would be `readOnly`.

## Solution

argv becomes a **config source**. Every key in `ConfigSchema` is a flag named exactly as the key — `--model`, `--baseURL`, `--suppressToolEditDiffs`, `--reasoning` — carrying the value the schema documents, with objects and arrays given as a single YAML/JSON token. The flag set is derived from the schema, so adding a key adds a flag with no CLI-side thought.

The CLI layer takes highest precedence and is sticky: `cli ?? local ?? global ?? default`, resolved in `initStateFromConfig` alongside the two files. `/reload` reapplies it, because a source that silently disappeared on reload would swap the model under a live conversation; runtime commands such as `/model` stay transient above it, as they are today.

`--mode` and `--readOnly` remain hand-written options, `readOnly` gets no config key, and `--help` lists the whole generated set. A bad value is fatal — one stderr line, exit 1 — because argv cannot be fixed by editing a file and reloading. `/config` gains a section showing the argv layer, since an override is exactly what a user needs to see when their file edit appears to do nothing.

## User Stories

1. As a user, I want to run one session with a config value changed, so that trying a setting doesn't mean editing a file and undoing it.
2. As a user, I want to set a config key I already know from the settings file, so that the CLI doesn't require learning a second vocabulary.
3. As a user, I want a typo in a flag or value to fail loudly before the session starts, so that I never run a session I didn't mean to.
4. As a user who set `--model`, I want subagents and the pricing/context-window warnings to see that model, so that a flag isn't half-applied.
5. As an interactive user, I want `--model` to work, so that the flag means the same thing in every mode.
6. As a user with an extra MCP server for one run, I want to pass it without wiping the servers my files define, so that a flag adds rather than replaces.
7. As a user running `/reload`, I want my flags to survive, so that picking up a keymap change doesn't quietly revert my model.
8. As a user who edited a file for a key I also passed as a flag, I want to see that argv won, so that I understand why the edit did nothing.
9. As a user, I want `/model` to still override for the session, so that a flag isn't the last word while I'm working.
10. As a user building argv by hand, I want the mode and read-only flags to use the same camelCase spelling as the generated ones, so that one convention covers the whole surface.
11. As a user spawning lasso, I want `--help` to list the flags, so that I can discover the surface without reading the source.
12. As a reader of the docs, I want the flags documented from the schema rather than restated, so that the docs can't drift.
13. As a subagent, I want my config to come from files plus the flags the launcher gave me, so that my behaviour doesn't depend on how my parent was invoked.
14. As a headless user, I want a bad flag to exit non-zero with the reason on stderr, so that a script fails instead of silently using defaults.

## Implementation Decisions

**The flag table is derived.** The set of flags is `ConfigSchema.shape` — one `parseArgs` option per key, named the key verbatim with a `--` prefix, so `baseURL` is `--baseURL` and the mapping is the identity function. No hand-written key list exists in `cli.ts`.

**The value rule is derived per key from the schema.** Unwrap the key's zod node (an optional wrapper aside) and classify: a plain string key takes the argv token verbatim, a boolean or number key is YAML-parsed, everything else is YAML-parsed as structure. Verbatim strings matter because YAML's plain scalars reinterpret the values this schema actually holds — `"> "` parses to `""`, `"007"` to `7`, `"true"` to `true`, `"1e3"` to `1000`, `"# hi"` to `null` — and `promptPrefix` defaults to `"> "` while being declared `z.string()`.

**Every flag is a `string` option, so nothing is ever bare.** A boolean key is written `--asciiOnly false`. `parseArgs` must know a boolean option's type before it can decide whether the next token is a value, and a table with one type keeps the derivation to a single dimension.

**Structured keys are one shell-quoted token.** `--mcps '{"fs":{"type":"stdio","command":"node"}}'`, `--customSkillDirs '["/a","/b"]'`. YAML being a JSON superset means the JSON form a user reaches for works unchanged.

**Validation is fatal and happens before the TUI starts.** The assembled object is validated once as a partial `Config` inside the CLI parse, and any unknown flag, unparseable value or schema failure writes one line to stderr and exits 1 through the existing `getCliOptionsOrExit` path. The config-error queue is not used: its messages are skippable, and a flag cannot be fixed by editing a file and reloading.

**Resolution order.** `initStateFromConfig({ localConfig, globalConfig, cliConfig })` performs `cli ?? local ?? global ?? default` per key. Map keys (`mcps`, `keymaps`, `pricingPerModel`, `contextWindowPerModel`) join the existing spreads, so the CLI layer is additive like the files and `null` remains the way to unset one pricing or context-window entry. Every derived consequence — the `subagentModels` fallback, the pricing and context-window warnings, the `openai-compatible` baseURL requirement — therefore sees the CLI model.

**argv is a parameter, never state.** `initStateFirst({ argv })` returns `{ globalConfig, localConfig, cliConfig }`, the gatherer that already reads the two config files; `initState({ argv })` and `initStateRepeatable({ argv })` pass it through; and `app.ts`'s `reloadState` closure reads argv when it fires, the same way it re-reads the files. Nothing is written to the state store before `initState` runs. A `processDeps.argv()` accessor is added beside the existing `cwd()` and `scriptPath()` so argv is mockable in tests.

**The CLI layer holds no state after startup.** `/config`'s new section re-parses `processDeps.argv()` at render time through the same function, so the section cannot disagree with what argv said. `cli.ts` gains no dependency on `config.ts`, so there is no cycle.

**`--model` stops being special.** It leaves the hand-written option list and arrives as a generated flag through the layer, so `applyCliOptions` keeps only the terminal flags (`isHeadless`, `isReadOnly`, `isSilent`) and `--model` reaches interactive sessions too.

**Spelling is camelCase everywhere.** `--readOnly` replaces `--read-only`, which is a breaking change to a documented flag: `subagents.ts` builds child argv and is updated with the README table.

**Subagents inherit nothing.** The launcher keeps forwarding `--mode listen`, one `subagentModels` entry and `--readOnly`. Serialising the parent's argv into a child's would make a child's config a function of how its parent was invoked.

**`--help` lists names, not prose.** It prints the generated flag names plus `--mode`, `--readOnly` and itself, then exits 0. Descriptions would reintroduce the per-key list the derivation exists to avoid; the settings documentation is the prose.

**The README points at the schema.** The CLI table shrinks to the two non-config flags and `--help`, with one sentence saying any config key is a flag of the same name documented under Settings.

## Testing Decisions

A good test states observable behaviour — the options a user's argv produces, or the resolved value a session runs with — and never reaches into the derivation. Expectations are written literally, whole objects compared with `assert.deepStrictEqual`, and no expected value computed from the thing under test.

Seam: `cli.ts` is exercised as a pure function of an argv array (defaults, generated flags, every value kind, unknown flags, fatal exits), and `config.ts` is exercised through `initStateFromConfig` and `initStateRepeatable` with the existing in-memory SQLite, fake filesystem and fake environment. `/config` output is asserted through the pager entry point it already uses.

The derivation is tested by iteration rather than by example: every key of `ConfigSchema.shape` must parse from a flag of its own name, so a key added to the schema fails the suite until it is reachable from argv.

Layers are covered together: precedence against both files, the derived values (subagent models, pricing warning, context-window warning, baseURL requirement) computed against the CLI model, map merging that adds one entry and leaves file entries intact, `null` unsetting one entry, and `initStateRepeatable` replaying the same layer so a reload cannot drop it.

Prior art: the existing `cli.test.ts` cases for mode and model, `config.test.ts`'s `initStateFromConfig` layering tests, `headless.test.ts`'s `applyCliOptions` tests, and `subagents.test.ts`'s child-argv test.

## Out of Scope

- Any other config source: environment variables, a `--config` file-path flag, or a `--config key=value` escape hatch.
- Setting config at runtime — a `/config set`, a `/reasoning` command, or any new slash command.
- A `readOnly` config key, or moving `mode` into the settings files.
- Inheriting the parent's CLI overrides in a spawned subagent.
- Adding the argv layer to the `/reload` diff's sources: it cannot change between reloads, so it can never produce a diff.
- Autogenerated per-key descriptions in `--help`.
- Migrating or aliasing the old `--read-only` spelling.

## Further Notes

Two details were left open in the design conversation and are decided here as noted, not by the user: `--help` wins over an invalid value (help is printed, exit 0, no validation), and `getCliOptionsOrExit` keeps its name while `parseCliArgs` becomes the pure entry point returning mode, read-only and the parsed layer.

Recorded as ADR-0018 (argv is a config layer) — the precedence contract, the stickiness across `/reload`, and the transient status of runtime commands have no other home. `GLOSSARY.md` gains **Config layer** under *User input and control* beside **Reload**. The `--read-only` → `--readOnly` rename and the fact that `--model` now applies in interactive mode belong in the CHANGELOG, and the README test and source line counts move. The originating issue is [issue.md](./issue.md).
