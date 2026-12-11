import { actions, getState } from "./state.ts";
import { processDeps } from "./deps.ts";
import { print } from "./printing.ts";
import type { CliOptions } from "./cli.ts";
import { initState } from "./app.ts";
import { runTurn } from "./turn.ts";
import { waitForMailBatch } from "./inbox.ts";
import { getParentSessionId, startSession } from "./sessions.ts";
import { exit } from "./exit.ts";
import { SUBAGENT_IDLE_EXIT_CODE } from "./supervisor.ts";

const SIGTERM_EXIT_CODE = 143;
const SUBAGENT_IDLE_TIMEOUT_MS = 600_000;

export function applyCliOptions(options: CliOptions) {
  actions.terminal.setIsHeadless(true);
  actions.terminal.setIsReadOnly(options.readOnly);
  actions.terminal.setIsSilent(options.mode === "listen");
}

export function readStdin() {
  return processDeps.stdin.readAll();
}

function exitOnSigterm() {
  process.once("SIGTERM", () => {
    process.exit(SIGTERM_EXIT_CODE);
  });
}

export async function runMailLoop(): Promise<never> {
  const sessionId = getState().session.sessionId;

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  while (true) {
    const isSubagent = getParentSessionId() !== null;
    const idleTimeoutMs = isSubagent ? SUBAGENT_IDLE_TIMEOUT_MS : null;
    const outcome = await waitForMailBatch({ sessionId, idleTimeoutMs });
    if (outcome === null) return await exit({ code: 1, isTyped: false });
    if (outcome === "idleTimeout") {
      return await exit({ code: SUBAGENT_IDLE_EXIT_CODE, isTyped: false });
    }

    const answer = await runTurn(null);
    if (answer === null) continue;

    print.headless(answer);
  }
}

export async function runHeadlessAndExit(options: CliOptions): Promise<never> {
  actions.terminal.setIsHeadless(true);
  await initState({ argv: processDeps.argv() });
  applyCliOptions(options);
  startSession();
  if (options.mode === "listen") exitOnSigterm();

  const task = await readStdin();
  const answer = await runTurn(task);
  if (answer !== null) print.headless(answer);
  if (options.mode === "listen") return await runMailLoop();

  return await exit({ code: answer === null ? 1 : 0, isTyped: false });
}
