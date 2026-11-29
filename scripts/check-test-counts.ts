import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createSourceFile,
  forEachChild,
  isCallExpression,
  isIdentifier,
  ScriptTarget,
  type Node,
} from "typescript";

function findTestFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...findTestFiles(path));
      continue;
    }
    if (entry.name.endsWith(".test.ts")) files.push(path);
  }
  return files;
}

function countDeclaredTests(path: string) {
  const sourceFile = createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ScriptTarget.Latest,
    true,
  );

  let count = 0;
  const visit = (node: Node) => {
    const isTestCall =
      isCallExpression(node) &&
      isIdentifier(node.expression) &&
      node.expression.text === "it";
    if (isTestCall) count = count + 1;
    forEachChild(node, visit);
  };
  visit(sourceFile);
  return count;
}

const TEST_COUNT_PATTERN = /^# tests (\d+)$/m;
const TEST_FILE_TIMEOUT_MS = 300_000;

function countReportedTests(path: string) {
  const result = spawnSync(
    process.execPath,
    ["--test", "--test-reporter=tap", path],
    { encoding: "utf8", timeout: TEST_FILE_TIMEOUT_MS },
  );
  const match = TEST_COUNT_PATTERN.exec(result.stdout);
  if (match === null) return 0;
  const count = match[1];
  if (count === undefined) return 0;
  return Number(count);
}

const failures: string[] = [];
for (const path of findTestFiles("src").concat(findTestFiles("scripts"))) {
  const declared = countDeclaredTests(path);
  const reported = countReportedTests(path);
  const gap = declared - reported;
  if (gap > 0) {
    failures.push(
      `${path}: ${String(declared)} tests declared, ${String(reported)} reported, ${String(gap)} never ran`,
    );
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}

console.log("every declared test ran");
