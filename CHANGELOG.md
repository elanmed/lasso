# Changelog

## Unreleased

- Run the user's shell for an editor draft that starts with `!`, so the draft behaves like the prompt's own `!cmd` — the same `$ cmd` line, no message sent and no turn run — in both readline and edit-on-type modes and while initializing; a draft whose first line starts with `!` and runs onto a second line stays a message.
- Add `editOnType`, off by default, which opens the editor on any printable keypress at the prompt so a message is drafted there instead of typed: the fence, the prompt prefix and the draft echo are unchanged, keymap-bound keys still run their command, and the questions that want a keystroke answer rather than a message — the exit confirmation and `/record`'s stop — stay on the prompt.
- Pad the screen with one newline per row at boot, so the prompt starts on the terminal's last row and the transcript grows upward instead of filling the window top-down; nothing is cleared, so the command that launched lasso stays in scrollback, and headless modes never reach it.
- Discard the keys typed into the lasso pane while an editor, `paste`'s clipboard edit, the pager or `!cmd` owns the terminal, instead of leaving them to queue in the pty and burst into the next prompt: readline now reads a `PassThrough` fed by one `stdin` listener that drops chunks while a gate is closed, closing the gate erases the `-- Input --` fence where the prompt is redrawn on return, and `/record` leaves the gate open so its Enter still stops the recording.
- Run every child process through `execa`, so owning the process group, the 1 MiB output cap and the error shapes is the library's rather than four hand-rolled seams of ours, and `node:child_process` is gone from `src/`.
- Add `/repeat`, which sends the last user message again as a new turn, and point `/lastmessage` at the transcript, so a repeat resends what the model received — a custom slash command's expansion rather than its name — while the message `/lastmessage` shows is the one the user typed, untouched by a mail letter or a compaction.
- Deliver no mail to a session whose registry row is gone, since the row is the mailbox: an ended session's missing cursor was read as `0`, so every letter of the retention window counted as undelivered, and a ctrl-c that deleted the row before waiting on the MCP servers closing printed the whole backlog when a poll landed in that window.
- Close a subagent that waits ten idle minutes for mail that never arrives, exiting `124` so its parent's letter reads `closed after 10 idle minutes with no mail` instead of a finish, since a child nobody stops would otherwise linger for the life of the machine; the parent's prompt tells it to stop a child it is finished with, and a `listen` session a human started still never expires.
- Run the keymaps bound to editor-opening commands during Initializing, so ctrl+g and a bound `paste` open the editor in the first seconds of a process instead of being silently skipped: keymap dispatch sat behind the Initializing branch, while a keymap bound to any other command does not run there, since it would page output or type into a prompt that does not exist yet, and a printable keypress still opens the editor.
- Stop `/fork` from sending a `Continue` message, so a fork copies the history, prints which session it left and lands on the prompt without a model call.
- Rename `--read-only` to `--readOnly`, so the hand-written flags are spelled the way config keys are. **Breaking**: the old spelling is not aliased and now exits `1`.
- Make every settings key a flag named after it — `--model`, `--baseURL`, `--reasoning`, `--mcps '{"fs": …}'` — carried as a top config layer resolved `cli ?? local ?? global ?? default` per key, so one run can change a setting without editing a file; map keys such as `mcps` add to their file entries, `/reload` reapplies the layer so a flag survives it, a bad value is one stderr line and exit `1` before the session starts, and `/config` prints the layer above the two files.
- Resolve `--model` before the defaulting logic and in every mode, so `subagentModels`, the pricing and context-window warnings and the `baseURL` requirement see it and `lasso --model x` interactively is no longer discarded.
- Add `--help`, which prints the generated flag names plus `--mode`, `--readOnly` and itself, then exits `0` before any validation runs.
- Draw a session id as three dashed words from a curated thousand-word list instead of twelve random characters, so the id a user reads off a fork hint, retypes into `/fork` or hands to another session as a mail address can be said out loud; a drawn id is checked against the store and redrawn rather than silently failing to register, ids already stored keep their old form, and debug logs and temp files keep their random names.
- Give the Session lifecycle one module: `startSession`, `forkSession(sourceSessionId)`, `startNewSession`, `endSession` and `listSessions` in `sessions.ts` own the ordering that `session.ts`, `sessions.ts`, `inbox.ts`, `conversation.ts` and `state.ts` used to share, so the session slice's six setters collapse into one `begin` and one `end`, the Mail module no longer starts or ends Sessions, and a half-switched process — one Session's id with another's conversation, heartbeat or usage — is no longer reachable.
- Write leaving the process once in an `exit` module — stop the spinner, close readline, end the Session, close every MCP server and print each close failure, then exit with the given code — and route the interactive exit, the fatal-error exit, the headless exit and ctrl-c during initialization through it, so a ctrl-c before the first prompt no longer leaves every MCP server connected.
- Key session history by the session id instead of the session start date, so one handle addresses a session everywhere — in state, in `lasso.db`, in listings and in command arguments — and the timestamp survives only as `started_at`, which orders lists and keys nothing.
- Replace `/resume` with `/fork`, which copies an earlier conversation into a new session with an id of its own and leaves the source untouched, so a conversation can be branched and forked again rather than only continued; `/fork` takes a session id or an index, a start date is rejected, forking a live session or the current one is allowed, and the copy is written immediately so the new id is addressable and forkable at once.
- Add `/id`, which prints this session's id and the id it was forked from, and record that fork source in `sessions.forked_from_session_id` beside the subagent lineage `parent_session_id`.
- Order `/sessions` by the most recent heartbeat with live sessions first, and bare `/fork` newest session first, showing session ids in place of start dates.
- Drop the durable mail cursor in `session_mail_cursors` and the `migrateSessionColumns` schema shim: a fork mints a new session id instead of re-adopting an old one, so no session ever begins twice, and the only database that ever needed the shim is the one `pnpm reset-state` deletes.
- Add `pnpm reset-state`, which deletes `$XDG_STATE_HOME/lasso` — the database with its journals, the fetched webpages and the debug logs — printing each path it removes. **A database written by an earlier version is not migrated**, so run it once after upgrading; configuration in `$XDG_CONFIG_HOME/lasso` and `.lasso/` is untouched.

