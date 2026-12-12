# `lasso`

_A minimal agent harness to rein in your llm_

![logo](./logo.png)

## Features

- **Minimal**: ~11,000 lines of source code, ~26,200 lines of tests
- **Simple architecture**:
  - Responses are piped through `bat` to render markdown
  - Multi-line input is supported by spawning a non-blocking editor of your choice
  - Messages can be queued by typing a custom delimiter (default `..`) on its own line in the spawned editor
  - Subagents are headless lasso instances
- **Feature-rich interactions**:
  - Tool calls and LLM responses can be interrupted with `<C-c>`, which redraws the prompt
    - Executing `/steer` skips the prompt and triggers the next LLM call using the editor's current content
  - Prefix an input with `!` to execute it directly as bash
  - Record non-blocking audio transcriptions with `/record`
  - Typing while Node's Readline is busy, and the `edit` and `paste` keymaps, automatically open a non-blocking editor to queue a message, including while `lasso` initializes
- **Tools**: 15 built-in tools, plus tools exposed by configured MCP servers
  - The agent is given instructions on how to perform filesystem operations via the bash tool
  - File edits made through the bash tool are shown as diffs, rendered with `delta` when available
- **Multiple providers**: Anthropic, OpenAI, Google, or OpenAI-compatible APIs
- **MCP support**: Connect HTTP, SSE, and stdio servers
- **AGENTS.md support**: The root file is included in context, nested files are internally represented as skills
- **Slash commands**: Observe agent state and execute reusable prompts
- **Modes**: `--mode oneshot` runs one task non-interactively, `--mode listen` answers Mail, and `interactive` is the default
- **Token usage tracking**: Track spending per model within a configurable time window
- **Context compaction**: Conversations are compacted near 95% of the context window
- **Session history**: Transcripts are persisted per session, keyed by its id. Previous sessions can be forked `/fork`.
- **Keymaps**: Customizable shortcuts for executing builtin and custom slash commands

## Installation

