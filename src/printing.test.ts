import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert, { AssertionError } from "node:assert/strict";
import {
  startLoadingState,
  startInitializingLoadingState,
  finishInitializingLoadingState,
  stopLoadingState,
  wrapToOpenNonBlockingProcess,
  colorPrint,
  buildColorPrint,
  print,
  printForkHint,
  printNewline,
  successWithSpacing,
  errorWithSpacing,
  truncateExactLine,
  truncateLines,
  getUnicodeChar,
  mailPrint,
  createTempFile,
  executeBat,
  execGitDiff,
  createFencePrint,
  printPromptFence,
  erasePromptFence,
  printMailTurn,
} from "./printing.ts";
import { wrapInColor, bold } from "./utils.ts";
import { actions, getState } from "./state.ts";
import {
  setupTestContext,
  testFs,
  mockStdoutWrites,
  mockStderrWrites,
  mockStdinPauseResume,
  flushPromises,
  BLUE,
  RESET,
  YELLOW,
  testProcessEnv,
  GREEN,
  PURPLE,
  RED,
  mockSetInterval,
  mockClearInterval,
  GREY,
  BOLD,
  BOLD_RESET,
  mockExecaCalls,
  fakeExecaError,
  mockExecaSync,
  mockSetTimeout,
  fireTimeout,
} from "./test-helpers.ts";
import { processDeps, fsDeps } from "./deps.ts";
import { getPrettyApiDuration } from "./app.ts";
import { getPrettyContextWindowUsage } from "./tokens.ts";
import { getPrettyTokenUsage } from "./usage.ts";
import { armDing } from "./ding.ts";

const fencePrint = createFencePrint({
  sessionInfoSegments: [
    () => getPrettyApiDuration(),
    () => getPrettyTokenUsage(),
    () => getPrettyContextWindowUsage(),
  ],
});

