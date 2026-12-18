import { fileURLToPath } from "node:url";
import { print, printNewline, executeBat, printMailTurn } from "./printing.ts";
import {
  printMissingConfigErrors,
  printMissingConfigWarnings,
} from "./config.ts";
import { printLargeContextOverheadWarning } from "./tokens.ts";
import { initStdin, initStdout, padScreenToBottom } from "./commands.ts";
import { actions } from "./state.ts";
import { startSession } from "./sessions.ts";
import { getMessageFromError } from "./utils.ts";
import {
  fencePrint,
  initState,
  resolveNextInput,
  initReadline,
  pollUntilNonBlockingProcessClosed,
} from "./app.ts";
import { runTurn } from "./turn.ts";
import { getCliOptionsOrExit } from "./cli.ts";
import { processDeps } from "./deps.ts";
import { runHeadlessAndExit } from "./headless.ts";
import { exit } from "./exit.ts";
import { armDing, cancelDing } from "./ding.ts";

async function runInteractive() {
  actions.terminal.setIsInitializing(true);
  padScreenToBottom();
  initStdin();
  initStdout();
  await initState({ argv: processDeps.argv(), onEditorReady: initReadline });
  printMissingConfigErrors();
  printMissingConfigWarnings();
  printLargeContextOverheadWarning();
  actions.terminal.setIsInitializing(false);

  startSession();

  let isFirstInput = true;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  while (true) {
    await pollUntilNonBlockingProcessClosed();
    const nextInput = await resolveNextInput({ isFirstInput });
    isFirstInput = false;

    if (nextInput.type === "none") continue;

    const missingConfig = printMissingConfigErrors();
    if (missingConfig) continue;

    if (nextInput.type === "input" && nextInput.value === "") {
      print.warning("Empty input");
      continue;
    }

    cancelDing();
    const text = await runTurn(
      nextInput.type === "input" ? nextInput.value : null,
    );
    armDing();
    if (text === null) continue;

    if (nextInput.type === "wake") {
      printMailTurn(text);
      printNewline();
      continue;
    }

    printNewline();
    fencePrint("Output", {
      showSessionInfo: true,
    });
    executeBat(text);
    printNewline();
  }
}

async function main() {
  const options = getCliOptionsOrExit(processDeps.argv());
  if (options.mode !== "interactive") {
    await runHeadlessAndExit(options);
  }
  await runInteractive();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(async (error: unknown) => {
    print.error(getMessageFromError(error));
    await exit({ code: 1, isTyped: false });
  });
}