Install the latest release on macOS or Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/elanmed/lasso/master/scripts/install.sh | bash
```

> You should always read a script before curling and executing it!

The installer detects your operating system and architecture, downloads the matching GitHub release binary, and symlinks `lasso` into `$XDG_BIN_HOME`. Add that directory to `PATH` if needed. Set `XDG_BIN_HOME` or `XDG_DATA_HOME` to override the install locations.

To run the script immediately without adding `$XDG_BIN_HOME` to `PATH`, export your API key and invoke the symlink directly:

```sh
export LASSO_API_KEY=your-api-key && "$XDG_BIN_HOME/lasso"
```

### Manual installation

> Note that manual installation requires Node.js 22 or later and pnpm 11.1.0:

```sh
git clone https://github.com/elanmed/lasso.git
cd lasso
pnpm install
node src/index.ts
```

## Configuration

Settings live in `$XDG_CONFIG_HOME/lasso/settings.yaml` (global) and `./.lasso/settings.yaml` (local overrides).

If `model`, `baseURL`, or the variable named by `apiKeyEnv` is missing at startup, lasso warns and suggests running `/initlocal` or `/initglobal` to create a starter `settings.yaml`. The warning names the variable you configured, not a fixed one.

### Config Options

| Option                      | Type                                                                                 | Default                         | Description                                                                | Local behavior |
| --------------------------- | ------------------------------------------------------------------------------------ | ------------------------------- | -------------------------------------------------------------------------- | -------------- |
| `model`                     | `string`                                                                             | —                               | Model name (required)                                                      | Overwrite      |
| `sdkProvider`               | `"anthropic"` \| `"openai"` \| `"google"` \| `"openai-compatible"`                   | -                               | AI SDK provider                                                            | Overwrite      |
| `gateway`                   | `"opencode"`                                                                         | —                               | Used to append gateway-specific headers                                    | Overwrite      |
| `baseURL`                   | `string`                                                                             | `null`                          | API base URL (required for `openai-compatible`)                            | Overwrite      |
| `apiKeyEnv`                 | `string`                                                                             | `"LASSO_API_KEY"`               | Environment variable holding the provider API key                          | Overwrite      |
| `transcriptionSdkProvider`  | `"google" \| "openai"`                                                               | `google`                        | AI SDK provider for audio transcription                                    | Overwrite      |
| `transcriptionModel`        | `string`                                                                             | —                               | Transcription model name                                                   | Overwrite      |
| `transcriptionBaseURL`      | `string`                                                                             | `null`                          | API base URL for audio transcription                                       | Overwrite      |
| `transcriptionApiKeyEnv`    | `string`                                                                             | `"LASSO_TRANSCRIPTION_API_KEY"` | Environment variable holding the transcription API key                     | Overwrite      |
| `pricingPerModel`           | `object`                                                                             | `{}`                            | Token pricing per model per million                                        | Extend         |
| `contextWindowPerModel`     | `object`                                                                             | `{}`                            | Context window per model (default: 128,000 tokens)                         | Extend         |
| `keymaps`                   | `object`                                                                             | see below                       | Custom keybindings                                                         | Extend         |
| `customSlashCommandDirs`    | `string[]`                                                                           | `[]`                            | Additional directories for custom slash commands                           | Overwrite      |
| `customSkillDirs`           | `string[]`                                                                           | `[]`                            | Additional directories for skills                                          | Overwrite      |
| `subagentModels`            | `string[]`                                                                           | `[]`                            | Models available to subagents                                              | Overwrite      |
| `loadingStateFrames`        | `string[]`                                                                           | `["\|", "/", "-", "\\"]`        | Custom spinner frames                                                      | Overwrite      |
| `loadingStateFrameDuration` | `number`                                                                             | `80`                            | Spinner frame interval in ms                                               | Overwrite      |
| `promptPrefix`              | `string`                                                                             | `"> "`                          | Prompt prefix string                                                       | Overwrite      |
| `suppressConfigWarnings`    | `boolean`                                                                            | `false`                         | Suppress the config warning list shown at startup                          | Overwrite      |
| `suppressStartupDurations`  | `boolean`                                                                            | `false`                         | Hide durations of startup operations from the screen                       | Overwrite      |
| `suppressToolEditDiffs`     | `boolean`                                                                            | `false`                         | Suppress file-change diffs from tool editing files                         | Overwrite      |
| `asciiOnly`                 | `boolean`                                                                            | `false`                         | Replace unicode characters with ASCII equivalents                          | Overwrite      |
| `messageQueueDelimiter`     | `string`                                                                             | `..`                            | Delimiter line separating multiple messages in the editor input            | Overwrite      |
| `reasoning`                 | `"provider-default" \| "none" \| "minimal" \| "low" \|"medium" \| "high" \| "xhigh"` | `provider-default`              | Reasoning effort (`provider-default` uses the provider's default behavior) | Overwrite      |
| `mcps`                      | `object`                                                                             | `{}`                            | Named MCP servers                                                          | Extend         |
| `usageLimit`                | `object`                                                                             | `undefined`                     | Dollar limit and tracking window                                           | Overwrite      |

### Example settings.yaml

A complete example including every option:

```yaml
model: claude-sonnet-4-6
sdkProvider: openai-compatible # default
gateway: opencode
baseURL: https://api.example.com/v1
transcriptionSdkProvider: openai
transcriptionModel: gpt-4o-transcribe
transcriptionBaseURL: https://api.openai.com/v1
apiKeyEnv: LASSO_API_KEY # default
transcriptionApiKeyEnv: LASSO_TRANSCRIPTION_API_KEY # default
keymaps:
  edit:
    name: x
    ctrl: true
  history:
    name: o
    ctrl: true
  # custom command
  commit:
    name: k
    ctrl: true
pricingPerModel:
  claude-sonnet-4-6:
    inputPerMillion: 2.5
    outputPerMillion: 10
    cacheReadPerMillion: 1.25
    cacheWritePerMillion: 3.75
contextWindowPerModel:
  claude-sonnet-4-6: 200000
customSlashCommandDirs:
  - /home/me/my-commands
customSkillDirs:
  - /home/me/my-skills
subagentModels:
  - claude-haiku-4-5
