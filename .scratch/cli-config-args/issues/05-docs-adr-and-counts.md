# 05: Docs, ADR and counts

**What to build:** The docs for the new surface, the ADR that records the precedence contract, and the figures that move with it. The README's CLI table shrinks to `--mode`, `--readOnly` and `--help` plus one sentence saying any config key is a flag of the same name documented under Settings; the ADR records that argv is a config layer, sticky across `/reload`, with runtime commands transient above it; the CHANGELOG records the breaking `--read-only` → `--readOnly` rename and the fact that `--model` now applies in interactive mode.

**Blocked by:** 01, 02, 03, 04

**Status:** resolved

- [x] `docs/adr/0019-argv-is-a-config-layer.md` records the precedence order, the stickiness across `/reload`, and that runtime commands such as `/model` stay transient above the layer
- [x] `GLOSSARY.md` defines **Config layer** among the user-input terms, beside **Reload**
- [x] The README CLI section names only `--mode`, `--readOnly` and `--help`, and points at Settings for the generated flags
- [x] The CHANGELOG records both breaking changes
- [x] The README's source and test line counts are refreshed from `./agent-pnpm-run.sh cloc`, and the test counts are current

## Comments

The ADR is `docs/adr/0019-argv-is-a-config-layer.md`: 0018 was taken by the three-word session id, so every later reference to it in the spec and in this ticket is off by one.

The README's Modes table loses its `--model` row and gains `--help`, and the paragraph under it names the Config Options table as where the generated flags are documented, since that sentence is the whole of the README's `--model` documentation now. `GLOSSARY.md` puts **Config layer** directly after **Reload** in *User input and control*, because the two are the same subject: a layer is what a reload re-reads, and the entry's second sentence is what separates a layer from a command that changes a setting mid-session.

The CHANGELOG gains three bullets after the rename: the layer itself with its precedence, `--reload` stickiness, map merging, the fatal bad value and the `/config` section; `--model` resolved before the defaulting logic and in every mode; and `--help`. The rename bullet was already there from ticket 01.

`cloc` reports 11,578 source lines and 24,416 test lines, so the README's ~11,600 and ~24,400 are current and unchanged in this ticket.
