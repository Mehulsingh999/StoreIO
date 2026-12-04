# StoreIO MCP server

`backend/mcp/server.js` exposes StoreIO over the Model Context Protocol
(stdio transport), so any MCP client — Claude Desktop, another agent, your
own tooling — can look up stock, sales and insights, and propose orders or
transfers, without going through the web UI.

## Tools exposed

| Tool | Effect |
|---|---|
| `search_products`, `get_stock`, `get_sales`, `low_stock`, `get_insights` | Read-only — always run |
| `propose_order`, `propose_transfer` | **Never** touch stock directly — every call creates a pending row in Approvals |

Every call goes through the exact same `tool.validate()` + `policy.gate()`
the chat agent loop uses, so a transfer proposed from Claude Desktop shows
up in the app's Approvals page exactly like one proposed from chat — same
audit log entry, same manager sign-off required.

`adjust_stock` is intentionally **not** exposed here. Its auto-apply path
for small deltas doesn't fit "every call lands in Approvals," and MCP
clients have no notion of StoreIO's authenticated users for the audit
trail — calls are attributed to the generic actor `mcp-client`.

## Running it standalone

```bash
cd backend
npm run mcp
```

It reads the same `DB_PATH` as the main API (see `backend/.env`) — point it
at the same database the web app uses, or it'll operate on an empty one.

## Adding it to Claude Desktop

Edit Claude Desktop's config file:

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`

Add a `storeio` entry under `mcpServers`:

```json
{
  "mcpServers": {
    "storeio": {
      "command": "node",
      "args": ["C:/path/to/storeio/backend/mcp/server.js"],
      "env": {
        "DB_PATH": "C:/path/to/storeio/backend/db/store.db"
      }
    }
  }
}
```

Use absolute paths for both `args` and `DB_PATH` — Claude Desktop launches
the server with its own working directory, not this one. Restart Claude
Desktop; StoreIO's tools then appear alongside its other MCP tools.
