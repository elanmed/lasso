# 03: Command output keeps its tail

**What to build:** A bounded `bash` or `read_process_output` result shows the end of its text rather than the beginning, since the failure and the exit summary are there, and its pointer line reports the range from the end. Every other bounded result still shows its head.

**Blocked by:** 02: Every tool result is bounded and spilled

**Status:** ready-for-agent

- [ ] A bounded `bash` result shows the last whole lines of each field that fit the budget, and its pointer line reports that range of the total
- [ ] `bash`'s stdout and stderr keep their separate budgets, so an oversized stderr does not shrink stdout
- [ ] A `bash` field whose last line alone exceeds the budget shows a partial last line rather than omitting it
- [ ] A bounded `read_process_output` result shows its tail on the same terms
- [ ] Every other bounded result still shows its head
- [ ] The full text of the spilled result still starts at its first line