- Give the `bat` pager of a view opened at its end the `-R` flag, so `less +G` no longer shows bat's colours as literal `ESC[` codes; bat itself pages with `less -R -K`, and `--pager` replaces that verbatim.
- Name the API keys instead of holding them: `apiKeyEnv` and `transcriptionApiKeyEnv` are settings holding the environment variable to read, defaulting to `LASSO_API_KEY` and `LASSO_TRANSCRIPTION_API_KEY`, resolved through the usual layers and settable as flags, so a key that already lives under a name of your own needs no copy; the missing-key warning and `/config` name the variable in effect, and no config file, flag or tool argument can carry a key value.
- **Breaking**: `launch_subagent` loses its top-level `model` and gains one sparse `config` argument — `model` required and drawn from `subagentModels`, any other settings key allowed — whose entries reach the child as `--<key> <value>`, so a subagent runs on another provider's key by naming `apiKeyEnv` while the value stays in the environment it inherits.
- Let a `null` entry drop an inherited `mcps` server or `keymaps` binding, as `pricingPerModel` and `contextWindowPerModel` already allowed, so a local config can refuse a global one instead of only overriding it; `keymaps.edit` is the one binding that cannot be removed.

## v0.23.0 - 2026-12-06

- Replace `/clear` with `/new`, which ends this session and starts a new one; the session it leaves keeps its history and mail and stays resumable with `/resume`.
- Make `/resume` switch the running process to the stored session instead of copying its history into the current one, so a resumed conversation keeps its session id, its mail address and one set of rows, and refuses a session already running in another process or the one you are in.
- Keep how much of its mail a session has read across the end of its process, so a session that comes back does not re-receive and re-answer the letters it already handled.
- Mark the calling session's own row in a `list_sessions` result with `isSelf`, so an agent can count the other sessions without knowing its own id, and have `/sessions` read the same field for its ` (this session)` marker.
- Name every MCP tool `<tool>__<server>` so two servers supplying the same tool, or a server supplying a builtin name, no longer collide, and print each MCP tool call under that name instead of a labelled prefix.
- Diff each MCP server and the tools it supplies in the `/reload` pager, one fenced block per tool, alongside the config and context it already diffed.
- Store each session's conversation, summaries and transcript as rows in `lasso.db` instead of one `session-<startDate>.json` file, so a step writes only its new rows; `session-*.json` files from an earlier version are no longer listed or resumed.

## v0.22.0 - 2026-12-05