describe("print", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  describe("status methods", () => {
    it("adds the alchemy marker to purple doing output", () => {
      const getWrites = mockStdoutWrites();
      print.doing("working");
      assert.deepStrictEqual(getWrites(), [`${PURPLE}⚗ working${RESET}\n`]);
    });

    it("prints info in blue without a prefix", () => {
      const getWrites = mockStdoutWrites();
      print.info("ready");
      assert.deepStrictEqual(getWrites(), [`${BLUE}ready${RESET}\n`]);
    });

    it("uses distinct symbols for errors and warnings", () => {
      const getWrites = mockStdoutWrites();
      print.warning("caution");
      print.error("failure");
      assert.deepStrictEqual(getWrites(), [
        `${YELLOW}▲ caution${RESET}\n`,
        `${RED}‼ failure${RESET}\n`,
      ]);
    });
    it("uses single-character warning and error markers in ASCII mode", () => {
      actions.config.setAsciiOnly(true);
      const getWrites = mockStdoutWrites();
      print.doing("working");
      print.info("ready");
      print.warning("caution");
      print.error("failure");
      assert.deepStrictEqual(getWrites(), [
        `${PURPLE}> working${RESET}\n`,
        `${BLUE}ready${RESET}\n`,
        `${YELLOW}! caution${RESET}\n`,
        `${RED}! failure${RESET}\n`,
      ]);
    });
    it("adds the gear marker to blue tool output", () => {
      const getWrites = mockStdoutWrites();
      print.tool("bash");
      assert.deepStrictEqual(getWrites(), [`${BLUE}⚙ bash${RESET}\n`]);
    });

    it("uses an ascii gear marker in ASCII mode", () => {
      actions.config.setAsciiOnly(true);
      const getWrites = mockStdoutWrites();
      print.tool("bash");
      assert.deepStrictEqual(getWrites(), [`${BLUE}* bash${RESET}\n`]);
    });

    it("adds the flag marker to blue mail output", () => {
      const getWrites = mockStdoutWrites();
      print.mail("You got Mail from 2 sessions");
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚑ You got Mail from 2 sessions${RESET}\n`,
      ]);
    });

    it("prints received mail as a header and one entry per letter", () => {
      const getWrites = mockStdoutWrites();
      mailPrint({
        direction: "received",
        letters: [
          { senderSessionId: "session-a", body: "first letter" },
          { senderSessionId: "session-b", body: "second letter" },
        ],
      });
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚑ You got Mail from 2 sessions${RESET}\n`,
        `${GREY}${BOLD}session-a${BOLD_RESET}: first letter
${BOLD}session-b${BOLD_RESET}: second letter${RESET}
`,
      ]);
    });

    it("prints an identical body from two senders as two entries", () => {
      const getWrites = mockStdoutWrites();
      mailPrint({
        direction: "received",
        letters: [
          { senderSessionId: "session-a", body: "on it" },
          { senderSessionId: "session-b", body: "on it" },
        ],
      });
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚑ You got Mail from 2 sessions${RESET}\n`,
        `${GREY}${BOLD}session-a${BOLD_RESET}: on it
${BOLD}session-b${BOLD_RESET}: on it${RESET}
`,
      ]);
    });

    it("prints sent mail without a sender line", () => {
      const getWrites = mockStdoutWrites();
      mailPrint({
        direction: "sent",
        recipientCount: 3,
        letters: [{ senderSessionId: "self", body: "long text" }],
      });
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚑ You sent Mail to 3 sessions${RESET}\n`,
        `${GREY}long text${RESET}\n`,
      ]);
    });

    it("cuts each letter after three lines", () => {
      const getWrites = mockStdoutWrites();
      mailPrint({
        direction: "received",
        letters: [
          {
            senderSessionId: "session-a",
            body: `one
two
three
four`,
          },
          { senderSessionId: "session-b", body: "next" },
        ],
      });
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚑ You got Mail from 2 sessions${RESET}\n`,
        `${GREY}${BOLD}session-a${BOLD_RESET}: one
two
three…
${BOLD}session-b${BOLD_RESET}: next${RESET}
`,
      ]);
    });

    it("prints a background process letter without a sender line", () => {
      const getWrites = mockStdoutWrites();
      mailPrint({
        direction: "received",
        letters: [
          {
            senderSessionId: "test-uuid",
            body: 'Process 4242 "pnpm test" exited with code 0.',
          },
        ],
      });
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚑ You got Mail from a background process${RESET}\n`,
        `${GREY}Process 4242 "pnpm test" exited with code 0.${RESET}\n`,
      ]);
    });

    it("counts two background process letters", () => {
      const getWrites = mockStdoutWrites();
      mailPrint({
        direction: "received",
        letters: [
          { senderSessionId: "test-uuid", body: "first process" },
          { senderSessionId: "test-uuid", body: "second process" },
        ],
      });
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚑ You got Mail from 2 background processes${RESET}\n`,
        `${GREY}first process\nsecond process${RESET}\n`,
      ]);
    });

    it("counts sessions and background processes in separate clauses", () => {
      const getWrites = mockStdoutWrites();
      mailPrint({
        direction: "received",
        letters: [
          { senderSessionId: "session-a", body: "Changed a.ts." },
          { senderSessionId: "test-uuid", body: "first process" },
          { senderSessionId: "test-uuid", body: "second process" },
        ],
      });
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}⚑ You got Mail from 1 session and 2 background processes${RESET}\n`,
        `${GREY}${BOLD}session-a${BOLD_RESET}: Changed a.ts.
first process
second process${RESET}
`,
      ]);
    });

    it("replaces the flag marker in ASCII mode", () => {
      actions.config.setAsciiOnly(true);
      const getWrites = mockStdoutWrites();
      mailPrint({
        direction: "received",
        letters: [{ senderSessionId: "session-a", body: "on it" }],
      });
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}@ You got Mail from 1 session${RESET}\n`,
        `${GREY}${BOLD}session-a${BOLD_RESET}: on it${RESET}\n`,
      ]);
    });
  });
  describe("startLoadingState", () => {
    it("writes loadingStateFrames cyclically", () => {
      actions.resetState();
      const callbacks = mockSetInterval();
      mockClearInterval(callbacks);
      actions.config.setLoadingStateFrames(["a", "b", "c"]);

      const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

      startLoadingState();
      callbacks.forEach((cb) => cb());
      callbacks.forEach((cb) => cb());
      callbacks.forEach((cb) => cb());
      callbacks.forEach((cb) => cb());
      stopLoadingState();

      assert.deepStrictEqual(getWrites(), [
        "\ra",
        "\rb",
        "\rc",
        "\ra",
        "\rb",
        "\r \r",
      ]);
    });

    it("uses default loadingStateFrames when none set", () => {
      actions.resetState();
      const callbacks = mockSetInterval();
      mockClearInterval(callbacks);

      const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

      startLoadingState();
      callbacks.forEach((cb) => cb());
      callbacks.forEach((cb) => cb());
      stopLoadingState();

      assert.deepStrictEqual(getWrites(), ["\r|", "\r/", "\r-", "\r \r"]);
    });

    it("does not start a second loading interval while one is active", () => {
      actions.resetState();
      const callbacks = mockSetInterval();
      mockClearInterval(callbacks);
      mockStdoutWrites({ includeSpinnerFrames: true });

      startLoadingState();
      startLoadingState();

      assert.strictEqual(callbacks.length, 1);
      stopLoadingState();
    });

    it("stopLoadingState gracefully handles multiple calls", () => {
      actions.resetState();
      const callbacks = mockSetInterval();
      mockClearInterval(callbacks);
      mockStdoutWrites();
      actions.config.setLoadingStateFrames(["a", "b", "c"]);

      startLoadingState();
      callbacks.forEach((cb) => cb());

      const stop1 = stopLoadingState();
      const stop2 = stopLoadingState();
      assert.strictEqual(stop1, stop2);
    });

    it("serializes concurrent colorPrint calls", async () => {
      actions.resetState();
      const callbacks = mockSetInterval();
      mockClearInterval(callbacks);
      const getWrites = mockStdoutWrites();
      actions.config.setLoadingStateFrames(["a", "b", "c"]);

      startLoadingState();
      callbacks.forEach((cb) => cb());

      colorPrint("X", "none");
      colorPrint("Y", "none");
      colorPrint("Z", "none");

      await Promise.resolve();

      assert.deepStrictEqual(getWrites(), ["X\n", "Y\n", "Z\n"]);
    });
  });

  describe("buildColorPrint", () => {
    it("applies the configured prefix", () => {
      const getWrites = mockStdoutWrites();
      buildColorPrint(">")("hello", "blue");
      assert.deepStrictEqual(getWrites(), [`${BLUE}> hello${RESET}\n`]);
    });

    it("omits the configured prefix when skipPrefix is true", () => {
      const getWrites = mockStdoutWrites();
      buildColorPrint(">")("hello", "blue", { skipPrefix: true });
      assert.deepStrictEqual(getWrites(), [`${BLUE}hello${RESET}\n`]);
    });

    it("skips a status marker when requested", () => {
      const getWrites = mockStdoutWrites();
      print.doing("working", { skipPrefix: true });
      assert.deepStrictEqual(getWrites(), [`${PURPLE}working${RESET}\n`]);
    });
  });

  describe("appendNewline", () => {
    it("appends a newline by default", () => {
      const getWrites = mockStdoutWrites();
      colorPrint("hello", "none");
      assert.deepStrictEqual(getWrites(), ["hello\n"]);
    });

    it("omits the newline when appendNewline is false", () => {
      const getWrites = mockStdoutWrites();
      colorPrint("hello", "none", { appendNewline: false });
      assert.deepStrictEqual(getWrites(), ["hello"]);
    });

    it("keeps color codes around the text without a trailing newline", () => {
      const getWrites = mockStdoutWrites();
      colorPrint("hello", "blue", { appendNewline: false });
      assert.deepStrictEqual(getWrites(), [`${BLUE}hello${RESET}`]);
    });
  });

  describe("whileBuffering", () => {
    it("writes to stdout directly while a non-blocking process is ongoing", () => {
      actions.terminal.setIsNonBlockingProcessOngoing(true);
      const getWrites = mockStdoutWrites();
      colorPrint("hello", "blue", { whileBuffering: true });
      assert.deepStrictEqual(getWrites(), [`${BLUE}hello${RESET}\n`]);
      assert.deepStrictEqual(
        getState().terminal.bufferedStdoutWhileEditorOpen,
        "",
      );
    });

    it("writes to stdout directly while a loading state is active", () => {
      actions.terminal.setLoadingStateTimeout({} as NodeJS.Timeout);
      const getWrites = mockStdoutWrites();
      colorPrint("hello", "blue", { whileBuffering: true });
      assert.deepStrictEqual(getWrites(), [`${BLUE}hello${RESET}\n`]);
    });
  });

  describe("color disabled", () => {
    it("omits ansi codes when NO_COLOR is set", () => {
      testProcessEnv._set("NO_COLOR", "1");
      const getWrites = mockStdoutWrites();
      colorPrint("hello", "blue");
      assert.deepStrictEqual(getWrites(), ["hello\n"]);
      assert.equal(bold("hello"), "hello");
    });

    it("omits ansi codes when stdout is not a tty", () => {
      mock.method(processDeps.stdout, "isTTY", () => false);
      const getWrites = mockStdoutWrites();
      colorPrint("hello", "blue");
      assert.deepStrictEqual(getWrites(), ["hello\n"]);
    });
  });

  describe("wrapInColor", () => {
    it("wraps the text in color codes", () => {
      assert.strictEqual(wrapInColor("hello", "blue"), `${BLUE}hello${RESET}`);
    });

    it("returns the text unchanged for none", () => {
      assert.strictEqual(wrapInColor("hello", "none"), "hello");
    });
  });

  describe("printNewline", () => {
    it("prints nothing when stdoutTail already ends with two newlines", () => {
      const getWrites = mockStdoutWrites();
      actions.terminal.appendStdoutTail("\n\n");
      printNewline();
      assert.deepStrictEqual(getWrites(), []);
    });

    it("appends a newline when stdoutTail does not end with two newlines", () => {
      const getWrites = mockStdoutWrites();
      colorPrint("a", "none", { appendNewline: false });
      printNewline();
      assert.deepStrictEqual(getWrites(), ["a", "\n"]);
    });
  });

  describe("successWithSpacing", () => {
    it("surrounds the callback output with blank lines", () => {
      const getWrites = mockStdoutWrites();
      successWithSpacing(() => colorPrint("hello", "none"));
      assert.deepStrictEqual(getWrites(), ["\n", "hello\n", "\n"]);
    });
  });

  describe("errorWithSpacing", () => {
    it("prints the callback output followed by a blank line", () => {
      const getWrites = mockStdoutWrites();
      errorWithSpacing(() => colorPrint("hello", "none"));
      assert.deepStrictEqual(getWrites(), ["hello\n", "\n"]);
    });

    it("does not reduce the blank lines between messages", () => {
      const getWrites = mockStdoutWrites();
      successWithSpacing(() => colorPrint("a", "none"));
      errorWithSpacing(() => colorPrint("b", "none"));
      assert.deepStrictEqual(getWrites(), ["\n", "a\n", "\n", "b\n", "\n"]);
    });
  });

  describe("printForkHint", () => {
    beforeEach(() => {
      setupTestContext();
      actions.terminal.resetStdout();
    });

    it("prints how to fork the session", () => {
      mock.restoreAll();
      setupTestContext({ now: 42_000 });
      const getWrites = mockStdoutWrites();
      printForkHint();
      assert.deepStrictEqual(getWrites(), [
        `${BLUE}Fork this session with /fork test-uuid${RESET}\n`,
      ]);
    });
  });
});

describe("text", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  describe("truncateExactLine", () => {
    const MAX_LEN = 100;

    beforeEach(() => {
      mock.method(processDeps.stdout, "getColumns", () => MAX_LEN);
    });

    describe("returns unchanged", () => {
      it("returns empty string unchanged", () => {
        assert.equal(truncateExactLine(""), "");
      });

      it("returns strings within the max length unchanged", () => {
        assert.equal(
          truncateExactLine("a".repeat(MAX_LEN)),
          "a".repeat(MAX_LEN),
        );
      });

      it("trims whitespace before deciding whether truncation is needed", () => {
        assert.equal(truncateExactLine("abc  ", 96), "abc");
        assert.equal(truncateExactLine("abc\n"), "abc");
      });
    });

    describe("truncates with an ellipsis", () => {
      it("truncates longer strings to the max length with an ellipsis", () => {
        assert.equal(
          truncateExactLine("a".repeat(MAX_LEN + 10)),
          `${"a".repeat(MAX_LEN - 1)}…`,
        );
      });

      it("returns the first line with an ellipsis for multiline input", () => {
        assert.equal(truncateExactLine("short\nsecond line"), "short…");
      });

      it("truncates a long first line to the max length with an ellipsis", () => {
        assert.equal(
          truncateExactLine(`${"a".repeat(MAX_LEN + 10)}\nrest`),
          `${"a".repeat(MAX_LEN - 1)}…`,
        );
      });

      it("truncates with a three-char ellipsis when asciiOnly is set", () => {
        actions.config.setAsciiOnly(true);
        assert.equal(
          truncateExactLine("a".repeat(MAX_LEN + 10)),
          `${"a".repeat(99)}~`,
        );
        assert.equal(truncateExactLine("short\nsecond line"), "short~");
      });
    });
  });

  describe("truncateLines", () => {
    const LIMITS = { maxLines: 4, maxChars: 100 };

    it("returns the trimmed lines unchanged when within both caps", () => {
      assert.equal(truncateLines("  one\ntwo  ", LIMITS), "one\ntwo");
    });

    it("filters out empty lines before joining", () => {
      assert.equal(
        truncateLines(
          `one


two`,
          LIMITS,
        ),
        "one\ntwo",
      );
    });

    it("appends an ellipsis when the line cap is exceeded", () => {
      assert.equal(
        truncateLines(
          `one
two
three`,
          { maxLines: 2, maxChars: 100 },
        ),
        "one\ntwo…",
      );
    });

    it("truncates at the char cap and appends an ellipsis", () => {
      assert.equal(
        truncateLines("a".repeat(10), { maxLines: 1, maxChars: 5 }),
        "aaaa…",
      );
    });

    it("trims whitespace left over from the char cut before the ellipsis", () => {
      assert.equal(
        truncateLines("ab  cd", { maxLines: 1, maxChars: 4 }),
        "ab…",
      );
    });

    it("prefers the char cap when both caps are exceeded", () => {
      assert.equal(
        truncateLines(
          `one two
three
four`,
          { maxLines: 1, maxChars: 5 },
        ),
        "one…",
      );
    });

    it("uses the ascii ellipsis when asciiOnly is on", () => {
      actions.config.setAsciiOnly(true);
      assert.equal(
        truncateLines("a".repeat(10), { maxLines: 1, maxChars: 5 }),
        "aaaa~",
      );
    });
  });

  it("falls back to 80 columns when stdout columns are undefined", () => {
    mock.method(processDeps.stdout, "getColumns", () => undefined);
    assert.equal(truncateExactLine("a".repeat(100)), `${"a".repeat(79)}…`);
  });

  describe("getUnicodeChar", () => {
    it("returns the char unchanged by default", () => {
      assert.equal(getUnicodeChar("…"), "…");
      assert.equal(getUnicodeChar("┊"), "┊");
      assert.equal(getUnicodeChar("▲"), "▲");
      assert.equal(getUnicodeChar("‼"), "‼");
      assert.equal(getUnicodeChar("⚗"), "⚗");
    });

    it("returns the ascii replacement when asciiOnly is on", () => {
      actions.config.setAsciiOnly(true);
      assert.equal(getUnicodeChar("…"), "~");
      assert.equal(getUnicodeChar("┊"), "|");
      assert.equal(getUnicodeChar("━"), "=");
      assert.equal(getUnicodeChar("▲"), "!");
      assert.equal(getUnicodeChar("‼"), "!");
      assert.equal(getUnicodeChar("⚗"), ">");
      assert.equal(getUnicodeChar("⚙"), "*");
    });

    it("throws for a char outside the map", () => {
      assert.throws(() => getUnicodeChar("x"), AssertionError);
    });
  });
});

describe("temp-file", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  describe("createTempFile", () => {
    it("creates an empty file from empty initial content", async () => {
      const result = await createTempFile({ initialContentStr: "" });
      assert.equal(result, "/tmp/lasso-test-uuid.txt");
      assert.equal(testFs._files.get("/tmp/lasso-test-uuid.txt"), "");
    });

    it("copies initial content when initialContentPath is provided", async () => {
      testFs._files.set("/source/file.txt", "initial content");
      const result = await createTempFile({
        initialContentPath: "/source/file.txt",
      });
      assert.equal(result, "/tmp/lasso-test-uuid.txt");
      assert.equal(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        "initial content",
      );
    });

    it("does not create a temp file when the initial content path is a directory", async () => {
      testFs._dirs.add("/source/directory");
      const result = await createTempFile({
        initialContentPath: "/source/directory",
      });
      assert.equal(result, null);
      assert.equal(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
    });

    it("creates an empty temp file when the initial content path does not exist", async () => {
      const result = await createTempFile({
        initialContentPath: "/missing/file.txt",
      });
      assert.equal(result, "/tmp/lasso-test-uuid.txt");
      assert.equal(testFs._files.get("/tmp/lasso-test-uuid.txt"), "");
    });

    it("returns null when reading an existing path fails", async () => {
      testFs._files.set("/source/file.txt", "initial content");
      mock.method(fsDeps, "readFile", () => Promise.reject(new Error("EIO")));
      const result = await createTempFile({
        initialContentPath: "/source/file.txt",
      });
      assert.equal(result, null);
      assert.equal(testFs._files.has("/tmp/lasso-test-uuid.txt"), false);
    });

    it("returns null when write fails", async () => {
      testFs._files.set("/source.txt", "content");
      mock.method(fsDeps, "writeFile", () => Promise.reject(new Error("EIO")));
      const result = await createTempFile({
        initialContentPath: "/source.txt",
      });
      assert.equal(result, null);

      const strResult = await createTempFile({ initialContentStr: "content" });
      assert.equal(strResult, null);

      const emptyContentResult = await createTempFile({
        initialContentStr: "",
      });
      assert.equal(emptyContentResult, null);
    });

    it("writes initialContentStr into the temp file", async () => {
      const result = await createTempFile({
        initialContentStr: "string content",
      });
      assert.equal(result, "/tmp/lasso-test-uuid.txt");
      assert.equal(
        testFs._files.get("/tmp/lasso-test-uuid.txt"),
        "string content",
      );
    });

    it("uses the extension in the temp file path", async () => {
      const result = await createTempFile({
        extension: "wav",
        initialContentStr: "",
      });
      assert.equal(result, "/tmp/lasso-test-uuid.wav");
    });

    it("uses the path prefix in the temp file path", async () => {
      const result = await createTempFile({
        pathPrefix: "lasso-local",
        initialContentStr: "local content",
      });
      assert.equal(result, "/tmp/lasso-local-test-uuid.txt");
      assert.equal(
        testFs._files.get("/tmp/lasso-local-test-uuid.txt"),
        "local content",
      );
    });

    it("prints the error when checking the initial content path fails", async () => {
      mock.method(fsDeps, "existsSync", () => {
        throw new Error("EACCES");
      });
      const writes = mockStdoutWrites();
      const result = await createTempFile({
        initialContentPath: "/source/file.txt",
      });
      assert.equal(result, null);
      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to create a temp file with content from path /source/file.txt. Error: EACCES${RESET}\n`,
      ]);
    });

    it("prints the error when statting the initial content path fails", async () => {
      testFs._files.set("/source/file.txt", "initial content");
      mock.method(fsDeps, "stat", () =>
        Promise.reject(
          Object.assign(new Error("permission denied"), { code: "EACCES" }),
        ),
      );
      const writes = mockStdoutWrites();
      const result = await createTempFile({
        initialContentPath: "/source/file.txt",
      });
      assert.equal(result, null);
      assert.deepStrictEqual(writes(), [
        `${RED}‼ Could not stat /source/file.txt, ignoring. Error: permission denied${RESET}\n`,
      ]);
    });

    it("prints the error when reading the initial content fails", async () => {
      testFs._files.set("/source/file.txt", "initial content");
      mock.method(fsDeps, "readFile", () => Promise.reject(new Error("EIO")));
      const writes = mockStdoutWrites();
      const result = await createTempFile({
        initialContentPath: "/source/file.txt",
      });
      assert.equal(result, null);
      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to read the content from path /source/file.txt to prepopulate a temp file. Error: EIO${RESET}\n`,
      ]);
    });

    it("prints the error when writing the initial content path fails", async () => {
      testFs._files.set("/source/file.txt", "initial content");
      mock.method(fsDeps, "writeFile", () =>
        Promise.reject(new Error("ENOSPC")),
      );
      const writes = mockStdoutWrites();
      const result = await createTempFile({
        initialContentPath: "/source/file.txt",
      });
      assert.equal(result, null);
      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to write a temp file with the content from path /source/file.txt: ENOSPC${RESET}\n`,
      ]);
    });

    it("prints the error when the temp file cannot be created", async () => {
      mock.method(fsDeps, "writeFile", () => Promise.reject(new Error("EIO")));
      const writes = mockStdoutWrites();
      const result = await createTempFile({ initialContentStr: "content" });
      assert.equal(result, null);
      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to write to a temp file. Error: EIO${RESET}\n`,
      ]);
    });

    it("prints the error when the empty temp file for a missing path cannot be created", async () => {
      mock.method(fsDeps, "writeFile", () => Promise.reject(new Error("EIO")));
      const writes = mockStdoutWrites();
      const result = await createTempFile({
        initialContentPath: "/missing/file.txt",
      });
      assert.equal(result, null);
      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to write an empty temp file. Error: EIO${RESET}\n`,
      ]);
    });

    it("prints an error when empty initial content cannot be written", async () => {
      mock.method(fsDeps, "writeFile", () => Promise.reject(new Error("EIO")));
      const writes = mockStdoutWrites();
      const result = await createTempFile({ initialContentStr: "" });
      assert.equal(result, null);
      assert.deepStrictEqual(writes(), [
        `${RED}‼ Failed to write to a temp file. Error: EIO${RESET}\n`,
      ]);
    });
  });
});

