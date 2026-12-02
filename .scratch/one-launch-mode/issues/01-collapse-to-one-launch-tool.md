# Collapse to one launch tool

Type: task
Status: ready-for-agent

## Goal

One launch tool replaces the three subagent tools, and every child starts in `listen` mode.

## Behavior

- `launch_subagent({ prompt, model, readOnly? })` returns `{"processId":"…","sessionId":"…"}` straight away — the shape `launchNonBlockingSubagent` already returns. One task per call, no batch array.
- `subagents.ts`: `launchNonBlockingSubagent` becomes `launchSubagent`; `buildSubagentCommand({ model, readOnly })` drops its `mode` parameter, always emits `--mode listen`, and never emits `--blocking`. `runSubagentTask`, `SubagentTaskResult`, and the `Supervisor` imports it needed are gone; `waitForProcess` stays exported from `supervisor.ts`, still covered by `supervisor.test.ts`.
- `tools.ts`: `launch_non_blocking_subagent` becomes `launch_subagent` with the same schema and print behavior; `launch_blocking_subagent`, `stop_non_blocking_subagent`, `launchBlockingSubagentToolSchema`, `createSubagentTaskSchema`, `launchBlockingSubagentTool` and the `blockingSubagentTools` group are deleted, and `harnessTools` no longer spreads it. Stops go through `stop_process`.
- The `launch_subagent` description says it starts one task in a headless session that then waits for mail, that it returns the process and session ids immediately, and that the child reports by mail rather than returning a result.
- `processIdToolSchema`'s description no longer names `launch_non_blocking_subagent`, and `prompts.ts`'s `mainAgentMailLis` names `launch_subagent`.
- Tests: the launch and stop describes in `tools.test.ts` are rewritten for the new names, the blocking-tool tests are deleted, and the expected tool lists and token strings in `turn.test.ts` and `commands.test.ts` match. The "sets explicit timeouts for each tool except launch_blocking_subagent" test drops the exception from its name.

## Acceptance criteria

- `launch_subagent` is the only launch tool, and no tool named `launch_blocking_subagent` or `stop_non_blocking_subagent` remains.
- A launched child's command line is `--mode listen` with no `--blocking`, asserted on `buildSubagentCommand`.
- The launch result carries both ids, asserted on the parsed JSON.
- Stopping a launched child goes through `stop_process` and is covered by a test.
