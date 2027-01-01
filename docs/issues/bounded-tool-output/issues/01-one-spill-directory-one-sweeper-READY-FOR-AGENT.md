# 01: One spill directory, one spill function, one sweeper

**What to build:** The state directory's page directory becomes the one directory any oversized **Tool** result is written to, with one spill function that creates it, writes a text file and returns its path, and one sweeper that deletes any file in it whose timestamp is over a day old whatever its extension. `web_fetch_html` writes its markdown through that function instead of its own mkdir, filename and write, and its expired-file cleanup goes. What the model sees, and the line `web_fetch_html` prints, do not change.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] One spill function creates the directory when absent, writes the text, and returns the path or the error it hit
- [ ] Spilled files are named from their slug and a timestamp and carry an extension by kind of text
- [ ] One sweeper deletes every timestamp-named file in the directory older than a day, whatever its extension, and leaves files it cannot date or stat alone
- [ ] `web_fetch_html` writes its oversized page through the spill function and no longer builds a path, creates a directory or writes a file itself
- [ ] The message printed when `web_fetch_html` spills its page is unchanged
- [ ] A page under the inline threshold is still returned inline as markdown
- [ ] Spill failures still return the error message they returned before
