# 02: Any config key is a flag, and argv is the top config layer

**What to build:** Every key in `ConfigSchema` parses from a flag of its own name, and the result resolves as the highest-precedence config source — `cli ?? local ?? global ?? default` — inside `initStateFromConfig`. `--model` stops being a hand-written option and reaches interactive sessions too, so the derived values (`subagentModels`' fallback, the pricing and context-window warnings, the `openai-compatible` baseURL check) are computed against the model the user actually asked for.

**Blocked by:** 01

**Status:** resolved

- [x] The flag set is derived from `ConfigSchema.shape` — one flag per key, named the key verbatim, with no hand-written key list in `cli.ts`
- [x] A value's parse rule is derived from the key's zod node: a plain string key takes the token verbatim, a boolean or number key is YAML-parsed, everything else YAML-parsed as structure
- [x] Every flag is a `string` option, so `--asciiOnly false` works and a bare `--asciiOnly` is an error
- [x] The assembled object is validated once as a partial `Config`; an unknown flag, an unparseable value or a schema failure writes one line to stderr and exits 1 before the TUI starts
- [x] `initStateFromConfig({ localConfig, globalConfig, cliConfig })` resolves `cli ?? local ?? global ?? default`, with `mcps`, `keymaps`, `pricingPerModel` and `contextWindowPerModel` joining the existing spreads and `null` still unsetting one pricing or context-window entry
- [x] `initStateFirst({ argv })` returns `{ globalConfig, localConfig, cliConfig }`; `initState({ argv })` and `initStateRepeatable({ argv })` forward it; `processDeps.argv()` is added beside `cwd()`; `app.ts`'s `reloadState` closure reads argv when it fires, so nothing is written to state before `initState`
- [x] `applyCliOptions` keeps only `isHeadless`, `isReadOnly` and `isSilent`; `--model` arrives through the layer
- [x] `initStateRepeatable` replays the same layer, so a reload cannot drop an override
- [x] Tests cover: every schema key reachable from a flag (by iterating `ConfigSchema.shape`), each value kind, the fatal error paths, precedence against both files, the derived values computed against the CLI model, additive map merging, `null` unsetting one entry, and the layer surviving `initStateRepeatable`

## Comments

Implemented. `cli.ts` derives one `string` option per `ConfigSchema` key, classifies each token through the key's zod node (a plain `ZodString` takes the token verbatim, everything else goes through `YAML.parse`), and validates the assembled object once as a partial `Config`, so an unknown flag, an unparseable token or a schema failure reaches the existing one-line stderr and exit 1. `initStateFromConfig` resolves `cli ?? local ?? global ?? default` per key, with the four map keys spread last and `filterNulls` still unsetting one pricing or context-window entry. `initStateFirst({ argv })` returns the layer, `initState({ argv })` and `initStateRepeatable({ argv })` forward it, `processDeps.argv()` sits beside `cwd()`, and the reload closure in `app.ts` reads it when it fires. `applyCliOptions` keeps the three terminal flags; `--model` reaches interactive and headless sessions through the layer. Tests iterate `ConfigSchema.shape` so a new key fails until a flag token exists for it, and cover each value kind, the fatal paths, precedence against both files, the derived subagent models and warnings, additive mcp merging, `null` unsetting a pricing entry, and the layer surviving `initStateRepeatable`.
