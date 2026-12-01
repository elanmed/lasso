import { parseArgs } from "node:util";
import { getMessageFromError, tryCatch } from "./utils.ts";
import { processDeps } from "./deps.ts";

export interface CliOptions {
  blocking: boolean;
  headless: boolean;
  model: string | null;
  readOnly: boolean;
  waitForMail: boolean;
}

const cliOptionDefs = {
  blocking: { type: "boolean" },
  headless: { type: "boolean" },
  model: { type: "string" },
  "read-only": { type: "boolean" },
  "wait-for-mail": { type: "boolean" },
} as const;

function parseCliOptions(argv: string[]): CliOptions {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    options: cliOptionDefs,
    strict: true,
  });

  const waitForMail = values["wait-for-mail"] === true;

  return {
    blocking: values.blocking === true,
    headless: values.headless === true || waitForMail,
    model: values.model ?? null,
    readOnly: values["read-only"] === true,
    waitForMail,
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
