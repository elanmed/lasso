import { parseArgs } from "node:util";
import { getMessageFromError, tryCatch } from "./utils.ts";
import { processDeps } from "./deps.ts";

export type CliMode = "interactive" | "listen" | "oneshot";

export interface CliOptions {
  blocking: boolean;
  mode: CliMode;
  model: string | null;
  readOnly: boolean;
}

const cliOptionDefs = {
  blocking: { type: "boolean" },
  mode: { type: "string" },
  model: { type: "string" },
  "read-only": { type: "boolean" },
} as const;

function parseMode(value: string | undefined): CliMode {
  if (value === undefined) return "interactive";
  if (value === "interactive" || value === "listen" || value === "oneshot") {
    return value;
  }

  throw new Error(
    `Unknown mode '${value}': expected interactive, listen or oneshot`,
  );
}

function parseCliOptions(argv: string[]): CliOptions {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    options: cliOptionDefs,
    strict: true,
  });

  return {
    blocking: values.blocking === true,
    mode: parseMode(values.mode),
    model: values.model ?? null,
    readOnly: values["read-only"] === true,
  };
}

export function parseCliArgs(argv: string[]): CliOptions | null {
  const parsed = tryCatch(() => parseCliOptions(argv));
  if (!parsed.ok) return null;
  return parsed.value;
}

export function getCliOptionsOrExit(argv: string[]): CliOptions {
  const parsed = tryCatch(() => parseCliOptions(argv));
  if (!parsed.ok) {
    processDeps.stderr.write(`${getMessageFromError(parsed.error)}\n`);
    process.exit(1);
  }
  return parsed.value;
}
