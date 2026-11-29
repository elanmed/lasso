import { actions, getState } from "./state.ts";
import { processDeps } from "./deps.ts";
import type { CliOptions } from "./cli.ts";
import { initState, resolveApiCall } from "./app.ts";
import { initInbox } from "./inbox.ts";

export function applyCliOptions(options: CliOptions) {
  actions.terminal.setIsHeadless(true);
  actions.terminal.setIsReadOnly(options.readOnly);
  if (options.model !== null) actions.config.setModel(options.model);
}

export function readStdin() {
  return processDeps.stdin.readAll();
}

export function writeAnswer(answer: string) {
  if (answer === "") return;
  processDeps.stdout.write(answer);
}

export async function runHeadless(options: CliOptions) {
  actions.terminal.setIsHeadless(true);
  await initState();
  applyCliOptions(options);
  initInbox();

  const task = await readStdin();
  const answer = await resolveApiCall(task);
  if (answer === null) return false;

  writeAnswer(answer);
  actions.terminal.setIsHeadless(false);
  return true;
}

export async function runHeadlessAndExit(options: CliOptions): Promise<never> {
  const answered = await runHeadless(options);
  await getState().mcp.close();
  process.exit(answered ? 0 : 1);
}
