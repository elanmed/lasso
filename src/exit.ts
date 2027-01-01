import { getState } from "./state.ts";
import { print } from "./printing.ts";
import { stopLoadingState } from "./handoff.ts";
import { endSession } from "./sessions.ts";
import { getMessageFromError } from "./utils.ts";
import { closeEditorPane } from "./editorPane.ts";

export async function exit({
  code,
  isTyped,
}: {
  code: number;
  isTyped: boolean;
}): Promise<never> {
  stopLoadingState();

  const rl = getState().terminal.rl;
  if (rl !== null) rl.close();

  endSession({ isTyped, isExiting: true });

  const closeErrors = await getState().mcp.close();
  for (const { clientName, error } of closeErrors) {
    print.error(
      `Failed to close the \`${clientName}\` mcp server while exiting. Error: ${getMessageFromError(error, { forceSingleLine: true })}`,
    );
  }

  await closeEditorPane();

  return process.exit(code);
}
