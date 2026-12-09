# 05: Docs, ADR and counts

**What to build:** The docs for the new surface, the ADR that records the precedence contract, and the figures that move with it. The README's CLI table shrinks to `--mode`, `--readOnly` and `--help` plus one sentence saying any config key is a flag of the same name documented under Settings; the ADR records that argv is a config layer, sticky across `/reload`, with runtime commands transient above it; the CHANGELOG records the breaking `--read-only` → `--readOnly` rename and the fact that `--model` now applies in interactive mode.

**Blocked by:** 01, 02, 03, 04

**Status:** ready-for-agent

- [ ] `docs/adr/0018-argv-is-a-config-layer.md` records the precedence order, the stickiness across `/reload`, and that runtime commands such as `/model` stay transient above the layer
- [ ] `GLOSSARY.md` defines **Config layer** among the user-input terms, beside **Reload**
- [ ] The README CLI section names only `--mode`, `--readOnly` and `--help`, and points at Settings for the generated flags
- [ ] The CHANGELOG records both breaking changes
- [ ] The README's source and test line counts are refreshed from `./agent-pnpm-run.sh cloc`, and the test counts are current

