# Call a session-to-session note Mail

**Sessions** needed to send each other durable notes, but "message" was already taken by the model messages inside a **Conversation** — `messages` in the conversation state, the message queue, `/lastmessage`. We call the note a **Mail** and the place it lands the inbox, so the word matches machinery that already exists (`inbox.ts`, the idle poll, the read position) and nothing reads as a second kind of chat message.

## Considered Options

- **Message, or session message** — accurate, but collides with the **Conversation**'s messages in every sentence that has to talk about both.
- **Wire** — telegraphic and technical, but arch in the plural and a near-collision with wire protocols.
- **Post** — carries the right verb, but collides with HTTP and with the past tense of unrelated verbs in prose.
- **Note** — no collision, but loses the verb: nobody says "note the parent".

## Consequences

The code follows the word: `send_mail`, the `mail` table, `readNewMail`, `getMailCursor`, and the listening mode of `--mode`. Renaming again costs a wide mechanical diff plus the exact token and character expectations in the tool-listing tests, which is what makes this worth recording.
