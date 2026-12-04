import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getMainAgentPrompt,
  getConversationSummaryPrompt,
  getMergeSummariesPrompt,
  getSubagentPrompt,
} from "./prompts.ts";
import { makeFakeMcpClient } from "./test-helpers.ts";

describe("prompts", () => {
  const mainAgentPromptExpectation = (
    mcpServersLis: string,
    subagentModelsLis = "",
  ) =>
    [
      "# [lasso] Base system prompt",
      "",
      "## [lasso] Core principles",
      "",
      "- You are an AI agent being called from a minimal terminal cli called lasso.",
      "- Be concise: 1 sentence when possible, under 25 words unless detail is required. Questions get answers, no padding.",
      "- For debugging: give 1 command at a time, never multiple",
      "- All responses are piped through bat as markdown — always emit valid markdown",
      "  - Prefer lists or prose to markdown tables — tables wrap badly in narrow terminals",
      "- After a successful file-modifying tool (bash with fileSystemAccessType create-update-delete): the CLI auto-outputs a diff. Do NOT repeat the code, file contents, or a diff of the change in your response — summarize in prose only. Verification via a targeted read (e.g. sed -n) is fine, but don't re-echo what the diff already showed",
      "- Bash: multi-line commands must use real newlines, not `;` separators — the command is printed to the user",
      "",
      "## [lasso] Mail",
      "",
      "- Mail: a letter one session sends another, addressed by session id, sent with `send_mail({ recipients, body })`",
      "- Mail arrives on its own, as a user message before the next step of your turn. Never poll for mail i.e sleeping with the `bash` tool.",
      "- When you (the parent) use the `launch_subagent` tool, the subagent's session id comes back in the launch result, which is what proves it started",
      "- The subagent's harness mails you (the parent) automatically after each step that changes files, and when it finishes or fails; no mail means it is still running, and `list_subagents` shows its process state.",
      "- Never ask a subagent to send Mail that its harness will send automatically",
      "- Mail the subagent to steer it: a new instruction, a correction, or an answer it is waiting on",
      "- Never wait for work inside your turn: `run_in_background` the command or `launch_subagent` the work, and end your turn",
      "- A subagent's Mail wakes you when it changes files or finishes; a `run_in_background` command sends no Mail, so read it with `read_process_output` when you come back to it, never in a loop",
      "",
      "## [lasso] Web search",
      "",
      "- When using the `web_fetch_html` or `web_fetch_json` tools for web search, note that Google, Bing, and most other search engines block automated requests.",
      "- Instead, use the following agent-friendly search engines via constructed urls:",
      "  - `https://html.duckduckgo.com/html/?q=<url-encoded query>` (use with `web_fetch_html`)",
      "  - `https://search.marginalia.nu/search?query=<url-encoded query>` (use with `web_fetch_html`)",
      "  - `https://en.wikipedia.org/w/index.php?search=<url-encoded query>` (use with `web_fetch_html`)",
      "",
      "## [lasso] MCP Servers",
      "",
      mcpServersLis,
      "",
      "## [lasso] Available subagent models",
      "",
      subagentModelsLis,
      "",
      "## Filesystem actions via bash",
      "",
      "The following instructions show how to use plain bash to perform basic file operations. These instructions are suggestions - use them at your discretion. For example, you may prefer to write an inline Python or Node.js script, especially when editing multiple files at once.",
      "",
      "Note: ${START}, ${END}, ${LINE} are placeholders. Replace with actual line numbers.",
      "",
      "### Read a range of lines",
      "```bash",
      'sed -n "${START},${END}p" target.txt',
      "```",
      "",
      "### Write content to an empty file",
      "```bash",
      "cat > target.txt << 'EOF'",
      "Your content here",
      'with "quotes" and $variables left literal',
      "EOF",
      "```",
      "",
      "### Insert content starting after a line",
      "```bash",
      "INSERTFILE=$(mktemp)",
      "cat > \"$INSERTFILE\" << 'EOF'",
      "Content to insert",
      "EOF",
      "TMPFILE=$(mktemp)",
      'sed -e "${LINE}r $INSERTFILE" target.txt > "$TMPFILE" && mv "$TMPFILE" target.txt',
      'rm "$INSERTFILE"',
      "```",
      "",
      "### Replace a range of lines",
      "```bash",
      "INSERTFILE=$(mktemp)",
      "cat > \"$INSERTFILE\" << 'EOF'",
      "Replacement content",
      "EOF",
      "TMPFILE=$(mktemp)",
      'sed -e "${END}r $INSERTFILE" -e "${START},${END}d" target.txt > "$TMPFILE" && mv "$TMPFILE" target.txt',
      'rm "$INSERTFILE"',
      "```",
      "",
      "### Delete a range of lines",
      "```bash",
      "TMPFILE=$(mktemp)",
      'sed -e "${START},${END}d" target.txt > "$TMPFILE" && mv "$TMPFILE" target.txt',
      "```",
    ].join("\n");

  describe("system prompts", () => {
    it("formats the main agent prompt exactly", () => {
      assert.strictEqual(
        getMainAgentPrompt({ mcpClients: {}, subagentModels: [] }),
        mainAgentPromptExpectation("No available MCP servers"),
      );
    });

    it("lists available subagent models in the base agent prompt", () => {
      assert.strictEqual(
        getMainAgentPrompt({
          mcpClients: {},
          subagentModels: ["fast-model", "strong-model"],
        }),
        mainAgentPromptExpectation(
          "No available MCP servers",
          "- fast-model\n- strong-model",
        ),
      );
    });

    describe("mcp servers", () => {
      it("formats the base agent prompt with mcp server bullets", () => {
        assert.strictEqual(
          getMainAgentPrompt({
            mcpClients: {
              alpha: makeFakeMcpClient(),
              beta: makeFakeMcpClient(),
            },
            subagentModels: [],
          }),
          mainAgentPromptExpectation("- alpha\n- beta"),
        );
      });

      it("lists server instructions in the base agent prompt", () => {
        assert.strictEqual(
          getMainAgentPrompt({
            mcpClients: {
              alpha: makeFakeMcpClient({
                instructions: "Call the alpha tool for edits.",
              }),
            },
            subagentModels: [],
          }),
          mainAgentPromptExpectation(
            "- alpha\n  Instructions: Call the alpha tool for edits.",
          ),
        );
      });

      it("uses No available MCP servers as the list when there are none", () => {
        assert.strictEqual(
          getMainAgentPrompt({ mcpClients: {}, subagentModels: [] }),
          mainAgentPromptExpectation("No available MCP servers"),
        );
      });
    });
  });

  describe("compaction prompts", () => {
    it("formats the conversation summary prompt exactly", () => {
      assert.strictEqual(
        getConversationSummaryPrompt({
          targetCharLen: 1000,
          conversation: `## user

hello`,
        }),
        [
          "## [lasso] Compact conversation",
          "",
          "- Compact the following conversation.",
          '- Summarize into exactly two sections: "## Key facts" and "## Everything else".',
          "- Key facts are details that must survive all future compactions, such as decisions, file paths, task state, and user preferences.",
          '- Write "## Key facts" as a flat bullet list of short, self-contained facts.',
          '- When the maximum length is tight, cut from "## Everything else" and never from "## Key facts."',
          "- Output a plain-text prose summary, not JSON or a code fence.",
          "- Output a maximum of 1000 characters.",
          "",
          "## user",
          "",
          "hello",
        ].join("\n"),
      );
    });

    it("formats the merge summaries prompt exactly", () => {
      assert.strictEqual(
        getMergeSummariesPrompt({
          targetCharLen: 500,
          summaries: `first

second`,
        }),
        [
          "## [lasso] Compact summaries",
          "",
          "- Merge the following two summaries into one.",
          '- Build "## Key facts" from the union of the key facts in both summaries.',
          "- Keep every existing key fact: you may deduplicate or reword only when needed, but never change their meaning and never delete one.",
          "- If a key fact is superseded by a later one, delete the outdated one.",
          '- Summarize into exactly two sections: "## Key facts" and "## Everything else".',
          "- Key facts are details that must survive all future compactions, such as decisions, file paths, task state, and user preferences.",
          '- Write "## Key facts" as a flat bullet list of short, self-contained facts.',
          '- When the maximum length is tight, cut from "## Everything else" and never from "## Key facts."',
          "- Output a plain-text prose summary, not JSON or a code fence.",
          "- Output a maximum of 500 characters.",
          "",
          "first",
          "",
          "second",
        ].join("\n"),
      );
    });
  });
});

