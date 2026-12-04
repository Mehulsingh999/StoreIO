#!/usr/bin/env node
// backend/mcp/server.js
// MCP server (stdio) exposing StoreIO's read tools and the propose_* tools
// to any MCP client (e.g. Claude Desktop). Every call goes through the exact
// same tool.validate() + policy.gate() used by the chat agent loop — so a
// proposal made from Claude Desktop lands in Approvals exactly like one made
// from chat, never writing stock directly. adjust_stock is intentionally
// NOT exposed here, since its auto-apply-under-10-units path doesn't fit
// "proposals land in Approvals"; see docs/MCP.md.
const { Server } = require("@modelcontextprotocol/sdk/server/index.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { ListToolsRequestSchema, CallToolRequestSchema } = require("@modelcontextprotocol/sdk/types.js");
const { TOOL_MAP, READ_TOOL_NAMES } = require("../tools");
const policy = require("../policy");
const { dbReady } = require("../db/database");

const MCP_USER = "mcp-client";
const EXPOSED_TOOL_NAMES = new Set([...READ_TOOL_NAMES, "propose_order", "propose_transfer"]);
const EXPOSED_TOOLS = Object.values(TOOL_MAP).filter(t => EXPOSED_TOOL_NAMES.has(t.name));

const server = new Server(
  { name: "storeio", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: EXPOSED_TOOLS.map(({ name, description, input_schema }) => ({
    name, description, inputSchema: input_schema,
  })),
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  const tool = TOOL_MAP[name];
  if (!tool || !EXPOSED_TOOL_NAMES.has(name)) {
    return { content: [{ type: "text", text: `Unknown tool "${name}"` }], isError: true };
  }
  try {
    const validated = await tool.validate(args || {});
    const outcome = await policy.gate(name, validated, tool, MCP_USER);
    return { content: [{ type: "text", text: JSON.stringify(outcome, null, 2) }] };
  } catch (e) {
    return { content: [{ type: "text", text: e.message }], isError: true };
  }
});

async function main() {
  await dbReady;
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch(e => {
  console.error("MCP server failed to start:", e);
  process.exit(1);
});
