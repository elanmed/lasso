# `lasso`

_A minimal agent harness to rein in your llm_

![logo](./logo.png)

## Features

- **Minimal**: ~12,100 lines of source code, ~29,400 lines of tests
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
  - When the CLI is printing, typing automatically open a non-blocking editor to queue a message
- **Tools**: 15 built-in tools, plus tools exposed by configured MCP servers
  - File edits are shown as diffs, rendered with `delta` when available
- **Multiple providers**: Anthropic, OpenAI, Google, or OpenAI-compatible APIs
- **MCP support**: Connect HTTP, SSE, and stdio servers
- **AGENTS.md support**: The root file is included in context, nested files are internally represented as skills
- **Slash commands**: Observe agent state and execute reusable prompts
- **Modes**: `--mode oneshot` runs one task non-interactively, `--mode listen` answers Mail, and `interactive` is the default
- **Token usage tracking**: Track spending per model within a configurable time window
- **Context compaction**: Conversations are compacted near 95% of the context window
- **Session history**: Transcripts are persisted per session, keyed by its id. Previous sessions can be forked `/fork`.
- **Keymaps**: Customizable shortcuts for executing builtin and custom slash commands

![demo](./demo.png)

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
| `slashCommandGlobs`         | `object`                                                                             | `{ include: [], exclude: [] }`  | Glob patterns adding and excluding custom slash commands                   | Extend         |
| `skillGlobs`                | `object`                                                                             | `{ include: [], exclude: [] }`  | Glob patterns adding and excluding skills                                  | Extend         |
| `contextFileGlobs`          | `object`                                                                             | `{ include: [], exclude: [] }`  | Glob patterns adding and excluding AGENTS.md context files                 | Extend         |
| `subagentModels`            | `string[]`                                                                           | `[]`                            | Models available to subagents                                              | Overwrite      |
| `loadingStateFrames`        | `string[]`                                                                           | `["\|", "/", "-", "\\"]`        | Custom spinner frames                                                      | Overwrite      |
| `loadingStateFrameDuration` | `number`                                                                             | `80`                            | Spinner frame interval in ms                                               | Overwrite      |
| `promptPrefix`              | `string`                                                                             | `"> "`                          | Prompt prefix string                                                       | Overwrite      |
| `suppressConfigWarnings`    | `boolean`                                                                            | `false`                         | Suppress the config warning list shown at startup                          | Overwrite      |
| `suppressStartupDurations`  | `boolean`                                                                            | `false`                         | Hide durations of startup operations from the screen                       | Overwrite      |
| `suppressToolEditDiffs`     | `boolean`                                                                            | `false`                         | Suppress file-change diffs from tool editing files                         | Overwrite      |
| `editOnType`                | `boolean`                                                                            | `false`                         | Open the editor on any printable keypress at the prompt                    | Overwrite      |
| `editorPaneHeight`          | `number`                                                                             | `null`                          | Rows of a blank editor pane below lasso, only inside tmux                  | Overwrite      |
| `dingOnIdle`                | `boolean`                                                                            | `false`                         | Sound the idle ding when a turn ends while nobody types                    | Overwrite      |
| `dingCommand`               | `string`                                                                             | `null`                          | Command that sounds the idle ding instead of the terminal bell             | Overwrite      |
| `dingDelay`                 | `number`                                                                             | `3000`                          | Milliseconds after a turn ends before the idle ding sounds                 | Overwrite      |
| `asciiOnly`                 | `boolean`                                                                            | `false`                         | Replace unicode characters with ASCII equivalents                          | Overwrite      |
| `messageQueueDelimiter`     | `string`                                                                             | `..`                            | Delimiter line separating multiple messages in the editor input            | Overwrite      |
| `reasoning`                 | `"provider-default" \| "none" \| "minimal" \| "low" \|"medium" \| "high" \| "xhigh"` | `provider-default`              | Reasoning effort (`provider-default` uses the provider's default behavior) | Overwrite      |
| `mcps`                      | `object`                                                                             | `{}`                            | Named MCP servers                                                          | Extend         |
| `spendTracking`             | `object`                                                                             | `undefined`                     | Rolling window of spend, with an optional dollar limit                     | Overwrite      |

Globs follow Node's glob syntax: `**` does not cross a dot-directory, so name one explicitly (`**/.claude/skills/ready/SKILL.md`), and a leading `~/` means your home directory.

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
slashCommandGlobs:
  include:
    - /home/me/my-commands/**/*.md
  exclude:
    - "**/.lasso/commands/legacy.md"
skillGlobs:
  include:
    - /home/me/my-skills/**/SKILL.md
  exclude:
    - "**/.claude/skills/legacy/legacy-skill/SKILL.md"
contextFileGlobs:
  include:
    - /home/me/notes/**/AGENTS.md
  exclude:
    - "**/vendor/AGENTS.md"
subagentModels:
  - claude-haiku-4-5
loadingStateFrames: ["|", "/", "-", "\\"] # default
loadingStateFrameDuration: 80 # default
promptPrefix: "> " # default
suppressConfigWarnings: false # default
suppressStartupDurations: false # default
suppressToolEditDiffs: false # default
editOnType: false # default
editorPaneHeight: null # default; the pane only exists inside tmux
dingOnIdle: false # default
dingCommand: null # default; the terminal bell when null
dingDelay: 3000 # default
asciiOnly: false # default
messageQueueDelimiter: ".." # default
reasoning: "provider-default" # default
mcps:
  local-tools:
    type: stdio
    command: /usr/local/bin/mcp-server
    args: [--verbose]
spendTracking:
  window: "5h"
  dollarLimit: 10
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

### Spend tracking

When `spendTracking` is set, the agent tracks the running dollar cost of usage within the configured time window:

| Field         | Type     | Default  | Description                                    |
| ------------- | -------- | -------- | ---------------------------------------------- |
| `window`      | `string` | required | Time window, e.g. `"5h"` (`[number][s,m,h,d]`) |
| `dollarLimit` | `number` | optional | Maximum dollar spend in the window             |

With `dollarLimit` set, the status line shows `$12.34 of $100 limit` and `/spend` shows `- 12h window: $12.34 of $100 limit`; without it the spend alone is shown in the window: `$12.34 in 12h` on the status line and `- 12h window: $12.34` in `/spend`.

Previous usages are read from the `usage` table in `$XDG_STATE_HOME/lasso/lasso.db` whenever the window is checked, and entries older than `window` are deleted.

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
| `/spend`        | Show current session spend                                                                                               |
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
/home/me/my-commands/              # included commands (via slashCommandGlobs.include)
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

**`listen`** runs the task, then stays alive so other sessions can reach it by mail. It polls its inbox every second, each batch of new mail becomes one turn. A subagent runs in `listen` mode too, and closes itself with exit code `124` after ten minutes with no mail; a `--mode listen` session a human started never expires.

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
- **Globs** — `contextFileGlobs.include` adds `AGENTS.md` files to the system prompt (each one is then a context file, not a skill), and either `contextFileGlobs.exclude` or `skillGlobs.exclude` drops a file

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
/custom/skills/                 # included skills (via skillGlobs.include)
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

Compaction keeps the most recent turns raw, up to 15% of the context window, and summarises only what is older. The boundary lands on a user message so no turn is split, and the newest turn stays raw whatever its size.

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

- This project uses **pnpm v11** for package management, which helps [mitigate the risk of supply chain attacks](https://pnpm.io/supply-chain-security)
- All tests are written with the Node.js native test runner and mocks i.e. no Jest
- TypeScript is executed directly via `node` (no build step), keeping the toolchain minimal
