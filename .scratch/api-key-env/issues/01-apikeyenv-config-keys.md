# 01: `apiKeyEnv` and `transcriptionApiKeyEnv` are config keys

**What to build:** Two schema keys holding the *name* of the environment variable that carries a key, resolved and read the way every other setting is. `apiKeyEnv` defaults to `"LASSO_API_KEY"`, `transcriptionApiKeyEnv` to `"LASSO_TRANSCRIPTION_API_KEY"`, and the two read sites plus the two error messages stop hardcoding a variable name. `--apiKeyEnv FOO` needs no CLI work: the argv layer derives a flag per schema key.

**Blocked by:** `cli-config-args` 02 (argv is a config layer)

**Status:** ready-for-agent

- [ ] `apiKeyEnv` and `transcriptionApiKeyEnv` are `z.string().min(1).optional()` in `ConfigSchema`, required in `DefaultedConfigSchema`, and `"LASSO_API_KEY"` / `"LASSO_TRANSCRIPTION_API_KEY"` in `defaultConfig`
- [ ] `initStateFromConfig` resolves both as `cli ?? local ?? global ?? default` and stores them on state
- [ ] `getLanguageModel` and `getTranscriptionProvider` read `processDeps.env.get(getState().config.<key>)` instead of a literal
- [ ] The startup error (`config.ts:399`) and the recording warning (`commands.ts:1251`) name the resolved variable in both the message and its `export` example
- [ ] A configured name that resolves to nothing is an error naming that variable; there is no fallback to `LASSO_API_KEY`
- [ ] No `apiKey` key is added, so a key value in a settings file is still rejected by the strict schema
- [ ] `/config` shows the effective variable name with no redaction
- [ ] `config.test.ts` covers the defaults, local-beats-global, cli-beats-both, both read paths against a fake environment holding only the configured name, and the missing-key message naming it