describe("fence", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  describe("fencePrint", () => {
    beforeEach(() => {
      setupTestContext();
      actions.terminal.resetStdout();
    });

    describe("without session info", () => {
      it("prints the text in a fence without session info", () => {
        const getWrites = mockStdoutWrites();
        fencePrint("Output");
        assert.deepStrictEqual(getWrites(), [
          `${GREY}━━ ${BOLD}Output${BOLD_RESET} ━━${RESET}\n`,
        ]);
      });

      it("drops the header when it does not fit", () => {
        const longHeader = "a".repeat(100);
        const getWrites = mockStdoutWrites();
        fencePrint(longHeader);

        assert.deepStrictEqual(getWrites(), [
          `${GREY}━━ ${BOLD}${longHeader.substring(0, 73)}…${BOLD_RESET} ━━${RESET}\n`,
        ]);
      });
    });

    describe("with showSessionInfo", () => {
      it("prints duration and token usage when showSessionInfo is set", () => {
        const getWrites = mockStdoutWrites();
        mock.method(process.hrtime, "bigint", () => BigInt(1_000_000_000));
        actions.usage.setApiStartTime();
        mock.method(process.hrtime, "bigint", () => BigInt(1_500_000_000));
        actions.usage.setApiEndTime();

        fencePrint("Output", { showSessionInfo: true });

        assert.deepStrictEqual(getWrites(), [
          `${GREY}━━ ${BOLD}Output${BOLD_RESET} (500ms) (0 tokens in session) (5.538% of context window) ━━${RESET}\n`,
        ]);
      });

      it("includes context window usage when configured", () => {
        const getWrites = mockStdoutWrites();
        mock.method(process.hrtime, "bigint", () => BigInt(1_000_000_000));
        actions.usage.setApiStartTime();
        mock.method(process.hrtime, "bigint", () => BigInt(1_500_000_000));
        actions.usage.setApiEndTime();
        actions.config.setModel("test-model");
        actions.config.setContextWindowPerModel({ "test-model": 10_000 });
        actions.conversation.setMessages([{ role: "user", content: "hi" }]);
        actions.usage.setRequestInputTokens(5_000);
        actions.usage.setRequestInputTokensStale(false);

        fencePrint("Output", { showSessionInfo: true });

        assert.deepStrictEqual(getWrites(), [
          `${GREY}━━ ${BOLD}Output${BOLD_RESET} (500ms) (0 tokens in session) (50% of context window) ━━${RESET}\n`,
        ]);
      });

      it("drops usage when there is not enough room", () => {
        mock.method(processDeps.stdout, "getColumns", () => 20);
        const getWrites = mockStdoutWrites();
        mock.method(process.hrtime, "bigint", () => BigInt(1_000_000_000));
        actions.usage.setApiStartTime();
        mock.method(process.hrtime, "bigint", () => BigInt(1_500_000_000));
        actions.usage.setApiEndTime();
        actions.config.setContextWindowPerModel({ "unknown-model": 10_000 });

        fencePrint("Output", { showSessionInfo: true });

        assert.deepStrictEqual(getWrites(), [
          `${GREY}━━ ${BOLD}Output${BOLD_RESET} (500ms) ━━${RESET}\n`,
        ]);
      });

      it("drops duration and usage when there is not enough room", () => {
        mock.method(processDeps.stdout, "getColumns", () => 19);
        const getWrites = mockStdoutWrites();
        mock.method(process.hrtime, "bigint", () => BigInt(1_000_000_000));
        actions.usage.setApiStartTime();
        mock.method(process.hrtime, "bigint", () => BigInt(1_500_000_000));
        actions.usage.setApiEndTime();

        fencePrint("Output", { showSessionInfo: true });

        assert.deepStrictEqual(getWrites(), [
          `${GREY}━━ ${BOLD}Output${BOLD_RESET} ━━${RESET}\n`,
        ]);
      });

      it("truncates the header instead of dropping when showSessionInfo is set", () => {
        const longHeader = "b".repeat(100);
        const getWrites = mockStdoutWrites();
        mock.method(process.hrtime, "bigint", () => BigInt(1_000_000_000));
        actions.usage.setApiStartTime();
        mock.method(process.hrtime, "bigint", () => BigInt(1_500_000_000));
        actions.usage.setApiEndTime();

        fencePrint(longHeader, { showSessionInfo: true });

        assert.deepStrictEqual(getWrites(), [
          `${GREY}━━ ${BOLD}${longHeader.substring(0, 73)}…${BOLD_RESET} ━━${RESET}\n`,
        ]);
      });
    });
  });
});

