# Drop the start note

Type: task
Status: resolved

## Goal

A **Subagent** stops sending the `Started.` **Report**. The launch result already returns the child's `pid` and **Session** id, so the note repeats a fact the parent holds and spends a step of the parent's **Turn** to do it. A parent that reads no mail from a child treats it as running, and checks `list_subagents` when it wants the process state.

The change notes and the end note stay: they carry facts the parent cannot see.

## Behaviour

- `initInbox` in `src/inbox.ts` stops calling `reportToParent("Started.")` after `registerSession`; the registration itself stays.
- `reportToParent` in `src/mail.ts` loses its only start caller and keeps its change and end callers. Rename nothing.
- Nothing replaces the note. A child that dies before its first step stays silent, as it already did one note later: `reportFailed` only fires when the **Turn** errs, and the **Session** registry shows liveness.
- The two prompt lis that promise the note go: the parent's in `src/prompts.ts` says the harness reports changes and the finish, and that the launch result is what proves the child started, with `list_subagents` as the way to check on it. The child's says the same about what reaches its parent.
- The **Report** entry in `GLOSSARY.md` drops "on the child's start" from its list of events.
- ADR-0009 gains a `_Status:` line naming this ticket, the way it already names ADR-0010.

## Acceptance criteria

- A non-blocking subagent whose first step changes no files sends no mail until its **Turn** ends.
- A subagent that changes files still sends `Changed a.ts, b.ts.` once per step that touched files.
- A subagent still sends `Finished: <answer>` or `Failed: <message>`.
- A top-level **Session** sends nothing, as before.
- `initializeSession`-style tests in `inbox.test.ts` assert no note on start; `headless.test.ts` loses the `Started.` fixtures and gains one that a silent child's first mail is its `Finished` note.
- The token fixtures that measure prompt size move with the shorter prompts.

## Comments

Mail does not need the note as a barrier: `insertMail` in `src/storage.ts` never checks that a recipient row exists, and `listNewMail` `COALESCE`s a missing `last_read_id` to 0, so mail a parent addresses to the id from the launch result is delivered before the child registers. ADR-0009's "so the parent can answer at once" does not hold, and the same ADR already rejects a heartbeat because the **Session** registry shows liveness.

A death note for a child that exits before its **Turn** ends is a separate change, with its own ADR.

2026-01-01 — Decided in a grilling session: ticket only, no implementation yet. ADR-0009 and `GLOSSARY.md` keep describing the shipped code until the deletion lands in the same change that edits them.

2026-12-04 — Implemented. `initInbox` registers the session and mails nothing, and the `reportToParent` import leaves `inbox.ts` with its call; `reportToParent` keeps its change and end callers untouched. Both prompt lis describe the events that remain: the parent's says the launch result is what proves the child started and that no mail plus `list_subagents` is how it checks on one, and the child's says the same about what reaches its parent. The **Report** entry in `GLOSSARY.md` drops the start, ADR-0009 gains the naming `_Status:` line and loses the `Started.` sentence, and the changelog records the removal. Tests: `inbox.test.ts` for registration with no note on start, `headless.test.ts` for the two remaining notes and for a silent child whose first mail is its `Finished` note, `prompts.test.ts` for both lis, `mail.test.ts` for `reportToParent` on a note the harness still sends. The parent li grew by naming `list_subagents` and the child li by naming the launch result, so the token fixtures moved in `tokens`, `commands`, `compaction`, `turn` and `printing`. The parentless inbox test went with the note: `initInbox` has no send left for it to distinguish, so it could only pass.
