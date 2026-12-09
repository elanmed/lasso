# 01: Camel-case the flags

**What to build:** `--read-only` becomes `--readOnly`, so the two hand-written options share the camelCase spelling the config keys will use. Behaviour is unchanged: the flag still narrows the tool set, and the old spelling stops being accepted rather than being aliased.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `cli.ts` declares `readOnly` instead of `read-only`, and `--read-only` is now an unknown flag that exits 1
- [ ] `subagents.ts` builds child argv with `--readOnly`
- [ ] `cli.test.ts` covers `--readOnly` and the rejection of `--read-only`
- [ ] The README CLI table names `--readOnly`, and the CHANGELOG records the rename as breaking
