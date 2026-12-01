import { processDeps } from "./deps.ts";
import { getSubagentPrompt } from "./prompts.ts";
import { getState } from "./state.ts";
import { runInBackground, stopProcess, waitForProcess } from "./supervisor.ts";
import {
  getMessageFromError,
  getShortId,
  shellQuote,
  stringify,
  tryCatch,
} from "./utils.ts";

export interface SubagentTask {
  prompt: string;
  model: string;
  readOnly: boolean;
}

export interface SubagentTaskResult {
  content: string;
  isError: boolean;
}

export function buildSubagentCommand({
  mode,
  model,
  readOnly,
}: {
  mode: "blocking" | "non-blocking";
  model: string;
  readOnly: boolean;
}) {
  const execPath = shellQuote(processDeps.execPath());
  const scriptPath = processDeps.scriptPath();
  const script = scriptPath.endsWith(".ts") ? [shellQuote(scriptPath)] : [];
  return [
    execPath,
    ...script,
    "--headless",
    ...(mode === "non-blocking" ? ["--wait-for-mail", "--silent"] : []),
    "--model",
    shellQuote(model),
    ...(readOnly ? ["--read-only"] : []),
    ...(mode === "blocking" ? ["--blocking"] : []),
  ].join(" ");
}

export function launchNonBlockingSubagent({
  prompt,
  model,
  readOnly,
}: SubagentTask) {
  const sessionId = getShortId();
  const processId = runInBackground(
    buildSubagentCommand({ mode: "non-blocking", model, readOnly }),
    {
      stdin: getSubagentPrompt({
        access: readOnly ? "read-only" : "read-write",
        mcpClients: getState().mcp.clients,
        parentSessionId: getState().session.sessionId,
        task: prompt,
      }),
      env: {
        LASSO_PARENT_SESSION_ID: getState().session.sessionId,
        LASSO_SESSION_ID: sessionId,
      },
    },
  );
  if (processId === null) return null;

  return stringify({ processId, sessionId }, { space: 0 });
}

export async function runSubagentTask(
  { prompt, model, readOnly }: SubagentTask,
  signal?: AbortSignal,
): Promise<SubagentTaskResult> {
  const startResult = tryCatch(() =>
    runInBackground(
      buildSubagentCommand({ mode: "blocking", model, readOnly }),
      {
        stdin: prompt,
        env: { LASSO_PARENT_SESSION_ID: getState().session.sessionId },
      },
    ),
  );
  if (!startResult.ok) {
    return { content: getMessageFromError(startResult.error), isError: true };
  }
  const id = startResult.value;
  if (id === null) {
    return { content: "Failed to start the subagent", isError: true };
  }

  const exited = waitForProcess(id);
  if (exited === null) {
    return { content: "Failed to start the subagent", isError: true };
  }

  const stop = () => {
    stopProcess(id);
  };

  if (signal?.aborted === true) {
    stop();
  } else {
    signal?.addEventListener("abort", stop, { once: true });
  }

  const { stdout, stderr, exitCode } = await exited;
  signal?.removeEventListener("abort", stop);

  if (exitCode === 0) return { content: stdout, isError: false };
  return { content: stderr.length > 0 ? stderr : stdout, isError: true };
}
