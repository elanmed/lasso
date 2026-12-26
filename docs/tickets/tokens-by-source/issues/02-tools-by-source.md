# 02: Tools split by their origin

**What to build:** `/tokens` prints indented origin sub-lines under the Harness and MCP tools area — a `Harness` line followed by one `MCP <server name>` line per configured **MCP server**, in configured order, hiding any origin with no tokens, with the area total equal to the sum of the integers those lines show. A read-only session's reduced tool set counts under `Harness`. The token count header and the other four areas are unchanged.

**Blocked by:** 01 (shares the indented sub-line shape and the derived-total rule)

**Status:** ready-for-agent

- [ ] `/tokens` prints a `Harness` sub-line and one `MCP <server name>` sub-line per configured MCP server, indented under the Harness and MCP tools area
- [ ] An origin with zero tokens is omitted; the area total equals the sum of the printed sub-line numbers
- [ ] A read-only session's tools are counted under `Harness`
- [ ] A session with no MCP servers shows the `Harness` line alone
- [ ] The other four areas and the header line print exactly as before
