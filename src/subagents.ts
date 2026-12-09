import { processDeps, randomDeps } from "./deps.ts";
import { formatSubagentExitBody, reportProcessExit } from "./mail.ts";
import { getSubagentPrompt } from "./prompts.ts";
import { getState } from "./state.ts";
import { listSessionRecords } from "./storage.ts";
import { toSessionSummary, type SessionSummary } from "./sessions.ts";
import { listProcesses, runInBackground } from "./supervisor.ts";
import { shellQuote, stringify } from "./utils.ts";

export interface SubagentTask {
  prompt: string;
  model: string;
  readOnly: boolean;
}

export interface SubagentProcessSummary {
  pid: number;
  startedAt: number;
  isRunning: boolean;
  exitCode: number | null;
}

export interface SubagentSummary extends SessionSummary {
  process: SubagentProcessSummary | null;
}

export function listSubagents(): SubagentSummary[] | null {
  const records = listSessionRecords();
  if (records === null) return null;

  const now = Date.now();
  const currentSessionId = getState().session.sessionId;
  const processes = new Map(
    listProcesses().map((process) => [process.pid, process]),
  );

  return records
    .filter((record) => record.parentSessionId === currentSessionId)
    .map((record) => {
      const process = processes.get(record.pid);
      return {
        ...toSessionSummary(record, now, currentSessionId),
        process:
          process === undefined
            ? null
            : {
                pid: process.pid,
                startedAt: process.startedAt,
                isRunning: process.isRunning,
                exitCode: process.exitCode,
              },
      };
    });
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
  const sessionId = randomDeps.sessionId();
  const parentSessionId = getState().session.sessionId;
  const pid = runInBackground(buildSubagentCommand({ model, readOnly }), {
    kind: "subagent",
    ownerSessionId: parentSessionId,
    onExit: (ended) => {
      reportProcessExit({
        ownerSessionId: parentSessionId,
        body: formatSubagentExitBody(sessionId, ended),
      });
    },
    stdin: getSubagentPrompt({
      access: readOnly ? "read-only" : "read-write",
      mcpClients: getState().mcp.clients,
      parentSessionId,
      task: prompt,
    }),
    env: {
      LASSO_PARENT_SESSION_ID: parentSessionId,
      LASSO_SESSION_ID: sessionId,
      LASSO_TASK: prompt,
    },
  });
  if (pid === null) return null;

  return stringify({ pid, sessionId }, { space: 0 });
}
