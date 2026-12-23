# 02: `slashCommandGlobs` picks the slash commands that load

**What to build:** `slashCommandGlobs: { include, exclude }` replaces `customSlashCommandDirs`, with the same pipeline the skill globs use: include-match, then built-in command roots, then exclusion, then the name dedupe. Patterns name command `.md` files, `~/` expands to the home directory, an include pattern matching nothing warns and an exclude pattern matching nothing is silent. The README listings that cite the deleted key are updated.

**Blocked by:** `01` (reuses the glob matching and `~/` expansion it introduces)

**Status:** ready-for-agent

- [ ] A slash command named by an include pattern loads; one whose pattern matches nothing prints a config warning
- [ ] A slash command matching an exclude pattern stops loading, including one found under a built-in command directory
- [ ] A user's include-matched command shadows a built-in command of the same name
- [ ] Excluding one copy of a command lets another copy of the same name surface
- [ ] `customSlashCommandDirs` no longer exists in the config schema or defaults, and its tests are gone
