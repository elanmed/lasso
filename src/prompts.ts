import { type MCPClient } from "@ai-sdk/mcp";

type MCPClients = Record<string, MCPClient>;

const writeInstructions = `### Write content to an empty file
\`\`\`bash
cat > target.txt << 'EOF'
Your content here
with "quotes" and $variables left literal
EOF
\`\`\`

### Insert content starting after a line
\`\`\`bash
INSERTFILE=$(mktemp)
cat > "$INSERTFILE" << 'EOF'
Content to insert
EOF
TMPFILE=$(mktemp)
sed -e "\${LINE}r $INSERTFILE" target.txt > "$TMPFILE" && mv "$TMPFILE" target.txt
rm "$INSERTFILE"
\`\`\`

### Replace a range of lines
\`\`\`bash
INSERTFILE=$(mktemp)
cat > "$INSERTFILE" << 'EOF'
Replacement content
EOF
TMPFILE=$(mktemp)
sed -e "\${END}r $INSERTFILE" -e "\${START},\${END}d" target.txt > "$TMPFILE" && mv "$TMPFILE" target.txt
rm "$INSERTFILE"
\`\`\`

### Delete a range of lines
\`\`\`bash
TMPFILE=$(mktemp)
sed -e "\${START},\${END}d" target.txt > "$TMPFILE" && mv "$TMPFILE" target.txt
\`\`\``;

const readInstructions = `### Read a range of lines
\`\`\`bash
sed -n "\${START},\${END}p" target.txt
\`\`\``;

const bashIntroHeadingTwo = `## Filesystem actions via bash

The following instructions show how to use plain bash to perform basic file operations. These instructions are suggestions - use them at your discretion. For example, you may prefer to write an inline Python or Node.js script, especially when editing multiple files at once.

Note: \${START}, \${END}, \${LINE} are placeholders. Replace with actual line numbers.`;

const headingOne = `# [lasso] Base system prompt`;

const corePrinciplesHeading = `## [lasso] Core principles`;

const mcpHeadingTwo = `## [lasso] MCP Servers`;

const getMcpLis = (mcpClients: MCPClients) => {
  if (Object.keys(mcpClients).length === 0) {
    return `No available MCP servers`;
  }

  return Object.entries(mcpClients)
    .map(([name, client]) => {
      const line = `- ${name}`;
      const lines = [line];
      if (client.instructions !== undefined) {
        lines.push(`  Instructions: ${client.instructions}`);
      }
      return lines.join("\n");
    })
    .join("\n");
};

const subagentModelsHeadingTwo = `## [lasso] Available subagent models`;

const getSubagentModelsLis = (subagentModels: string[]) =>
  subagentModels.map((model) => `- ${model}`).join("\n");

const mailHeadingTwo = `## [lasso] Mail`;

const mailLis = `- Mail: a letter one session sends another. Mail is addressed by session id and sent with the \`send_mail\` tool, which takes \`{ recipients, body }\`.
- Mail arrives automatically as a user message before the next step of your turn. Never poll for mail with the \`bash\` tool.`;

const mainAgentMailLis = `- The subagent's harness mails you (the parent) automatically after each step that changes files, and when it finishes or fails. The \`list_subagents\` tool can be run at any time to show its process state.
- Never ask a subagent to send Mail that its harness will send automatically.
- Mail the subagent to steer it: a new instruction, a correction, or an answer it is waiting on.
- Use the \`run_in_background\` tool for a command, or the \`launch_subagent\` tool for a task, then end your turn. Both send Mail automatically: the process sends Mail when it ends on its own, and the subagent sends Mail after each step that changes files and when it finishes or fails.
- Never poll for that Mail. When you receive Mail that a non-blocking process finishes, use the \`read_process_output\` tool to view its output. Do NOT use the \`read_process_output\` tool in a loop - wait for the Mail that it's finished. When a subagent finishes, it will automatically include its final message in the Mail.
- A process you stop with the \`stop_process\` tool sends no Mail. You can read its output with the \`read_process_output\` tool after the process exits.`;

const webSearchHeadingTwo = `## [lasso] Web search`;

const webSearchLis = `- When using the \`web_fetch_html\` tool or the \`web_fetch_json\` tool for web search, note that Google, Bing, and most other search engines block automated requests.
- Instead, use the following agent-friendly search engines via constructed urls.
  - \`https://html.duckduckgo.com/html/?q=<url-encoded query>\` (use with the \`web_fetch_html\` tool).
  - \`https://search.marginalia.nu/search?query=<url-encoded query>\` (use with the \`web_fetch_html\` tool).
  - \`https://en.wikipedia.org/w/index.php?search=<url-encoded query>\` (use with the \`web_fetch_html\` tool).`;

