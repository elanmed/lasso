# Migrate the editor

Type: task
Status: ready-for-agent
Blocked by: 01, 08

## Goal

The external editor spawns through `execa` with the terminal inherited, so an editor that cannot start is the only failure it reports.

## Behavior

- `src/commands.ts:684-696`: `spawn(editCommand, { shell: true, stdio: "inherit" })` plus `tryCatchAsync(once(process, "exit"))` becomes `const editorResult = await execa(editCommand, { shell: true, stdio: "inherit", reject: false })`.
- The failure branch keeps its shape: `if (editorResult.failed && editorResult.exitCode === undefined)` prints `Error while spawning the editor: <execa message>`, unlinks the temp file and returns `null`, exactly where the `once` rejection did.
- An editor that exits non-zero — including one the reader abandons — leaves the stat-before/stat-after and read-back path unchanged, so an edited file is still picked up.

## Acceptance criteria

- An editor exiting `1` still reads the temp file back.
- A missing editor prints `Error while spawning the editor: ` with execa's ENOENT message, removes the temp file and returns `null`.
- The recorded options are `{ shell: true, stdio: "inherit", reject: false }`.
- `./agent-pnpm-run.sh ci` passes.

## Files

- `src/commands.ts`
- `src/commands.test.ts`
