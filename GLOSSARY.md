# Lasso

Lasso is a terminal-based agent harness that connects a user to an AI model and supporting tools.

## Participants

**Agent**:
The AI model Lasso runs to respond to the user; it receives instructions and can invoke available **Tools**.

**Harness**:
The software around an **Agent** that connects it to the user and supplies instructions and tool access. Lasso is the harness.

## Sessions and conversation history

**Session**:
The identity that owns a **Conversation**, a **Transcript**, a session ID and a **Mail** address, and holds one row in the **Session registry**. A session ID is the **Session**'s only handle: state, storage, listings and command arguments all name it that way, and when it began is a timestamp that orders lists and keys nothing. A process hosts one **Session** at a time and switches to another on `/new` or **Fork**, so a **Session** outlives the process that started it and is not the same thing as a run of Lasso.
_Avoid_: Process, instance, run

**Session registry**:
The machine-wide record of live **Sessions**, where one **Session** finds another to send **Mail** to or to delegate to. A session that stops heartbeating drops out of it.
_Avoid_: Process table, session store

**Headless session**:
A **Session** that runs one task and exits rather than waiting for input: the task arrives on stdin and only the answer is written to stdout.

**Fork**:
Copying an earlier **Session**'s **Conversation**, **Transcript** and summaries into a new **Session** with a session ID of its own, so the source keeps one history and the copy continues on its own; the copy is written before `/fork` returns, so the new id addresses a conversation from the moment it is printed. Contrast `/new`, which starts a **Session** that copies nothing.
_Avoid_: Resume, restore, reopen, load

**Conversation**:
The active model-facing message history for a **Session**, including tool calls and results; older messages may be compacted into summaries.

**Transcript**:
A chronological, timestamped record of user inputs and assistant replies, kept for reviewing chat history; it omits tool interactions from the model's conversation context.

**Compaction**:
A process used near the context-window limit to summarize older **Conversation** messages with a separate LLM call while keeping recent messages.

**Turn**:
One user input and the **Agent**'s complete response to it, including every **Tool** call the model makes before it answers; it ends when the model stops calling tools, the user interrupts it, or the model call fails.
_Avoid_: Request, exchange

## User input and control

**Initializing**:
The window between process start and the first prompt, during which the editor is the input path: a printable keypress opens it to draft an input instead of submitting one, and so does a keymap bound to an editor-opening **Slash command** such as `edit`. A keymap bound to any other command does not run it there, and a printable keypress still opens the editor. It is not the loading state, which is the spinner and also runs during a **Turn**.
_Avoid_: initializing loading state, startup

**Edit on type**:
A config mode in which any printable keypress at the prompt opens the editor, so a message is drafted there instead of being typed at the prompt. The prompt, the fence and the draft echo are unchanged; only the input path moves. Keymap-bound keys still run their command, and the questions that ask for a keystroke answer rather than a message — the exit confirmation, the one that stops a recording — stay on the prompt.
_Avoid_: Editor mode, vim mode

**Idle ding**:
The sound an interactive **Session** makes once a **Turn** has ended and nothing is waiting to run, meaning the **Session** is idle and the user can come back. It sounds only after a short grace delay, and a new **Turn** starting, a keypress at the prompt, or a pager view opening cancels it before it sounds.
_Avoid_: Chime, notification, alert, bell

**Editor**:
The user's own text editor, opened on a draft so that a long message can be written in the tool they already know; a keypress during **Initializing** opens it, and so does a keymap bound to an editor-opening **Slash command**.
_Avoid_: Input editor, external editor, `$EDITOR`

**Editor pane**:
The pane below lasso's own that hosts the **Editor** and stands blank whenever the editor is closed, existing for the whole run rather than for one edit so that opening the editor fills a space that was already there.
_Avoid_: Editor window, split, popup

**Tick**:
The number an **Editor** open is given, counting from one within a run, so each open waits on its own editor rather than on one that has already been and gone.
_Avoid_: Generation, version, attempt

**Terminal handoff**:
The window in which lasso lends the terminal to the user's own program — the **Editor**, a pager, a shell command or a **Transcription** recording — so that the program's own input and output are the user's: keys typed during it are dropped, the loading state is stopped, and output lasso would print is held until it ends. The stdin gate stays shut one tick past the handoff's end, so keys typed while stdin was paused are dropped rather than read.
_Avoid_: Non-blocking process, takeover, external command

**Reload**:
Re-reading configuration and **Context** into the running process without replacing the **Session**.
_Avoid_: Restart, refresh

