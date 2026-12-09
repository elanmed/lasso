import { parseArgs } from "node:util";
import * as YAML from "yaml";
import { getMessageFromError, tryCatch } from "./utils.ts";
import { processDeps } from "./deps.ts";
import { assertAtBuildtime } from "./asserts.ts";
import { ConfigSchema, type Config } from "./schemas.ts";

export type CliMode = "interactive" | "listen" | "oneshot";

export interface CliOptions {
  mode: CliMode;
  readOnly: boolean;
  cliConfig: Partial<Config>;
}

const configFlagDefs = Object.fromEntries(
  Object.keys(ConfigSchema.shape).map((key) => [key, { type: "string" }]),
) as Record<keyof Config, { type: "string" }>;

const cliOptionDefs = {
  mode: { type: "string" },
  readOnly: { type: "boolean" },
  ...configFlagDefs,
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

function parseFlagToken(key: keyof Config, token: string): unknown {
  return ConfigSchema.shape[key].safeParse(token).success
    ? token
    : YAML.parse(token);
}

function parseConfigFlags(values: Record<string, unknown>): Partial<Config> {
  const flags: Record<string, unknown> = {};
  for (const key of Object.keys(ConfigSchema.shape)) {
    const token = values[key];
    if (typeof token !== "string") continue;
    flags[key] = parseFlagToken(key as keyof Config, token);
  }

  const result = ConfigSchema.safeParse(flags);
  if (!result.success) {
    const issue = result.error.issues[0];
    assertAtBuildtime(issue !== undefined);
    const key = issue.path[0];
    throw new Error(`Invalid value for \`--${String(key)}\`: ${issue.message}`);
  }

  return result.data;
}

function parseCliOptions(argv: string[]): CliOptions {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    options: cliOptionDefs,
    strict: true,
  });

  return {
    mode: parseMode(values.mode),
    readOnly: values.readOnly === true,
    cliConfig: parseConfigFlags(values),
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
