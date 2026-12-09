# 01: Move each single-consumer helper into its test file

**What to build:** Every helper in `test-helpers.ts` that exactly one test file references becomes a local declaration in that file. The reference count is over `src/*.test.ts` and `scripts/*.ts`; clusters move as one; the suite must stay green after each file's move, and each file is its own commit.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] `src/commands.test.ts` — `addSavedSession`, `addSavedSessionInfo`, `batPagerCmd`, `getContextOverheadWarning`, `makeFakeRlWithWrites`, `mockClipboardPaste`, `mockClipboardPasteFailure`, `mockPager`, `mockPagerSpawn`, `mockRecording`, `mockReloadDiffs`, `mockReloadSnapshots`, `mockTranscription`, `resetTestState`, `setupSuspendTests`, `stripAnsi`
- [x] `src/app.test.ts` — `addSavedSessionRows`, `flushPromises`, `getTestRl`, `makeSlashCommand`, `mockAbortableQuestion`, `mockGitLsFilesRejection`, `mockReadlineQuestionResults`, `mockUserInputSpawn`, `pollNow`, `setupMailWait`, `setupSigIntPrompt`, `withDeadline`
- [x] `src/turn.test.ts` — `expectChildSurvivesAbortedTurn`, `getCapturedTool`, `getCapturedToolNames`, `getToolExecutionStartCallback`, `mockGenerateTextCapturingPrepareSteps`
- [x] `src/headless.test.ts` — `expectSigtermExit`, `makeCliOptions`, `mockHeadlessTask`, `setupReportingChildRun`
- [x] `src/compaction.test.ts` — `assertChunkLayout`, `getCapturedMessageContent`, `makeToolCallMessages`
- [x] `src/tools.test.ts` — `makeFakeFetch`, `mockExecRecordingOptions`, `parseJson`
- [x] `src/printing.test.ts` — `mockStdinFlow`
- [x] `src/sessions.test.ts` — `addStoredSession`
- [x] `src/storage.test.ts` — `countTableRows`
- [x] `src/supervisor.test.ts` — `collectProcessExits`
- [x] After the last move, `test-helpers.ts` exports nothing that exactly one test file references, and `./agent-pnpm-run.sh ci` passes

## Comments

Filed after the `cli-config-args` work, where two helpers written during that feature (`assertHelpExit`, `assertConfigPage`) were moved back into `cli.test.ts` and `commands.test.ts` for this reason. `AGENTS.md` gained the rule in the same change: helpers shared by more than one test file go in `test-helpers.ts`, a helper one file uses stays in that file.

## Comments

Done in one pass over the ten files, cut and pasted rather than rewritten: `test-helpers.ts` went from 114 exports to 69, every moved helper is a non-exported `function` above its first use in the file that calls it, and no behaviour, name or assertion changed. `./agent-pnpm-run.sh ci` passes with 1469 tests after every file, not only at the end.

Three helpers the list names did not move, because the reference count over `src/*.test.ts` is not the whole count:

- `resetTestState` is called by the shared `setupTestContext`, so moving it would make the fixture every file uses import from `commands.test.ts`.
- `makeFakeRlWithWrites` is called by the shared `setupKeypressTests`, which both `commands.test.ts` and `app.test.ts` use, for the same reason.
- `CR` is an ANSI escape constant rather than a helper, and `AGENTS.md` keeps those in the shared module so tests can interpolate them.

Two helpers not on the list moved anyway, because they cost more to keep than to move:

- `getCapturedTool` was referenced only by `turn.test.ts` once its callers moved, and the private `executeTurnTool` that wraps it went along.
- `makeTerminalRl` and `getTestRl` followed `setupMailWait` and `mockAbortableQuestion`, and `addSavedSessionInfo` followed `addSavedSession`, each being useless alone.

Moves that pulled an import across with them: `ANSI_ESCAPE_PATTERN` went to `commands.test.ts` with `stripAnsi`, while `turn.test.ts` gained `ToolCall` and `listProcesses`, `headless.test.ts` gained `CliOptions`, `compaction.test.ts` `SchemasModelMessage`, `sessions.test.ts` `ModelMessage`, `TranscriptEntry` and `replaceSessionHistory`, `storage.test.ts` `DatabaseSync`, and `supervisor.test.ts` `EndedProcess`. `test-helpers.ts` lost the imports those helpers had needed, including `baseBatFlags`, `markdownBatFlags`, `shellQuote`, `PassThrough`, `runTurn`, `splitMessagesToCompact`, `mutedStdout` and `initSigInt`.
