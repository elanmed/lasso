import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { z } from "zod";
import { type ToolExecutionOptions } from "ai";
import { execa } from "execa";
import {
  launchSubagentToolSchema,
  harnessTools,
  stringifyTools,
  timeoutSettings,
  bashToolInputSchema,
  executeBashTool,
  getActiveHarnessTools,
  getBaseAgentTools,
  isBuiltinToolName,
  executeMcpListResourcesTool,
  executeMcpReadResourceTool,
  executeReadImageTool,
  executeWebFetchHtmlTool as executeWebFetchHtmlToolImpl,
  executeWebFetchJsonTool as executeWebFetchJsonToolImpl,
  loadSkillTool,
  createToolCallDiffer,
  presentToolCall,
  settleToolCall,
} from "./tools.ts";
import { registerSession } from "./sessions.ts";
import { listNewMail, listSessionMail } from "./storage.ts";
import { stopAllProcesses } from "./supervisor.ts";
import { print, toolPrint } from "./printing.ts";
import { startLoadingState, stopLoadingState } from "./handoff.ts";
import { actions, getState } from "./state.ts";
import { stringify } from "./utils.ts";
import { execaDeps, fsDeps, processDeps } from "./deps.ts";
import {
  mockFailingDatabase,
  BLUE,
  BOLD,
  BOLD_RESET,
  GREY,
  RESET,
  setupTestContext,
  testFs,
  mockStdoutWrites,
  makeMcpTool,
  makeFakeMcpClient,
  setMcpClients,
  RED,
  mockExecaCalls,
  fakeExecaError,
  addSessionRow,
  mockBackgroundSpawn,
  mockProcessKill,
  mockSubagentPaths,
  makeSubagentLaunchInput,
  mockSetTimeout,
  mockSetInterval,
  mockClearInterval,
  testProcessEnv,
} from "./test-helpers.ts";

function makeFakeFetch(
  opts: {
    ok?: boolean;
    status?: number;
    statusText?: string;
    text?: string;
    json?: unknown;
    error?: Error;
    onRequest?: (init: RequestInit | undefined) => void;
  } = {},
) {
  return (...args: Parameters<typeof fetch>) => {
    opts.onRequest?.(args[1]);
    if (opts.error !== undefined) return Promise.reject(opts.error);
    const response = {
      ok: opts.ok ?? true,
      status: opts.status,
      statusText: opts.statusText,
      text: () => Promise.resolve(opts.text ?? ""),
      json: () => Promise.resolve(opts.json),
    };
    return Promise.resolve(response as Response);
  };
}

function parseJson(text: string): unknown {
  return JSON.parse(text) as unknown;
}

const toolOutput = {
  toolPrint,
  printDoing: (text: string) => print.info(text),
};

function executeWebFetchHtmlTool(
  input: Parameters<typeof executeWebFetchHtmlToolImpl>[0],
  signal?: AbortSignal,
) {
  return executeWebFetchHtmlToolImpl(input, signal, toolOutput);
}

function executeWebFetchJsonTool(
  input: Parameters<typeof executeWebFetchJsonToolImpl>[0],
  signal?: AbortSignal,
) {
  return executeWebFetchJsonToolImpl(input, signal, toolOutput);
}

function executeModelTool(name: string, input: unknown): Promise<unknown> {
  const tool = getBaseAgentTools()[name];
  assert.ok(tool?.execute !== undefined, `Expected tool ${name} to execute`);
  const execute = tool.execute as (
    toolInput: unknown,
    options: ToolExecutionOptions<unknown>,
  ) => Promise<unknown>;
  return execute(input, {
    toolCallId: "call-1",
    messages: [],
    context: undefined,
    abortSignal: new AbortController().signal,
  });
}

describe("tool timeout settings", () => {
  it("sets explicit timeouts for each tool", () => {
    assert.deepStrictEqual(timeoutSettings, {
      tools: {
        bashMs: 180_000,
        web_fetch_htmlMs: 30_000,
        web_fetch_jsonMs: 30_000,
        load_skillMs: 30_000,
        read_imageMs: 30_000,
        mcp_list_resourcesMs: 30_000,
        mcp_read_resourceMs: 30_000,
      },
    });
  });
});

describe("mcp resource tools", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  describe("executeMcpListResourcesTool", () => {
    it("returns the resources of the given server", async () => {
      setMcpClients({
        clients: {
          first: makeFakeMcpClient({
            listResources: () =>
              Promise.resolve({
                resources: [
                  {
                    uri: "file:///a.txt",
                    name: "a",
                    description: "File a",
                    mimeType: "text/plain",
                  },
                ],
                nextCursor: "cursor-2",
              }),
          }),
        },
      });

      const result = await executeMcpListResourcesTool({ server: "first" });

      assert.deepStrictEqual(result, {
        isError: false,
        content: stringify(
          {
            resources: [
              {
                uri: "file:///a.txt",
                name: "a",
                description: "File a",
                mimeType: "text/plain",
              },
            ],
            nextCursor: "cursor-2",
          },
          { space: 2 },
        ),
      });
    });

    it("passes the cursor to the client and returns no next cursor", async () => {
      let capturedCursor: string | undefined;
      const listResources = mock.fn(
        (options?: { params?: { cursor: string } }) => {
          capturedCursor = options?.params?.cursor;
          return Promise.resolve({ resources: [{ uri: "file:///a.txt" }] });
        },
      );
      setMcpClients({
        clients: { first: makeFakeMcpClient({ listResources }) },
      });

      const result = await executeMcpListResourcesTool({
        server: "first",
        cursor: "cursor-1",
      });

      assert.strictEqual(capturedCursor, "cursor-1");
      assert.deepStrictEqual(result, {
        isError: false,
        content: stringify(
          {
            resources: [{ uri: "file:///a.txt" }],
            nextCursor: null,
          },
          { space: 2 },
        ),
      });
    });

    it("returns an error for an unknown server", async () => {
      const result = await executeMcpListResourcesTool({ server: "missing" });
      assert.deepStrictEqual(result, {
        isError: true,
        content: "Unknown mcp server: missing",
      });
    });

    it("returns isError when listing fails", async () => {
      setMcpClients({
        clients: {
          first: makeFakeMcpClient({
            listResources: () => Promise.reject(new Error("boom")),
          }),
        },
      });

      const result = await executeMcpListResourcesTool({ server: "first" });
      assert.deepStrictEqual(result, {
        isError: true,
        content: "boom",
      });
    });
  });

  describe("executeMcpReadResourceTool", () => {
    it("returns the text contents of the given resource", async () => {
      setMcpClients({
        clients: {
          first: makeFakeMcpClient({
            readResource: ({ uri }: { uri: string }) =>
              Promise.resolve({
                contents: [
                  { uri, mimeType: "text/plain", text: "resource text" },
                ],
              }),
          }),
        },
      });

      const result = await executeMcpReadResourceTool({
        server: "first",
        uri: "file:///a.txt",
      });

      assert.deepStrictEqual(result, {
        isError: false,
        content: stringify(
          [
            {
              uri: "file:///a.txt",
              mimeType: "text/plain",
              text: "resource text",
              blob: null,
            },
          ],
          { space: 2 },
        ),
      });
    });

    it("returns blob contents as base64", async () => {
      setMcpClients({
        clients: {
          first: makeFakeMcpClient({
            readResource: () =>
              Promise.resolve({
                contents: [{ uri: "file:///a.png", blob: "aGVsbG8=" }],
              }),
          }),
        },
      });

      const result = await executeMcpReadResourceTool({
        server: "first",
        uri: "file:///a.png",
      });

      assert.deepStrictEqual(result, {
        isError: false,
        content: stringify(
          [
            {
              uri: "file:///a.png",
              mimeType: null,
              text: null,
              blob: "aGVsbG8=",
            },
          ],
          { space: 2 },
        ),
      });
    });

    it("returns an error for an unknown server", async () => {
      const result = await executeMcpReadResourceTool({
        server: "missing",
        uri: "file:///a.txt",
      });
      assert.deepStrictEqual(result, {
        isError: true,
        content: "Unknown mcp server: missing",
      });
    });

    it("returns isError when reading fails", async () => {
      setMcpClients({
        clients: {
          first: makeFakeMcpClient({
            readResource: () => Promise.reject(new Error("boom")),
          }),
        },
      });

      const result = await executeMcpReadResourceTool({
        server: "first",
        uri: "file:///a.txt",
      });
      assert.deepStrictEqual(result, {
        isError: true,
        content: "boom",
      });
    });
  });
});