describe("execGitDiff", () => {
  beforeEach(() => {
    setupTestContext();
  });

  describe("uses delta", () => {
    it("uses delta and three context lines by default", async () => {
      const commands: string[] = [];
      const options: unknown[] = [];
      mockExecaCalls(
        [{ stdout: "delta 0.18.2" }, { stdout: "diff output" }],
        commands,
        (_cmd, opts) => options.push(opts),
      );
      const result = await execGitDiff({
        tempFileBeforePath: "a",
        tempFileAfterPath: "b",
      });
      assert.deepStrictEqual(result, { stdout: "diff output", stderr: "" });
      assert.deepStrictEqual(commands, [
        "delta --version",
        "git diff --no-index --color=always -U3 a b | delta --paging=never --line-numbers --hunk-header-style=omit --file-style=omit",
      ]);
      assert.deepStrictEqual(options, [
        undefined,
        { shell: true, cwd: "/tmp", reject: false },
      ]);
    });

    it("includes the filename when requested", async () => {
      const commands: string[] = [];
      mockExecaCalls(
        [{ stdout: "delta 0.18.2" }, { stdout: "diff output" }],
        commands,
      );
      await execGitDiff({
        tempFileBeforePath: "a",
        tempFileAfterPath: "b",
        includeFilename: true,
      });
      assert.strictEqual(
        commands[1],
        "git diff --no-index --color=always -U3 a b | delta --paging=never --line-numbers --hunk-header-style=omit --file-style=normal",
      );
    });

    it("resolves when delta exits with code 1 (differences found)", async () => {
      mockExecaCalls([
        { stdout: "delta 0.18.2" },
        { error: fakeExecaError({ message: "diff failed", exitCode: 1 }) },
      ]);
      const result = await execGitDiff({
        tempFileBeforePath: "a",
        tempFileAfterPath: "b",
      });
      assert.deepStrictEqual(result, { stdout: "", stderr: "" });
    });

    it("returns the diff from the error output when delta exits with code 1", async () => {
      mockExecaCalls([
        { stdout: "delta 0.18.2" },
        {
          error: fakeExecaError({
            message: "diff failed",
            exitCode: 1,
            stdout: "delta diff output",
            stderr: "delta warning",
          }),
        },
      ]);
      const result = await execGitDiff({
        tempFileBeforePath: "a",
        tempFileAfterPath: "b",
      });
      assert.deepStrictEqual(result, {
        stdout: "delta diff output",
        stderr: "delta warning",
      });
    });
  });

  describe("plain git diff", () => {
    it("falls back to plain git diff when delta is not available", async () => {
      mockExecaCalls([
        { error: new Error("not found") },
        { stdout: "plain diff" },
      ]);
      const result = await execGitDiff({
        tempFileBeforePath: "a",
        tempFileAfterPath: "b",
      });
      assert.deepStrictEqual(result, { stdout: "plain diff", stderr: "" });
    });

    it("resolves when plain git diff exits with code 1 (differences found)", async () => {
      mockExecaCalls([
        { error: new Error("not found") },
        { error: fakeExecaError({ message: "diff failed", exitCode: 1 }) },
      ]);
      const result = await execGitDiff({
        tempFileBeforePath: "a",
        tempFileAfterPath: "b",
      });
      assert.deepStrictEqual(result, { stdout: "", stderr: "" });
    });

    it("returns the diff from the error output when plain git diff exits with code 1", async () => {
      mockExecaCalls([
        { error: new Error("not found") },
        {
          error: fakeExecaError({
            message: "diff failed",
            exitCode: 1,
            stdout: "plain diff output",
          }),
        },
      ]);
      const result = await execGitDiff({
        tempFileBeforePath: "a",
        tempFileAfterPath: "b",
      });
      assert.deepStrictEqual(result, {
        stdout: "plain diff output",
        stderr: "",
      });
    });

    it("resolves on plain git diff error with an unexpected low exit code", async () => {
      mockExecaCalls([
        { error: new Error("not found") },
        {
          error: fakeExecaError({ message: "unexpected failure", exitCode: 3 }),
        },
      ]);
      const result = await execGitDiff({
        tempFileBeforePath: "a",
        tempFileAfterPath: "b",
      });
      assert.deepStrictEqual(result, { stdout: "", stderr: "" });
    });
  });

  describe("rejects on errors", () => {
    it("rejects when delta exits with code 2 (usage error)", async () => {
      mockExecaCalls([
        { stdout: "delta 0.18.2" },
        {
          error: fakeExecaError({ message: "delta usage error", exitCode: 2 }),
        },
      ]);
      await assert.rejects(
        execGitDiff({ tempFileBeforePath: "a", tempFileAfterPath: "b" }),
        /delta usage error/,
      );
    });

    it("rejects when plain git diff exits with code 2 (usage error)", async () => {
      mockExecaCalls([
        { error: new Error("not found") },
        { error: fakeExecaError({ message: "usage error", exitCode: 2 }) },
      ]);
      await assert.rejects(
        execGitDiff({ tempFileBeforePath: "a", tempFileAfterPath: "b" }),
        /usage error/,
      );
    });

    it("rejects when git is not installed (plain git diff exit code 127)", async () => {
      mockExecaCalls([
        { error: new Error("not found") },
        {
          error: fakeExecaError({
            message: "git: command not found",
            exitCode: 127,
          }),
        },
      ]);
      await assert.rejects(
        execGitDiff({ tempFileBeforePath: "a", tempFileAfterPath: "b" }),
        /command not found/,
      );
    });

    it("rejects when plain git diff is killed by a signal (141)", async () => {
      mockExecaCalls([
        { error: new Error("not found") },
        { error: fakeExecaError({ message: "killed", exitCode: 141 }) },
      ]);
      await assert.rejects(
        execGitDiff({ tempFileBeforePath: "a", tempFileAfterPath: "b" }),
        /killed/,
      );
    });

    it("rejects on fatal plain git diff error", async () => {
      mockExecaCalls([
        { error: new Error("not found") },
        { error: fakeExecaError({ message: "fatal", exitCode: 128 }) },
      ]);
      await assert.rejects(
        execGitDiff({ tempFileBeforePath: "a", tempFileAfterPath: "b" }),
        /fatal/,
      );
    });

    it("rejects when the pipeline fails to spawn", async () => {
      mockExecaCalls([
        { stdout: "delta 0.18.2" },
        { error: fakeExecaError({ message: "spawn /bin/sh ENOENT" }) },
      ]);
      await assert.rejects(
        execGitDiff({ tempFileBeforePath: "a", tempFileAfterPath: "b" }),
        /ENOENT/,
      );
    });
  });
});

