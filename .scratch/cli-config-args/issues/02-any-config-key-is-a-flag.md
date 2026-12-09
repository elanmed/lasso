# 02: Any config key is a flag, and argv is the top config layer

**What to build:** Every key in `ConfigSchema` parses from a flag of its own name, and the result resolves as the highest-precedence config source — `cli ?? local ?? global ?? default` — inside `initStateFromConfig`. `--model` stops being a hand-written option and reaches interactive sessions too, so the derived values (`subagentModels`' fallback, the pricing and context-window warnings, the `openai-compatible` baseURL check) are computed against the model the user actually asked for.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] The flag set is derived from `ConfigSchema.shape` — one flag per key, named the key verbatim, with no hand-written key list in `cli.ts`
- [ ] A value's parse rule is derived from the key's zod node: a plain string key takes the token verbatim, a boolean or number key is YAML-parsed, everything else YAML-parsed as structure
- [ ] Every flag is a `string` option, so `--asciiOnly false` works and a bare `--asciiOnly` is an error
- [ ] The assembled object is validated once as a partial `Config`; an unknown flag, an unparseable value or a schema failure writes one line to stderr and exits 1 before the TUI starts
- [ ] `initStateFromConfig({ localConfig, globalConfig, cliConfig })` resolves `cli ?? local ?? global ?? default`, with `mcps`, `keymaps`, `pricingPerModel` and `contextWindowPerModel` joining the existing spreads and `null` still unsetting one pricing or context-window entry
- [ ] `initStateFirst({ argv })` returns `{ globalConfig, localConfig, cliConfig }`; `initState({ argv })` and `initStateRepeatable({ argv })` forward it; `processDeps.argv()` is added beside `cwd()`; `app.ts`'s `reloadState` closure reads argv when it fires, so nothing is written to state before `initState`
- [ ] `applyCliOptions` keeps only `isHeadless`, `isReadOnly` and `isSilent`; `--model` arrives through the layer
- [ ] `initStateRepeatable` replays the same layer, so a reload cannot drop an override
- [ ] Tests cover: every schema key reachable from a flag (by iterating `ConfigSchema.shape`), each value kind, the fatal error paths, precedence against both files, the derived values computed against the CLI model, additive map merging, `null` unsetting one entry, and the layer surviving `initStateRepeatable`
