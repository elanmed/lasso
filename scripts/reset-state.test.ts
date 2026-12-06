import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("./reset-state.ts", import.meta.url));

function makeTmpDir(prefix: string) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function runReset({
  stateHome,
  configHome,
  cwd,
}: {
  stateHome: string;
  configHome: string;
  cwd: string;
}) {
  return spawnSync(process.execPath, [scriptPath], {
    encoding: "utf8",
    cwd,
    env: {
      ...process.env,
      XDG_STATE_HOME: stateHome,
      XDG_CONFIG_HOME: configHome,
    },
  });
}

describe("reset-state", () => {
  it("removes every file in the state directory and lists what it removed", () => {
    const stateHome = makeTmpDir("lasso-reset-state-");
    const configHome = makeTmpDir("lasso-reset-config-");
    const projectDir = makeTmpDir("lasso-reset-project-");
    const stateDir = join(stateHome, "lasso");
    mkdirSync(join(stateDir, "webpages"), { recursive: true });
    mkdirSync(join(stateDir, "debug"), { recursive: true });
    mkdirSync(join(configHome, "lasso"), { recursive: true });
    mkdirSync(join(projectDir, ".lasso"), { recursive: true });
    writeFileSync(join(stateDir, "lasso.db"), "db");
    writeFileSync(join(stateDir, "lasso.db-wal"), "wal");
    writeFileSync(join(stateDir, "webpages", "page.html"), "page");
    writeFileSync(join(stateDir, "debug", "debug.log"), "log");
    writeFileSync(join(configHome, "lasso", "settings.yaml"), "model: x");
    writeFileSync(join(projectDir, ".lasso", "settings.yaml"), "model: y");

    const result = runReset({ stateHome, configHome, cwd: projectDir });

    assert.deepStrictEqual(
      result.stdout,
      [
        `Removed ${join(stateDir, "debug")}`,
        `Removed ${join(stateDir, "lasso.db")}`,
        `Removed ${join(stateDir, "lasso.db-wal")}`,
        `Removed ${join(stateDir, "webpages")}`,
        `Removed ${stateDir}`,
        "",
      ].join("\n"),
    );
    assert.strictEqual(result.status, 0);
    assert.strictEqual(existsSync(stateDir), false);
    assert.strictEqual(
      existsSync(join(configHome, "lasso", "settings.yaml")),
      true,
    );
    assert.strictEqual(
      existsSync(join(projectDir, ".lasso", "settings.yaml")),
      true,
    );

    rmSync(stateHome, { recursive: true, force: true });
    rmSync(configHome, { recursive: true, force: true });
    rmSync(projectDir, { recursive: true, force: true });
  });

  it("exits non-zero and says so when there is no state directory", () => {
    const stateHome = makeTmpDir("lasso-reset-state-");
    const configHome = makeTmpDir("lasso-reset-config-");
    const projectDir = makeTmpDir("lasso-reset-project-");

    const result = runReset({ stateHome, configHome, cwd: projectDir });

    assert.strictEqual(result.status, 1);
    assert.deepStrictEqual(
      result.stderr,
      [`No state directory at ${join(stateHome, "lasso")}`, ""].join("\n"),
    );

    rmSync(stateHome, { recursive: true, force: true });
    rmSync(configHome, { recursive: true, force: true });
    rmSync(projectDir, { recursive: true, force: true });
  });
});
