# Globs choose which skills, slash commands and context files load

Lasso can already **add** skill and slash command directories — `customSkillDirs` and `customSlashCommandDirs` — and nothing can **remove** anything. A skill sitting in the local or global config dir, a slash command in a `.claude/commands` directory, a nested `AGENTS.md` turned into a context skill, the root `AGENTS.md`: all of them load unconditionally. Every escape hatch points one way, and the config is per-project, so "this one, not that one" is unreachable.

## Solution

Three config objects, each an `include` and an `exclude` array of glob patterns:

- `skillGlobs` — patterns name `SKILL.md` files; a skill's directory is the file's directory.
- `slashCommandGlobs` — patterns name custom slash command `.md` files.
- `contextFileGlobs` — patterns name `AGENTS.md` files.

Include patterns **add** what loads; exclude patterns **remove** from what would load, built-in roots included. The two arrays replace `customSkillDirs` and `customSlashCommandDirs` outright — pre-1.0, no compatibility keys.

## User stories

1. As a user, I want to exclude a single skill by naming its `SKILL.md` path, so that one skill I never want is gone without moving files off my disk.
2. As a user, I want to exclude a whole directory of skills with a glob, so that a vendored skill pack I don't use stops loading.
3. As a user, I want to include a skills directory outside my project with a glob, so that skills I keep in my home directory travel with me.
4. As a user, I want a `~/` at the start of a pattern to mean my home directory, so that my shared global settings file works on any machine.
5. As a user, I want my own copy of a skill to win over a built-in one with the same name, so that I can override a bundled skill just by including it.
6. As a user, I want excluding my local copy of a skill to let a global copy of the same name surface, so that exclusion removes a file rather than banning a name.
7. As a user, I want to exclude a slash command file by path, so that a project's leftover command stops shadowing one I actually want.
8. As a user, I want to include slash commands from a directory by glob, so that my command directory can live outside the built-in locations.
9. As a user, I want to exclude the root `AGENTS.md` from context, so that a repo I'm only browsing doesn't spend my context window on guidance I don't need.
10. As a user, I want an include pattern for `AGENTS.md` files to put them in context, so that a guidance file the built-in scan never looks at is always present.
11. As a user, I want an `AGENTS.md` I included in context to stop being offered as a loadable skill, so that one file isn't two things with two names.
12. As a user, I want either exclude list to drop a nested `AGENTS.md`, so that I don't have to know which internal list a context-derived skill ended up in.
13. As a user, I want an include pattern that matches nothing to warn me, so that a typo in a path doesn't silently do nothing.
14. As a user, I want an exclude pattern that matches nothing to stay quiet, so that a global settings file listing paths for other repos is not noisy.
15. As a user, I want my local settings file to be able to override just `exclude` while keeping the global `include`, so that layers stay per-field.
16. As a user, I want `/reload` to apply changed patterns, so that adding an exclude doesn't need a restart.
17. As a user, I want the config table and examples in the README to show the new keys, so that I can copy a working example.
18. As a user, I want subagents to keep receiving my skill globs, so that a subagent sees the same skills I do.
19. As a user, I want malformed patterns to surface as config errors the way other invalid settings do, so that I learn about them at startup.
20. As a user, I want the dot-directory rule written down, so that `**/foo/SKILL.md` not matching a skill under `.claude/skills/foo` is documented rather than mysterious.

## Implementation Decisions

- **Globs, not regexes.** A regex can't drive a filesystem walk — the scan needs a literal prefix to start from — so a regex config could only filter a fixed candidate set, and a cwd-wide scan would either be slow or miss directories outside the project. Globs are both a root and a filter, and they are the shape discovery already builds (`**/SKILL.md`, `**/*.md`).
- **Two arrays per kind, not one negated array.** `!` is glob convention, not regex syntax, and an ordered single list would need a first-match/last-match rule every user has to learn. The two halves do different jobs: include patterns add roots, exclude patterns filter.
- **Three object keys, not six flat keys**, so the include/exclude symmetry is in the shape, with per-field layering through the existing object merge. Arrays still replace wholesale per layer, as `customSkillDirs` does today.
- **Discovery order per kind**: include-glob matches, then built-in roots, then drop anything matching an exclude glob, then dedupe by name, first wins. Include matches come first so a user's own copy of a skill shadows a built-in one, and exclusion lands before the dedupe so it removes a path rather than a name.
- **Skill globs match files**, `SKILL.md`, never directories — one rule for all three kinds, and the skill's directory is the file's directory.
- **`contextFileGlobs.include` wins the identity of an `AGENTS.md`**: such a file is a context entry and skill discovery skips it. Excluding it is either list's business.
- **Node's glob semantics throughout**: deep-wildcard patterns don't cross a dot-directory, patterns reach one by naming it, brace expansion works, negation does not exist. A custom matcher is out of scope.
- **`~/` expands** to the home directory before matching; other patterns resolve against the project directory, absolute patterns as given.
- **Warnings**: an include pattern matching nothing appends a config warning; an exclude pattern matching nothing is silent.
- **Deleted keys**: `customSkillDirs` and `customSlashCommandDirs` go, including the subagent config's pick list, and their fields move into the include arrays.

## Testing Decisions

Test at the existing public seams only — the functions that return discovered skills, context entries and slash commands, and the config resolution that produces the resolved config. Tests assert which skills / commands / context files come back and which warnings were printed; no test reaches into matching internals.

Prior art is the current `getSkills` / `getContextEntries` / `getAvailableSlashCommands` suites, which drive a fake filesystem and glob results, plus the config resolution suite. Patterns are exercised through real glob outcomes and matching on literal paths, so the tests are insensitive to how the matching is written.

## Out of Scope

- Regex patterns for either half.
- A single array with a negation prefix, or negated glob patterns.
- A custom glob matcher that lets `**` cross dot-directories.
- Excluding built-in slash commands — they aren't files.
- Merging arrays across config layers (they replace per layer, as before).
- Content-based selection, e.g. filtering skills by description or front matter.

## Further Notes

ADR `0025` records the globs-over-regexes decision and the object shape. The README's config table, settings example and both directory-layout listings cite the deleted keys today and need updating alongside.
