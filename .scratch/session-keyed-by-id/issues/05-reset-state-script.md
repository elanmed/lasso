# 05: `pnpm reset-state` deletes the state directory

**What to build:** The documented answer for a store that predates the change. A script deletes the state directory whole — the database with its journals, the fetched webpages and the debug logs — printing each path it removes, and refusing to run quietly when there is nothing there. Configuration is not state: the global config directory and `.lasso/` stay.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] `scripts/reset-state.ts` deletes the directory `getStateDir()` returns, including `lasso.db`, its `-wal` and `-shm`, `webpages/` and `debug/`
- [x] Every removed path is printed as it goes, so the user can see what went
- [x] It exits non-zero with a message when the state directory does not exist
- [x] It touches neither the global config directory nor the local `.lasso/`
- [x] `pnpm reset-state` runs it
- [x] `scripts/reset-state.test.ts` covers a populated directory, an absent one, and a config directory left intact

## Comments

Implemented as `scripts/reset-state.ts` and `pnpm reset-state`: it refuses with a non-zero exit and `No state directory at <path>` when there is nothing to delete, otherwise removes each top-level entry of `getStateDir()` in sorted order, printing `Removed <path>` per entry and once more for the directory itself. `scripts/reset-state.test.ts` runs it as a subprocess against a temp `XDG_STATE_HOME`, asserting the exact stdout, that the state directory is gone, that a sibling `XDG_CONFIG_HOME` survives, and the absent-directory exit status.

Review, 2026-12-06 — the test now runs the script from a project directory holding `.lasso/settings.yaml` and asserts it survives beside the untouched `XDG_CONFIG_HOME` file, and the fixture helpers were inlined so both tests clean up everything they make. The script imports `node:fs` and uses `console`/`process.exit` rather than `fsDeps`/`printing.ts` as AGENTS.md asks of `src/`: a subprocess cannot see in-memory fakes, so a real filesystem and a real exit code are the only honest test here, and `scripts/check-test-counts.ts` already does the same.
