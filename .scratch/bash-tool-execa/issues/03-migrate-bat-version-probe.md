# Migrate the bat probe

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

The `bat --version` probe at start-up goes through `execa`, and the config warning it drives is unchanged.

## Behavior

- `src/app.ts:310` replaces `tryCatchAsync(childProcessDeps.exec("bat --version"))` with `tryCatchAsync(execa("bat", ["--version"]))`; the result is still only tested for `.ok`, so `setBatAvailable` and the warning text keep their present behaviour.
- `src/app.test.ts` and `src/config.test.ts:1985` stop mocking `childProcessDeps.exec` for this probe and use `mockExecaCalls`; the in-file spawn fake at `src/app.test.ts:140-160` is untouched by this ticket.

## Acceptance criteria

- A resolved probe sets `batAvailable` true and prints no warning.
- A rejected probe sets it false and prints `` `bat` is not available; consider installing it to properly render markdown responses ``.
- The recorded call is `bat --version`.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/app.ts`
- `src/app.test.ts`, `src/config.test.ts`
