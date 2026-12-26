# 03: Skills split by their origin

**What to build:** `/tokens` prints indented origin sub-lines under the Skill descriptions area — `Skills (local)`, `Skills (global)`, `Skill globs`, `Agent context files` — in that order, hiding any origin with no tokens, with the area total equal to the sum of the integers those lines show. Each **Skill** records its origin as it is discovered, so a skill matched by a skill glob counts under `Skill globs` even when a skill directory also holds a copy of it. Skills flagged as not model-invocable stay out of the sub-lines, matching the filtered set the area total counts. The token count header and the other four areas are unchanged.

**Blocked by:** 01 (shares the indented sub-line shape and the derived-total rule)

**Status:** ready-for-agent

- [ ] `/tokens` prints the four skill origin sub-lines, indented under the Skill descriptions area, in the agreed order
- [ ] An origin with zero tokens is omitted; the area total equals the sum of the printed sub-line numbers
- [ ] A skill matched by a skill glob is counted under `Skill globs`, even when a local or global skill directory holds a skill of the same name
- [ ] A skill from a built-in skill root is counted under `Skills (local)` or `Skills (global)` as appropriate
- [ ] The nested `AGENTS.md` files attached as context skills are counted under `Agent context files`
- [ ] A skill flagged as not model-invocable is counted under no origin line and does not break the sum
- [ ] The other four areas and the header line print exactly as before
