import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import {
  collectIncludeGlobPaths,
  collectPathsInDirs,
  makeExcludeMatcher,
} from "./globs.ts";
import { fsDeps } from "./deps.ts";
import { setupTestContext, testFs } from "./test-helpers.ts";
import { getState } from "./state.ts";

describe("globs", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  describe("collectIncludeGlobPaths", () => {
    it("resolves a relative pattern against the project directory", async () => {
      testFs._globResults.set("/test-cwd/docs/**/*.md", [
        "/test-cwd/docs/a.md",
      ]);

      const result = await collectIncludeGlobPaths({
        kind: "skill",
        include: ["docs/**/*.md"],
      });

      assert.deepStrictEqual(result, ["/test-cwd/docs/a.md"]);
    });

    it("expands a leading tilde in a pattern", async () => {
      testFs._globResults.set("/fake-home/commands/**/*.md", [
        "/fake-home/commands/a.md",
      ]);

      const result = await collectIncludeGlobPaths({
        kind: "skill",
        include: ["~/commands/**/*.md"],
      });

      assert.deepStrictEqual(result, ["/fake-home/commands/a.md"]);
    });

    it("collects the matches of every pattern in order", async () => {
      testFs._globResults.set("/a/**/*.md", ["/a/one.md"]);
      testFs._globResults.set("/b/**/*.md", ["/b/two.md"]);

      const result = await collectIncludeGlobPaths({
        kind: "skill",
        include: ["/a/**/*.md", "/b/**/*.md"],
      });

      assert.deepStrictEqual(result, ["/a/one.md", "/b/two.md"]);
    });

    it("warns and continues when a glob fails", async () => {
      mock.method(fsDeps, "glob", () =>
        Promise.reject(new Error("glob failed")),
      );

      const result = await collectIncludeGlobPaths({
        kind: "skill",
        include: ["/a/**/*.md"],
      });

      assert.deepStrictEqual(result, []);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "Failed to list the skill files for the glob `/a/**/*.md`, ignoring. Error: glob failed",
      ]);
    });

    it("warns when a pattern matches no files", async () => {
      testFs._globResults.set("/nothing/**/*.md", []);

      const result = await collectIncludeGlobPaths({
        kind: "slash command",
        include: ["/nothing/**/*.md"],
      });

      assert.deepStrictEqual(result, []);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "The slash command glob `/nothing/**/*.md` matched no files",
      ]);
    });
  });

  describe("collectPathsInDirs", () => {
    it("globs every directory with the pattern in order", async () => {
      testFs._globResults.set("/test-cwd/one/**/SKILL.md", [
        "/test-cwd/one/a/SKILL.md",
      ]);
      testFs._globResults.set("/test-cwd/two/**/SKILL.md", [
        "/test-cwd/two/b/SKILL.md",
      ]);

      const result = await collectPathsInDirs({
        kind: "skill",
        dirs: ["one", "two"],
        pattern: "**/SKILL.md",
      });

      assert.deepStrictEqual(result, [
        "/test-cwd/one/a/SKILL.md",
        "/test-cwd/two/b/SKILL.md",
      ]);
    });

    it("warns and continues when listing a directory fails", async () => {
      mock.method(fsDeps, "glob", () =>
        Promise.reject(new Error("glob failed")),
      );

      const result = await collectPathsInDirs({
        kind: "skill",
        dirs: ["/test-cwd/one"],
        pattern: "**/SKILL.md",
      });

      assert.deepStrictEqual(result, []);
      assert.deepStrictEqual(getState().content.configWarningMessages, [
        "Failed to list the skill files in `/test-cwd/one`, ignoring. Error: glob failed",
      ]);
    });
  });

  describe("makeExcludeMatcher", () => {
    it("matches a path against an exclude pattern", () => {
      const isExcluded = makeExcludeMatcher(["**/.lasso/skills/skip/SKILL.md"]);

      assert.deepStrictEqual(
        [
          isExcluded("/test-cwd/.lasso/skills/skip/SKILL.md"),
          isExcluded("/test-cwd/.lasso/skills/keep/SKILL.md"),
        ],
        [true, false],
      );
    });

    it("expands a leading tilde in an exclude pattern", () => {
      const isExcluded = makeExcludeMatcher(["~/skills/skip/SKILL.md"]);

      assert.deepStrictEqual(
        [
          isExcluded("/fake-home/skills/skip/SKILL.md"),
          isExcluded("/x/skip/SKILL.md"),
        ],
        [true, false],
      );
    });

    it("excludes nothing when the pattern list is empty", () => {
      const isExcluded = makeExcludeMatcher([]);

      assert.deepStrictEqual(
        isExcluded("/test-cwd/.lasso/skills/keep/SKILL.md"),
        false,
      );
    });
  });
});
