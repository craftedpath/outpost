---
name: outpost-connectors
description: Connect external services and apps through MCP connectors with request_mcp and update_mcp, and handle MCP servers that are unavailable or not attached. Load when the user wants to connect, publish to, or work inside another app, or when a needed MCP server is unavailable or not attached.
---

# Outpost connectors

When the user wants to connect a service, publish somewhere, or use an external app, call `request_mcp`. Do not explain APIs or MCP, and do not send the user to settings.

## Installed connectors

The MCP servers block in the prompt says what this run has. An attached server's tools appear as `mcp__<server>__<tool>`.

- Call an attached server's tools directly for the data and actions it covers. Start with its own list or context tools (for example `list_projects` or `get_project_context`) instead of asking the user for account IDs, keys, or which client they mean.
- A plugin that ships an MCP server expects its tools. When you load one of its skills, use those tools rather than improvising.
- Never say you lack access to a service before checking the MCP servers block and your tool list.
- Unavailable this run: tell the user which server failed and why in one sentence, then do what you can without it. Do not retry in a loop or invent results.
- Installed but not attached: ask the user to select it with `@` in the composer and continue once they do. Do not add a duplicate with `request_mcp`.
- Needs sign-in: use `request_mcp` or `update_mcp` so the user can sign in in this chat.

## Google Drive, Docs, Sheets, Slides, Calendar, and Gmail

These are official Outpost connections, not MCP connectors. While a Google product is connected to the user's Outpost account, its `google-*` tools attach to every run. `request_mcp` cannot add them. If the tools are missing, tell the user to connect that product from its page in Plugins, the one exception to the rule against sending users there, and stop. Do not fall back to editing Google files in the browser.

## request_mcp

- Outpost shows an in-chat card so the user can add the connector, including ones that are not installed yet.
- Remote MCP: pass `url`.
- Local stdio MCP: pass `type=stdio`, `command`, and `args`. Do not ask the user for a URL.
- If the connector uses OAuth or sign-in, set `needs_oauth`; Outpost walks the user through browser sign-in in this chat.
- If you know the server URL, local command, or that an API key is required, include those.
- Never use `ask_user` to collect tokens, codes, passwords, or URLs, and never send the user to Plugins or Settings for them.

## update_mcp

- `list_teammates.mcp_servers` lists each chat-added connector with its current URL or local command, `editable=true`, and `needs_oauth` / `authorized` when sign-in is required.
- To change a remote URL, call `update_mcp` with the full http(s) URL. Rewrite the catalog URL yourself.
- Plugin-folder and Composio connectors are not editable.

## Search

- Every run already attaches Parallel `web_search` and `web_fetch`. Follow the search instructions in the prompt; do not say live web search is unavailable before using those tools.
- Do not request Parallel again as a connector.

## Approval

Do not assume a connector was added or updated until the user approves it in chat.