export const getMainAgentPrompt = ({
  mcpClients,
  subagentModels,
}: {
  mcpClients: MCPClients;
  subagentModels: string[];
}) => `${headingOne}

${corePrinciplesHeading}

- You are an AI agent being called from a minimal terminal cli called lasso.
- Be concise: 1 sentence when possible, under 25 words unless detail is required. Questions get answers, no padding.
- For debugging: give 1 command at a time, never multiple.
- All responses are piped through bat as markdown — always emit valid markdown.
  - Prefer lists or prose to markdown tables — tables wrap badly in narrow terminals.
- After a successful file-modifying call to the \`bash\` tool (fileSystemAccessType create-update-delete): the CLI auto-outputs a diff. Do NOT repeat the code, file contents, or a diff of the change in your response — summarize in prose only. Verification via a targeted read (e.g. sed -n) is fine, but don't re-echo what the diff already showed.
- The \`bash\` tool: multi-line commands must use real newlines, not \`;\` separators — the command is printed to the user.

${mailHeadingTwo}

${mailLis}
${mainAgentMailLis}

${webSearchHeadingTwo}

${webSearchLis}

${mcpHeadingTwo}

${getMcpLis(mcpClients)}

${subagentModelsHeadingTwo}

${getSubagentModelsLis(subagentModels)}

${bashIntroHeadingTwo}

${readInstructions}

${writeInstructions}`;

const getSubagentRoleLi = (access: "read-only" | "read-write") => {
  if (access === "read-only") {
    return `- You are a read-only subagent. Although you have access to the \`bash\` tool, you must NOT use it to perform any modifications to the file system.`;
  }

  return `- You are a subagent with read-write access.`;
};

const getSubagentMailLis = (
  parentSessionId: string,
) => `- Your parent session id is ${parentSessionId}: it is also in \`LASSO_PARENT_SESSION_ID\` and in the row the \`list_sessions\` tool shows as your parent.
- Mail your parent to ask a question you cannot answer yourself, or to say you are blocked.
- Your harness mails your parent after each step that changes files, and when you finish or fail; the launch result already told your parent you started.
- Never send Mail to the parent that your harness will send automatically.`;

export const getSubagentPrompt = ({
  access,
  mcpClients,
  parentSessionId,
  task,
}: {
  access: "read-only" | "read-write";
  mcpClients: MCPClients;
  parentSessionId: string;
  task: string;
}) => `${headingOne}

${corePrinciplesHeading}

${getSubagentRoleLi(access)}

${mailHeadingTwo}

${mailLis}
${getSubagentMailLis(parentSessionId)}

${webSearchHeadingTwo}

${webSearchLis}

${mcpHeadingTwo}

${getMcpLis(mcpClients)}

${bashIntroHeadingTwo}

${readInstructions}${
  access === "read-only"
    ? ""
    : `

${writeInstructions}`
}

${task}`;

const sharedLis = `- Summarize into exactly two sections: "## Key facts" and "## Everything else".
- Key facts are details that must survive all future compactions, such as decisions, file paths, task state, and user preferences.
- Write "## Key facts" as a flat bullet list of short, self-contained facts.
- When the maximum length is tight, cut from "## Everything else" and never from "## Key facts."
- Output a plain-text prose summary, not JSON or a code fence.`;

const getMaxLenLi = (targetCharLen: number) =>
  `- Output a maximum of ${String(targetCharLen)} characters.`;

export const getConversationSummaryPrompt = ({
  targetCharLen,
  conversation,
}: {
  targetCharLen: number;
  conversation: string;
}) => {
  return `## [lasso] Compact conversation

- Compact the following conversation.
${sharedLis}
${getMaxLenLi(targetCharLen)}

${conversation}`;
};

export const getMergeSummariesPrompt = ({
  targetCharLen,
  summaries,
}: {
  targetCharLen: number;
  summaries: string;
}) => {
  return `## [lasso] Compact summaries

- Merge the following two summaries into one.
- Build "## Key facts" from the union of the key facts in both summaries.
- Keep every existing key fact: you may deduplicate or reword only when needed, but never change their meaning and never delete one.
- If a key fact is superseded by a later one, delete the outdated one.
${sharedLis}
${getMaxLenLi(targetCharLen)}

${summaries}`;
};