describe("terminal formatting", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  describe("executeBat", () => {
    beforeEach(() => {
      mock.restoreAll();
      actions.resetState();
      actions.config.setModel("test-model");
    });

    describe("uses the bat output", () => {
      it("outputs the content through bat when available", () => {
        actions.content.setBatAvailable(true);
        const commands: string[] = [];
        mockExecaSync([{ stdout: "# Hello" }], commands);

        const getWrites = mockStdoutWrites();

        executeBat("# Hello\n");

        assert.deepStrictEqual(getWrites(), ["# Hello\n"]);
        assert.deepStrictEqual(commands, [
          "bat --style=plain --color=always --language md --italic-text=always --paging=never -",
        ]);
      });

      it("prints bat stdout when stderr is empty", () => {
        actions.content.setBatAvailable(true);
        mockExecaSync([{ stdout: "bat-rendered" }]);

        const getWrites = mockStdoutWrites();

        executeBat("test content\n");

        assert.deepStrictEqual(getWrites(), ["bat-rendered\n"]);
      });
    });

    describe("falls back to plain text", () => {
      it("falls back to plain text when bat is not available", () => {
        actions.content.setBatAvailable(false);

        const getWrites = mockStdoutWrites();

        executeBat("test content\n");

        assert.deepStrictEqual(getWrites(), ["test content\n\n"]);
      });

      it("falls back to plain text when bat spawn fails", () => {
        actions.content.setBatAvailable(true);
        mockExecaSync([{ error: new Error("spawn failed") }]);

        const getWrites = mockStdoutWrites();

        executeBat("test content\n");

        assert.deepStrictEqual(getWrites(), [
          `${RED}‼ Falling back to plain text rendering, an error occurred when spawning \`bat\`: spawn failed${RESET}\n`,
          "test content\n\n",
        ]);
      });

      it("falls back to plain text when bat exits non-zero", () => {
        actions.content.setBatAvailable(true);
        mockExecaSync([
          {
            error: fakeExecaError({
              message: "Command failed with exit code 1: bat -",
              exitCode: 1,
              stderr: "bat error",
            }),
          },
        ]);

        const getWrites = mockStdoutWrites();

        executeBat("test content\n");

        assert.deepStrictEqual(getWrites(), [
          `${RED}‼ Falling back to plain text rendering, an error occurred when spawning \`bat\`: Command failed with exit code 1: bat -${RESET}\n`,
          "test content\n\n",
        ]);
      });

      it("falls back to plain text when bat writes stderr", () => {
        actions.content.setBatAvailable(true);
        mockExecaSync([{ stdout: "bat-rendered", stderr: "bat warning" }]);

        const getWrites = mockStdoutWrites();

        executeBat("test content\n");

        assert.deepStrictEqual(getWrites(), [
          `${RED}‼ Falling back to plain text rendering, an error occurred when spawning \`bat\`: bat warning${RESET}\n`,
          "test content\n\n",
        ]);
      });
    });
  });
});

