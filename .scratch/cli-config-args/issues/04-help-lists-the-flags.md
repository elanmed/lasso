# 04: `--help` lists the flags

**What to build:** `--help` prints every flag — the generated config flags plus `--mode`, `--readOnly` and itself — and exits 0. Names only: per-key descriptions would reintroduce the second list the derivation exists to avoid, and the settings documentation is the prose. Help wins over an invalid value: `--help --bogus` prints help and exits 0 instead of failing validation.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] `--help` prints the generated flag names and exits 0
- [ ] Help is handled before validation, so a bad value alongside `--help` does not exit 1
- [ ] Tests assert the whole help output, and that it lists a flag for every `ConfigSchema` key
