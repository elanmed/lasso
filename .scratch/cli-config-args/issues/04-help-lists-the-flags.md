# 04: `--help` lists the flags

**What to build:** `--help` prints every flag — the generated config flags plus `--mode`, `--readOnly` and itself — and exits 0. Names only: per-key descriptions would reintroduce the second list the derivation exists to avoid, and the settings documentation is the prose. Help wins over an invalid value: `--help --bogus` prints help and exits 0 instead of failing validation.

**Blocked by:** 02

**Status:** resolved

- [x] `--help` prints the generated flag names and exits 0
- [x] Help is handled before validation, so a bad value alongside `--help` does not exit 1
- [x] Tests assert the whole help output, and that it lists a flag for every `ConfigSchema` key

## Comments

Implemented as `getHelpStr`, one indented name per line under a `Flags:` heading: the generated config flags in schema order, then `--mode`, `--readOnly` and `--help`. `getCliOptionsOrExit` scans argv for `--help` before it parses anything, so help beats an unknown flag and a rejected value alike, writing to stdout and exiting 0. `assertHelpExit` in `test-helpers.ts` owns the whole help text and the three assertions, so the three cases are one call each. Help is detected by a lenient `parseArgs` pass with the same option table plus `help`, not by searching argv, so `--model=--help` reads `--help` as that flag's value, and a space-separated `--model --help` still fails as an ambiguous option rather than printing help. The flag names come from the same two tables `parseArgs` uses, so a new non-config flag is one edit.
