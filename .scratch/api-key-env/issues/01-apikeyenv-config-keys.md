# 01: `apiKeyEnv` and `transcriptionApiKeyEnv` are config keys

**What to build:** Two schema keys holding the *name* of the environment variable that carries a key, resolved and read the way every other setting is. `apiKeyEnv` defaults to `"LASSO_API_KEY"`, `transcriptionApiKeyEnv` to `"LASSO_TRANSCRIPTION_API_KEY"`, and the two read sites plus the two error messages stop hardcoding a variable name. `--apiKeyEnv FOO` needs no CLI work: the argv layer derives a flag per schema key.

**Blocked by:** `cli-config-args` 02 (argv is a config layer)

**Status:** resolved

- [x] `apiKeyEnv` and `transcriptionApiKeyEnv` are `z.string().min(1).optional()` in `ConfigSchema`, required in `DefaultedConfigSchema`, and `"LASSO_API_KEY"` / `"LASSO_TRANSCRIPTION_API_KEY"` in `defaultConfig`
- [x] `initStateFromConfig` resolves both as `cli ?? local ?? global ?? default` and stores them on state
- [x] `getLanguageModel` and `getTranscriptionProvider` read `processDeps.env.get(getState().config.<key>)` instead of a literal
- [x] The startup error (`config.ts:399`) and the recording warning (`commands.ts:1251`) name the resolved variable in both the message and its `export` example
- [x] A configured name that resolves to nothing is an error naming that variable; there is no fallback to `LASSO_API_KEY`
- [x] No `apiKey` key is added, so a key value in a settings file is still rejected by the strict schema
- [x] `/config` shows the effective variable name with no redaction
- [x] `config.test.ts` covers the defaults, local-beats-global, cli-beats-both, both read paths against a fake environment holding only the configured name, and the missing-key message naming it

## Comments

`apiKeyEnv` and `transcriptionApiKeyEnv` are `z.string().min(1).optional()` through one shared `ApiKeyEnvSchema`, required in `DefaultedConfigSchema`, and defaulted to `"LASSO_API_KEY"` / `"LASSO_TRANSCRIPTION_API_KEY"` in `defaultConfig`, which is also what `createInitialState` seeds. `initStateFromConfig` resolves them beside `sdkProvider` and the transcription keys and stores them through `setApiKeyEnv` and `setTranscriptionApiKeyEnv`.

Both read sites call `processDeps.env.get(getState().config.<key>)` with no literal left, and both messages interpolate the resolved name in the sentence and in its `export …` example: the startup error in `initStateFromConfig` and the `/record` warning in `warnOnMissingTranscribeConfig`. There is no fallback to the stock names — the test `does not fall back to LASSO_API_KEY when another variable is configured` holds a key under the stock name and asserts the model call still fails.

`min(1)` is the one validation the keys carry: a local config naming `""` is rejected by the schema, so the file falls back to defaults with one `Failed to validate … Too small: expected string to have >=1 characters` error rather than an empty variable name reaching `env.get`. No `apiKey` key was added, so the strict schema still rejects a value in a file.

`/config` shows both names in the applied section because they are state, which the pager tests assert through their whole-page literal. `cli.ts` needed no work: the flag table is derived, so `--apiKeyEnv FOO` worked the moment the key existed — the two literal tables in `cli.test.ts` and `config.test.ts` only had to grow a case each, which their `has a flag case for every config key and no others` guards forced.

Tests, in `config.test.ts`: the two defaults, local beating global, argv beating both, an empty name rejected, `getLanguageModel` and `getTranscriptionProvider` resolving against a fake environment holding only the configured name, no fallback to the stock name, and the missing-key message naming the configured variable. `commands.test.ts` adds the `/record` warning naming a configured variable, and `state.test.ts` lists the two keys in its initial-state literal.