loadingStateFrames: ["|", "/", "-", "\\"] # default
loadingStateFrameDuration: 80 # default
promptPrefix: "> " # default
suppressConfigWarnings: false # default
suppressStartupDurations: false # default
suppressToolEditDiffs: false # default
asciiOnly: false # default
messageQueueDelimiter: ".." # default
reasoning: "provider-default" # default
mcps:
  local-tools:
    type: stdio
    command: /usr/local/bin/mcp-server
    args: [--verbose]
usageLimit:
  duration: "5h"
  dollarAmount: 10
```

### Local Overwrite vs Extend

An **Overwrite** option takes its local value in full. An **Extend** option merges local entries with the global and default entries, with local values winning on conflicts. For example, given these global and local settings:

Global:

```yaml
promptPrefix: "> "
contextWindowPerModel:
  model-a: 100000
  model-b: 200000
  model-c: 300000
```

Local:

```yaml
promptPrefix: "lasso> "
contextWindowPerModel:
  model-a: 120000
  model-c: null
```

Final:

```yaml
promptPrefix: "lasso> "
contextWindowPerModel:
  model-a: 120000
  model-b: 200000
```

Note that a `null` entry removes the inherited one instead of merging with it.

### MCP Servers

The `mcps` option maps server names to MCP server configurations:

| Transport | Required fields | Optional fields              |
| --------- | --------------- | ---------------------------- |
| `http`    | `url`           | `protocolVersion`, `headers` |
| `sse`     | `url`           | `protocolVersion`, `headers` |
| `stdio`   | `command`       | `args`                       |

### Usage Limits

When `usageLimit` is set, the agent tracks the running dollar cost of usage within the configured time window:

| Field          | Type     | Default  | Description                                    |
| -------------- | -------- | -------- | ---------------------------------------------- |
| `duration`     | `string` | required | Time window, e.g. `"5h"` (`[number][s,m,h,d]`) |
| `dollarAmount` | `number` | required | Maximum dollar spend in the window             |

Previous usages are read from the `usage` table in `$XDG_STATE_HOME/lasso/lasso.db` whenever the window is checked, and entries older than `duration` are deleted.

### Keymaps

Any slash command (builtin or custom) can be bound to a key via the `keymaps` config. Each keymap object has:

| Field   | Type      | Default  |
| ------- | --------- | -------- |
| `name`  | `string`  | required |
| `ctrl`  | `boolean` | `false`  |
| `meta`  | `boolean` | `false`  |
| `shift` | `boolean` | `false`  |

The default keymaps are chosen as not to conflict with Node `readline`s [builtin](https://nodejs.org/api/readline.html#tty-keybindings) keybindings

## Environment Variables

| Variable                      | Description                                                                                                                                                                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LASSO_API_KEY`               | API key for the configured provider (required); the default name, which `apiKeyEnv` renames                                                                                                                                |
| `LASSO_TRANSCRIPTION_API_KEY` | API key for the configured transcription provider; the default name, which `transcriptionApiKeyEnv` renames                                                                                                                |
| `LASSO_SESSION_ID`            | Session id a launched subagent registers as (set by `launch_subagent`)                                                                                                                                                     |
| `LASSO_PARENT_SESSION_ID`     | Session id of the parent that launched a subagent (set by `launch_subagent`)                                                                                                                                               |
| `LASSO_TASK`                  | The task a launched subagent was given (set by `launch_subagent`)                                                                                                                                                          |
| `LASSO_EDIT`                  | Editor command with `__FILE__` placeholder for multi-line input (fallback: `$EDITOR __FILE__`)                                                                                                                             |
| `LASSO_PAGER`                 | Pager command for all pager views with `__FILE__` and `__ANCHOR__` placeholders, the latter becoming `+G` for a view opened at its end and empty for one opened at its start (fallback: `$PAGER`, then `bat`, then `less`) |
| `LASSO_CLIPBOARD_PASTE`       | Paste command (macOS: `pbpaste`; Linux: `xclip -selection clipboard -o`)                                                                                                                                                   |
| `NO_COLOR`                    | Disables all ansi color output (color is also disabled automatically when stdout is not a tty)                                                                                                                             |
| `DEBUG`                       | Set to `1` to enable debug logging                                                                                                                                                                                         |

