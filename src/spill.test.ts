import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { fsDeps } from "./deps.ts";
import {
  approxTokensToCharLen,
  boundAndSpillText,
  boundText,
  boundToolResult,
  deleteExpiredSpillFiles,
  spillText,
} from "./spill.ts";
import {
  RED,
  RESET,
  mockStdoutWrites,
  setupTestContext,
  testFs,
} from "./test-helpers.ts";

describe("spill", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("converts approximate token counts to character lengths", () => {
    assert.deepStrictEqual(
      [
        approxTokensToCharLen(0),
        approxTokensToCharLen(1),
        approxTokensToCharLen(250),
      ],
      [0, 3, 750],
    );
  });

  describe("spillText", () => {
    it("creates the spill directory and writes the text", async () => {
      const result = await spillText({
        slug: "example-com-large",
        extension: "md",
        text: "# Article",
      });

      const filePath =
        "/fake-home/.local/state/lasso/webpages/example-com-large-0.md";
      assert.deepStrictEqual(result, { ok: true, value: filePath });
      assert.strictEqual(
        testFs._dirs.has("/fake-home/.local/state/lasso/webpages"),
        true,
      );
      assert.strictEqual(testFs._files.get(filePath), "# Article");
    });

    it("replaces unsafe characters in the slug", async () => {
      const result = await spillText({
        slug: "tool/with space",
        extension: "txt",
        text: "hello",
      });

      assert.deepStrictEqual(result, {
        ok: true,
        value: "/fake-home/.local/state/lasso/webpages/tool-with-space-0.txt",
      });
    });

    it("keeps a traversing slug inside the spill directory", async () => {
      const result = await spillText({
        slug: "../escape",
        extension: "txt",
        text: "hello",
      });

      assert.deepStrictEqual(result, {
        ok: true,
        value: "/fake-home/.local/state/lasso/webpages/---escape-0.txt",
      });
    });

    it("returns the error when creating the spill directory fails", async () => {
      mock.method(fsDeps, "mkdir", () =>
        Promise.reject(new Error("mkdir failed")),
      );

      const result = await spillText({
        slug: "example-com-large",
        extension: "md",
        text: "# Article",
      });

      assert.deepStrictEqual(result, {
        ok: false,
        error: new Error("mkdir failed"),
      });
    });

    it("returns the error when writing the spill file fails", async () => {
      mock.method(fsDeps, "writeFile", () =>
        Promise.reject(new Error("write failed")),
      );

      const result = await spillText({
        slug: "example-com-large",
        extension: "md",
        text: "# Article",
      });

      assert.deepStrictEqual(result, {
        ok: false,
        error: new Error("write failed"),
      });
    });
  });

  describe("boundText", () => {
    it("returns text under budget unchanged", () => {
      assert.deepStrictEqual(
        boundText({ text: "hello", direction: "head", budgetChars: 10 }),
        { truncated: false, text: "hello" },
      );
    });

    it("returns text exactly at the budget unchanged", () => {
      assert.deepStrictEqual(
        boundText({ text: "0123456789", direction: "head", budgetChars: 10 }),
        { truncated: false, text: "0123456789" },
      );
    });

    it("keeps the longest whole-line prefix for a head window", () => {
      assert.deepStrictEqual(
        boundText({
          text: "one\ntwo\nthree",
          direction: "head",
          budgetChars: 8,
        }),
        {
          truncated: true,
          text: `one
two`,
          windowSummary: "showing lines 1-2 of 3",
        },
      );
    });

    it("keeps the longest whole-line suffix for a tail window", () => {
      assert.deepStrictEqual(
        boundText({
          text: "one\ntwo\nthree",
          direction: "tail",
          budgetChars: 8,
        }),
        {
          truncated: true,
          text: "three",
          windowSummary: "showing lines 3-3 of 3",
        },
      );
    });

    it("takes the first characters when the first line exceeds the budget", () => {
      assert.deepStrictEqual(
        boundText({
          text: "abcdefghijklmnopqrstuvwxyz0123",
          direction: "head",
          budgetChars: 10,
        }),
        {
          truncated: true,
          text: "abcdefghij",
          windowSummary: "showing the first 10 of 30 characters",
        },
      );
    });

    it("takes the last characters when the last line exceeds the budget", () => {
      assert.deepStrictEqual(
        boundText({
          text: "abcdefghijklmnopqrstuvwxyz0123",
          direction: "tail",
          budgetChars: 10,
        }),
        {
          truncated: true,
          text: "uvwxyz0123",
          windowSummary: "showing the last 10 of 30 characters",
        },
      );
    });

    it("takes the last characters of the last content line when the text ends with a newline", () => {
      assert.deepStrictEqual(
        boundText({
          text: "alpha\nbbbbbbbbbbbbbbbbbbbb\n",
          direction: "tail",
          budgetChars: 10,
        }),
        {
          truncated: true,
          text: "bbbbbbbbbb",
          windowSummary: "showing the last 10 of 27 characters",
        },
      );
    });

    it("takes the last characters of a single long line that ends with a newline", () => {
      assert.deepStrictEqual(
        boundText({
          text: "aaaaaaaaaaaaaaaaaaaa\n",
          direction: "tail",
          budgetChars: 10,
        }),
        {
          truncated: true,
          text: "aaaaaaaaaa",
          windowSummary: "showing the last 10 of 21 characters",
        },
      );
    });

    it("takes the first characters of the first content line when the text starts with a newline", () => {
      assert.deepStrictEqual(
        boundText({
          text: "\nbbbbbbbbbbbbbbbbbbbb",
          direction: "head",
          budgetChars: 10,
        }),
        {
          truncated: true,
          text: "bbbbbbbbbb",
          windowSummary: "showing the first 10 of 21 characters",
        },
      );
    });

    it("takes the first characters of the first content line of a multi-line text that starts with a newline", () => {
      assert.deepStrictEqual(
        boundText({
          text: "\nbbbbbbbbbbbbbbbbbbbb\nccc",
          direction: "head",
          budgetChars: 10,
        }),
        {
          truncated: true,
          text: "bbbbbbbbbb",
          windowSummary: "showing the first 10 of 25 characters",
        },
      );
    });
  });

  describe("boundAndSpillText", () => {
    it("returns text under budget unchanged without spilling it", async () => {
      const result = await boundAndSpillText({
        slug: "bash-stdout",
        extension: "txt",
        text: "hello",
        direction: "head",
        budgetChars: 10,
      });

      assert.strictEqual(result, "hello");
      assert.deepStrictEqual([...testFs._files.keys()], []);
    });

    it("spills the full text and prefixes the pointer line when over budget", async () => {
      const result = await boundAndSpillText({
        slug: "bash-stdout",
        extension: "txt",
        text: "one\ntwo\nthree",
        direction: "head",
        budgetChars: 8,
      });

      const filePath =
        "/fake-home/.local/state/lasso/webpages/bash-stdout-0.txt";
      assert.strictEqual(
        result,
        `[Truncated: showing lines 1-2 of 3. Full output at /fake-home/.local/state/lasso/webpages/bash-stdout-0.txt — read it with bash.]
one
two`,
      );
      assert.strictEqual(
        testFs._files.get(filePath),
        `one
two
three`,
      );
    });

    it("keeps the window when the spill fails and says why", async () => {
      mock.method(fsDeps, "writeFile", () =>
        Promise.reject(new Error("write failed")),
      );

      const result = await boundAndSpillText({
        slug: "bash-stdout",
        extension: "txt",
        text: "one\ntwo\nthree",
        direction: "head",
        budgetChars: 8,
      });

      assert.strictEqual(
        result,
        `[Truncated: showing lines 1-2 of 3. Full output could not be saved: write failed.]
one
two`,
      );
    });
  });

  describe("boundToolResult", () => {
    it("bounds the content of a text result and keeps its other fields", async () => {
      const result = await boundToolResult({
        toolName: "load_skill",
        result: { content: "one\ntwo\nthree", isError: false },
        budgetChars: 8,
      });

      assert.deepStrictEqual(result, {
        content: `[Truncated: showing lines 1-2 of 3. Full output at /fake-home/.local/state/lasso/webpages/load_skill-0.json — read it with bash.]
one
two`,
        isError: false,
      });
    });

    it("spills web_fetch_html's markdown with a markdown extension", async () => {
      const result = await boundToolResult({
        toolName: "web_fetch_html",
        result: { content: "one\ntwo\nthree", isError: false },
        budgetChars: 8,
      });

      assert.deepStrictEqual(result, {
        content: `[Truncated: showing lines 1-2 of 3. Full output at /fake-home/.local/state/lasso/webpages/web_fetch_html-0.md — read it with bash.]\none\ntwo`,
        isError: false,
      });
      assert.strictEqual(
        testFs._files.get(
          "/fake-home/.local/state/lasso/webpages/web_fetch_html-0.md",
        ),
        "one\ntwo\nthree",
      );
    });

    it("spills json tool results with a json extension", async () => {
      for (const toolName of [
        "web_fetch_json",
        "mcp_list_resources",
        "mcp_read_resource",
        "list_sessions",
        "list_processes",
        "list_subagents",
      ]) {
        await boundToolResult({
          toolName,
          result: { content: "one\ntwo\nthree", isError: false },
          budgetChars: 8,
        });
      }

      assert.deepStrictEqual(
        [...testFs._files.keys()],
        [
          "/fake-home/.local/state/lasso/webpages/web_fetch_json-0.json",
          "/fake-home/.local/state/lasso/webpages/mcp_list_resources-0.json",
          "/fake-home/.local/state/lasso/webpages/mcp_read_resource-0.json",
          "/fake-home/.local/state/lasso/webpages/list_sessions-0.json",
          "/fake-home/.local/state/lasso/webpages/list_processes-0.json",
          "/fake-home/.local/state/lasso/webpages/list_subagents-0.json",
        ],
      );
    });

    it("bounds an error result from the head for a tail tool", async () => {
      const result = await boundToolResult({
        toolName: "bash",
        result: { content: "one\ntwo\nthree", isError: true },
        budgetChars: 8,
      });

      assert.deepStrictEqual(result, {
        content: `[Truncated: showing lines 1-2 of 3. Full output at /fake-home/.local/state/lasso/webpages/bash-0.txt — read it with bash.]\none\ntwo`,
        isError: true,
      });
    });

    it("bounds a string result", async () => {
      const result = await boundToolResult({
        toolName: "mcp_tool",
        result: "one\ntwo\nthree",
        budgetChars: 8,
      });

      assert.strictEqual(
        result,
        `[Truncated: showing lines 1-2 of 3. Full output at /fake-home/.local/state/lasso/webpages/mcp_tool-0.txt — read it with bash.]
one
two`,
      );
    });

    it("bounds each json field of a structured result on its own", async () => {
      const result = await boundToolResult({
        toolName: "bash",
        result: {
          content:
            '{"stdout":"one\\ntwo\\nthree","stderr":"four\\nfive\\nsix"}',
          isError: false,
        },
        budgetChars: 8,
      });

      assert.deepStrictEqual(result, {
        content: `{"stdout":"[Truncated: showing lines 3-3 of 3. Full output at /fake-home/.local/state/lasso/webpages/bash-stdout-0.txt — read it with bash.]\\nthree","stderr":"[Truncated: showing lines 2-3 of 3. Full output at /fake-home/.local/state/lasso/webpages/bash-stderr-0.txt — read it with bash.]\\nfive\\nsix"}`,
        isError: false,
      });
      assert.deepStrictEqual([...testFs._files.keys()].sort(), [
        "/fake-home/.local/state/lasso/webpages/bash-stderr-0.txt",
        "/fake-home/.local/state/lasso/webpages/bash-stdout-0.txt",
      ]);
      assert.deepStrictEqual(
        testFs._files.get(
          "/fake-home/.local/state/lasso/webpages/bash-stdout-0.txt",
        ),
        `one
two
three`,
      );
      assert.deepStrictEqual(
        testFs._files.get(
          "/fake-home/.local/state/lasso/webpages/bash-stderr-0.txt",
        ),
        `four
five
six`,
      );
    });

    it("leaves a structured result under budget unchanged", async () => {
      const result = await boundToolResult({
        toolName: "bash",
        result: {
          content: '{"stdout":"hi","stderr":""}',
          isError: false,
        },
        budgetChars: 8,
      });

      assert.deepStrictEqual(result, {
        content: '{"stdout":"hi","stderr":""}',
        isError: false,
      });
      assert.deepStrictEqual([...testFs._files.keys()], []);
    });

    it("bounds the text parts of a content-part result and leaves other parts alone", async () => {
      const result = await boundToolResult({
        toolName: "mcp_tool",
        result: {
          content: [
            { type: "text", text: "one\ntwo\nthree" },
            { type: "image", data: "image-data", mimeType: "image/png" },
          ],
        },
        budgetChars: 8,
      });

      assert.deepStrictEqual(result, {
        content: [
          {
            type: "text",
            text: `[Truncated: showing lines 1-2 of 3. Full output at /fake-home/.local/state/lasso/webpages/mcp_tool-0-0.txt — read it with bash.]
one
two`,
          },
          { type: "image", data: "image-data", mimeType: "image/png" },
        ],
      });
    });

    it("leaves a content-part result under budget unchanged", async () => {
      const original = {
        content: [
          { type: "text", text: "hi" },
          { type: "image", data: "image-data", mimeType: "image/png" },
          "plain-part",
        ],
      };
      const result = await boundToolResult({
        toolName: "mcp_tool",
        result: original,
        budgetChars: 8,
      });

      assert.strictEqual(result, original);
      assert.deepStrictEqual([...testFs._files.keys()], []);
    });

    it("leaves a non-object result untouched", async () => {
      const result = await boundToolResult({
        toolName: "mcp_tool",
        result: 42,
        budgetChars: 8,
      });

      assert.strictEqual(result, 42);
      assert.deepStrictEqual([...testFs._files.keys()], []);
    });

    it("leaves a result whose content is neither text nor parts untouched", async () => {
      const result = await boundToolResult({
        toolName: "mcp_tool",
        result: { content: 42, isError: false },
        budgetChars: 8,
      });

      assert.deepStrictEqual(result, { content: 42, isError: false });
      assert.deepStrictEqual([...testFs._files.keys()], []);
    });

    it("falls back to bounding bash content that is not valid JSON", async () => {
      const result = await boundToolResult({
        toolName: "bash",
        result: { content: "one\ntwo\nthree", isError: false },
        budgetChars: 8,
      });

      assert.deepStrictEqual(result, {
        content: `[Truncated: showing lines 3-3 of 3. Full output at /fake-home/.local/state/lasso/webpages/bash-0.txt — read it with bash.]\nthree`,
        isError: false,
      });
    });

    it("falls back to bounding bash content that is not a JSON object", async () => {
      const stringResult = await boundToolResult({
        toolName: "bash",
        result: { content: '"aaaaaaaaaaaaaaaaaaaa"', isError: false },
        budgetChars: 8,
      });

      assert.deepStrictEqual(stringResult, {
        content: `[Truncated: showing the last 8 of 22 characters. Full output at /fake-home/.local/state/lasso/webpages/bash-0.txt — read it with bash.]\naaaaaaa"`,
        isError: false,
      });

      const nullResult = await boundToolResult({
        toolName: "bash",
        result: { content: "null", isError: false },
        budgetChars: 8,
      });

      assert.deepStrictEqual(nullResult, { content: "null", isError: false });
    });

    it("keeps json fields other than the bounded text fields", async () => {
      const result = await boundToolResult({
        toolName: "bash",
        result: {
          content: '{"stdout":"one\\ntwo\\nthree","exitCode":0,"signal":""}',
          isError: false,
        },
        budgetChars: 8,
      });

      assert.deepStrictEqual(result, {
        content: `{"stdout":"[Truncated: showing lines 3-3 of 3. Full output at /fake-home/.local/state/lasso/webpages/bash-stdout-0.txt — read it with bash.]\\nthree","exitCode":0,"signal":""}`,
        isError: false,
      });
    });

    it("leaves a result with no text content untouched", async () => {
      const result = await boundToolResult({
        toolName: "read_image",
        result: {
          isError: false,
          base64Data: "aaaaaaaaaaaaaaaaaaaa",
          mediaType: "image/png",
        },
        budgetChars: 8,
      });

      assert.deepStrictEqual(result, {
        isError: false,
        base64Data: "aaaaaaaaaaaaaaaaaaaa",
        mediaType: "image/png",
      });
      assert.deepStrictEqual([...testFs._files.keys()], []);
    });
  });

  describe("deleteExpiredSpillFiles", () => {
    beforeEach(() => {
      mock.restoreAll();
      setupTestContext({ now: 1_000_000_000_000 });
    });

    it("returns early when the spill directory does not exist", async () => {
      await deleteExpiredSpillFiles();
      assert.strictEqual(
        testFs._dirs.has("/fake-home/.local/state/lasso/webpages"),
        false,
      );
    });

    it("logs and returns when checking the spill directory fails", async () => {
      testFs._dirs.add("/fake-home/.local/state/lasso/webpages");
      mock.method(fsDeps, "existsSync", () => {
        throw new Error("EACCES");
      });
      const writes = mockStdoutWrites();

      await deleteExpiredSpillFiles();

      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to check if /fake-home/.local/state/lasso/webpages exists. Error: EACCES${RESET}\n`,
      ]);
    });

    it("logs and returns when reading the spill directory fails", async () => {
      testFs._dirs.add("/fake-home/.local/state/lasso/webpages");
      mock.method(fsDeps, "readdir", () => Promise.reject(new Error("EACCES")));
      const writes = mockStdoutWrites();

      await deleteExpiredSpillFiles();

      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to read /fake-home/.local/state/lasso/webpages. Error: EACCES${RESET}\n`,
      ]);
    });

    it("deletes expired files whatever their extension and keeps recent or undatable ones", async () => {
      testFs._dirs.add("/fake-home/.local/state/lasso/webpages");
      testFs._files.set(
        "/fake-home/.local/state/lasso/webpages/article-999900000000.md",
        "expired",
      );
      testFs._files.set(
        "/fake-home/.local/state/lasso/webpages/article-999900000000.json",
        "expired",
      );
      testFs._files.set(
        "/fake-home/.local/state/lasso/webpages/article-999990000000.md",
        "recent",
      );
      testFs._files.set(
        "/fake-home/.local/state/lasso/webpages/article-not-a-time.md",
        "invalid",
      );
      testFs._dirs.add("/fake-home/.local/state/lasso/webpages/nested");

      await deleteExpiredSpillFiles();

      assert.deepStrictEqual(
        [...testFs._files.keys()],
        [
          "/fake-home/.local/state/lasso/webpages/article-999990000000.md",
          "/fake-home/.local/state/lasso/webpages/article-not-a-time.md",
        ],
      );
    });

    it("leaves files it cannot stat alone", async () => {
      testFs._dirs.add("/fake-home/.local/state/lasso/webpages");
      testFs._files.set(
        "/fake-home/.local/state/lasso/webpages/article-999900000000.md",
        "unstatted",
      );
      mock.method(fsDeps, "stat", () => Promise.reject(new Error("EACCES")));

      await deleteExpiredSpillFiles();

      assert.deepStrictEqual(
        [...testFs._files.keys()],
        ["/fake-home/.local/state/lasso/webpages/article-999900000000.md"],
      );
    });
  });
});
