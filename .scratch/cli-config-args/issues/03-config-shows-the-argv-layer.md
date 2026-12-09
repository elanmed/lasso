# 03: `/config` shows the argv layer

**What to build:** A `cli` section in `/config`, above `local` and `global` but below `applied`, rendering the overrides argv supplied — re-parsed from `processDeps.argv()` at render time through the same CLI parse, so the section cannot disagree with what was typed. The `/reload` diff keeps its seven sources; a layer that cannot change between reloads can never produce a diff.

**Blocked by:** 02

**Status:** resolved

- [x] `getAllPrettyConfig` gains a `cli` section, from `processDeps.argv()`, above the two config files and below the applied config
- [x] A session started with no config flags renders an empty section rather than nothing at all
- [x] `cli.ts` gains no dependency on `config.ts`
- [x] Tests assert the whole `/config` output for an argv that sets two keys

## Comments

Implemented: `getAllPrettyConfig` renders `# Applied config`, then `# Config from argv`, then the local and global files, so the resolved config comes first and the argv layer reads as the highest-precedence source above the two files it overrode. The section is re-parsed from `processDeps.argv()` through `parseCliArgs` at render time, so it cannot disagree with what was typed. An argv with no config flags renders an empty `{}` block rather than a missing section, and `cli.ts` imports only `schemas.ts`, so there is no cycle. Three `/config` pager tests assert the whole rendered document through `assertConfigPage`: an argv setting `--model` and `--reasoning`, an argv carrying only `--mode` and `--readOnly` (an empty section), and a session initialized with the same argv so the applied block shows the flag winning.
