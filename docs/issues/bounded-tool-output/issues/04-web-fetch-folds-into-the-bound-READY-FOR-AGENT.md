# 04: `web_fetch_html` folds into the bound

**What to build:** `web_fetch_html` returns its markdown like any other **Tool** and the shared bound decides what the model sees, so an oversized page arrives as the pointer line and the head of the markdown. The tool's own token count, its inline-or-file decision, its write and the line announcing the threshold all go.

**Blocked by:** 02: Every tool result is bounded and spilled

**Status:** ready-for-agent

- [ ] A page under 10,000 approximate tokens is returned inline as markdown, unchanged
- [ ] A page over budget arrives as a pointer line naming the lines shown of the total and the spill path, followed by the head of the markdown
- [ ] `web_fetch_html` no longer counts tokens, chooses between inline and file, or writes a file itself
- [ ] The tool prints no line announcing a token threshold
- [ ] The markdown is still the full page's markdown when spilled
