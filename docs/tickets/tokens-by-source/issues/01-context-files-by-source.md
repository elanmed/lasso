# 01: Context files split by their origin

**What to build:** `/tokens` prints indented origin sub-lines under the Context files area — `AGENTS.md (cwd)`, `Global AGENTS.md`, `Context globs` — in that order, hiding any origin with no tokens, with the area total equal to the sum of the integers those lines show. Each **Context** entry records which of the three origins supplied it as it is discovered, so a file claimed by a glob is counted under `Context globs` even when it is the root `AGENTS.md`. The token count header and the other four areas are unchanged, `/reload` refreshes the breakdown, and the README's `/tokens` row mentions it.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `/tokens` prints the three context origin sub-lines, indented under the Context files area, in the agreed order
- [ ] An origin with zero tokens is omitted; the area total equals the sum of the printed sub-line numbers
- [ ] A context file matched by an include glob is counted under `Context globs`, including the root `AGENTS.md`
- [ ] A context file that came from the built-in roots is counted under `AGENTS.md (cwd)` or `Global AGENTS.md` as appropriate
- [ ] The other four areas and the header line print exactly as before
- [ ] `/reload` picks up changed context globs and reprints the breakdown accordingly
- [ ] The README's `/tokens` row describes the breakdown