describe("prompt fence", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("prints the yellow Input fence and records it on screen", () => {
    const getWrites = mockStdoutWrites();

    printPromptFence();

    assert.deepStrictEqual(getWrites(), [
      `${YELLOW}━━ ${BOLD}Input${BOLD_RESET} ━━${RESET}\n`,
    ]);
    assert.strictEqual(getState().terminal.canErasePromptFence, true);
  });

  it("erases the fence and the empty prompt line", () => {
    printPromptFence();
    const getWrites = mockStdoutWrites();

    erasePromptFence();

    assert.deepStrictEqual(getWrites(), ["\x1b[1A\x1b[0J\x1b[1A\x1b[0J"]);
    assert.strictEqual(getState().terminal.canErasePromptFence, false);
  });

  it("writes nothing when no fence is on screen", () => {
    const getWrites = mockStdoutWrites();

    erasePromptFence();

    assert.deepStrictEqual(getWrites(), []);
  });

  it("writes nothing when stdout is not a tty", () => {
    mock.method(processDeps.stdout, "isTTY", () => false);
    printPromptFence();
    const getWrites = mockStdoutWrites();

    erasePromptFence();

    assert.deepStrictEqual(getWrites(), []);
    assert.strictEqual(getState().terminal.canErasePromptFence, false);
  });

  it("erases only once", () => {
    printPromptFence();
    erasePromptFence();
    const getWrites = mockStdoutWrites();

    erasePromptFence();

    assert.deepStrictEqual(getWrites(), []);
  });
});