- Add `--mode` with `interactive`, `oneshot` and `listen`, replacing `--headless`, `--wait-for-mail` and `--silent`.
- Collapse the subagent tools into `launch_subagent`: every child runs in `listen` mode, reports by mail, and is stopped with `stop_process`, and `--blocking` is gone.
- Have the harness mail the parent a subagent's start, each step's changed files and each turn end, and stop asking the child to report itself.
- Pick a non-blocking child's session id at launch and pass it as `LASSO_SESSION_ID`.
- Deliver mail in `prepareStep` at each step boundary so a long turn reads it before the next model call, and hold mail that arrives mid-typing until the next turn.
- Mail the session that started a background process when that process ends on its own, naming the pid, the command and the exit code; a requested stop and a session teardown send nothing.
- Give every background process a `pid` handle, drop the process counter, and add `list_subagents` and `/subagents` to join a session's child rows with their process state.
- Record each session's task and access scope in the registry, and count its undelivered mail on every session row.
- Make `messageQueueDelimiter` a bare token matched against a whole trimmed line, defaulting to `..`; a value with a trailing newline is now rejected and takes the rest of that settings file down to the defaults with it.
- Page `/history`, `/mail` and `/summaries` oldest first under blank-line separators, opening them at the newest entry, and teach `LASSO_PAGER` the `__ANCHOR__` placeholder so a custom pager can anchor too.
- Print each mail letter as its own grey entry under one flag line that counts the sessions, showing the sender session id on received letters.
- Print a mail turn's answer under a `Mail turn` label with no input or output fences.
- Suspend lasso with Ctrl-Z and resume it with `fg`, keeping the line being typed and the terminal input mode.
- Replace the per-item startup durations with one initializing line that carries a total duration.
- Drop blank chunks, so a blank line before a slash command no longer sends.
- Keep a tool call with the results that answer it when compacting, so a boundary falls before the call instead of between them.
- Carry Anthropic cache control on the turn's provider options, and print builtin process and session tools with their own label instead of the MCP prefix.

## v0.21.0 - 2026-11-29

- Add `/mail` to page the mail this session sent and received, marking anything undelivered.
- Add `/processes` to page the supervised background processes and non-blocking subagents as a numbered list.
- List live sessions before dead ones in the `/sessions` pager.
- Print mail lines with an envelope and direction arrow, truncating tool and mail details into a separate grey write.

## v0.20.0 - 2026-11-29

- Add a headless mode: `--headless` takes one task on stdin and writes only the answer to stdout, keeping diagnostics on stderr;
  - `--model` overrides the configured model.
  - `--read-only` instructs the agent to only perform read-only actions.
- Add mail between sessions via `send_mail` and `list_sessions`, polling the inbox once a second while idle, and `--wait-for-mail` to keep a session alive answering mail.
- Add `run_in_background`, `read_process_output`, `stop_process` and `list_processes` tools for background commands.
- Add the `/sessions` and `/processes` commands, resume a session by zero-based index, and show saved sessions on bare `/resume`.
- Discover skills and custom slash commands in `.agents` directories, alongside `customSkillDirs` and `customSlashCommandDirs`.
- Store usage in SQLite at `lasso.db` instead of `usage.json`.
- Open the editor when typing during startup or while the API loads.
- Skip skills that disable model invocation.
- Standardize status markers, and pass markdown to `bat` unformatted since `prettier` is now dev-only.

## v0.19.0 - 2026-11-15

- Show transcription status while output is buffered during recording.
- List available subagent models in the prompt, defaulting empty `subagentModels` to the main model.
- Execute skills when prefixed with a slash.

## v0.18.0 - 2026-11-10

- Compact conversation history between tool calls.
- Improve transcription status messaging and avoid empty transcript entries.
- Resolve skills and command globs directly instead of using `git ls-files`.
- Improve loading-state timeout handling and preserve the active abort controller.

## v0.17.0 - 2026-11-05

- Show token counts in the `/lastresponse` and `/lastmessage` pagers
- Use `git ls-files` for globbing in git repositories, falling back to glob
- Skip mcp tools whose `tools()` call fails instead of breaking the `/tools` pager
- Report errors from failed mcp client closings instead of crashing exit
- Preserve terminal input when running `!` shell commands
- Set `store: false` provider options for OpenAI transcription
- Use `maxOutputTokens` for summaries, remove `compactWithStructuredOutput`
- Ignore keymaps while executing user input
- Omit reasoning parts when saving messages

## v0.16.0 - 2026-03-22

