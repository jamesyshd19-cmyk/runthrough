#!/usr/bin/env node
// The demo tools alone, for the Claude Desktop extension. It has no project folder, so it has no team tools.
import { serveTools } from "./mcp/server.mjs";
import { tools, callTool } from "./mcp/tools.mjs";
import { closeLinks } from "./mcp/links.mjs";

try {
  await serveTools({ tools, callTool });
} finally {
  closeLinks();
}
