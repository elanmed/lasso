# 03: `contextFileGlobs` picks the context files that load

**What to build:** `contextFileGlobs: { include, exclude }` governs the `AGENTS.md` files that arrive as context. Include patterns add `AGENTS.md` files from anywhere in the project, each becoming a context entry and no longer a skill; exclude patterns drop a context file, the root and global `AGENTS.md` included. A nested `AGENTS.md` is dropped if either `contextFileGlobs.exclude` or `skillGlobs.exclude` matches it. An include pattern matching nothing warns, an exclude pattern matching nothing is silent. The README's context section shows the new shape.

**Blocked by:** `01` (the skill-side rule that an included context file stops being a skill needs the skill globs in place)

**Status:** ready-for-agent

- [ ] An `AGENTS.md` matched by an include pattern arrives as a context entry
- [ ] That same file is no longer offered as a context skill
- [ ] Excluding the root or global `AGENTS.md` removes it from context
- [ ] A nested `AGENTS.md` matching either exclude list is dropped
- [ ] An include pattern matching nothing prints a config warning
