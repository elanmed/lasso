# 02: Every tool result is bounded and spilled

**What to build:** A **Tool** result over 10,000 approximate tokens reaches the model as a pointer line followed by a bounded window of its text, with the full text written to the spill directory; a result under budget is unchanged. The bound is applied once, where tools are defined, so every text result passes through it — errors and listings included — and only `read_image`'s binary result is skipped. `bash`'s stdout and stderr are bounded on their own before serialisation so its JSON stays valid and one field cannot evict the other. A window is whole lines, reporting the range shown and the total, with a partial line when the first line alone exceeds the budget. When the spill write fails, the window is still returned and the pointer line says the save failed and why. Read-only sessions spill like any other.

**Blocked by:** 01: One spill directory, one spill function, one sweeper

**Status:** ready-for-agent

- [ ] A text result whose text is under 10,000 approximate tokens is returned byte-for-byte as before, with no pointer line
- [ ] A text result over budget starts with one pointer line naming the lines shown of the total and the path of the full text, followed by a window taken from the head
- [ ] Characters are budgeted with the existing char/token approximation from the token accounting module
- [ ] The window is whole lines; when the first line alone exceeds the budget, the window is a partial line and the pointer line names its size instead of a line range
- [ ] `bash`'s stdout and stderr are each bounded separately, and the stringified result is still valid JSON
- [ ] The full text of a bounded result is in the spill directory, and the pointer line's path names that file
- [ ] When the spill write fails, the bounded window is still returned and the pointer line says the full output could not be saved and why, and the call is not marked as an error for that reason
- [ ] A read-only session spills a bounded result the same way
- [ ] Error results and listing results over budget are bounded on the same terms
- [ ] `read_image`'s binary result is not bounded
- [ ] Every built-in and MCP tool result reaches the model through the same bound, with no per-tool truncation code outside the shared bounder