describe("tools", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  describe("bashToolInputSchema", () => {
    it("produces a regular object schema", () => {
      const jsonSchema = z.toJSONSchema(bashToolInputSchema);
      assert.strictEqual(jsonSchema.type, "object");
    });

    it("tells the model to use newlines in the printed command", () => {
      const jsonSchema = z.toJSONSchema(bashToolInputSchema);
      assert.strictEqual(
        jsonSchema.description,
        "Run a bash command. The bash command is printed to the user; you must include newlines so that it is readable. Commands writing only to temporary files count as read; otherwise specify the target file path and use create-update-delete.",
      );
    });

    it("accepts read commands without a file path", () => {
      const result = bashToolInputSchema.parse({
        fileSystemAccessType: "read",
        command: "cat file.txt",
      });
      assert.deepStrictEqual(result, {
        fileSystemAccessType: "read",
        command: "cat file.txt",
      });
    });

    it("requires file paths for create-update-delete commands", () => {
      assert.throws(
        () =>
          bashToolInputSchema.parse({
            fileSystemAccessType: "create-update-delete",
            command: "write files",
          }),
        /filePaths is required when fileSystemAccessType is create-update-delete/,
      );
    });

    it("accepts create-update-delete commands with multiple file paths", () => {
      const result = bashToolInputSchema.parse({
        fileSystemAccessType: "create-update-delete",
        filePaths: ["file.txt", "other.txt"],
        command: "write files",
      });
      assert.deepStrictEqual(result, {
        fileSystemAccessType: "create-update-delete",
        filePaths: ["file.txt", "other.txt"],
        command: "write files",
      });
    });
    it("rejects an empty file path list", () => {
      assert.throws(() =>
        bashToolInputSchema.parse({
          fileSystemAccessType: "create-update-delete",
          filePaths: [],
          command: "write files",
        }),
      );
    });
  });

  describe("toolPrint", () => {
    it("prints the label and detail", () => {
      const getWrites = mockStdoutWrites();
      toolPrint("bash", "hello");
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}hello${RESET}\n`,
      ]);
    });

    it("prints only the label when the detail is empty", () => {
      const getWrites = mockStdoutWrites();
      toolPrint("list_sessions", "");
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}list_sessions${BOLD_RESET}${RESET}\n`,
      ]);
    });

    it("filters out empty lines in the detail", () => {
      const getWrites = mockStdoutWrites();
      toolPrint(
        "bash",
        `one

two`,
      );
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}one\ntwo${RESET}\n`,
      ]);
    });

    it("does not count empty lines against the line cap", () => {
      const getWrites = mockStdoutWrites();
      toolPrint(
        "bash",
        `a



b
c`,
        { maxLines: 3 },
      );
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}a
b
c${RESET}
`,
      ]);
    });

    it("truncates the detail after four lines by default", () => {
      const getWrites = mockStdoutWrites();
      toolPrint(
        "bash",
        `one
two
three
four
five
six`,
      );
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}one
two
three
four…${RESET}
`,
      ]);
    });

    it("trims whitespace from the start and end of the detail", () => {
      const getWrites = mockStdoutWrites();
      toolPrint("bash", "  one\ntwo  ");
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}one\ntwo${RESET}\n`,
      ]);
    });

    it("truncates the detail after maxLines lines", () => {
      const getWrites = mockStdoutWrites();
      toolPrint(
        "bash",
        `one
two
three`,
        { maxLines: 2 },
      );
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}one\ntwo…${RESET}\n`,
      ]);
    });

    it("truncates the detail at the char cap when the line cap is not reached", () => {
      const getWrites = mockStdoutWrites();
      toolPrint("bash", `${"a".repeat(500)}b`);
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}${"a".repeat(391)}…${RESET}\n`,
      ]);
    });

    it("truncates the detail at the char cap when the line cap is reached later", () => {
      const getWrites = mockStdoutWrites();
      toolPrint("bash", `${"a".repeat(499)}\nb`);
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}${"a".repeat(391)}…${RESET}\n`,
      ]);
    });

    it("scales the char cap with maxLines", () => {
      const getWrites = mockStdoutWrites();
      toolPrint("bash", "a".repeat(250), { maxLines: 2 });
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}${"a".repeat(191)}…${RESET}\n`,
      ]);
    });

    it("does not add an ellipsis when the detail fits exactly", () => {
      const getWrites = mockStdoutWrites();
      toolPrint("bash", "a".repeat(392));
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}${"a".repeat(392)}${RESET}\n`,
      ]);
    });

    it("trims whitespace before applying the char cap", () => {
      const getWrites = mockStdoutWrites();
      toolPrint("bash", `${"a".repeat(392)}  `);
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}${"a".repeat(392)}${RESET}\n`,
      ]);
    });

    it("trims whitespace left over from the char cut before the ellipsis", () => {
      const getWrites = mockStdoutWrites();
      toolPrint("bash", `${"a".repeat(390)}    b`);
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}${"a".repeat(390)}…${RESET}\n`,
      ]);
    });

    it("uses the ascii ellipsis when asciiOnly is on", () => {
      actions.config.setAsciiOnly(true);
      const getWrites = mockStdoutWrites();
      toolPrint(
        "bash",
        `one
two
three`,
        { maxLines: 2 },
      );
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}* ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}one\ntwo~${RESET}\n`,
      ]);
    });

    it("writes the label and detail in one write while a loading state is active", () => {
      const callbacks = mockSetInterval();
      mockClearInterval(callbacks);
      actions.config.setLoadingStateFrames(["a"]);
      const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

      startLoadingState();
      toolPrint("bash", "hello");
      stopLoadingState();

      assert.deepStrictEqual(getWrites(), [
        "\ra",
        "\r \r",
        `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}hello${RESET}\n`,
        "\ra",
        "\r \r",
      ]);
    });
  });

  describe("executeBashTool", () => {
    beforeEach(() => {
      mock.method(execaDeps, "execa", execa);
    });
    it("returns a successful tool_result with stdout/stderr JSON", async () => {
      const result = await executeBashTool(
        { fileSystemAccessType: "read", command: "echo hello" },
        undefined,
      );
      assert.deepStrictEqual(result, {
        content: JSON.stringify({ stdout: "hello", stderr: "" }),
        isError: false,
      });
    });

    it("captures stderr in the JSON payload", async () => {
      const result = await executeBashTool(
        { fileSystemAccessType: "read", command: "echo error >&2" },
        undefined,
      );
      assert.deepStrictEqual(result, {
        content: JSON.stringify({ stdout: "", stderr: "error" }),
        isError: false,
      });
    });

    it("returns isError when command exits with non-zero code", async () => {
      const result = await executeBashTool(
        { fileSystemAccessType: "read", command: "exit 1" },
        undefined,
      );
      assert.strictEqual(result.isError, true);
      assert.match(result.content, /Command failed with exit code 1: exit 1/);
    });

    it("returns the timeout error without spawning when already aborted", async () => {
      const commands: string[] = [];
      mockExecaCalls([{ stdout: "hi" }], commands);
      const controller = new AbortController();
      controller.abort(
        new DOMException(
          "The operation was aborted due to timeout",
          "TimeoutError",
        ),
      );

      const result = await executeBashTool(
        { fileSystemAccessType: "read", command: "slow command" },
        controller.signal,
      );

      assert.deepStrictEqual(result, {
        isError: true,
        content: "The operation was aborted due to timeout",
      });
      assert.deepStrictEqual(commands, []);
    });

    it("throws without spawning when an aborted signal has no timeout reason", async () => {
      const commands: string[] = [];
      mockExecaCalls([{ stdout: "hi" }], commands);
      const controller = new AbortController();
      controller.abort();

      await assert.rejects(
        executeBashTool(
          { fileSystemAccessType: "read", command: "slow command" },
          controller.signal,
        ),
        { name: "AbortError", message: "This operation was aborted" },
      );
      assert.deepStrictEqual(commands, []);
    });

    it("returns the timeout error when cancelled after the command starts", async () => {
      const controller = new AbortController();
      mockExecaCalls(
        [
          {
            error: fakeExecaError({
              message: "Command was killed with SIGTERM: sleep 30",
              isCanceled: true,
            }),
          },
        ],
        undefined,
        () => {
          controller.abort(
            new DOMException(
              "The operation was aborted due to timeout",
              "TimeoutError",
            ),
          );
        },
      );

      const result = await executeBashTool(
        { fileSystemAccessType: "read", command: "sleep 30" },
        controller.signal,
      );

      assert.deepStrictEqual(result, {
        isError: true,
        content: "The operation was aborted due to timeout",
      });
    });

    it("returns the maxBuffer error when the output exceeds 1 MiB", async () => {
      const result = await executeBashTool(
        { fileSystemAccessType: "read", command: "head -c 1100000 /dev/zero" },
        undefined,
      );

      assert.deepStrictEqual(result, {
        isError: true,
        content: "stdout maxBuffer length exceeded",
      });
    });

    it("runs the command through /bin/bash with a byte cap and no stdin", async () => {
      const options: unknown[] = [];
      mockExecaCalls([{ stdout: "hi" }], undefined, (_cmd, opts) =>
        options.push(opts),
      );

      await executeBashTool(
        { fileSystemAccessType: "read", command: "echo hi" },
        undefined,
      );

      assert.deepStrictEqual(options, [
        {
          shell: "/bin/bash",
          encoding: "buffer",
          maxBuffer: 1048576,
          stdin: "ignore",
          killDescendants: true,
          reject: false,
        },
      ]);
    });

    it("passes the abort signal as the cancel signal", async () => {
      const options: unknown[] = [];
      mockExecaCalls([{ stdout: "hi" }], undefined, (_cmd, opts) =>
        options.push(opts),
      );
      const controller = new AbortController();

      await executeBashTool(
        { fileSystemAccessType: "read", command: "echo hi" },
        controller.signal,
      );

      assert.deepStrictEqual(options, [
        {
          shell: "/bin/bash",
          encoding: "buffer",
          maxBuffer: 1048576,
          stdin: "ignore",
          killDescendants: true,
          reject: false,
          cancelSignal: controller.signal,
        },
      ]);
    });
  });

  function makeHangingFetch() {
    let onFetchCalled: () => void = () => undefined;
    const fetchCalledPromise = new Promise<void>((resolve) => {
      onFetchCalled = resolve;
    });
    const fakeFetch = (_input: unknown, init?: { signal: AbortSignal }) => {
      onFetchCalled();
      assert(init?.signal !== undefined);
      const { signal } = init;
      return new Promise<Response>((_resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason as Error);
          return;
        }
        signal.addEventListener("abort", () => {
          reject(signal.reason as Error);
        });
      });
    };
    return { fakeFetch, fetchCalledPromise };
  }

  describe("executeWebFetchHtmlTool", () => {
    it("returns sanitized markdown on success", async () => {
      mock.method(
        globalThis,
        "fetch",
        makeFakeFetch({
          text: "<p>Article content</p><hr><script>ignored()</script>",
        }),
      );

      const result = await executeWebFetchHtmlTool({
        href: "https://example.com/article",
      });
      assert.deepStrictEqual(result, {
        isError: false,
        content: `Article content

---`,
      });
    });

    it("rejects invalid URLs without making a request", async () => {
      const fetchMock = mock.method(globalThis, "fetch", makeFakeFetch());
      const result = await executeWebFetchHtmlTool({ href: "not a URL" });
      assert.deepStrictEqual(result, {
        isError: true,
        content: "Cannot parse href not a URL as a URL",
      });
      assert.strictEqual(fetchMock.mock.callCount(), 0);
    });

    it("returns oversized markdown without writing or printing a file", async () => {
      const getWrites = mockStdoutWrites();
      mock.method(processDeps.stdout, "getColumns", () => 180);
      const html = `<p>${"x".repeat(30_004)}</p>`;
      mock.method(globalThis, "fetch", makeFakeFetch({ text: html }));

      const result = await executeWebFetchHtmlTool({
        href: "https://example.com/large",
      });
      assert.deepStrictEqual(result, {
        isError: false,
        content: "x".repeat(30_004),
      });
      assert.deepStrictEqual([...testFs._files.keys()], []);
      assert.deepStrictEqual(getWrites(), []);
    });

    it("returns isError when fetch throws", async () => {
      mock.method(
        globalThis,
        "fetch",
        makeFakeFetch({ error: new Error("network error") }),
      );

      const result = await executeWebFetchHtmlTool({
        href: "https://example.com/fail",
      });
      assert.deepStrictEqual(result, {
        isError: true,
        content: "network error",
      });
    });

    it("returns isError when response is not ok and includes the URL", async () => {
      const getWrites = mockStdoutWrites();
      mock.method(processDeps.stdout, "getColumns", () => 180);
      mock.method(
        globalThis,
        "fetch",
        makeFakeFetch({
          ok: false,
          status: 500,
          statusText: "Internal Server Error",
          text: "server error",
        }),
      );

      const result = await executeWebFetchHtmlTool({
        href: "https://example.com/broken",
      });
      assert.deepStrictEqual(result, {
        isError: true,
        content:
          "HTTP 500: Internal Server Error when fetching https://example.com/broken",
      });
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}HTTP 500${BOLD_RESET}: ${RESET}${GREY}https://example.com/broken${RESET}\n`,
      ]);
    });

    it("returns isError when the request times out", async () => {
      const { fakeFetch, fetchCalledPromise } = makeHangingFetch();
      mock.method(globalThis, "fetch", fakeFetch);

      const controller = new AbortController();
      const resultPromise = executeWebFetchHtmlTool(
        { href: "https://example.com/slow" },
        controller.signal,
      );
      await fetchCalledPromise;
      controller.abort(
        new DOMException(
          "The operation was aborted due to timeout",
          "TimeoutError",
        ),
      );
      const result = await resultPromise;
      assert.deepStrictEqual(result, {
        isError: true,
        content: "The operation was aborted due to timeout",
      });
    });

    it("rethrows when aborted by the caller", async () => {
      const controller = new AbortController();
      const { fakeFetch } = makeHangingFetch();
      mock.method(globalThis, "fetch", fakeFetch);

      const resultPromise = executeWebFetchHtmlTool(
        { href: "https://example.com/slow" },
        controller.signal,
      );
      controller.abort();
      await assert.rejects(resultPromise, { name: "AbortError" });
    });
  });

  describe("executeWebFetchJsonTool", () => {
    it("returns parsed JSON content on success", async () => {
      const jsonData = { name: "test", value: 42 };
      mock.method(globalThis, "fetch", makeFakeFetch({ json: jsonData }));

      const result = await executeWebFetchJsonTool({
        href: "https://api.example.com/data",
      });
      assert.deepStrictEqual(result, {
        content: JSON.stringify(jsonData, null, 2),
        isError: false,
      });
    });

    it("rejects invalid URLs without making a request", async () => {
      const fetchMock = mock.method(globalThis, "fetch", makeFakeFetch());
      const result = await executeWebFetchJsonTool({ href: "not a URL" });
      assert.deepStrictEqual(result, {
        isError: true,
        content: "Cannot parse href not a URL as a URL",
      });
      assert.strictEqual(fetchMock.mock.callCount(), 0);
    });

    it("returns isError when fetch throws", async () => {
      mock.method(
        globalThis,
        "fetch",
        makeFakeFetch({ error: new Error("network error") }),
      );

      const result = await executeWebFetchJsonTool({
        href: "https://api.example.com/fail",
      });
      assert.deepStrictEqual(result, {
        isError: true,
        content: "network error",
      });
    });

    it("returns isError when response is not ok and includes the URL", async () => {
      const getWrites = mockStdoutWrites();
      mock.method(processDeps.stdout, "getColumns", () => 180);
      mock.method(
        globalThis,
        "fetch",
        makeFakeFetch({ ok: false, status: 404, statusText: "Not Found" }),
      );

      const result = await executeWebFetchJsonTool({
        href: "https://api.example.com/missing",
      });
      assert.deepStrictEqual(result, {
        isError: true,
        content:
          "HTTP 404: Not Found when fetching https://api.example.com/missing",
      });
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚙ ${BOLD}HTTP 404${BOLD_RESET}: ${RESET}${GREY}https://api.example.com/missing${RESET}\n`,
      ]);
    });

    it("returns isError when JSON parsing fails", async () => {
      const fakeFetch = () =>
        Promise.resolve({
          ok: true,
          json: () => Promise.reject(new Error("Invalid JSON")),
        } as Response);
      mock.method(globalThis, "fetch", fakeFetch);

      const result = await executeWebFetchJsonTool({
        href: "https://api.example.com/bad-json",
      });
      assert.deepStrictEqual(result, {
        isError: true,
        content: "Invalid JSON",
      });
    });

    it("returns isError when the request times out", async () => {
      const { fakeFetch, fetchCalledPromise } = makeHangingFetch();
      mock.method(globalThis, "fetch", fakeFetch);

      const controller = new AbortController();
      const resultPromise = executeWebFetchJsonTool(
        { href: "https://api.example.com/slow" },
        controller.signal,
      );
      await fetchCalledPromise;
      controller.abort(
        new DOMException(
          "The operation was aborted due to timeout",
          "TimeoutError",
        ),
      );
      const result = await resultPromise;
      assert.deepStrictEqual(result, {
        isError: true,
        content: "The operation was aborted due to timeout",
      });
    });
  });

  describe("executeReadImageTool", () => {
    it("returns base64 data and the media type for an image file", async () => {
      testFs.writeFile("/test/cwd/image.png", "png bytes");
      const result = await executeReadImageTool({
        filePath: "/test/cwd/image.png",
      });
      assert.deepStrictEqual(result, {
        isError: false,
        base64Data: "cG5nIGJ5dGVz",
        mediaType: "image/png",
      });
    });

    it("matches the extension case-insensitively", async () => {
      testFs.writeFile("/test/cwd/photo.JPEG", "jpeg bytes");
      const result = await executeReadImageTool({
        filePath: "/test/cwd/photo.JPEG",
      });
      assert.deepStrictEqual(result, {
        isError: false,
        base64Data: Buffer.from("jpeg bytes").toString("base64"),
        mediaType: "image/jpeg",
      });
    });

    it("passes the model output through in toModelOutput", () => {
      const { toModelOutput } = harnessTools.read_image;
      const result = toModelOutput({
        toolCallId: "tool-id",
        input: { filePath: "/test/cwd/image.png" },
        output: {
          isError: false,
          base64Data: "cG5nIGJ5dGVz",
          mediaType: "image/png",
        },
      } as never);
      assert.deepStrictEqual(result, {
        type: "content",
        value: [
          {
            type: "file",
            data: { type: "data", data: "cG5nIGJ5dGVz" },
            mediaType: "image/png",
          },
        ],
      });
    });

    it("maps an error output to text in toModelOutput", () => {
      const { toModelOutput } = harnessTools.read_image;
      const result = toModelOutput({
        toolCallId: "tool-id",
        input: { filePath: "/test/cwd/notes.txt" },
        output: {
          isError: true,
          content: "Unsupported image file type: .txt",
        },
      } as never);
      assert.deepStrictEqual(result, {
        type: "text",
        value: "Unsupported image file type: .txt",
      });
    });

    it("returns isError for an unsupported file extension", async () => {
      testFs.writeFile("/test/cwd/notes.txt", "text");
      const result = await executeReadImageTool({
        filePath: "/test/cwd/notes.txt",
      });
      assert.deepStrictEqual(result, {
        isError: true,
        content: "Unsupported image file type: .txt",
      });
    });

    it("returns isError when the file does not exist", async () => {
      const result = await executeReadImageTool({
        filePath: "/test/cwd/missing.png",
      });
      assert.deepStrictEqual(result, {
        isError: true,
        content: "ENOENT: /test/cwd/missing.png",
      });
    });
  });

  describe("TOOLS", () => {
    it("registers tools under the names referenced by the system prompt", () => {
      assert.deepStrictEqual(Object.keys(getActiveHarnessTools()), [
        "web_fetch_html",
        "web_fetch_json",
        "load_skill",
        "bash",
        "read_image",
        "mcp_list_resources",
        "mcp_read_resource",
        "send_mail",
        "list_sessions",
        "run_in_background",
        "read_process_output",
        "stop_process",
        "list_processes",
        "list_subagents",
        "launch_subagent",
      ]);
    });

    it("leaves an mcp tool with no execute unchanged", () => {
      const inputSchema = z.object({});
      setMcpClients({
        clients: { first: makeFakeMcpClient() },
        toolSets: {
          first: {
            mcp_tool__first: { inputSchema, description: "no execute" },
          },
        },
      });

      const tool = getBaseAgentTools()["mcp_tool__first"];

      assert.deepStrictEqual(tool, { inputSchema, description: "no execute" });
    });

    it("identifies builtin tool names and rejects mcp tool names", () => {
      assert.strictEqual(isBuiltinToolName("run_in_background"), true);
      assert.strictEqual(isBuiltinToolName("list_sessions"), true);
      assert.strictEqual(isBuiltinToolName("mcp_tool"), false);
      assert.strictEqual(isBuiltinToolName("toString"), false);
    });

    it("drops the subagent tools from a read-write session with a parent", () => {
      testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");

      assert.deepStrictEqual(Object.keys(getBaseAgentTools()), [
        "web_fetch_html",
        "web_fetch_json",
        "load_skill",
        "bash",
        "read_image",
        "mcp_list_resources",
        "mcp_read_resource",
        "send_mail",
        "list_sessions",
        "run_in_background",
        "read_process_output",
        "stop_process",
        "list_processes",
      ]);
    });

    it("drops the subagent tools from a read-only session with a parent", () => {
      testProcessEnv._set("LASSO_PARENT_SESSION_ID", "parent-session");
      actions.terminal.setIsReadOnly(true);

      assert.deepStrictEqual(Object.keys(getBaseAgentTools()), [
        "web_fetch_html",
        "web_fetch_json",
        "load_skill",
        "bash",
        "read_image",
        "mcp_list_resources",
        "mcp_read_resource",
        "send_mail",
        "list_sessions",
      ]);
    });

    it("drops the subagent launch and stop tools in read-only mode", () => {
      actions.terminal.setIsReadOnly(true);

      assert.deepStrictEqual(Object.keys(getBaseAgentTools()), [
        "web_fetch_html",
        "web_fetch_json",
        "load_skill",
        "bash",
        "read_image",
        "mcp_list_resources",
        "mcp_read_resource",
        "send_mail",
        "list_sessions",
      ]);
    });
  });

  describe("bounded tool results", () => {
    it("bounds bash's stdout and stderr separately from the tail", async () => {
      mockExecaCalls([
        {
          stdout: `${"a".repeat(10_000)}
${"b".repeat(10_000)}
${"c".repeat(10_000)}
${"d".repeat(10_000)}`,
          stderr: "s".repeat(40_000),
        },
      ]);

      const result = await executeModelTool("bash", {
        command: "cat big.txt",
        fileSystemAccessType: "read",
      });

      assert.deepStrictEqual(result, {
        content: `{"stdout":"[Truncated: showing lines 3-4 of 4. Full output at /fake-home/.local/state/lasso/webpages/bash-stdout-0.txt — read it with bash.]\\n${"c".repeat(10_000)}\\n${"d".repeat(10_000)}","stderr":"[Truncated: showing the last 30000 of 40000 characters. Full output at /fake-home/.local/state/lasso/webpages/bash-stderr-0.txt — read it with bash.]\\n${"s".repeat(30_000)}"}`,
        isError: false,
      });
      assert.deepStrictEqual([...testFs._files.keys()].sort(), [
        "/fake-home/.local/state/lasso/webpages/bash-stderr-0.txt",
        "/fake-home/.local/state/lasso/webpages/bash-stdout-0.txt",
      ]);
      assert.strictEqual(
        testFs._files.get(
          "/fake-home/.local/state/lasso/webpages/bash-stdout-0.txt",
        ),
        `${"a".repeat(10_000)}
${"b".repeat(10_000)}
${"c".repeat(10_000)}
${"d".repeat(10_000)}`,
      );
    });

    it("shows a partial last line when the last line alone exceeds the budget", async () => {
      mockExecaCalls([
        {
          stdout: `first
${"a".repeat(40_000)}`,
        },
      ]);

      const result = await executeModelTool("bash", {
        command: "cat big.txt",
        fileSystemAccessType: "read",
      });

      assert.deepStrictEqual(result, {
        isError: false,
        content: `{"stdout":"[Truncated: showing the last 30000 of 40006 characters. Full output at /fake-home/.local/state/lasso/webpages/bash-stdout-0.txt — read it with bash.]\\n${"a".repeat(30_000)}","stderr":""}`,
      });
      assert.strictEqual(
        testFs._files.get(
          "/fake-home/.local/state/lasso/webpages/bash-stdout-0.txt",
        ),
        `first
${"a".repeat(40_000)}`,
      );
    });

    it("shows the last characters of a single long line ending with a newline", async () => {
      mockExecaCalls([{ stdout: `${"a".repeat(40_000)}\n` }]);

      const result = await executeModelTool("bash", {
        command: "printf long-line",
        fileSystemAccessType: "read",
      });

      assert.deepStrictEqual(result, {
        isError: false,
        content: `{"stdout":"[Truncated: showing the last 30000 of 40001 characters. Full output at /fake-home/.local/state/lasso/webpages/bash-stdout-0.txt — read it with bash.]\\n${"a".repeat(30_000)}","stderr":""}`,
      });
    });

    it("returns a bash result under budget as it was", async () => {
      mockExecaCalls([{ stdout: "ok" }]);

      const result = await executeModelTool("bash", {
        command: "echo ok",
        fileSystemAccessType: "read",
      });

      assert.deepStrictEqual(result, {
        content: '{"stdout":"ok","stderr":""}',
        isError: false,
      });
      assert.deepStrictEqual([...testFs._files.keys()], []);
    });

    it("keeps the bounded window when the spill file cannot be written", async () => {
      mock.method(fsDeps, "writeFile", () =>
        Promise.reject(new Error("write failed")),
      );
      mockExecaCalls([{ stdout: "a".repeat(40_000) }]);

      const result = await executeModelTool("bash", {
        command: "cat big.txt",
        fileSystemAccessType: "read",
      });

      assert.deepStrictEqual(result, {
        isError: false,
        content: `{"stdout":"[Truncated: showing the last 30000 of 40000 characters. Full output could not be saved: write failed.]\\n${"a".repeat(30_000)}","stderr":""}`,
      });
    });

    it("bounds an error result over budget", async () => {
      mockExecaCalls([
        { error: fakeExecaError({ message: "a".repeat(40_000) }) },
      ]);

      const result = await executeModelTool("bash", {
        command: "cat missing.txt",
        fileSystemAccessType: "read",
      });

      assert.deepStrictEqual(result, {
        isError: true,
        content: `[Truncated: showing the first 30000 of 40000 characters. Full output at /fake-home/.local/state/lasso/webpages/bash-0.txt — read it with bash.]
${"a".repeat(30_000)}`,
      });
    });

    it("bounds a listing result over budget", async () => {
      setMcpClients({
        clients: {
          first: makeFakeMcpClient({
            listResources: () =>
              Promise.resolve({
                resources: [
                  {
                    uri: "file:///a",
                    name: "a",
                    description: "a".repeat(40_000),
                  },
                ],
              }),
          }),
        },
      });

      const result = await executeModelTool("mcp_list_resources", {
        server: "first",
      });

      assert.deepStrictEqual(result, {
        isError: false,
        content: `[Truncated: showing lines 1-5 of 10. Full output at /fake-home/.local/state/lasso/webpages/mcp_list_resources-0.json — read it with bash.]
{
  "resources": [
    {
      "uri": "file:///a",
      "name": "a",`,
      });
      assert.strictEqual(
        testFs._files.get(
          "/fake-home/.local/state/lasso/webpages/mcp_list_resources-0.json",
        ),
        `{
  "resources": [
    {
      "uri": "file:///a",
      "name": "a",
      "description": "${"a".repeat(40_000)}"
    }
  ],
  "nextCursor": null
}`,
      );
    });

    it("spills a bounded result in a read-only session", async () => {
      actions.terminal.setIsReadOnly(true);
      mockExecaCalls([{ stdout: "a".repeat(40_000) }]);

      const result = await executeModelTool("bash", {
        command: "cat big.txt",
        fileSystemAccessType: "read",
      });

      assert.deepStrictEqual(result, {
        isError: false,
        content: `{"stdout":"[Truncated: showing the last 30000 of 40000 characters. Full output at /fake-home/.local/state/lasso/webpages/bash-stdout-0.txt — read it with bash.]\\n${"a".repeat(30_000)}","stderr":""}`,
      });
    });

    it("bounds a read_process_output result from the tail", async () => {
      const { children } = mockBackgroundSpawn();
      harnessTools.run_in_background.execute({ command: "cat big.txt" });
      children[0]?.stdout.emit(
        "data",
        Buffer.from(`${"a".repeat(10_000)}
${"b".repeat(10_000)}
${"c".repeat(10_000)}
${"d".repeat(10_000)}`),
      );

      const result = await executeModelTool("read_process_output", {
        pid: 4_242,
      });

      assert.deepStrictEqual(result, {
        isError: false,
        content: `{"stdout":"[Truncated: showing lines 3-4 of 4. Full output at /fake-home/.local/state/lasso/webpages/read_process_output-stdout-0.txt — read it with bash.]\\n${"c".repeat(10_000)}\\n${"d".repeat(10_000)}","stderr":"","isRunning":true,"exitCode":null,"signal":null}`,
      });
      assert.strictEqual(
        testFs._files.get(
          "/fake-home/.local/state/lasso/webpages/read_process_output-stdout-0.txt",
        ),
        `${"a".repeat(10_000)}
${"b".repeat(10_000)}
${"c".repeat(10_000)}
${"d".repeat(10_000)}`,
      );
    });

    it("bounds an mcp tool result", async () => {
      setMcpClients({
        clients: { first: makeFakeMcpClient() },
        toolSets: {
          first: {
            mcp_tool__first: {
              inputSchema: z.object({}),
              execute: () => ({
                content: [{ type: "text", text: "a".repeat(40_000) }],
              }),
            },
          },
        },
      });

      const result = await executeModelTool("mcp_tool__first", {});

      assert.deepStrictEqual(result, {
        content: [
          {
            type: "text",
            text: `[Truncated: showing the first 30000 of 40000 characters. Full output at /fake-home/.local/state/lasso/webpages/mcp_tool__first-0-0.txt — read it with bash.]
${"a".repeat(30_000)}`,
          },
        ],
      });
    });

    it("leaves read_image's binary result unbounded", async () => {
      testFs.writeFile("/test/cwd/image.png", "a".repeat(40_000));

      const result = await executeModelTool("read_image", {
        filePath: "/test/cwd/image.png",
      });

      assert.deepStrictEqual(result, {
        isError: false,
        base64Data: Buffer.from("a".repeat(40_000)).toString("base64"),
        mediaType: "image/png",
      });
      assert.deepStrictEqual(
        [...testFs._files.keys()],
        ["/test/cwd/image.png"],
      );
    });
    it("bounds web_fetch_html's markdown from the head and spills the whole page", async () => {
      const html = `<p>${"a".repeat(10_000)}</p><p>${"b".repeat(10_000)}</p><p>${"c".repeat(10_000)}</p><p>${"d".repeat(10_000)}</p>`;
      mock.method(globalThis, "fetch", makeFakeFetch({ text: html }));

      const result = await executeModelTool("web_fetch_html", {
        href: "https://example.com/large",
      });

      assert.deepStrictEqual(result, {
        isError: false,
        content: `[Truncated: showing lines 1-4 of 7. Full output at /fake-home/.local/state/lasso/webpages/web_fetch_html-0.md — read it with bash.]\n${"a".repeat(10_000)}\n\n${"b".repeat(10_000)}\n`,
      });
      assert.deepStrictEqual(
        testFs._files.get(
          "/fake-home/.local/state/lasso/webpages/web_fetch_html-0.md",
        ),
        `${"a".repeat(10_000)}\n\n${"b".repeat(10_000)}\n\n${"c".repeat(10_000)}\n\n${"d".repeat(10_000)}`,
      );
    });

    it("returns a web_fetch_html page at the budget as it was", async () => {
      const html = `<p>${"x".repeat(30_000)}</p>`;
      mock.method(globalThis, "fetch", makeFakeFetch({ text: html }));

      const result = await executeModelTool("web_fetch_html", {
        href: "https://example.com/large",
      });

      assert.deepStrictEqual(result, {
        isError: false,
        content: "x".repeat(30_000),
      });
      assert.deepStrictEqual([...testFs._files.keys()], []);
    });
  });

  describe("bash in read-only mode", () => {
    it("refuses a write command", async () => {
      actions.terminal.setIsReadOnly(true);

      const result = await harnessTools.bash.execute(
        {
          command: "rm file.txt",
          fileSystemAccessType: "create-update-delete",
          filePaths: ["/test-cwd/file.txt"],
        },
        {} as never,
      );

      assert.deepStrictEqual(result, {
        isError: true,
        content: "bash only runs read commands in read-only mode",
      });
    });

    it("runs a read command", async () => {
      actions.terminal.setIsReadOnly(true);
      mockExecaCalls([{ stdout: "ok" }]);

      const result = await harnessTools.bash.execute(
        { command: "cat file.txt", fileSystemAccessType: "read" },
        {} as never,
      );

      assert.deepStrictEqual(result, {
        isError: false,
        content: '{"stdout":"ok","stderr":""}',
      });
    });
  });

  describe("send_mail", () => {
    it("returns the id of each sent message", () => {
      registerSession("test-uuid");

      const first = harnessTools.send_mail.execute({
        recipients: ["other-session"],
        body: "hello",
      });
      const second = harnessTools.send_mail.execute({
        recipients: ["other-session"],
        body: "again",
      });

      assert.deepStrictEqual(first, { content: "1", isError: false });
      assert.deepStrictEqual(second, { content: "2", isError: false });
    });

    it("refuses to mail the calling session", () => {
      registerSession("test-uuid");

      const result = harnessTools.send_mail.execute({
        recipients: ["test-uuid"],
        body: "hello",
      });

      assert.deepStrictEqual(result, {
        content: "Cannot send mail to your own session id test-uuid",
        isError: true,
      });
      assert.deepStrictEqual(listNewMail("test-uuid"), []);
    });

    it("writes nothing when one of the recipients is the calling session", () => {
      registerSession("test-uuid");

      const result = harnessTools.send_mail.execute({
        recipients: ["other-session", "test-uuid"],
        body: "hello",
      });

      assert.deepStrictEqual(result, {
        content: "Cannot send mail to your own session id test-uuid",
        isError: true,
      });
      assert.deepStrictEqual(listSessionMail("other-session"), []);
    });

    it("writes one row per other session", () => {
      registerSession("test-uuid");

      const result = harnessTools.send_mail.execute({
        recipients: ["first-session", "second-session"],
        body: "hello",
      });

      assert.deepStrictEqual(result, { content: "1", isError: false });
      assert.deepStrictEqual(listSessionMail("first-session"), [
        {
          id: 1,
          senderSessionId: "test-uuid",
          recipients: ["first-session", "second-session"],
          body: "hello",
          createdAt: 0,
          delivered: false,
        },
      ]);
      assert.deepStrictEqual(listSessionMail("second-session"), [
        {
          id: 1,
          senderSessionId: "test-uuid",
          recipients: ["first-session", "second-session"],
          body: "hello",
          createdAt: 0,
          delivered: false,
        },
      ]);
    });

    it("returns an error result when the message cannot be sent", () => {
      mockFailingDatabase();

      const result = harnessTools.send_mail.execute({
        recipients: ["other-session"],
        body: "hello",
      });

      assert.deepStrictEqual(result, {
        content: "Failed to send the mail",
        isError: true,
      });
    });
  });

  describe("list_sessions", () => {
    it("returns an error result when sessions cannot be listed", () => {
      mockFailingDatabase();

      const result = harnessTools.list_sessions.execute();

      assert.deepStrictEqual(result, {
        content: "Failed to list sessions",
        isError: true,
      });
    });

    it("returns the listed sessions as compact json with the caller's row marked", () => {
      mock.method(Date, "now", () => 1_000);
      registerSession("test-uuid");
      addSessionRow({
        sessionId: "other-uuid",
        cwd: "/other-cwd",
        startedAt: 1_000,
        lastAliveAt: 999,
        parentSessionId: null,
      });

      const result = harnessTools.list_sessions.execute();

      assert.deepStrictEqual(result, {
        content:
          '[{"sessionId":"test-uuid","cwd":"/test-cwd","parentSessionId":null,"lastAliveAt":1000,"isAlive":true,"isSelf":true,"prompt":null,"isReadOnly":false,"unreadMailCount":0},{"sessionId":"other-uuid","cwd":"/other-cwd","parentSessionId":null,"lastAliveAt":999,"isAlive":true,"isSelf":false,"prompt":null,"isReadOnly":false,"unreadMailCount":0}]',
        isError: false,
      });
    });
  });

  describe("background process tools", () => {
    beforeEach(() => {
      registerSession("test-uuid");
      stopAllProcesses();
    });

    it("returns an error result when the command cannot be started", () => {
      mockBackgroundSpawn({ withPid: false });

      const result = harnessTools.run_in_background.execute({
        command: "nope",
      });

      assert.deepStrictEqual(result, {
        content: "Failed to start the command",
        isError: true,
      });
    });

    it("starts a command in the background and returns its pid", () => {
      mockBackgroundSpawn();

      const result = harnessTools.run_in_background.execute({
        command: "sleep 10",
      });

      assert.deepStrictEqual(result, { content: "4242", isError: false });
    });

    it("returns the captured output and state of a process", () => {
      const { children } = mockBackgroundSpawn();
      harnessTools.run_in_background.execute({ command: "printf hello" });
      children[0]?.stdout.emit("data", Buffer.from("hello"));

      const result = harnessTools.read_process_output.execute({ pid: 4_242 });

      assert.deepStrictEqual(result, {
        content:
          '{"stdout":"hello","stderr":"","isRunning":true,"exitCode":null,"signal":null}',
        isError: false,
      });
    });

    it("returns an error result for a process it does not know", () => {
      const readResult = harnessTools.read_process_output.execute({ pid: 99 });
      const stopResult = harnessTools.stop_process.execute({ pid: 99 });

      assert.deepStrictEqual(readResult, {
        content: "No process with pid 99",
        isError: true,
      });
      assert.deepStrictEqual(stopResult, {
        content: "No process with pid 99",
        isError: true,
      });
    });

    it("refuses to stop a process that already exited", () => {
      const { children } = mockBackgroundSpawn();
      harnessTools.run_in_background.execute({ command: "echo done" });
      children[0]?.emit("exit", 0, null);

      const result = harnessTools.stop_process.execute({ pid: 4_242 });

      assert.deepStrictEqual(result, {
        content: "Process 4242 is not running",
        isError: true,
      });
    });

    it("stops a running command", () => {
      mockBackgroundSpawn({ pid: 4_242 });
      mockProcessKill();
      mockSetTimeout();
      harnessTools.run_in_background.execute({ command: "npm run dev" });

      const result = harnessTools.stop_process.execute({ pid: 4_242 });

      assert.deepStrictEqual(result, {
        content: "Stopped process 4242",
        isError: false,
      });
    });

    it("mails the owner when a command exits on its own", () => {
      const { children } = mockBackgroundSpawn();
      harnessTools.run_in_background.execute({ command: "sleep 0.1" });

      children[0]?.emit("exit", 0, null);

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 1,
          senderSessionId: "test-uuid",
          recipients: ["test-uuid"],
          body: `Process ${BOLD}4242${BOLD_RESET} "sleep 0.1" exited with code 0.`,
          createdAt: 0,
        },
      ]);
    });

    it("mails the exit code of a command that fails", () => {
      const { children } = mockBackgroundSpawn();
      harnessTools.run_in_background.execute({ command: "pnpm test" });

      children[0]?.emit("exit", 1, null);

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 1,
          senderSessionId: "test-uuid",
          recipients: ["test-uuid"],
          body: `Process ${BOLD}4242${BOLD_RESET} "pnpm test" exited with code 1.`,
          createdAt: 0,
        },
      ]);
    });

    it("mails the signal that killed the command", () => {
      const { children } = mockBackgroundSpawn();
      harnessTools.run_in_background.execute({ command: "pnpm test" });

      children[0]?.emit("exit", null, "SIGKILL");

      assert.deepStrictEqual(listNewMail("test-uuid"), [
        {
          id: 1,
          senderSessionId: "test-uuid",
          recipients: ["test-uuid"],
          body: `Process ${BOLD}4242${BOLD_RESET} "pnpm test" was killed by signal SIGKILL.`,
          createdAt: 0,
        },
      ]);
    });

    it("writes no letter for a command it stopped", () => {
      const { children } = mockBackgroundSpawn();
      mockProcessKill();
      mockSetTimeout();
      harnessTools.run_in_background.execute({ command: "npm run dev" });

      harnessTools.stop_process.execute({ pid: 4_242 });
      children[0]?.emit("exit", null, "SIGTERM");

      assert.deepStrictEqual(listNewMail("test-uuid"), []);
    });

    it("prints the error and writes no letter when the mail store fails", () => {
      const { children } = mockBackgroundSpawn();
      harnessTools.run_in_background.execute({ command: "pnpm test" });
      const getWrites = mockStdoutWrites();
      mockFailingDatabase();

      children[0]?.emit("exit", 1, null);

      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ Failed to send the mail. Error: database is locked${RESET}\n`,
      ]);
    });

    it("lists the supervised processes as compact json", () => {
      mockBackgroundSpawn();
      harnessTools.run_in_background.execute({ command: "npm run dev" });

      const result = harnessTools.list_processes.execute();

      assert.deepStrictEqual(result, {
        content:
          '[{"pid":4242,"command":"npm run dev","kind":"command","startedAt":0,"isRunning":true,"exitCode":null}]',
        isError: false,
      });
    });
  });

  describe("launch_subagent", () => {
    beforeEach(() => {
      stopAllProcesses();
      mockSubagentPaths();
    });

    it("starts a subagent and returns its process and session ids", () => {
      const { spawnCalls } = mockBackgroundSpawn();

      const result = harnessTools.launch_subagent.execute(
        makeSubagentLaunchInput("port the parser", "subagent-model"),
      );

      assert.deepStrictEqual(result, {
        content: '{"pid":4242,"sessionId":"test-uuid"}',
        isError: false,
      });
      assert.deepStrictEqual(spawnCalls, [
        {
          command:
            "'/usr/local/bin/lasso' --mode listen --model 'subagent-model'",
          options: {
            shell: "/bin/bash",
            detached: true,
            cleanup: false,
            buffer: false,
            stdio: ["pipe", "pipe", "pipe"],
            env: {
              LASSO_API_KEY: "api-key",
              LASSO_PARENT_SESSION_ID: "test-uuid",
              LASSO_SESSION_ID: "test-uuid",
              LASSO_TASK: "port the parser",
            },
            reject: false,
          },
        },
      ]);
    });

    it("passes --readOnly for a read-only task", () => {
      const { spawnCalls } = mockBackgroundSpawn();

      harnessTools.launch_subagent.execute({
        prompt: "read the parser",
        config: { model: "subagent-model" },
        readOnly: true,
      });

      assert.deepStrictEqual(
        spawnCalls.map((call) => call.command),
        [
          "'/usr/local/bin/lasso' --mode listen --readOnly --model 'subagent-model'",
        ],
      );
    });

    it("returns an error result when the subagent cannot be started", () => {
      mockBackgroundSpawn({ withPid: false });

      const result = harnessTools.launch_subagent.execute(
        makeSubagentLaunchInput("port the parser", "subagent-model"),
      );

      assert.deepStrictEqual(result, {
        content: "Failed to start the subagent",
        isError: true,
      });
    });

    it("starts a child even when the turn's signal is already aborted", async () => {
      mockBackgroundSpawn();
      const signals = mockProcessKill();
      const controller = new AbortController();
      controller.abort();

      assert.deepStrictEqual(
        await getActiveHarnessTools()["launch_subagent"]?.execute?.(
          makeSubagentLaunchInput("port the parser", "subagent-model"),
          {
            toolCallId: "call-1",
            messages: [],
            context: undefined,
            abortSignal: controller.signal,
          },
        ),
        {
          content: '{"pid":4242,"sessionId":"test-uuid"}',
          isError: false,
        },
      );
      assert.deepStrictEqual(signals, []);
    });

    it("is stopped through stop_process", () => {
      mockBackgroundSpawn();
      mockProcessKill();
      harnessTools.launch_subagent.execute(
        makeSubagentLaunchInput("port the parser", "subagent-model"),
      );

      const result = harnessTools.stop_process.execute({ pid: 4_242 });

      assert.deepStrictEqual(result, {
        content: "Stopped process 4242",
        isError: false,
      });
    });
  });

  describe("list_subagents", () => {
    it("returns an error result when the registry cannot be read", () => {
      mockFailingDatabase();

      const result = harnessTools.list_subagents.execute();

      assert.deepStrictEqual(result, {
        content: "Failed to list subagents",
        isError: true,
      });
    });

    it("returns this session's subagents as compact json", () => {
      mock.method(Date, "now", () => 1_000);
      addSessionRow({
        sessionId: "child-session",
        cwd: "/child",
        startedAt: 0,
        lastAliveAt: 0,
        parentSessionId: "test-uuid",
        prompt: "port the parser",
        isReadOnly: true,
        pid: 4_242,
      });

      const result = harnessTools.list_subagents.execute();

      assert.deepStrictEqual(result, {
        content:
          '[{"sessionId":"child-session","cwd":"/child","parentSessionId":"test-uuid","lastAliveAt":0,"isAlive":true,"isSelf":false,"prompt":"port the parser","isReadOnly":true,"unreadMailCount":0,"process":null}]',
        isError: false,
      });
    });
  });

  describe("stringifyTools", () => {
    it("returns the harness and mcp tools as compact json", () => {
      actions.mcp.setClientsAndToolSets(
        {},
        { first: { mcp_tool__first: makeMcpTool() } },
      );

      const stringifiedTools = stringifyTools();
      const parsedTools = parseJson(stringifiedTools) as Record<
        string,
        unknown
      >;

      assert.deepStrictEqual(Object.keys(parsedTools), [
        "web_fetch_html",
        "web_fetch_json",
        "load_skill",
        "bash",
        "read_image",
        "mcp_list_resources",
        "mcp_read_resource",
        "send_mail",
        "list_sessions",
        "run_in_background",
        "read_process_output",
        "stop_process",
        "list_processes",
        "list_subagents",
        "launch_subagent",
        "mcp_tool__first",
      ]);
      assert.deepStrictEqual(parsedTools["mcp_tool__first"], {
        inputSchema: { def: { type: "object", shape: {} }, type: "object" },
      });
      assert.equal(stringifiedTools, JSON.stringify(parsedTools));
    });
  });

  describe("loadSkillTool", () => {
    beforeEach(() => {
      actions.resetState();
    });

    it("returns loaded skill content when skill exists in state", () => {
      actions.content.setSkills([
        {
          name: "deploy",
          description: "Deploy skill",
          dir: "/skills/deploy",
          content: "# Deploy instructions",
          source: "local",
        },
      ]);
      const result = loadSkillTool({ name: "deploy" });
      assert.deepStrictEqual(result, {
        content: JSON.stringify(
          {
            name: "deploy",
            description: "Deploy skill",
            dir: "/skills/deploy",
            content: "# Deploy instructions",
            source: "local",
          },
          null,
          2,
        ),
        isError: false,
      });
    });

    it("finds the correct skill when multiple skills are stored", () => {
      actions.content.setSkills([
        {
          name: "skill-a",
          description: "Skill A",
          dir: "/a",
          content: "content a",
          source: "local",
        },
        {
          name: "skill-b",
          description: "Skill B",
          dir: "/b",
          content: "content b",
          source: "local",
        },
      ]);
      const result = loadSkillTool({ name: "skill-b" });
      const parsed = parseJson(result.content) as Record<string, unknown>;
      assert.equal(parsed["name"], "skill-b");
    });

    it("returns isError when skill is not found", () => {
      const result = loadSkillTool({ name: "nonexistent" });
      assert.deepStrictEqual(result, {
        isError: true,
        content: "Could not find a skill with name: nonexistent",
      });
    });

    it("returns isError when no skills are loaded", () => {
      const result = loadSkillTool({ name: "any" });
      assert.strictEqual(result.isError, true);
    });
  });

  describe("launchSubagentToolSchema", () => {
    beforeEach(() => {
      actions.config.setModel("main-model");
      actions.config.setSubagentModels(["model-a", "strong-model"]);
    });

    it("accepts a configured model and the config entries a child may take", () => {
      assert.deepStrictEqual(
        launchSubagentToolSchema.parse({
          prompt: "inspect",
          readOnly: true,
          config: {
            model: "model-a",
            apiKeyEnv: "ANTHROPIC_KEY",
            reasoning: "high",
            mcps: { fs: { type: "stdio", command: "node" } },
          },
        }),
        {
          prompt: "inspect",
          readOnly: true,
          config: {
            model: "model-a",
            apiKeyEnv: "ANTHROPIC_KEY",
            reasoning: "high",
            mcps: { fs: { type: "stdio", command: "node" } },
          },
        },
      );
    });

    it("requires the model inside config", () => {
      assert.strictEqual(
        launchSubagentToolSchema.safeParse({ prompt: "inspect" }).success,
        false,
      );
      assert.strictEqual(
        launchSubagentToolSchema.safeParse({ prompt: "inspect", config: {} })
          .success,
        false,
      );
      assert.strictEqual(
        launchSubagentToolSchema.safeParse({
          prompt: "inspect",
          config: { model: "model-a" },
        }).success,
        true,
      );
    });

    it("validates config.model against the configured subagent models", () => {
      assert.strictEqual(
        launchSubagentToolSchema.safeParse({
          prompt: "inspect",
          config: { model: "strong-model" },
        }).success,
        true,
      );
      assert.strictEqual(
        launchSubagentToolSchema.safeParse({
          prompt: "inspect",
          config: { model: "main-model" },
        }).success,
        false,
      );
      assert.strictEqual(
        launchSubagentToolSchema.safeParse({
          prompt: "inspect",
          config: { model: "unknown-model" },
        }).success,
        false,
      );
    });

    it("rejects models when configured subagent models are empty", () => {
      actions.config.setSubagentModels([]);
      assert.strictEqual(
        launchSubagentToolSchema.safeParse({
          prompt: "inspect",
          config: { model: "main-model" },
        }).success,
        false,
      );
    });

    it("rejects an unknown key inside config", () => {
      assert.strictEqual(
        launchSubagentToolSchema.safeParse({
          prompt: "inspect",
          config: { model: "model-a", temperature: 1 },
        }).success,
        false,
      );
    });

    it("rejects a wrongly typed config value", () => {
      assert.strictEqual(
        launchSubagentToolSchema.safeParse({
          prompt: "inspect",
          config: { model: "model-a", reasoning: "loud" },
        }).success,
        false,
      );
      assert.strictEqual(
        launchSubagentToolSchema.safeParse({
          prompt: "inspect",
          config: { model: "model-a", mcps: "fs" },
        }).success,
        false,
      );
    });

    it("has no top-level model argument", () => {
      assert.strictEqual(
        launchSubagentToolSchema.safeParse({
          prompt: "inspect",
          model: "model-a",
          config: { model: "model-a" },
        }).success,
        false,
      );
    });
  });
});

describe("presentToolCall", () => {
  beforeEach(() => {
    setupTestContext();
  });

  it("prints an mcp tool call under its suffixed name", async () => {
    const getWrites = mockStdoutWrites();
    setMcpClients({
      clients: {},
      toolSets: { context7: { mcp_tool__context7: makeMcpTool() } },
    });

    await presentToolCall(
      {
        toolCallId: "call-9",
        toolName: "mcp_tool__context7",
        input: { a: 1 },
      },
      { toolCallDiffer: createToolCallDiffer() },
    );

    assert.deepStrictEqual(getWrites(), [
      `${BLUE}⚙ ${BOLD}mcp_tool__context7${BOLD_RESET}: ${RESET}${GREY}{"a":1}${RESET}\n`,
    ]);
  });

  it("prints background process and session details", async () => {
    const getWrites = mockStdoutWrites();
    const toolCallDiffer = createToolCallDiffer();
    const toolCalls: [string, Record<string, unknown>][] = [
      ["list_sessions", {}],
      ["run_in_background", { command: "sleep 30" }],
      ["read_process_output", { pid: 4_242 }],
      ["stop_process", { pid: 4_242 }],
      ["list_processes", {}],
      ["list_subagents", {}],
    ];

    for (const [index, [toolName, input]] of toolCalls.entries()) {
      await presentToolCall(
        {
          toolCallId: `call-${String(index)}`,
          toolName,
          input,
        },
        { toolCallDiffer },
      );
    }

    assert.deepStrictEqual(getWrites(), [
      `${BLUE}⚙ ${BOLD}list_sessions${BOLD_RESET}${RESET}\n`,
      `${BLUE}⚙ ${BOLD}run_in_background${BOLD_RESET}: ${RESET}${GREY}sleep 30${RESET}\n`,
      `${BLUE}⚙ ${BOLD}read_process_output${BOLD_RESET}: ${RESET}${GREY}4242${RESET}\n`,
      `${BLUE}⚙ ${BOLD}stop_process${BOLD_RESET}: ${RESET}${GREY}4242${RESET}\n`,
      `${BLUE}⚙ ${BOLD}list_processes${BOLD_RESET}${RESET}\n`,
      `${BLUE}⚙ ${BOLD}list_subagents${BOLD_RESET}${RESET}\n`,
    ]);
  });

  it("prints outgoing mail for send_mail", async () => {
    const getWrites = mockStdoutWrites();

    await presentToolCall(
      {
        toolCallId: "call-13",
        toolName: "send_mail",
        input: { recipients: ["other-session"], body: "port the parser" },
      },
      { toolCallDiffer: createToolCallDiffer() },
    );

    assert.deepStrictEqual(getWrites(), [
      `${BLUE}⚑ You sent Mail to 1 session${RESET}\n`,
      `${GREY}port the parser${RESET}\n`,
    ]);
  });

  it("prints load_skill details", async () => {
    const getWrites = mockStdoutWrites();

    await presentToolCall(
      {
        toolCallId: "call-10",
        toolName: "load_skill",
        input: { name: "demo" },
      },
      { toolCallDiffer: createToolCallDiffer() },
    );

    assert.deepStrictEqual(getWrites(), [
      `${BLUE}⚙ ${BOLD}load_skill${BOLD_RESET}: ${RESET}${GREY}demo${RESET}\n`,
    ]);
  });

  it("prints web_fetch_html and web_fetch_json details", async () => {
    const getWrites = mockStdoutWrites();
    const toolCallDiffer = createToolCallDiffer();

    await presentToolCall(
      {
        toolCallId: "call-11",
        toolName: "web_fetch_html",
        input: { href: "https://example.com" },
      },
      { toolCallDiffer },
    );
    await presentToolCall(
      {
        toolCallId: "call-12",
        toolName: "web_fetch_json",
        input: { href: "https://example.com/api" },
      },
      { toolCallDiffer },
    );

    assert.deepStrictEqual(getWrites(), [
      `${BLUE}⚙ ${BOLD}web_fetch_html${BOLD_RESET}: ${RESET}${GREY}https://example.com${RESET}\n`,
      `${BLUE}⚙ ${BOLD}web_fetch_json${BOLD_RESET}: ${RESET}${GREY}https://example.com/api${RESET}\n`,
    ]);
  });

  it("prints bash and read_image details", async () => {
    const getWrites = mockStdoutWrites();
    const toolCallDiffer = createToolCallDiffer();

    await presentToolCall(
      {
        toolCallId: "call-15",
        toolName: "bash",
        input: { command: "cat file.txt", fileSystemAccessType: "read" },
      },
      { toolCallDiffer },
    );
    await presentToolCall(
      {
        toolCallId: "call-16",
        toolName: "read_image",
        input: { filePath: "/test/cwd/image.png" },
      },
      { toolCallDiffer },
    );

    assert.deepStrictEqual(getWrites(), [
      `${BLUE}⚙ ${BOLD}bash${BOLD_RESET}: ${RESET}${GREY}cat file.txt${RESET}\n`,
      `${BLUE}⚙ ${BOLD}read_image${BOLD_RESET}: ${RESET}${GREY}/test/cwd/image.png${RESET}\n`,
    ]);
  });

  it("prints the model and prompt of a subagent", async () => {
    actions.config.setSubagentModels(["deepseek-v4.1-flash"]);
    const getWrites = mockStdoutWrites();

    await presentToolCall(
      {
        toolCallId: "call-14",
        toolName: "launch_subagent",
        input: {
          prompt: "read the package file",
          config: { model: "deepseek-v4.1-flash" },
          readOnly: true,
        },
      },
      { toolCallDiffer: createToolCallDiffer() },
    );

    assert.deepStrictEqual(getWrites(), [
      `${BLUE}⚙ ${BOLD}launch_subagent${BOLD_RESET}: ${RESET}${GREY}[deepseek-v4.1-flash] read the package file${RESET}\n`,
    ]);
  });
});