describe("printMailTurn", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("prints the blue label and then the bat-rendered answer", () => {
    actions.content.setBatAvailable(true);
    mockExecaSync([{ stdout: "bat-rendered" }]);
    const getWrites = mockStdoutWrites();

    printMailTurn("the answer\n");

    assert.deepStrictEqual(getWrites(), [
      `${BLUE}Mail turn:${RESET}\n`,
      "bat-rendered\n",
    ]);
  });

  it("falls back to the plain answer when bat is unavailable", () => {
    actions.content.setBatAvailable(false);
    const getWrites = mockStdoutWrites();

    printMailTurn("the answer\n");

    assert.deepStrictEqual(getWrites(), [
      `${BLUE}Mail turn:${RESET}\n`,
      "the answer\n\n",
    ]);
  });

  it("leaves the pending ding armed because a mail turn prints without a pager", async () => {
    actions.config.setDingOnIdle(true);
    actions.content.setBatAvailable(false);
    const getWrites = mockStdoutWrites();
    const timeouts = mockSetTimeout();
    armDing();

    printMailTurn("the answer\n");
    await fireTimeout(timeouts[0]);

    assert.deepStrictEqual(getWrites(), [
      `${BLUE}Mail turn:${RESET}\n`,
      "the answer\n\n",
      "\u0007",
    ]);
  });

  it("writes nothing for an empty answer", () => {
    actions.content.setBatAvailable(false);
    const getWrites = mockStdoutWrites();

    printMailTurn("");

    assert.deepStrictEqual(getWrites(), []);
  });
});

describe("headless output", () => {
  beforeEach(() => {
    setupTestContext();
    actions.terminal.setIsHeadless(true);
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("writes the answer to stdout and nothing else", () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();

    print.headless("the answer");

    assert.deepStrictEqual(getWrites(), ["the answer"]);
    assert.deepStrictEqual(getStderrWrites(), []);
  });

  it("writes nothing to stdout when the session is silent", () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    actions.terminal.setIsSilent(true);

    print.headless("the answer");
    print.error("a failure");

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getStderrWrites(), [`${RED}‼ a failure${RESET}\n`]);
  });

  it("writes nothing for an empty answer", () => {
    const getWrites = mockStdoutWrites();

    print.headless("");

    assert.deepStrictEqual(getWrites(), []);
  });

  it("suppresses every informative print on stdout", () => {
    const getWrites = mockStdoutWrites();

    print.info("hidden");
    print.plain("hidden");
    print.doing("hidden");
    print.infoSubtle("hidden");
    print.tool("hidden");

    assert.deepStrictEqual(getWrites(), []);
  });

  it("writes warnings and errors to stderr", () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();

    print.warning("careful");
    print.error("broken");

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getStderrWrites(), [
      `${YELLOW}▲ careful${RESET}\n`,
      `${RED}‼ broken${RESET}\n`,
    ]);
  });

  it("routes a diagnostic print to stderr whatever its colour", () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();
    const diagnosticPrint = buildColorPrint(">!", { isDiagnostic: true });

    diagnosticPrint("careful", "blue");

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getStderrWrites(), [`${BLUE}>! careful${RESET}\n`]);
  });

  it("suppresses a red print that is not diagnostic", () => {
    const getWrites = mockStdoutWrites();
    const getStderrWrites = mockStderrWrites();

    buildColorPrint()("hidden", "red");

    assert.deepStrictEqual(getWrites(), []);
    assert.deepStrictEqual(getStderrWrites(), []);
  });

  it("does not start a loading state", () => {
    startLoadingState();

    assert.strictEqual(getState().terminal.loadingStateTimeout, null);
  });
});

