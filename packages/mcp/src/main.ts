#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Fredo MCP server over stdio. FREDO_URL overrides the hub URL.

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createFredoMcpServer } from './server.ts';

const server = createFredoMcpServer(process.env.FREDO_URL ? { url: process.env.FREDO_URL } : {});
await server.connect(new StdioServerTransport());