- Chunk conversation compaction to fit the token budget, updating state after each chunk
- Run `!`-prefixed user input in an interactive login shell
- Improve token estimates to reference the real char-to-token ratios when available and not stale

## v0.15.0 - 2026-10-17

- Execute user input as bash when prefixed with a `!`
- Fix truncating the editor content by accounting for the prompt-prefix width
- Launch pagers asynchronously

## v0.14.0 - 2026-10-17

- Print `/mcps` output instead of paging
- Page invalid-command suggestions instead of printing
- Mark transcriptions as potentially inaccurate
- Preserve completed step messages
- Ignore interrupted messages in the last-message pager
- Prefix pager headings with `lasso`
- Improve tool-call output for web-fetch HTTP errors and subagent creation
- Add `/steer` command
- Show token counts for context skills

## v0.13.0 - 2026-10-14

- Add a second compaction pass after API calls
- Allow the bash tool to accept a list of updated files
- Use usage from the final API step when reporting prompt token counts

## v0.12.1 - 2026-10-13

- Remove the `/fetch` command
- Return tool timeouts as errors instead of propagating aborts
- Omit redundant prompts and model names from subagent results

## v0.12.0 - 2026-10-11

- Improve web fetching with URL validation, more reliable retrieval and cleanup
- Add `/fetch` command
- Consolidate slash command argument validation
- Report directory read errors
- Add `/mcps` to list servers with their names, versions, and instructions
- Include MCP instructions in the base prompt
- Show token counts in miscellaneous commands
- Remove `/model` and its arguments
- Reorder `/config` to show applied values first.
- Print missing-config errors at startup.

## v0.11.5 - 2026-10-11

- Polish config warning and error spacing
- Print errors at the source with access to the error instead of at the consumer with a generic message
- Catch `existsSync` failures and report them via `print.error` instead of crashing
- Refactor to fewer files

## v0.11.4 - 2026-10-10

- Strip base64 image data from token estimates and compaction prompts
- Print `read_image` tool calls
- Return diff output when `git diff` exits with code 1
- Clean up pager and diff temp files on exit or failure
- Create the session file on first sync instead of at startup
- Record session usage under the subagent model and check limit pricing for the recorded model
- Enforce a 40,000 token minimum context window
- Report `sox` spawn failures instead of transcribing empty audio
- Route skill and MCP startup failures through config warnings
- Add `suppressConfigWarnings` to suppress all config warnings
- Join multi-line error messages with spaces when forced to a single line
- Run the bash tool under `/bin/bash`
- Add `sdkProvider` and per-model settings to the generated sample config
- Append transcription after the delimiter only when the editor has content, and skip empty transcriptions
- Switch to native AI SDK v7 timeouts

## v0.11.3 - 2026-10-09

- Warn on all config errors and unify warning/error message wording, with a new `suppressConfigWarnings` option to suppress them
- Shell-quote editor and pager temp-file commands, guard generated temp paths, and fall back to `vi` when `EDITOR` is whitespace-only
- Abort an in-progress recording before starting an api stream
- Pass the message queue delimiter through when appending editor input value

## v0.11.2 - 2026-10-07

- Add a `read_image` tool for attaching image files to the conversation
- Add `mcp_list_resources` and `mcp_read_resource` tools, and list available MCP servers in the base prompt
- Print warnings for misc failed actions as errors instead (unreadable config, agent and skill files, temp files, session logging)
- Ignore keymap commands while `/record` is running, and allow interrupting an api stream while the record process is running
- Exit cleanly on C-d in every state: while loading, while a process is running, and when readline is already closed, stopping the loading spinner on exit so trailing output isn't garbled

## v0.11.1 - 2026-10-06

- Polish `/record` prompt with a red "⏺" symbol
- Pass `whileMuted` to all `/record` prints so nothing is lost while stdout is paused
- Fix an extra newline when inserting transcribed `/record` input after other output
- Print empty-state paging messages ("Editor is empty", "No available skills", "No available context files", "No chat history", "No llm messages") as warnings instead of status messages
- Fix initialization ordering so queued keypresses aren't miscounted as "skipped during startup" lines before bat detection completes

## v0.11.0 - 2026-10-06

- Add the `/record` command to record audio and transcribe it into the editor, with new `transcriptionModel`, `transcriptionSdkProvider`, and `recordCmd` config options plus a warning when `LASSO_TRANSCRIPTION_API_KEY` or related config is missing
- Cancel an in-progress recording, the recording-stop prompt, or a transcription with C-c
- Open the queue editor non-blocking, buffering stdout while the editor is open and flushing it when it closes
- Buffer keypresses while initializing so input typed during startup isn't lost
- Parallelize startup by converting fs and child-process deps to async
- Initialize prompt tokens as stale to avoid a re-count on startup