describe("initializing loading state", () => {
  afterEach(() => {
    mock.restoreAll();
  });

  beforeEach(() => {
    setupTestContext();
  });

  it("writes the label after every frame while initializing", () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);
    actions.terminal.setIsInitializing(true);
    actions.config.setLoadingStateFrames(["a", "b"]);

    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    startLoadingState();
    callbacks.forEach((cb) => cb());
    stopLoadingState();

    assert.deepStrictEqual(getWrites(), [
      "\ra Initializing… (type to queue a message)",
      "\rb Initializing… (type to queue a message)",
      "\r                                         \r",
    ]);
  });

  it("writes no label outside initialization", () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);

    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    startLoadingState();

    assert.deepStrictEqual(getWrites(), ["\r|"]);
  });

  it("writes the initializing line from startInitializingLoadingState", () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);
    actions.terminal.setIsInitializing(true);

    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    startInitializingLoadingState();

    assert.deepStrictEqual(getWrites(), [
      "\r| Initializing… (type to queue a message)",
    ]);
  });

  it("degrades the ellipsis of the initializing line in ascii mode", () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);
    actions.terminal.setIsInitializing(true);
    actions.config.setAsciiOnly(true);

    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    startInitializingLoadingState();

    assert.deepStrictEqual(getWrites(), [
      "\r| Initializing~ (type to queue a message)",
    ]);
  });

  it("erases the initializing line and prints its total duration", () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);
    actions.terminal.setIsInitializing(true);
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    mock.method(process.hrtime, "bigint", () => BigInt(1_000_000_000));
    const startTime = startInitializingLoadingState();
    mock.method(process.hrtime, "bigint", () => BigInt(1_234_567_890));
    finishInitializingLoadingState(startTime);

    assert.deepStrictEqual(getWrites(), [
      "\r| Initializing… (type to queue a message)",
      "\r                                         \r",
      `${GREEN}Initialized in 234.567ms${RESET}\n`,
    ]);
  });

  it("keeps the initializing line but prints no duration when suppressStartupDurations is set", () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);
    actions.terminal.setIsInitializing(true);
    actions.config.setSuppressStartupDurations(true);
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    const startTime = startInitializingLoadingState();
    finishInitializingLoadingState(startTime);

    assert.deepStrictEqual(getWrites(), [
      "\r| Initializing… (type to queue a message)",
      "\r                                         \r",
    ]);
  });

  it("restores the label after a print interrupts the loading state", () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);
    actions.terminal.setIsInitializing(true);
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    startLoadingState();
    print.info("interrupted");

    assert.deepStrictEqual(getWrites(), [
      "\r| Initializing… (type to queue a message)",
      "\r                                         \r",
      `${BLUE}interrupted${RESET}\n`,
      "\r| Initializing… (type to queue a message)",
    ]);
  });

  it("restores the initializing line after a non-blocking process ends", async () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);
    actions.terminal.setIsInitializing(true);
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });
    startInitializingLoadingState();

    await wrapToOpenNonBlockingProcess(() => Promise.resolve(null), {
      closeStdinGate: true,
    });

    assert.deepStrictEqual(getWrites(), [
      "\r| Initializing… (type to queue a message)",
      "\r                                         \r",
      "\r| Initializing… (type to queue a message)",
    ]);
  });

  it("starts no loading state when initialization ends while the editor is open", async () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);
    actions.terminal.setIsInitializing(true);
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });
    const startTime = startInitializingLoadingState();

    await wrapToOpenNonBlockingProcess(
      () => {
        actions.terminal.setIsInitializing(false);
        finishInitializingLoadingState(startTime);
        return Promise.resolve(null);
      },
      { closeStdinGate: true },
    );

    assert.deepStrictEqual(getWrites(), [
      "\r| Initializing… (type to queue a message)",
      "\r                                         \r",
      `${GREEN}Initialized in 0.0ms${RESET}\n`,
    ]);
    assert.strictEqual(getState().terminal.loadingStateTimeout, null);
  });

  it("starts no loading state after a non-blocking process when none was active", async () => {
    const callbacks = mockSetInterval();
    mockClearInterval(callbacks);
    const getWrites = mockStdoutWrites({ includeSpinnerFrames: true });

    await wrapToOpenNonBlockingProcess(() => Promise.resolve(null), {
      closeStdinGate: true,
    });

    assert.deepStrictEqual(getWrites(), []);
    assert.strictEqual(getState().terminal.loadingStateTimeout, null);
  });
});

describe("wrapToOpenNonBlockingProcess", () => {
  beforeEach(() => {
    setupTestContext();
  });

  afterEach(() => {
    mock.restoreAll();
  });

  it("closes the stdin gate for the callback and opens it afterwards", async () => {
    const gatesDuringCallback: boolean[] = [];

    await wrapToOpenNonBlockingProcess(
      () => {
        gatesDuringCallback.push(getState().terminal.isStdinGateClosed);
        return Promise.resolve(null);
      },
      { closeStdinGate: true },
    );

    assert.deepStrictEqual(gatesDuringCallback, [true]);
    await flushPromises();
    assert.strictEqual(getState().terminal.isStdinGateClosed, false);
  });

  it("reopens the stdin gate a tick after resuming stdin", async () => {
    await wrapToOpenNonBlockingProcess(() => Promise.resolve(null), {
      closeStdinGate: true,
    });

    assert.strictEqual(getState().terminal.isStdinGateClosed, true);

    await flushPromises();

    assert.strictEqual(getState().terminal.isStdinGateClosed, false);
  });

  it("pauses stdin while the callback runs when it closes the gate", async () => {
    const calls = mockStdinPauseResume();
    const callsDuringCallback: ("pause" | "resume")[][] = [];

    await wrapToOpenNonBlockingProcess(
      () => {
        callsDuringCallback.push([...calls]);
        return Promise.resolve(null);
      },
      { closeStdinGate: true },
    );

    assert.deepStrictEqual(callsDuringCallback, [["pause"]]);
    assert.deepStrictEqual(calls, ["pause", "resume"]);
  });

  it("leaves stdin flowing when the caller keeps the gate open", async () => {
    const calls = mockStdinPauseResume();

    await wrapToOpenNonBlockingProcess(() => Promise.resolve(null), {
      closeStdinGate: false,
    });

    assert.deepStrictEqual(calls, []);
  });

  it("leaves the stdin gate open when the caller keeps it open", async () => {
    const gatesDuringCallback: boolean[] = [];

    await wrapToOpenNonBlockingProcess(
      () => {
        gatesDuringCallback.push(getState().terminal.isStdinGateClosed);
        return Promise.resolve(null);
      },
      { closeStdinGate: false },
    );

    assert.deepStrictEqual(gatesDuringCallback, [false]);
    assert.strictEqual(getState().terminal.isStdinGateClosed, false);
  });

  it("keeps the prompt fence when it closes the gate", async () => {
    printPromptFence();
    const getWrites = mockStdoutWrites();

    await wrapToOpenNonBlockingProcess(() => Promise.resolve(null), {
      closeStdinGate: true,
    });

    assert.deepStrictEqual(getWrites(), []);
    assert.strictEqual(getState().terminal.canErasePromptFence, true);
  });

  it("keeps the prompt fence when it leaves the gate open", async () => {
    printPromptFence();
    const getWrites = mockStdoutWrites();

    await wrapToOpenNonBlockingProcess(() => Promise.resolve(null), {
      closeStdinGate: false,
    });

    assert.deepStrictEqual(getWrites(), []);
    assert.strictEqual(getState().terminal.canErasePromptFence, true);
  });
});
