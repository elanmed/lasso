# 06: Docs, ADR and counts

**What to build:** The record of a reversed decision and the removal of a word. A new ADR states that a **Session** is keyed by its id and that continuing an old conversation forks it; ADR-0015's start-date-as-key decision is marked superseded and ADR-0016's **Resume** sentence is amended. The glossary, README and CHANGELOG follow, and the reset script is stated where a user will meet it.

**Blocked by:** 01, 02, 03, 04, 05

**Status:** ready-for-agent

- [ ] `docs/adr/0017-a-session-is-keyed-by-its-id.md` records the decision and its consequences, and ADR-0015 carries a superseded note
- [ ] ADR-0016's **Resume** sentence is amended to describe a fork, keeping the identity claim it makes
- [ ] `GLOSSARY.md` defines **Fork**, rewrites **Resume** as the word being replaced, and stops defining a **Session** by its start date
- [ ] README's command table carries `/fork` and `/id` and has no `/resume`, and states how to reset a store written before the change
- [ ] CHANGELOG records the breaking change and the reset command
- [ ] `./agent-pnpm-run.sh cloc` confirms the README's source and test counts are still inside their nearest hundred

## Comments