function makeRecordingDiffer() {
  const differ = createToolCallDiffer();
  const differCalls: string[] = [];
  mock.method(differ, "diffAndCleanup", () => {
    differCalls.push("diffAndCleanup");
  });
  mock.method(differ, "cleanupToolCallIdTempFiles", () => {
    differCalls.push("cleanupToolCallIdTempFiles");
  });
  return { differ, differCalls };
}

describe("settleToolCall", () => {
  beforeEach(() => {
    setupTestContext();
  });

  it("diffs and cleans up temp files for a successful bash write call", async () => {
    const getWrites = mockStdoutWrites();
    const differ = createToolCallDiffer();
    mockExecaCalls([
      { stdout: "delta 0.18.2" },
      { stdout: "+created content\n" },
    ]);

    await differ.setTempFiles("call-1", ["/test/new-file.txt"]);
    testFs._files.set("/test/new-file.txt", "created content");
    await settleToolCall(
      {
        toolCallId: "call-1",
        toolName: "bash",
        input: {
          fileSystemAccessType: "create-update-delete",
          filePaths: ["/test/new-file.txt"],
          command: "write",
        },
        succeeded: true,
      },
      { toolCallDiffer: differ },
    );

    assert.deepStrictEqual(getWrites(), [
      "\n",
      `${GREY}━━ ${BOLD}File change: /test/new-file.txt${BOLD_RESET} ━━${RESET}\n`,
      "+created content\n\n",
    ]);
    assert.deepStrictEqual(getState().conversation.toolEditDiffs, [
      { fileName: "/test/new-file.txt", diffStdout: "+created content\n" },
    ]);
    assert.equal(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
    assert.equal(differ.toolCallIdsMap.has("call-1"), false);
  });

  it("cleans up temp files without diffing for a failed bash write call", async () => {
    const getWrites = mockStdoutWrites();
    const commands: string[] = [];
    const differ = createToolCallDiffer();
    mockExecaCalls([], commands);
    testFs._files.set("/test/file.txt", "original content");

    await differ.setTempFiles("call-1", ["/test/file.txt"]);
    await settleToolCall(
      {
        toolCallId: "call-1",
        toolName: "bash",
        input: {
          fileSystemAccessType: "create-update-delete",
          filePaths: ["/test/file.txt"],
          command: "write",
        },
        succeeded: false,
      },
      { toolCallDiffer: differ },
    );

    assert.equal(commands.length, 0);
    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getState().conversation.toolEditDiffs, []);
    assert.equal(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
    assert.equal(differ.toolCallIdsMap.has("call-1"), false);
  });

  it("touches no temp files and no differ for a bash read call", async () => {
    const getWrites = mockStdoutWrites();
    const { differ, differCalls } = makeRecordingDiffer();

    await settleToolCall(
      {
        toolCallId: "call-1",
        toolName: "bash",
        input: { fileSystemAccessType: "read", command: "cat file.txt" },
        succeeded: true,
      },
      { toolCallDiffer: differ },
    );

    assert.deepStrictEqual(differCalls, []);
    assert.equal(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
    assert.deepStrictEqual(getWrites(), []);
  });

  it("is a no-op for an unknown tool name", async () => {
    const getWrites = mockStdoutWrites();
    const { differ, differCalls } = makeRecordingDiffer();

    await settleToolCall(
      {
        toolCallId: "call-1",
        toolName: "mcp_tool__context7",
        input: { a: 1 },
        succeeded: true,
      },
      { toolCallDiffer: differ },
    );

    assert.deepStrictEqual(differCalls, []);
    assert.deepStrictEqual(getWrites(), []);
  });

  it("is a no-op for a tool with no settle step", async () => {
    const getWrites = mockStdoutWrites();
    const { differ, differCalls } = makeRecordingDiffer();

    await settleToolCall(
      {
        toolCallId: "call-1",
        toolName: "load_skill",
        input: { name: "demo" },
        succeeded: true,
      },
      { toolCallDiffer: differ },
    );

    assert.deepStrictEqual(differCalls, []);
    assert.deepStrictEqual(getWrites(), []);
  });
});

describe("createToolCallDiffer", () => {
  beforeEach(() => {
    setupTestContext();
  });

  describe("snapshots", () => {
    it("creates and cleans up a tool call snapshot", async () => {
      testFs._files.set("/source/file.txt", "original content");
      const differ = createToolCallDiffer();

      await differ.setTempFiles("call-1", ["/source/file.txt"]);

      assert.strictEqual(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        "original content",
      );
      assert.strictEqual(
        differ.toolCallIdsMap.get("call-1")?.get("/source/file.txt"),
        "/tmp/lasso-test-uuid.txt",
      );

      await differ.cleanupToolCallIdTempFiles("call-1");

      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
      assert.strictEqual(differ.toolCallIdsMap.has("call-1"), false);
    });

    it("warns when the before temp file cannot be created", async () => {
      testFs._files.set("/test/file.txt", "original content");
      mock.method(fsDeps, "writeFile", () =>
        Promise.reject(new Error("write failed")),
      );
      const writes = mockStdoutWrites();

      const differ = createToolCallDiffer();
      await differ.setTempFiles("call-1", ["/test/file.txt"]);
      await differ.diffAndCleanup("call-1", ["/test/file.txt"]);

      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to write a temp file with the content from path /test/file.txt: write failed${RESET}\n`,
      ]);
      assert.deepStrictEqual(getState().conversation.toolEditDiffs, []);
    });

    it("registers an empty snapshot when the source file does not exist", async () => {
      const differ = createToolCallDiffer();

      await differ.setTempFiles("call-1", ["/missing/file.txt"]);

      assert.equal(testFs._files.get("/tmp/lasso-test-uuid.txt"), "");
      assert.equal(
        differ.toolCallIdsMap.get("call-1")?.get("/missing/file.txt"),
        "/tmp/lasso-test-uuid.txt",
      );
    });

    it("cleans up an empty snapshot", async () => {
      const differ = createToolCallDiffer();

      await differ.setTempFiles("call-1", ["/missing/file.txt"]);
      await differ.cleanupToolCallIdTempFiles("call-1");

      assert.equal(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
      assert.equal(differ.toolCallIdsMap.has("call-1"), false);
    });

    it("cleans up all empty snapshots", async () => {
      const differ = createToolCallDiffer();

      await differ.setTempFiles("call-1", ["/missing/a.txt"]);
      await differ.setTempFiles("call-2", ["/missing/b.txt"]);
      await differ.cleanupAllTempFiles();

      assert.deepStrictEqual([...differ.toolCallIdsMap.keys()], []);
      assert.equal(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
    });

    it("cleans up all outstanding tool call snapshots", async () => {
      const differ = createToolCallDiffer();
      await differ.setTempFiles("call-1", ["/a"]);
      await differ.setTempFiles("call-2", ["/b"]);

      await differ.cleanupAllTempFiles();

      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
      assert.strictEqual(differ.toolCallIdsMap.has("call-1"), false);
      assert.strictEqual(differ.toolCallIdsMap.has("call-2"), false);
    });
  });

  describe("ignored paths", () => {
    it("does not snapshot ignores-path files", async () => {
      testFs._files.set("/tmp/file.txt", "original content");
      const differ = createToolCallDiffer();

      await differ.setTempFiles("call-1", ["/tmp/file.txt"]);

      assert.equal(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
      assert.equal(differ.toolCallIdsMap.has("call-1"), false);
    });

    it("does not diff and cleans up the after file for ignored paths", async () => {
      const commands: string[] = [];
      const getWrites = mockStdoutWrites();
      const differ = createToolCallDiffer();
      mockExecaCalls([], commands);

      await differ.setTempFiles("call-1", ["/tmp/file.txt"]);
      testFs._files.set("/tmp/file.txt", "new content");
      await differ.diffAndCleanup("call-1", ["/tmp/file.txt"]);

      assert.equal(commands.length, 0);
      assert.deepStrictEqual(getWrites(), []);
      assert.deepStrictEqual(getState().conversation.toolEditDiffs, []);
    });
  });

  describe("diffs", () => {
    it("prints and records the diff for a newly-created file", async () => {
      const commands: string[] = [];
      const getWrites = mockStdoutWrites();
      const differ = createToolCallDiffer();
      mockExecaCalls(
        [{ stdout: "delta 0.18.2" }, { stdout: "+created content\n" }],
        commands,
      );

      await differ.setTempFiles("call-1", ["/test/new-file.txt"]);
      testFs._files.set("/test/new-file.txt", "created content");
      await differ.diffAndCleanup("call-1", ["/test/new-file.txt"]);

      assert.equal(commands.length, 2);
      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${GREY}━━ ${BOLD}File change: /test/new-file.txt${BOLD_RESET} ━━${RESET}\n`,
        "+created content\n\n",
      ]);
      assert.deepStrictEqual(getState().conversation.toolEditDiffs, [
        { fileName: "/test/new-file.txt", diffStdout: "+created content\n" },
      ]);
      assert.equal(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
      assert.equal(differ.toolCallIdsMap.has("call-1"), false);
    });

    it("diffs multiple affected files against their matching snapshots", async () => {
      let randomByte = 0;
      mock.method(crypto, "randomBytes", (size: number) =>
        Buffer.alloc(size, randomByte++),
      );
      testFs._files.set("/test/a.txt", "original a");
      testFs._files.set("/test/b.txt", "original b");
      const commands: string[] = [];
      const differ = createToolCallDiffer();
      mockExecaCalls(
        [
          { stdout: "delta 0.18.2" },
          { stdout: "delta 0.18.2" },
          { stdout: "+changed a\n" },
          { stdout: "+changed b\n" },
        ],
        commands,
      );

      await differ.setTempFiles("call-1", ["/test/a.txt", "/test/b.txt"]);
      const tempFileBeforeA = differ.toolCallIdsMap
        .get("call-1")
        ?.get("/test/a.txt");
      const tempFileBeforeB = differ.toolCallIdsMap
        .get("call-1")
        ?.get("/test/b.txt");
      assert(tempFileBeforeA !== undefined);
      assert(tempFileBeforeB !== undefined);
      assert.notStrictEqual(tempFileBeforeA, tempFileBeforeB);
      assert.equal(testFs._files.get(tempFileBeforeA), "original a");
      assert.equal(testFs._files.get(tempFileBeforeB), "original b");
      testFs._files.set("/test/a.txt", "changed a");
      testFs._files.set("/test/b.txt", "changed b");

      await differ.diffAndCleanup("call-1", ["/test/a.txt", "/test/b.txt"]);

      assert.equal(commands.length, 4);
      assert.deepStrictEqual(getState().conversation.toolEditDiffs, [
        { fileName: "/test/a.txt", diffStdout: "+changed a\n" },
        { fileName: "/test/b.txt", diffStdout: "+changed b\n" },
      ]);
      assert.equal(testFs._files.has(tempFileBeforeA), false);
      assert.equal(testFs._files.has(tempFileBeforeB), false);
      assert.equal(differ.toolCallIdsMap.has("call-1"), false);
    });

    it("suppresses printing, continues recording tool edit diffs", async () => {
      const commands: string[] = [];
      const getWrites = mockStdoutWrites();
      const differ = createToolCallDiffer();
      mockExecaCalls(
        [{ stdout: "delta 0.18.2" }, { stdout: "+created content\n" }],
        commands,
      );
      actions.config.setSuppressToolEditDiffs(true);

      await differ.setTempFiles("call-1", ["/test/new-file.txt"]);
      testFs._files.set("/test/new-file.txt", "created content");
      await differ.diffAndCleanup("call-1", ["/test/new-file.txt"]);

      assert.equal(commands.length, 2);
      assert.deepStrictEqual(getWrites(), []);
      assert.deepStrictEqual(getState().conversation.toolEditDiffs, [
        { fileName: "/test/new-file.txt", diffStdout: "+created content\n" },
      ]);
      assert.equal(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
      assert.equal(differ.toolCallIdsMap.has("call-1"), false);
    });

    it("diffs a deleted file against an empty after snapshot", async () => {
      testFs._files.set("/source/file.txt", "original content");
      const commands: string[] = [];
      const differ = createToolCallDiffer();
      mockExecaCalls(
        [{ stdout: "delta 0.18.2" }, { stdout: "diff output" }],
        commands,
      );

      await differ.setTempFiles("call-1", ["/source/file.txt"]);
      testFs._files.delete("/source/file.txt");
      await differ.diffAndCleanup("call-1", ["/source/file.txt"]);

      assert.equal(commands.length, 2);
      assert.deepStrictEqual(getState().conversation.toolEditDiffs, [
        { fileName: "/source/file.txt", diffStdout: "diff output" },
      ]);
      assert.equal(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
      assert.equal(differ.toolCallIdsMap.has("call-1"), false);
    });

    it("diffs and cleans up a successful tool call", async () => {
      testFs._files.set("/test/file.txt", "original content");
      const commands: string[] = [];
      const differ = createToolCallDiffer();
      mockExecaCalls(
        [{ stdout: "delta 0.18.2" }, { stdout: "diff output" }],
        commands,
      );

      await differ.setTempFiles("call-1", ["/test/file.txt"]);
      await differ.diffAndCleanup("call-1", ["/test/file.txt"]);

      assert.strictEqual(
        commands[1],
        "git diff --no-index --color=always -U3 /tmp/lasso-test-uuid.txt /tmp/lasso-test-uuid.txt | delta --paging=never --line-numbers --hunk-header-style=omit --file-style=omit",
      );
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
      assert.strictEqual(differ.toolCallIdsMap.has("call-1"), false);
      assert.deepStrictEqual(getState().conversation.toolEditDiffs, [
        { fileName: "/test/file.txt", diffStdout: "diff output" },
      ]);
    });

    it("appends the diff to state and does not print an error when the diff command succeeds", async () => {
      testFs._files.set("/test/file.txt", "original content");
      const getWrites = mockStdoutWrites();
      const differ = createToolCallDiffer();
      mockExecaCalls([{ stdout: "delta 0.18.2" }, { stdout: "+added line\n" }]);

      await differ.setTempFiles("call-1", ["/test/file.txt"]);
      await differ.diffAndCleanup("call-1", ["/test/file.txt"]);

      assert.deepStrictEqual(getWrites(), [
        "\n",
        `${GREY}━━ ${BOLD}File change: /test/file.txt${BOLD_RESET} ━━${RESET}\n`,
        "+added line\n\n",
      ]);
    });
  });
});

describe("diffAndCleanup error and empty output", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  describe("diffAndCleanup error and empty output", () => {
    beforeEach(() => {
      setupTestContext();
    });

    it("prints an error and skips appending when the diff command fails", async () => {
      const getWrites = mockStdoutWrites();
      mockExecaCalls([
        { stdout: "delta 0.18.2" },
        { error: fakeExecaError({ message: "fatal", exitCode: 128 }) },
      ]);
      const differ = createToolCallDiffer();
      testFs._files.set("/test/file.txt", "original content");
      await differ.setTempFiles("call-1", ["/test/file.txt"]);
      await differ.diffAndCleanup("call-1", ["/test/file.txt"]);
      assert.deepStrictEqual(getWrites(), [
        `${RED}‼ An error occurred when getting the diff for /test/file.txt: fatal${RESET}\n`,
      ]);
      assert.deepStrictEqual(getState().conversation.toolEditDiffs, []);
      assert.strictEqual(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
      assert.strictEqual(differ.toolCallIdsMap.has("call-1"), false);
    });

    it("warns when the after temp file cannot be created", async () => {
      const writes = mockStdoutWrites();
      testFs._files.set("/test/file.txt", "original content");
      const differ = createToolCallDiffer();
      await differ.setTempFiles("call-1", ["/test/file.txt"]);
      mock.method(fsDeps, "writeFile", () =>
        Promise.reject(new Error("write failed")),
      );

      await differ.diffAndCleanup("call-1", ["/test/file.txt"]);

      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to write a temp file with the content from path /test/file.txt: write failed${RESET}\n`,
      ]);
      assert.deepStrictEqual(getState().conversation.toolEditDiffs, []);
    });

    it("does not append or print when the diff stdout is empty", async () => {
      const getWrites = mockStdoutWrites();
      testFs._files.set("/test/file.txt", "original content");
      mockExecaCalls([{ stdout: "delta 0.18.2" }, { stdout: "" }]);
      const differ = createToolCallDiffer();
      await differ.setTempFiles("call-1", ["/test/file.txt"]);
      await differ.diffAndCleanup("call-1", ["/test/file.txt"]);
      assert.deepStrictEqual(getWrites(), []);
      assert.deepStrictEqual(getState().conversation.toolEditDiffs, []);
    });
  });
});
