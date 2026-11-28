# SQLite foundation

Type: task
Status: resolved
Blocked by: 09

## Goal

One SQLite database for messaging, sessions, and usage, replacing `usage.json` and the lockfile infrastructure.

## Behavior

- A db module opens `getStateDir()/lasso.db` through `node:sqlite`, setting `journal_mode=WAL` and `busy_timeout=5000` on every connection, and creating `messages`, `sessions`, and `usage` when absent, with an index on `usage.created_at`.
- Usage records one row per API call and the cap sums rows inside the configured window; rows older than that window are deleted at startup, and nothing is deleted when no limit is configured.
- `usage.json` is no longer read or written.
- `createLockUtils` and `getLockQueue` are removed from `utils.ts`, `getUsageLogPath` and `getUsageLogLockPath` from `paths.ts`, and both locked blocks from `usage.ts`, with their tests.

## Acceptance criteria

- Fresh start creates the database and all three tables, and reopening an existing file adds nothing.
- Recording usage appends one row and the cap calculation matches the equivalent `usage.json` arithmetic.
- Startup deletes only rows older than the configured window, and deletes none when no limit is configured.
- Two processes writing usage concurrently both land, with no `SQLITE_BUSY` error.
- No reference to `usage.json`, `createLockUtils`, `getLockQueue`, or the usage lock path remains in `src/`.
