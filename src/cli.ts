import { parseArgs } from "node:util";
import * as YAML from "yaml";
import { getMessageFromError, tryCatch } from "./utils.ts";
import { processDeps } from "./deps.ts";
import { assertAtBuildtime } from "./asserts.ts";
import { ConfigSchema, type Config, type ConfigKey } from "./schemas.ts";

export type CliMode = "interactive" | "listen" | "oneshot";

export interface CliOptions {
  mode: CliMode;
  readOnly: boolean;
  cliConfig: Partial<Config>;
}

const configFlagDefs = Object.fromEntries(
  Object.keys(ConfigSchema.shape).map((key) => [key, { type: "string" }]),
) as Record<ConfigKey, { type: "string" }>;

const handWrittenFlagDefs = {
  mode: { type: "string" },
  readOnly: { type: "boolean" },
} as const;

const cliOptionDefs = {
  ...handWrittenFlagDefs,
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

function parseFlagToken(key: ConfigKey, token: string): unknown {
  return ConfigSchema.shape[key].safeParse(token).success
    ? token
    : YAML.parse(token);
}

export function getFlagValueStr(value: unknown): string {
  return typeof value === "string" ? value : YAML.stringify(value).trimEnd();
}

function parseConfigFlags(values: Record<string, unknown>): Partial<Config> {
  const flags: Record<string, unknown> = {};
  for (const key of Object.keys(ConfigSchema.shape)) {
    const token = values[key];
    if (typeof token !== "string") continue;
    flags[key] = parseFlagToken(key as ConfigKey, token);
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

function getHelpStr(): string {
  const names = [
    ...Object.keys(configFlagDefs).map((key) => `--${key}`),
    ...Object.keys(handWrittenFlagDefs).map((key) => `--${key}`),
    "--help",
  ];
  return `Flags:
${names.map((name) => `  ${name}\n`).join("")}`;
}

function hasHelpFlag(argv: string[]): boolean {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { ...cliOptionDefs, help: { type: "boolean" } },
    strict: false,
  });
  return values.help === true;
}

export function getCliOptionsOrExit(argv: string[]): CliOptions {
  if (hasHelpFlag(argv)) {
    processDeps.stdout.write(getHelpStr());
    process.exit(0);
  }

  const parsed = tryCatch(() => parseCliOptions(argv));
  if (!parsed.ok) {
    processDeps.stderr.write(`${getMessageFromError(parsed.error)}\n`);
    process.exit(1);
  }
  return parsed.value;
}
