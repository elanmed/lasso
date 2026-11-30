import { actions, getState } from "./state.ts";
import { processDeps } from "./deps.ts";
import { print } from "./printing.ts";
import type { CliOptions } from "./cli.ts";
import { initState } from "./app.ts";
import { runTurn } from "./turn.ts";
import {
  confirmInboxDelivery,
  stageMail,
  initInbox,
  waitForMailBatch,
} from "./inbox.ts";

const SIGTERM_EXIT_CODE = 143;

export function applyCliOptions(options: CliOptions) {
  actions.terminal.setIsHeadless(true);
  actions.terminal.setIsReadOnly(options.readOnly);
  if (options.model !== null) actions.config.setModel(options.model);
}

export function readStdin() {
  return processDeps.stdin.readAll();
}

function exitOnSigterm() {
  process.once("SIGTERM", () => {
    process.exit(SIGTERM_EXIT_CODE);
  });
}

async function exitProcess(code: number): Promise<never> {
  await getState().mcp.close();
  process.exit(code);
}

export async function runMailLoop(): Promise<never> {
  const sessionId = getState().session.sessionId;

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  while (true) {
    const mail = await waitForMailBatch(sessionId);
    if (mail === null) return await exitProcess(1);

    const answer = await runTurn(stageMail(mail));
    if (!confirmInboxDelivery(sessionId)) return await exitProcess(1);
    if (answer === null) continue;

    print.headless(answer);
  }
}

export async function runHeadlessAndExit(options: CliOptions): Promise<never> {
  actions.terminal.setIsHeadless(true);
  await initState();
  applyCliOptions(options);
  initInbox();
  if (options.waitForMail) exitOnSigterm();

  const task = await readStdin();
  const answer = await runTurn(task);
  if (answer !== null) print.headless(answer);
  if (options.waitForMail) return await runMailLoop();

  return await exitProcess(answer === null ? 1 : 0);
}
