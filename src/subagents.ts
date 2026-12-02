import { processDeps } from "./deps.ts";
import { getSubagentPrompt } from "./prompts.ts";
import { getState } from "./state.ts";
import { runInBackground } from "./supervisor.ts";
import { getShortId, shellQuote, stringify } from "./utils.ts";

export interface SubagentTask {
  prompt: string;
  model: string;
  readOnly: boolean;
}

export function buildSubagentCommand({
  model,
  readOnly,
}: {
  model: string;
  readOnly: boolean;
}) {
  const execPath = shellQuote(processDeps.execPath());
  const scriptPath = processDeps.scriptPath();
  const script = scriptPath.endsWith(".ts") ? [shellQuote(scriptPath)] : [];
  return [
    execPath,
    ...script,
    "--mode",
    "listen",
    "--model",
    shellQuote(model),
    ...(readOnly ? ["--read-only"] : []),
  ].join(" ");
}

export function launchSubagent({ prompt, model, readOnly }: SubagentTask) {
  const sessionId = getShortId();
  const processId = runInBackground(buildSubagentCommand({ model, readOnly }), {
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
  });
  if (processId === null) return null;

  return stringify({ processId, sessionId }, { space: 0 });
}