## v0.10.0 - 2026-10-02

- Show chat history newest first in the pager
- Add the `/tools` command to list available harness and MCP tools in a pager
- Open the skills and context file lists in a pager with spacing options
- Remove the `/contextpage`, `/commandspage`, and `/messages` commands
- Rewrite summary prompts as two sections that preserve key facts and delete superseded facts
- Size conversation summaries dynamically from `contextWindowPerModel`: target 5,000 tokens per summary and reserve up to 25% of the context window for summary history
- Pretty-print dollar amounts in `/usage` session and usage-limit lines
- Fall back to the default context window when warning on large prompt overhead, and show context window usage unconditionally in fence and token prints
- Fix newlines for keymaps that support streaming, and print early-return messages without a leading blank line
- Clean up warning messages, and allow clearing the editor when interrupting
- Log MCP initialization through the parallel logger

## v0.9.0 - 2026-09-28

- Resume the most recent session from `/resume` without args
- Resume from a session file with the entire transcript, summaries, and current set of messages
- Warn on session file sync and resume failures, and wrap those errors with spacing
- Print token usage by area in `/usage` and add the `/tokens` command
- Add the `suppressToolEditDiffs` config option to record diffs while hiding file-change prints
- Ignore tool diffs for files under `os.tmpdir()`
- Page available commands via the pager
- Treat whitespace-only editor results as cleared, and insert a clipboard paste error marker into the editor content
- Pin `pbpaste` as the default clipboard paste command on darwin
- Compact conversations at 95% of the context window, and target conversation summaries at 10%
- Drop dollar signs from the usage limit window display
- Move chat history, debug logs, and usage files to XDG state and data dirs
- Mark prompt tokens dirty when resuming a session file or when an API call fails
- Fix an infinite loop on control-d

## v0.8.0 - 2026-09-24

- Add the `/lastdiff` command and keymap to page tool-edit diffs from the last turn
- Track tool-edit diffs across tool calls, and include file names and execution details in the output
- Raise the tool print limit to five lines and improve truncation
- Use `LASSO_PAGER` for all pager views, and rename `hideStartupDurations` to `suppressStartupDurations`
- Recheck prompt overhead after config changes
- Improve resumed transcript and command context trimming
- Include newly created files in diffs
- Format conversation summaries for paging
- Use a regular object schema for bash tool input
- Cache `bat` availability and streamline pager calls

## v0.7.1 - 2026-09-20

- Serialize same-process usage log updates with a queue per lock path so parallel tool calls no longer drop usage records
- Tie the compaction reset and summary re-append together to ensure summaries mirror the first messages before slicing unsummarized messages
- Return null from temp file creation on failure, tolerating missing temp files when diffing tool call changes, cleaning up diffs, and reloading editor content
- Guard `safeStringify` against an undefined stringify result for function symbols and top-level bigint values
- Drop dead prompt token bookkeeping on the abort path
- Check directory existence before creating it, and warn when directory creation fails in debug logging, chat history, prompt history, and the usage log
- Skip the root `AGENTS.md` when turning git-tracked files into context skills, so it is not listed twice
- Read global and local config files once per init instead of once per parse
- Use `isSameKey` for duplicate keymap detection so values missing modifier fields no longer collide
- Clamp uncached input tokens to zero in usage cost calculation when cached input tokens exceed the reported total
- Stop suppressing the `/usage` context window line on narrow terminals
- Write the reset state debug log entry before restoring state so it reflects the reset
- Clarify the info line shown while executing a custom slash command
- Keep mcp clients connected when one client's `tools()` call fails, and print an error instead of dropping the client
- Reject plain git diff errors with a dedicated message for the usage diff, treating missing git and fatal exit codes distinctly
- Make structured output for compaction conditional on the `compactWithStructuredOutput` config option, falling back to plain text

## v0.7.0 - 2026-09-20

