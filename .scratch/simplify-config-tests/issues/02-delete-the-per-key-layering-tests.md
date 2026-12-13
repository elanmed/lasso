# Delete the 49 per-key layering and default tests

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

The per-key tests whose coverage ticket `01`'s table now owns are gone, and the end-to-end block is left proving only what `resolveConfig` cannot see.

## Behavior

Delete these 32 from `describe("when local config exists")`, by title:

- `uses its model over the global config, default config`
- `uses its subagentModels over the global config, default config`
- `uses its sdkProvider over the global config, default config`
- `uses its transcriptionSdkProvider over the global config, default config`
- `uses its transcriptionModel over the global config, default config`
- `uses its transcriptionBaseURL over config absence`
- `uses its gateway over the default config`
- `merges its mcps with the global and default config`
- `removes mcps entries set to null in the local config`
- `uses the local variable names over the global ones`
- `merges pricingPerModel per model, local overriding global`
- `removes pricingPerModel entries set to null in the local config`
- `merges contextWindowPerModel per model, local overriding global`
- `removes contextWindowPerModel entries set to null in the local config`
- `uses its keymaps over the global config, default config`
- `merges partial keymaps with defaults`
- `removes keymap entries set to null in the local config`
- `uses its customSlashCommandDirs over the global config, default config`
- `uses its customSkillDirs over the global config, default config`
- `uses its loadingStateFrames over the global config, default config`
- `uses its loadingStateFrameDuration over the global config, default config`
- `uses its promptPrefix over the global config, default config`
- `uses its suppressStartupDurations over the global config, default config`
- `uses its suppressConfigWarnings over the global config, default config`
- `uses its suppressToolEditDiffs over the global config, default config`
- `uses its editOnType over the global config, default config`
- `uses its editorPaneHeight over the global config, default config`
- `uses its messageQueueDelimiter over the global config, default config`
- `uses its asciiOnly over the global config, default config`
- `uses its reasoning over the global config, default config`
- `uses its usageLimit over the global config, default config`
- `falls back to global usageLimit when local omits it`

Delete these four explicit default tests, covered by `returns the whole config the layers resolve to`:

- `uses defaults when transcription options are not set`
- `leaves gateway undefined when not configured`
- `defaults mcps to an empty object`
- `uses undefined usageLimit when global config omits it`

Delete these thirteen from `describe("the global config exists")`:

- `uses its model over the default config`
- `uses its sdkProvider over the default config`
- `uses its pricingPerModel over the default config`
- `uses its keymaps over the default config`
- `uses its loadingStateFrames over the default config`
- `uses its loadingStateFrameDuration over the default config`
- `uses its promptPrefix over the default config`
- `uses its suppressStartupDurations over the default config`
- `uses its suppressConfigWarnings over the default config`
- `uses its asciiOnly over the default config`
- `uses its reasoning over the default config`
- `uses its customSkillDirs over the default config`
- `uses its usageLimit over the default config`

Keep `defaults both keys to the stock variable names`: the whole-config test overrides `apiKeyEnv`, so it never asserts that default.

Keep everything else in the region, whatever the describe nesting: `uses the configured main model when subagentModels are empty`, the two api-key error tests, `uses minimal local config without model over the global config` (the file→layer→state round-trip), the argv-layer tests, `rejects an empty variable name`, the four keymap tests, `rejects an invalid reasoning`, the five `messageQueueDelimiter`/unknown-key tests, `rejects usageLimit without duration`, `rejects usageLimit without dollarAmount`, the validation tests, the five warning tests, `hides startup durations when suppressStartupDurations is true`, `defaults to MISSING when not configured`, and `throws when baseURL is not configured for openai-compatible sdkProvider`.

Remove any `describe` left empty by this, and drop the duplicated `setupTestContext()`/`mock.restoreAll()` pair at the top of `describe("config")`, keeping one of each.

## Acceptance criteria

- 109 tests are declared in `src/config.test.ts` after this ticket, and `./agent-pnpm-run.sh test-counts` passes.
- Every title in the keep list still exists.
- No test outside the two config describes changes.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/config.test.ts`
