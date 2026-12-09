# Test helpers live where they are used

## Problem Statement

`test-helpers.ts` is the shared module for tests, and `AGENTS.md` used to say only one thing about it: extract abstractions into it. Nothing ever said when *not* to. The result is 114 exports, 47 of which exactly one test file references — `commands.test.ts` alone accounts for 16, `app.test.ts` for 12.

A single-consumer helper pays for a hop and a name without buying sharing. The reader of `commands.test.ts` has to open another file to see what `resetTestState()` or `makeFakeRlWithWrites()` does, and the shared module becomes a pile that nobody reads top to bottom, so the helpers that really are shared are harder to find.

## Solution

A test helper lives in the test file that uses it. `test-helpers.ts` holds only what more than one test file uses.

`AGENTS.md` carries the rule now, so the next extraction does not recreate the pile. The 47 existing single-consumer helpers move into their consuming file in one ticket per file, largest first.

## Implementation Decisions

**The test is the reference count.** A helper referenced by two or more of `src/*.test.ts` and `scripts/*.ts` stays. A helper referenced by one moves, as a local (non-exported) declaration in that file.

**Clusters move together.** Several helpers only make sense as a group and call each other: `mockPager` calls `mockPagerSpawn`, `addSavedSession` calls `addSavedSessionRows`, which calls `addStoredSession`. A cluster moves as one, even where an individual member happens to be referenced once, so the moved code still reads in one place.

**One file per ticket.** Each ticket moves one test file's helpers and runs the full suite. A move is mechanical: cut the declaration, paste it into the consumer above its first use, drop the import, re-run `./agent-pnpm-run.sh ci`. No behaviour changes, no test renamed, no helper rewritten in flight.

**Shared fixtures stay shared.** `setupTestContext`, `testFs`, `testProcessEnv`, `testProcessArgv`, `testConfig`, `mockStdoutWrites`, `mockStderrWrites`, `mockProcessExit`, `setupFakeDeps` and the session fixtures are used by several files and are not in scope.

## Testing Decisions

The move is covered by the suite that already exists: every step runs `./agent-pnpm-run.sh ci`, and a helper left behind or an import dropped in the wrong file shows up as a lint or type error rather than a silent pass. No new tests are written, because no behaviour changes.

## Out of Scope

- Renaming, splitting or rewriting any helper.
- Helpers used by two or more files, however small.
- The helpers in `scripts/` that are not part of the test module.
