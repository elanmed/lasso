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

Done in one pass over the ten files, cut and pasted rather than rewritten: `test-helpers.ts` went from 116 to 68 `export` lines, every moved helper is a non-exported top-level declaration in the file that calls it, in the order it had in the shared module, and no behaviour, name or assertion changed. `./agent-pnpm-run.sh ci` passes with 1469 tests.

Three helpers the list names did not move, because the reference count over `src/*.test.ts` is not the whole count:

- `resetTestState` is called by the shared `setupTestContext`, so moving it would make the fixture every file uses import from `commands.test.ts`.
- `makeFakeRlWithWrites` is called by the shared `setupKeypressTests`, which both `commands.test.ts` and `app.test.ts` use, for the same reason.
- `CR` is an ANSI escape constant rather than a helper, and `AGENTS.md` keeps those in the shared module so tests can interpolate them.

One helper not on the list moved anyway: `makeTerminalRl`, which `setupMailWait` calls and nothing else does. A second pass took the last two single-consumer exports — `first` into `config.test.ts` and `setMcps` into `mcp.test.ts` — and dropped the empty `import {} from "./commands.ts";` the `initSigInt` and `mutedStdout` moves left behind.

Moves that pulled an import across with them: `ANSI_ESCAPE_PATTERN` went to `commands.test.ts` with `stripAnsi`, while `turn.test.ts` gained `ToolCall`, `ToolSet` and `listProcesses`, `headless.test.ts` `CliOptions`, `compaction.test.ts` `SchemasModelMessage`, `sessions.test.ts` `ModelMessage`, `TranscriptEntry` and `replaceSessionHistory`, `storage.test.ts` `DatabaseSync`, and `supervisor.test.ts` `EndedProcess`. `app.test.ts` picked up `readline`, `EventEmitter`, `PassThrough`, `ChildProcess`, `childProcessDeps` and `mutedStdout`, `commands.test.ts` `baseBatFlags`, `markdownBatFlags`, `shellQuote`, `PagerAnchor` and `SessionHistory`, and `printing.test.ts` `stdin`.

`test-helpers.ts` lost the imports those helpers had needed, including `baseBatFlags`, `markdownBatFlags`, `shellQuote`, `PassThrough`, `runTurn`, `splitMessagesToCompact`, `mutedStdout`, `initSigInt` and `Mcp`. Prettier dropped a trailing parameter comma from four moved signatures; no body differs from its old text.