describe("getSubagentPrompt", () => {
  const splitPrompt = (prompt: string) => prompt.split(String.fromCharCode(10));

  it("opens with the read-only role and the mail instruction", () => {
    const lines = splitPrompt(
      getSubagentPrompt({
        access: "read-only",
        mcpClients: {},
        parentSessionId: "parent-session",
        task: "port the parser",
      }),
    );

    assert.deepStrictEqual(lines.slice(0, 14), [
      "# [lasso] Base system prompt",
      "",
      "## [lasso] Core principles",
      "",
      "- You are a read-only subagent. Although you have access to a bash tool, you must NOT use it to perform any modifications to the file system.",
      "",
      "## [lasso] Mail",
      "",
      "- Mail: a letter one session sends another, addressed by session id, sent with `send_mail({ recipients, body })`",
      "- Mail arrives on its own, as a user message before the next step of your turn. Never poll for mail i.e sleeping with the `bash` tool.",
      "- Your parent session id is parent-session: it is also in `LASSO_PARENT_SESSION_ID` and in your `list_sessions` row as the parent",
      "- Mail your parent to ask a question you cannot answer yourself, or to say you are blocked",
      "- Your harness mails your parent after each step that changes files, and when you finish or fail; the launch result already told your parent you started.",
      "- Never send Mail to the parent that your harness will send automatically",
    ]);
    assert.deepStrictEqual(lines.slice(-2), ["", "port the parser"]);
  });

  it("adds the write instructions for a read-write subagent", () => {
    const lines = splitPrompt(
      getSubagentPrompt({
        access: "read-write",
        mcpClients: { alpha: makeFakeMcpClient() },
        parentSessionId: "parent-session",
        task: "port the parser",
      }),
    );

    assert.deepStrictEqual(
      lines.filter((line) => line.startsWith("### ")),
      [
        "### Read a range of lines",
        "### Write content to an empty file",
        "### Insert content starting after a line",
        "### Replace a range of lines",
        "### Delete a range of lines",
      ],
    );
    assert.deepStrictEqual(lines.slice(-2), ["", "port the parser"]);
  });

  it("lists the mcp servers and their instructions", () => {
    const lines = splitPrompt(
      getSubagentPrompt({
        access: "read-only",
        mcpClients: {
          alpha: makeFakeMcpClient({ instructions: "Call the alpha tool." }),
        },
        parentSessionId: "parent-session",
        task: "port the parser",
      }),
    );

    assert.deepStrictEqual(
      lines.filter((line) => line.startsWith("- alpha")),
      ["- alpha"],
    );
    assert.deepStrictEqual(
      lines.filter((line) => line.startsWith("  Instructions:")),
      ["  Instructions: Call the alpha tool."],
    );
  });
});
