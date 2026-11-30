#!/usr/bin/env node
// Simflate AI connection over stdio (session 31), for MCP clients that start
// a program rather than call a URL (Claude for desktop's config file). It
// passes each JSON-RPC line from stdin to the running app's local endpoint
// and prints the answer. No packages needed (Node 18+).
//
//   node scripts/simflate-mcp-stdio.mjs [http://127.0.0.1:47830/mcp]
//
// Claude for desktop (claude_desktop_config.json):
//   "mcpServers": { "simflate": { "command": "node",
//     "args": ["D:/…/Sheet Metal Inflation Simulator v2/scripts/simflate-mcp-stdio.mjs"] } }
// Simflate must be running with About & diagnostics → AI connection on.

import { createInterface } from 'node:readline';

const url = process.argv[2] || process.env.SIMFLATE_MCP_URL || 'http://127.0.0.1:47830/mcp';
const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');

createInterface({ input: process.stdin }).on('line', async (line) => {
  if (!line.trim()) return;
  let id = null;
  try {
    id = JSON.parse(line).id ?? null;
  } catch {
    /* sent on as is; the app answers the parse error */
  }
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: line });
    const text = await r.text();
    if (r.status === 200 && text.trim()) process.stdout.write(text.trim() + '\n');
    else if (r.status !== 202 && id !== null) out({ jsonrpc: '2.0', id, error: { code: -32603, message: `Simflate answered ${r.status}: ${text}` } });
  } catch (e) {
    if (id !== null) out({ jsonrpc: '2.0', id, error: { code: -32603, message: `Simflate isn't answering at ${url}. Open Simflate and switch on About & diagnostics → AI connection. (${e.message})` } });
  }
});
