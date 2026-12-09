# 01: Move each single-consumer helper into its test file

**What to build:** Every helper in `test-helpers.ts` that exactly one test file references becomes a local declaration in that file. The reference count is over `src/*.test.ts` and `scripts/*.ts`; clusters move as one; the suite must stay green after each file's move, and each file is its own commit.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] `src/commands.test.ts` — `addSavedSession`, `addSavedSessionInfo`, `batPagerCmd`, `getContextOverheadWarning`, `makeFakeRlWithWrites`, `mockClipboardPaste`, `mockClipboardPasteFailure`, `mockPager`, `mockPagerSpawn`, `mockRecording`, `mockReloadDiffs`, `mockReloadSnapshots`, `mockTranscription`, `resetTestState`, `setupSuspendTests`, `stripAnsi`
- [ ] `src/app.test.ts` — `addSavedSessionRows`, `flushPromises`, `getTestRl`, `makeSlashCommand`, `mockAbortableQuestion`, `mockGitLsFilesRejection`, `mockReadlineQuestionResults`, `mockUserInputSpawn`, `pollNow`, `setupMailWait`, `setupSigIntPrompt`, `withDeadline`
- [ ] `src/turn.test.ts` — `expectChildSurvivesAbortedTurn`, `getCapturedTool`, `getCapturedToolNames`, `getToolExecutionStartCallback`, `mockGenerateTextCapturingPrepareSteps`
- [ ] `src/headless.test.ts` — `expectSigtermExit`, `makeCliOptions`, `mockHeadlessTask`, `setupReportingChildRun`
- [ ] `src/compaction.test.ts` — `assertChunkLayout`, `getCapturedMessageContent`, `makeToolCallMessages`
- [ ] `src/tools.test.ts` — `makeFakeFetch`, `mockExecRecordingOptions`, `parseJson`
- [ ] `src/printing.test.ts` — `mockStdinFlow`
- [ ] `src/sessions.test.ts` — `addStoredSession`
- [ ] `src/storage.test.ts` — `countTableRows`
- [ ] `src/supervisor.test.ts` — `collectProcessExits`
- [ ] After the last move, `test-helpers.ts` exports nothing that exactly one test file references, and `./agent-pnpm-run.sh ci` passes

## Comments

Filed after the `cli-config-args` work, where two helpers written during that feature (`assertHelpExit`, `assertConfigPage`) were moved back into `cli.test.ts` and `commands.test.ts` for this reason. `AGENTS.md` gained the rule in the same change: helpers shared by more than one test file go in `test-helpers.ts`, a helper one file uses stays in that file.