## Builtin Slash Commands

Slash commands are triggered with `/command` at the prompt.

| Command         | Description                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `/edit`         | Call the `edit` keymap                                                                                                   |
| `/editpage`     | View the current editor input in a pager                                                                                 |
| `/new`          | End this session and start a new one, leaving the old one resumable                                                      |
| `/history`      | View chat history in a pager, oldest first and opened at the newest entry                                                |
| `/mail`         | View the mail this session sent and received in a pager, oldest first and opened at the newest note                      |
| `/lastresponse` | View the latest assistant response in a pager                                                                            |
| `/lastmessage`  | View the last user message in a pager                                                                                    |
| `/repeat`       | Send the last user message again as a new turn                                                                           |
| `/lastdiff`     | View the last turn's tool edit diffs in a pager                                                                          |
| `/paste`        | Call the `paste` keymap                                                                                                  |
| `/record`       | Record audio and transcribe it into the prompt                                                                           |
| `/skills`       | List available skills                                                                                                    |
| `/tools`        | List available harness and MCP tools in a pager                                                                          |
| `/context`      | List available context files                                                                                             |
| `/commands`     | List available slash commands (builtin and custom)                                                                       |
| `/keymaps`      | List configured keybindings                                                                                              |
| `/usage`        | Show current session usage                                                                                               |
| `/tokens`       | Show current token count by area                                                                                         |
| `/config`       | View the applied config, the argv layer, and both config files in a pager                                                |
| `/reload`       | Reload config, MCP servers and context, diff the result in a pager                                                       |
| `/initlocal`    | Create `./.lasso/settings.yaml` if it doesn't exist                                                                      |
| `/initglobal`   | Create `$XDG_CONFIG_HOME/lasso/settings.yaml` if it doesn't exist                                                        |
| `/fork`         | View past sessions in a pager; fork one by session id or zero-based index (newest first) (`/fork <session-id-or-index>`) |
| `/id`           | Print this session's id, and the id it was forked from if it was forked                                                  |
| `/sessions`     | List live sessions on this machine, marking the one being run, in a pager                                                |
| `/processes`    | View the supervised background processes, including subagents, in a pager                                                |
| `/subagents`    | View this session's subagents, with their task, access scope, and process state, in a pager                              |
| `/summaries`    | View conversation summaries in a pager, oldest first and opened at the newest summary                                    |
| `/mcps`         | Print configured MCP servers                                                                                             |
| `/steer`        | Interrupt the active turn and send the editor's queued input                                                             |

### Message Queue

The editor input (`edit` keymap or `/edit`) supports queuing multiple messages in one go: separate them with a line whose only content is the `messageQueueDelimiter` (default `..`). On save, the first message is sent immediately; the rest are sent automatically one per assistant turn, without re-prompting. Re-opening the editor while messages are queued prefills them, so you can keep appending.

### Custom Slash Commands

#### Directory Structure

```
./.agents/commands/            # project commands
  review.md
./.lasso/commands/              # local lasso commands
  help.md
  refactor.md
~/.agents/commands/             # user commands
  status.md
$XDG_CONFIG_HOME/lasso/commands/ # global lasso commands
  deploy.md
/home/me/my-commands/              # custom commands (via customSlashCommandDirs)
  custom.md
```

## Modes

`--mode` chooses what drives the session. It defaults to `interactive`.

| Flag            | Description                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------ |
| `--mode <name>` | `interactive` to prompt for input, `oneshot` to run one task from stdin, `listen` to answer Mail |
| `--readOnly`    | Narrow the tool set: `bash` may only read, and no background-process or subagent tool is offered |
| `--help`        | Print every flag name and exit `0`                                                               |