- Add structured output for compaction, enforcing summary length via the output schema
- Count harness and mcp tools tokens in compaction token accounting
- Preserve older compact summaries, merging the two oldest when the summary list exceeds five entries
- Add the `/summaries` command to view conversation summaries in a pager via `LASSO_PAGER_SUMMARIES`
- Update the system prompt to bash based tool instructions, including reading images as base64 and temp files counting as reads
- Replace file write tools with the native `bash` tool using discriminated read and create-update-delete inputs, snapshotting files per tool call for diffs
- Add the `hideStartupDurations` config option, defaulting to false, and log startup durations in nanoseconds
- Warn when system instructions exceed their dedicated context window share, and remove the `compactTriggerRatio` and `compactTargetRatio` config options in favor of fixed constants
- Release the usage log lock on early exits, report `createLock` success on the final retry, and print an error when an MCP client fails to start
- Remove windows build targets from `compile.sh`
- Remove the compaction over-target warning since structured output guarantees compaction succeeds
- Fix temp file initialization for tool call diffing

## v0.6.0 - 2026-09-16

- Add the Google SDK provider via `@ai-sdk/google`
- Add the `reasoning` config option, defaulting to the provider default
- Add the `asciiOnly` config option for single-char ascii ellipsis and truncation handling
- Honor the `NO_COLOR` env var and non-tty stdout to disable ansi colors in print, bat flags, and git diff
- Add the `/messages` command to view the full message list in a pager via `LASSO_PAGER_MESSAGES`
- Add the `/lastmessage` command to view the last user message in a pager via `LASSO_PAGER_LAST_MESSAGE`, and rename the empty `pageLastResponse` message to "No llm messages"
- Add a `# [lasso] Editor content` header to pageEditStr pager content
- Compact messages before the api call so the summary and new input are sent together
- Fix narrow terminal toolprint truncation, and single-char ascii ellipsis
- Use the `DEBUG` env var for debug logging instead of a cli flag

## v0.5.0 - 2026-09-11

- Add MCP support with `mcps` configuration: HTTP, SSE, and stdio servers with parallel initialization, graceful failure handling, and tool call logging
- Add the `pageHistory` command with empty history handling
- Prepend latest messages to chat history
- Migrate the AI SDK from v6 to v7
- Bold tool call labels and fence headers
- Fit fence and tool print sections to terminal width with header truncation and overflow handling
- Hide context window usage under 80 terminal columns
- Replace globby with native file discovery for glob and git file lists
- Change the default `compactTriggerRatio` from `0.8` -> `0.7`
- Compaction improvements: approximate stale token counts, include system prompt tokens, record interrupted responses in history
- Redraw the pending question prompt after paging, editing, and reload commands
- Fix truncation and wrapping across tool and fence printing

## v0.4.0 - 2026-09-07

- Add the `/lastresponse` command for paging the last response
- Rename initialization commands to `/initlocal` and `/initglobal`
- Rename built-in pager commands to `/editpage`, `/contextpage`, and `/commandspage`
- Add an `install.sh` installation script and hashes to compiled binaries
- Improve copy and paste server error handling
- Improve interruption handling and editor input state
- Require the `edit` keymap configuration and improve configuration validation errors
- Improve reload diffs by separating sources and adding clearer diff titles

## v0.3.0 - 2026-09-04

- Add read-write subagents with configurable models, optional model selection, timeout handling, and parallel execution
- Add the `/editpage` command
- Improve reload diffs by separating filenames and only pushing diffs when stdout is available
- Add `@ai-sdk/openai` support
- Add `sdkProvider` and `gateway` configuration, and warn about missing model, `baseURL`, or API key settings
- Add `initlocal` and `initglobal` commands for initializing configuration
- Improve paged output with command overviews and rendered context and skills sections

## v0.2.0 - 2026-09-01

- Queue multiple prompts in the spawned editor, split automatically on lines with a slash command or via the `messageQueueDelimiter` config option
- Detect and resolve slash commands from the spawned editor
- Validate keymap bindings are unique
- Append extra content after a custom slash command name as context for the llm
- Allow `null` config values to cancel inherited `keymaps`, `pricingPerModel`, and `contextWindowPerModel`
- Warn when `bat` is missing at startup, suppressible with the `suppressBatUnavailableWarning` config option
- Respect `XDG_CONFIG_HOME` for the global config dir

## v0.1.1 - 2026-08-31

- Rename project from `agent-js` to `lasso`
- Rename config dirs from `agent-js` to `lasso` (global `~/.config/agent-js` and local `.agent-js`)
- Rename `AGENT_JS_*` env variables and temp file prefix to `LASSO_*`

## v0.1.0 - 2026-08-31

- Initial release
