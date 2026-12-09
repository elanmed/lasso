# 03: ADR, README, CHANGELOG and counts

**What to build:** The standing constraint gets a home, the two new settings appear where the other settings are documented, the tool-surface break is called out, and the README line counts are re-measured.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] `docs/adr/0019-config-names-the-secret-never-holds-it.md` records the rule (a config file, an argv flag and a tool argument carry a variable name, never a value), the precedence, and the launcher forwarding only the name
- [ ] The README settings table documents `apiKeyEnv` and `transcriptionApiKeyEnv` with their defaults
- [ ] The README `launch_subagent` section shows `config` and no longer a top-level `model`
- [ ] `CHANGELOG.md` records the new keys and the breaking tool-surface change
- [ ] `./agent-pnpm-run.sh cloc` is run and both README figures updated if either crossed a hundred boundary
- [ ] `./agent-pnpm-run.sh ci` passes
