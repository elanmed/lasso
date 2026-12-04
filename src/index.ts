import { fileURLToPath } from "node:url";
import {
  print,
  printNewline,
  printSessionStartDate,
  stopLoadingState,
  executeBat,
  printMailTurn,
} from "./printing.ts";
import {
  printMissingConfigErrors,
  printMissingConfigWarnings,
} from "./config.ts";
import { printLargeContextOverheadWarning } from "./tokens.ts";
import { initStdin, initStdout } from "./commands.ts";
import { actions, getState } from "./state.ts";
import { initInbox } from "./inbox.ts";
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
import { runHeadlessAndExit } from "./headless.ts";
import { stopAllProcesses } from "./supervisor.ts";

async function runInteractive() {
  actions.terminal.setIsInitializing(true);
  initStdin();
  initStdout();
  await initState({ onEditorReady: initReadline });
  printMissingConfigErrors();
  printMissingConfigWarnings();
  printLargeContextOverheadWarning();
  actions.terminal.setIsInitializing(false);

  initInbox();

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

    const text = await runTurn(
      nextInput.type === "input" ? nextInput.value : null,
    );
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
  process.on("exit", stopAllProcesses);
  const options = getCliOptionsOrExit(process.argv.slice(2));
  if (options.mode !== "interactive") {
    await runHeadlessAndExit(options);
  }
  await runInteractive();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(async (error: unknown) => {
    print.error(getMessageFromError(error));
    stopLoadingState();
    printSessionStartDate();
    const closeErrors = await getState().mcp.close();
    for (const { clientName, error } of closeErrors) {
      print.error(
        `Failed to close the \`${clientName}\` mcp server while exiting. Error: ${getMessageFromError(error, { forceSingleLine: true })}`,
      );
    }
    process.exit(1);
  });
}
