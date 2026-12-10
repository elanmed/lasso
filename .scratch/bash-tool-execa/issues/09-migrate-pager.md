# Migrate the pager

Type: task
Status: ready-for-agent
Blocked by: 01, 08

## Goal

The pager keeps the terminal and keeps ignoring its exit code, and a pager that cannot be spawned still prints one error line.

## Behavior

- `src/commands.ts:582-590`: `spawn(pagerCommand, { shell: true, stdio: "inherit" })` plus `tryCatchAsync(once(process, "exit"))` becomes `const pagerResult = await execa(pagerCommand, { shell: true, stdio: "inherit", reject: false })`.
- The failure branch keeps its distinction now that nothing rejects: `if (pagerResult.failed && pagerResult.exitCode === undefined) print.error(\`Error while spawning the pager: ${pagerResult.message}\`)`. The message is execa's (`Command failed with ENOENT: bat … spawn bat ENOENT`) rather than the bare `spawn bat ENOENT` the `error` event produced; the printed prefix stays.
- A pager the reader quits with `q` exits non-zero and prints nothing, as today.
- The temp-file unlink after the pager runs is untouched.

## Acceptance criteria

- A pager exiting `1` prints nothing.
- A pager that cannot be spawned prints `Error while spawning the pager: ` with execa's ENOENT message after it.
- The recorded options are `{ shell: true, stdio: "inherit", reject: false }`.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/commands.ts`
- `src/commands.test.ts`
