# Usage storage in SQLite

Type: grilling
Status: resolved
Blocked by: 02

## Question

How should recorded token usage be stored, now that several processes write it concurrently under a lockfile-guarded JSON file?

## Answer

Usage moves into the same SQLite database as messaging, so there is one file (`getStateDir()/lasso.db`) and one concurrency mechanism.

A `usage` table records one row per API call: `model`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, and a timestamp, with an index on the timestamp. The usage-limit calculation sums rows inside the configured window, replacing the current read-filter-rewrite of the JSON file.

Every connection opens with `journal_mode=WAL` and `busy_timeout=5000`, so concurrent readers and writers wait briefly instead of failing with `SQLITE_BUSY`.

Rows older than the configured usage window are deleted at startup. When no usage limit is configured there is no window, so nothing is deleted — matching today's behaviour, which only ever pruned entries while a limit was configured.

Existing `usage.json` is not migrated: Lasso simply stops referencing it, and spend inside the current window starts empty.

The lockfile infrastructure goes away entirely, since it had one consumer: `createLockUtils` and `getLockQueue` are removed from `utils.ts`, `getUsageLogPath` and `getUsageLogLockPath` from `paths.ts`, and both locked blocks from `usage.ts`, along with their tests.