Every key in the [Config Options](#config-options) table is also a flag of the same name: `--model`. An object or array arrives as one shell-quoted YAML or JSON token: `--mcps '{"fs":{"type":"stdio","command":"node"}}'`.

Flags are long-form only. An unrecognised flag, an unknown mode, or a positional argument exits `1` with the reason on stderr.

**`oneshot`** runs one turn non-interactively: the task arrives on stdin, the answer is sent to stdout, and the process exits when that turn ends.

```sh
echo "list the TODO comments" | lasso --mode oneshot > todos.txt
```

stderr carries warnings and errors only; tool prints, diffs, and loading states are suppressed. The exit code is `0` when the turn produced an answer and `1` when it did not.

**`listen`** runs the task, then stays alive so other sessions can reach it by mail. It polls its inbox every second and each batch of new mail becomes one turn. Nothing reaches stdout: its answers travel as Mail instead. A subagent runs in `listen` mode too, and closes itself with exit code `124` after ten minutes with no mail; a `--mode listen` session a human started never expires.

## AGENTS.md Context

`AGENTS.md` files provide project context to the agent. The root `AGENTS.md` files are always included in the system prompt, while nested `AGENTS.md` files are progressively disclosed as skills.

### Directory Structure

```
./
  AGENTS.md                        # always in context
  src/
    AGENTS.md                      # loaded as a skill on demand
$XDG_CONFIG_HOME/lasso/context/       # global context dir
  AGENTS.md                        # always in context
```

### Discovery

- **Root files** — `./AGENTS.md` and `$XDG_CONFIG_HOME/lasso/context/AGENTS.md` are always included in the system prompt
- **Nested files** — all `*/**/AGENTS.md` files under the current working directory are registered as skills. The agent can call `load_skill` to progressively disclose their content when needed

## Skills

### Directory Structure

```
./.agents/skills/              # project skills
  project-skill/
    SKILL.md
./.lasso/skills/                # local lasso skills
  legacy-skill/
    SKILL.md
~/.agents/skills/               # user skills
  my-skill/
    SKILL.md
  category/
    nested-skill/
      SKILL.md
$XDG_CONFIG_HOME/lasso/skills/  # global lasso skills
  legacy-skill/
    SKILL.md
/custom/skills/                 # custom skills (via customSkillDirs)
  custom-skill/
    SKILL.md
```

## Tools

- `bash` — run bash commands. All filesystem operations are performed via this tool
- `read_image` — read an image file from disk so the model can look at it
- `web_fetch_html` — fetch a webpage and convert it to Markdown, saving large pages to a local file
- `web_fetch_json` — fetch a JSON API endpoint and return parsed data
- `load_skill` — load a skill to get specialized instructions
- `send_mail` — send mail to one or more sessions on this machine
- `list_sessions` — list sessions on this machine with their working directory and liveness
- `run_in_background` — start a bash command that outlives the turn and get its pid; the session is mailed when the command ends on its own
- `read_process_output` — read a background process's captured output, running state, and exit code
- `stop_process` — stop a background process with SIGTERM, then SIGKILL after a grace period
- `list_processes` — list the background processes this session supervises
- `list_subagents` — list the subagents this session launched, with their task, access scope, undelivered mail, and process state
- `launch_subagent` — start a subagent that runs one task, then waits for mail
- `mcp_list_resources` — list resources exposed by an MCP server
- `mcp_read_resource` — read an MCP resource

## Subagents

A subagent is a headless Lasso session spawned as a background process via a tool call. The Lasso instance is spawned with `--mode listen`, meaning it responds to the initial prompt, then sits idle waiting for Mail.

## Mail

Mail is a lightweight method for all active Lasso sessions - main agents and subagents alike - to communicate. To send mail, the LLM calls the `send_mail` tool call, which stores an letter in a centralized sqlite db. While idle, or between steps during a turn, Lasso the harness checks for Mail addressed to the current session, and if present, injects it into the prompt as a message.

## Conversation compaction

Before each API call, lasso estimates the next prompt size from the conversation so far, the new user input, and prompt overhead such as context and tools. Compaction runs when this estimate exceeds 95% of the active model's context window. If no per-model context window is configured, lasso assumes 128,000 tokens.

The new conversation summary targets 5,000 tokens and Lasso reserves up to 25% for summary history. When the max number of summaries is reached, it first merges the adjacent pair which was updated (added or merged) longest ago to create room.

## Dependencies

Runtime dependencies (10 total):

| Package                     | Purpose                           |
| --------------------------- | --------------------------------- |
| `ai`                        | AI SDK core                       |
| `execa`                     | Spawn every child process         |
| `@ai-sdk/anthropic`         | Anthropic provider                |
| `@ai-sdk/openai`            | OpenAI provider                   |
| `@ai-sdk/google`            | Google provider                   |
| `@ai-sdk/openai-compatible` | OpenAI-compatible provider        |
| `@ai-sdk/mcp`               | MCP client and stdio transport    |
| `zod`                       | Schema validation                 |
| `turndown`                  | Convert fetched HTML to Markdown  |
| `yaml`                      | Parse settings and skill metadata |

- `execa` replaces the four `node:child_process` seams lasso used to wrap — `exec`, `execFile`, `spawn` and `spawnSync` — so a child process is spawned one way and reports through `exitCode`, `signal`, `isTerminated` and `isMaxBuffer`
- This project uses **pnpm v11** for package management, which helps [mitigate the risk of supply chain attacks](https://pnpm.io/supply-chain-security)
- All tests are written with the Node.js native test runner and mocks i.e. no Jest
- TypeScript is executed directly via `node` (no build step), keeping the toolchain minimal

## Running in a container

The `scripts/copy-server.ts` and `scripts/paste-server.ts` helpers bridge the host clipboard to a container using the following flow:

## Paste server

1. `scripts/paste-server.ts` runs on the host, printing its port to stdout
2. The host captures the port and passes it to the container via a `PASTE_PORT` env variable
3. In the container, putting (pasting) from the unnamed register runs `nc --recv-only host.docker.internal vim.env.PASTE_PORT`. This makes a request to the paste server asking for the content to paste
4. The paste server on the host executes `paste_cmd`, captures its output, and responds back to the container with the output
5. The container pastes the response

## Copy server

1. `scripts/copy-server.ts` runs on the host, printing its port to stdout
2. The host captures the port and passes it to the container via a `COPY_PORT` env variable
3. In the container, yanking to the unnamed register runs `nc --send-only host.docker.internal vim.env.COPY_PORT`. This makes a request to the copy server informing it of the content to copy
4. The copy server on the host executes `copy_cmd` with the content in the request

```bash
agent() {
  paste_fifo=$(mktemp -u /tmp/paste-fifo.XXXXXX)
  rm -f "$paste_fifo"
  mkfifo "$paste_fifo"
  node "/path/to/lasso/scripts/paste-server.ts" "$paste_cmd" >"$paste_fifo" &
  paste_server_pid="$!"
  read -r PASTE_PORT <"$paste_fifo"
  rm -f "$paste_fifo"

  copy_fifo=$(mktemp -u /tmp/copy-fifo.XXXXXX)
  rm -f "$copy_fifo"
  mkfifo "$copy_fifo"
  node "/path/to/lasso/scripts/copy-server.ts" "$copy_cmd" >"$copy_fifo" &
  copy_server_pid="$!"
  read -r COPY_PORT <"$copy_fifo"
  rm -f "$copy_fifo"

  trap "kill $paste_server_pid $copy_server_pid 2>/dev/null" EXIT INT TERM

  local podman_args=(
    --env LASSO_EDIT='nvim -c "normal! G$" -c startinsert! __FILE__'
    --env LASSO_PAGER='nvim -c "normal! G$" __FILE__'
    --env LASSO_CLIPBOARD_PASTE="nc --recv-only host.docker.internal $PASTE_PORT"
    --env COPY_PORT="$COPY_PORT"
    --env PASTE_PORT="$PASTE_PORT"
  )

  # ...
}
```

```lua
-- the vim config running in the container
vim.g.clipboard = {
  name = "lasso-clipboard",
  copy = {
    ["+"] = { "nc", "--send-only", "host.docker.internal", vim.env.COPY_PORT, },
    ["*"] = { "nc", "--send-only", "host.docker.internal", vim.env.COPY_PORT, },
  },
  paste = {
    ["+"] = { "nc", "--recv-only", "host.docker.internal", vim.env.PASTE_PORT, },
    ["*"] = { "nc", "--recv-only", "host.docker.internal", vim.env.PASTE_PORT, },
  }
}
```
