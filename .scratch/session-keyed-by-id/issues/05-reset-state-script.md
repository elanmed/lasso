# 05: `pnpm reset-state` deletes the state directory

**What to build:** The documented answer for a store that predates the change. A script deletes the state directory whole — the database with its journals, the fetched webpages and the debug logs — printing each path it removes, and refusing to run quietly when there is nothing there. Configuration is not state: the global config directory and `.lasso/` stay.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `scripts/reset-state.ts` deletes the directory `getStateDir()` returns, including `lasso.db`, its `-wal` and `-shm`, `webpages/` and `debug/`
- [ ] Every removed path is printed as it goes, so the user can see what went
- [ ] It exits non-zero with a message when the state directory does not exist
- [ ] It touches neither the global config directory nor the local `.lasso/`
- [ ] `pnpm reset-state` runs it
- [ ] `scripts/reset-state.test.ts` covers a populated directory, an absent one, and a config directory left intact

## Comments
