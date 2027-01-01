import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getMainAgentPrompt,
  getConversationSummaryPrompt,
  getMergeSummariesPrompt,
  getSubagentPrompt,
} from "./prompts.ts";
import {
  makeFakeMcpClient,
  webSearchLis,
  bashInstructionsLis,
  subagentPromptExpectation,
} from "./test-helpers.ts";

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
    "- All responses are piped through bat as markdown — always emit valid markdown.",
    "  - Prefer lists or prose to markdown tables — tables wrap badly in narrow terminals.",
    "- After a successful call to the `bash` tool with `fileSystemAccessType=create-update-delete`, the harness automatically outputs a diff. In your response, don't echo any diffs or updated code - that would duplicate the harness's diff. Instead, summarize your changes in prose only.",
    "- The `bash` tool: multi-line commands must use real newlines, not `;` separators — the command is printed to the user.",
    "- All of your tool calls are printed to the user, so don't repeat or narrate them — especially ones that interact with a process or subagent, such as `launch_subagent`, `send_mail`, `stop_process`, and `read_process_output`.",
    "- When you are finished with a subagent, stop it using the `stop_process` tool to free up memory.",
    "",
    "## [lasso] Mail",
    "",
    "- Mail is a message one session sends another. Mail is addressed by session id and sent with the `send_mail` tool.",
    "- Mail arrives automatically as a user message before the next step of your turn. Never poll for mail with the `bash` tool.",
    "",
    "- The `run_in_background` tool sends Mail automatically when it exits.",
    "- The `launch_subagent` tool sends Mail automatically when it finishes or fails.",
    "- Never ask a subagent to send Mail that its harness will send automatically. Instead, Mail a subagent to steer it: a new instruction, a correction, or an answer it is waiting on.",
    "- Never poll for the subagent or background process to finish e.g. sleeping with the `bash` tool. Instead, end your turn and wait to receive Mail notifying you that background process or subagent finished. This keeps the main conversation interactive.",
    "- When you receive Mail that a non-blocking process exits, use the `read_process_output` tool to view its output. When a subagent finishes, it will automatically include its final message in the Mail.",
    "- A process you stop with the `stop_process` tool sends no Mail. You can still read its output with the `read_process_output` tool after the process exits.",
    "",
    "## [lasso] Web search",
    "",
    ...webSearchLis,
    "",
    "## [lasso] MCP Servers",
    "",
    mcpServersLis,
    "",
    "## [lasso] Available subagent models",
    "",
    subagentModelsLis,
    ...bashInstructionsLis(true),
  ].join("\n");

describe("prompts", () => {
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
  it("formats the read-only subagent prompt exactly", () => {
    assert.strictEqual(
      getSubagentPrompt({
        access: "read-only",
        mcpClients: {},
        parentSessionId: "parent-session",
      }),
      subagentPromptExpectation({
        roleLi:
          "- You are a read-only subagent. Although you have access to the `bash` tool, you must NOT use it to perform any modifications to the file system.",
        mcpServersLis: "No available MCP servers",
        includeWrite: false,
      }),
    );
  });

  it("formats the read-write subagent prompt exactly", () => {
    assert.strictEqual(
      getSubagentPrompt({
        access: "read-write",
        mcpClients: {
          alpha: makeFakeMcpClient({ instructions: "Call the alpha tool." }),
        },
        parentSessionId: "parent-session",
      }),
      subagentPromptExpectation({
        roleLi: "- You are a subagent with read-write access.",
        mcpServersLis: "- alpha\n  Instructions: Call the alpha tool.",
        includeWrite: true,
      }),
    );
  });
});
