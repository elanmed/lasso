import { matchesGlob, resolve } from "node:path";
import { fsDeps, processDeps } from "./deps.ts";
import { expandGlobPattern } from "./paths.ts";
import { actions } from "./state.ts";
import { getMessageFromError, tryCatchAsync } from "./utils.ts";

export async function collectIncludeGlobPaths({
  kind,
  include,
}: {
  kind: string;
  include: string[];
}) {
  const filePaths: string[] = [];

  for (const includePattern of include) {
    const globResult = await tryCatchAsync(
      fsDeps.glob(expandGlobPattern(includePattern)),
    );
    if (!globResult.ok) {
      actions.content.appendConfigWarningMessage(
        `Failed to list the ${kind} files for the glob \`${includePattern}\`, ignoring. Error: ${getMessageFromError(globResult.error, { forceSingleLine: true })}`,
      );
      continue;
    }
    if (globResult.value.length === 0) {
      actions.content.appendConfigWarningMessage(
        `The ${kind} glob \`${includePattern}\` matched no files`,
      );
      continue;
    }
    filePaths.push(...globResult.value);
  }

  return filePaths;
}

export async function collectPathsInDirs({
  kind,
  dirs,
  pattern,
}: {
  kind: string;
  dirs: string[];
  pattern: string;
}) {
  const filePaths: string[] = [];

  for (const dir of dirs) {
    const glob = resolve(processDeps.cwd(), dir, pattern);
    const globResult = await tryCatchAsync(fsDeps.glob(glob));
    if (!globResult.ok) {
      actions.content.appendConfigWarningMessage(
        `Failed to list the ${kind} files in \`${dir}\`, ignoring. Error: ${getMessageFromError(globResult.error, { forceSingleLine: true })}`,
      );
      continue;
    }
    filePaths.push(...globResult.value);
  }

  return filePaths;
}

export function makeExcludeMatcher(exclude: string[]) {
  const patterns = exclude.map(expandGlobPattern);
  return (filePath: string) =>
    patterns.some((pattern) => matchesGlob(filePath, pattern));
}
