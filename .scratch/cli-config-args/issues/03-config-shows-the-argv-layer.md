# 03: `/config` shows the argv layer

**What to build:** A `cli` section in `/config`, above `global` and `local`, rendering the overrides argv supplied — re-parsed from `processDeps.argv()` at render time through the same CLI parse, so the section cannot disagree with what was typed. The `/reload` diff keeps its seven sources; a layer that cannot change between reloads can never produce a diff.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] `getAllPrettyConfig` gains a `cli` section, rendered first, from `processDeps.argv()`
- [ ] A session started with no config flags renders an empty section rather than nothing at all
- [ ] `cli.ts` gains no dependency on `config.ts`
- [ ] Tests assert the whole `/config` output for an argv that sets two keys
