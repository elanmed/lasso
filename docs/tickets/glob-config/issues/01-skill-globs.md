# 01: `skillGlobs` picks the skills that load

**What to build:** `skillGlobs: { include, exclude }` replaces `customSkillDirs`. Include patterns add `SKILL.md` files to what loads, ahead of the built-in skill roots so a user's copy of a skill shadows a built-in one; exclude patterns drop any discovered skill, built-in roots included, before the name dedupe so excluding one copy lets another copy of the same name surface. A leading `~/` expands to the home directory, an include pattern matching nothing prints a config warning, an exclude pattern matching nothing is quiet, and the subagent config carries the same key instead of the deleted one. The README config table and settings example show the new shape.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A skill named by an include pattern loads; one whose pattern matches nothing prints a config warning
- [ ] A skill matching an exclude pattern is absent from the loaded skills, including one from a built-in root
- [ ] A user's include-matched skill shadows a built-in skill of the same name
- [ ] Excluding the local copy of a skill surfaces a global copy of the same name
- [ ] `~/` in a pattern means the home directory; relative patterns resolve against the project directory
- [ ] A nested `AGENTS.md` is dropped when an exclude pattern matches it
- [ ] `/reload` re-reads the patterns
- [ ] `customSkillDirs` no longer exists in the config schema, defaults or the subagent config pick, and its tests are gone
