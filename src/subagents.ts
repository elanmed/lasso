import { processDeps } from "./deps.ts";
import { getLaunchSubagentPrompt } from "./prompts.ts";
import { getState } from "./state.ts";
import { runInBackground } from "./supervisor.ts";
import { shellQuote } from "./utils.ts";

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
    "--headless",
    "--wait-for-mail",
    "--model",
    shellQuote(model),
    ...(readOnly ? ["--read-only"] : []),
  ].join(" ");
}

export function launchSubagent({
  prompt,
  model,
  readOnly,
}: {
  prompt: string;
  model: string;
  readOnly: boolean;
}) {
  return runInBackground(buildSubagentCommand({ model, readOnly }), {
    stdin: getLaunchSubagentPrompt(prompt),
    env: { LASSO_PARENT_SESSION_ID: getState().session.sessionId },
  });
}
