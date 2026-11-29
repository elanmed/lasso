import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "node:test";
import {
  createSourceFile,
  forEachChild,
  isCallExpression,
  isIdentifier,
  ScriptTarget,
  type Node,
} from "typescript";

const BASELINE_PATH = join(import.meta.dirname, "test-count-baseline.json");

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

interface TestEvent {
  type: string;
  data: { details: { type: string } };
}

async function countReportedTests(path: string) {
  const events = run({ files: [path] }) as AsyncIterable<TestEvent>;

  let count = 0;
  for await (const event of events) {
    const finishedTest =
      event.type === "test:pass" || event.type === "test:fail"
        ? event.data.details.type === "test"
        : false;
    if (finishedTest) count = count + 1;
  }
  return count;
}

const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as Record<
  string,
  number
>;

const failures: string[] = [];
for (const path of findTestFiles("src").concat(findTestFiles("scripts"))) {
  const declared = countDeclaredTests(path);
  const reported = await countReportedTests(path);
  const gap = declared - reported;
  const allowed = baseline[path] ?? 0;
  if (gap > allowed) {
    failures.push(
      `${path}: ${String(declared)} tests declared, ${String(reported)} reported, ${String(gap)} never ran (baseline allows ${String(allowed)})`,
    );
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}

console.log("every declared test ran");
