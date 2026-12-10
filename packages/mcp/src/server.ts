// Fredo MCP server: the contract's messages as tools. A thin layer over
// @fredo/sdk; the hub and the robot own every rule.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { AskResult, MESSAGES, type Delivery } from '@fredo/protocol';
import { FredoError, createFredo, type Fredo } from '@fredo/sdk';
import { z } from 'zod';

/**
 * Default wait for fredo_ask. Below Claude Code's 2-minute threshold for moving
 * MCP calls to the background, so the agent keeps waiting in the foreground.
 */
export const MCP_ASK_TIMEOUT_MS = 110_000;

export interface FredoMcpOptions {
  /** Hub client. Default: createFredo({ url }). */
  fredo?: Fredo;
  /** Hub URL when no client is given. */
  url?: string;
}

const text = (t: string): CallToolResult => ({ content: [{ type: 'text', text: t }] });

function failure(err: unknown): CallToolResult {
  const why =
    err instanceof FredoError
      ? err.code === 'no_robot'
        ? 'No robot is connected to the Fredo hub.'
        : err.code === 'unreachable'
          ? 'The Fredo hub is not running or not reachable.'
          : `Fredo hub error: ${err.message}`
      : `Fredo error: ${err instanceof Error ? err.message : String(err)}`;
  return { ...text(why), isError: true };
}

const delivered = (d: Delivery) =>
  text(d.status === 'shown' ? `Shown on Fredo (id ${d.id}).` : `Queued on Fredo behind a pending question (id ${d.id}).`);

export function createFredoMcpServer(options: FredoMcpOptions = {}): McpServer {
  const fredo = options.fredo ?? createFredo(options.url !== undefined ? { url: options.url } : {});
  const server = new McpServer({ name: 'fredo', version: '0.1.0' });
  const source = () => server.server.getClientVersion()?.name ?? 'mcp';

  const deliver = async (run: () => Promise<Delivery>) => {
    try {
      return delivered(await run());
    } catch (err) {
      return failure(err);
    }
  };

  server.registerTool(
    'fredo_show',
    {
      title: 'Show a card on Fredo',
      description:
        "Show a short notification card on the user's desk robot (Fredo). It stays 8 s by default, or until tapped; pass duration: null to keep it. Use for brief status updates (build done, task finished).",
      inputSchema: MESSAGES.show.omit({ source: true }),
    },
    async args => deliver(() => fredo.show({ ...args, source: source() })),
  );

  server.registerTool(
    'fredo_ask',
    {
      title: 'Ask the user on Fredo',
      description:
        "Ask the user a yes/no question on their desk robot (Fredo) and wait for them to tap approve or deny. Returns approved: true, false, or null (no answer in time, or withdrawn). Treat null as no decision: never as approval.",
      inputSchema: MESSAGES.ask.omit({ source: true, id: true }).extend({
        timeoutMs: z.number().int().positive().default(MCP_ASK_TIMEOUT_MS).describe('ms to wait for an answer.'),
      }),
      outputSchema: AskResult,
    },
    async (args, extra) => {
      try {
        const result = await fredo.ask({ ...args, source: source() }, { signal: extra.signal });
        const said = result.approved === null ? `no decision (${result.reason ?? 'none'})` : result.approved ? 'approved' : 'denied';
        return { content: [{ type: 'text', text: `The user ${result.approved === null ? 'gave ' : ''}${said} on Fredo.` }], structuredContent: result };
      } catch (err) {
        return failure(err);
      }
    },
  );

  server.registerTool(
    'fredo_ring',
    {
      title: 'Show progress on Fredo',
      description: 'Show a progress ring (value 0 to 1) with an optional label. It stays until the next message; send it again to update.',
      inputSchema: MESSAGES.ring.omit({ source: true }),
    },
    async args => deliver(() => fredo.ring({ ...args, source: source() })),
  );

  server.registerTool(
    'fredo_list',
    {
      title: 'Show a list on Fredo',
      description: 'Show a short titled list of timed items (e.g. an agenda or steps). Items can be dimmed. It stays until the next message.',
      inputSchema: MESSAGES.list.omit({ source: true }),
    },
    async args => deliver(() => fredo.list({ ...args, source: source() })),
  );

  server.registerTool(
    'fredo_record',
    {
      title: 'Recording screen on Fredo',
      description: 'Start (with a running clock) or stop the recording screen. Visual only for now: it does not record audio.',
      inputSchema: MESSAGES.record.omit({ source: true }),
    },
    async args => deliver(() => fredo.record({ ...args, source: source() })),
  );

  server.registerTool(
    'fredo_focus',
    {
      title: 'Focus mode on Fredo',
      description: 'Start a focus countdown of the given seconds with an optional label. The robot counts down by itself.',
      inputSchema: MESSAGES.focus.omit({ source: true }),
    },
    async args => deliver(() => fredo.focus({ ...args, source: source() })),
  );

  server.registerTool(
    'fredo_face',
    {
      title: 'Set the face on Fredo',
      description: "Show an emotion on Fredo's face. With back (and optional ms), react briefly and return to that emotion.",
      inputSchema: MESSAGES.face.omit({ source: true }),
    },
    async args => deliver(() => fredo.face({ ...args, source: source() })),
  );

  server.registerTool(
    'fredo_clear',
    {
      title: 'Clear Fredo',
      description: 'Go back to the neutral face.',
      inputSchema: MESSAGES.clear.omit({ source: true }),
    },
    async () => deliver(() => fredo.clear({ source: source() })),
  );

  return server;
}
