# Tell the agent not to poll

Type: task
Status: ready-for-agent
Blocked by: 01

## Goal

The prompt states the new contract: both launch paths mail on their own, so neither is polled and neither is waited on inside a **Turn**.

## Behavior

- `mainAgentMailLis` in `src/prompts.ts` loses the pair the working tree deletes and gains three bullets, on top of the uncommitted edit already on disk:
  - Use the `run_in_background` tool for a command, or the `launch_subagent` tool for a task, then end your turn. Both send Mail automatically: the process sends Mail when it ends on its own, and the subagent sends Mail after each step that changes files and when it finishes or fails.
  - Never poll for that Mail. When you receive Mail that a non-blocking process finishes, use `read_process_output` tool to view its output. Do NOT use the `read_process_output` tool in a loop - wait for the Mail that it's finished. When a subagent finishes, it will automatically include its final message in the Mail.
  - A process you stop with the `stop_process` tool sends no Mail. You can read its output with the `read_process_output` tool after the process exits.
- Prompt char-length and token fixtures move with the longer list, in the same pass.

## Acceptance criteria

- The prompt contains the three bullets verbatim, each ending in a period, each Tool named as ``the `x` tool``.
- The deleted pair does not reappear: no bullet tells the **Agent** to read a `run_in_background` result itself, and none describes `run_in_background` as sending no Mail.
- `src/prompts.test.ts` and the token fixtures match the new lengths; `./agent-pnpm-run.sh ci` passes.

## Files

- `src/prompts.ts`
- `src/prompts.test.ts`
