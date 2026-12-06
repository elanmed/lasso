import { existsSync, readdirSync, rmSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { getStateDir } from "../src/paths.ts";

const stateDir = getStateDir();

if (!existsSync(stateDir)) {
  console.error(`No state directory at ${stateDir}`);
  process.exit(1);
}

for (const entry of readdirSync(stateDir).toSorted()) {
  const path = join(stateDir, entry);
  rmSync(path, { recursive: true, force: true });
  console.log(`Removed ${path}`);
}

rmdirSync(stateDir);
console.log(`Removed ${stateDir}`);