**Config layer**:
One of the places a setting comes from — argv, the local settings file, the global settings file, the built-in default — resolved per key as `cli ?? local ?? global ?? default`, so a flag beats both files and the layer below is what an unset one falls back to. argv is a layer rather than a runtime override: `/reload` reapplies it, and a setting changed in-process sits above every layer only until the next reload.
_Avoid_: config source, CLI override

**Slash command**:
A user-triggered instruction prefixed with `/`; it resolves to a built-in action, custom prompt, or **Skill**.

**Steering**:
An active-turn control triggered through its keymap that interrupts the current model call and starts another using the editor's current draft.

**Message queue**:
A sequence of user messages entered together and separated by a configured delimiter; Lasso sends them one per assistant turn without prompting between them.

**Transcription**:
The process of converting a user's recorded audio into text for use as input; distinct from a **Transcript**, which records the conversation.

## Agent guidance

**Context**:
Background guidance the agent receives automatically. Guidance scoped to a nested directory is exposed as a **Skill** instead.

**Skill**:
Focused agent guidance the agent can load when relevant. Some directory-scoped **Context** is exposed this way rather than included automatically.

## Agent capabilities and integrations

**Tool**:
A capability the model can invoke during a response to perform an action or retrieve information.

**Spill**:
The full text of a **Tool** result too large for the **Conversation**, written to a file under the harness's state directory so that only a bounded window of it and a pointer line naming its path enter the **Conversation**. A spilled file is deleted a day after it was written.
_Avoid_: Dump, overflow file, log file

**Background process**:
A command a **Tool** starts that outlives the turn, identified by its `pid`; the harness keeps its most recent output, reports whether it is still running, sends the **Session** that started it a **Mail** letter when it ends on its own, and kills it when that **Session** ends, whether the process exits or switches to another **Session**.
_Avoid_: Job, task, session

**Subagent**:
A separate **Agent** run for delegated work, with a defined task and access scope, launched by a parent **Session** and recorded with that parent's ID. Launching returns, immediately, a `pid` that the process tools accept and the child's **Session** id so the parent can address it by **Mail**; the child works on its task, then waits for messages, reports back by **Report**, and closes after ten idle minutes without **Mail**, which its parent reads as an exit letter rather than a finish. It is also stopped through the same `stop_process` that stops any **Background process**, and no **Turn** of the parent stops it.
_Avoid_: Worker

**MCP server**:
An external service or process Lasso connects to through MCP, providing tools and resources that Lasso makes available to the agent.

**Resource**:
A piece of information exposed by an **MCP server** for the agent to discover and read, rather than an action to execute.

## Coordination between sessions

**Mail**:
A letter one **Session** sends to one or more **Sessions**, or one the **Harness** sends a **Session** for a **Background process** of that session that ended, and distinct from the messages inside a **Conversation**; a letter is kept for a week after it is sent, whether or not its recipients have read it. A **Session**'s row in the **Session registry** is its mailbox, so a letter is new to a **Session** only while that row exists: one addressed to an id with no row waits, and is delivered from the start when a **Session** with that id begins.
_Avoid_: Notification, channel, DM

**Sent** and **Received**:
The two directions of a **Mail** letter from one **Session**'s point of view: sent when the session is its sender, received when the session is among its recipients. Only the **Harness** addresses a letter to the session that sends it, which is the letter about a **Background process**, so a letter whose sender is the session reading it is that letter; the `send_mail` **Tool** refuses a session as its own recipient.
_Avoid_: Outbox, inbox item

**Delivered**:
A **Mail** letter that a **Session**'s **Turn** has staged into that session's **Conversation** at a step boundary; the session's mail cursor records the id of the last delivered letter, so letters past it are addressed to the session but not yet delivered to its **Agent**. An idle session's inbox poller starts a **Turn** for new mail rather than delivering it. Being delivered is not the same as being read: viewing mail leaves the cursor alone.
_Avoid_: Seen, consumed

**Mail turn**:
A **Turn** an idle **Session** starts for new **Mail** instead of for user input; its answer prints under a `Mail turn:` label in place of the input and output fences.
_Avoid_: Wake turn, mail wake

**Report**:
A **Mail** letter the **Harness** sends to a **Subagent**'s parent **Session** at the end of a **Turn**; the child's **Agent** never writes one, and neither does a session with no parent.
_Avoid_: Status update, ack

## Spend

**Spend**:
Dollars calculated from token usage and per-model pricing; sessions running at the same time contribute to the same total.
_Avoid_: Usage, cost

**Spend window**:
A configured rolling duration over which **Spend** is totalled and shown.
_Avoid_: Duration, limit window

**Dollar limit**:
An optional configured cap on the **Spend** in a **Spend window**.
_Avoid_: Usage limit, budget
