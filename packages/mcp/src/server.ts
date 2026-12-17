// Fredo MCP server: the contract's messages as tools. A thin layer over
// @fredo/sdk; the hub and the robot own every rule.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { AskResult, MESSAGES, ModuleSource, type Delivery } from '@fredo/protocol';
import { FredoError, createFredo, type Fredo } from '@fredo/sdk';
import { ViewShape, catalogPrompt, viewJsonSchema } from '@fredo/ui';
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

/** Hub validation issues, one line each, so the agent can fix its view. */
function invalid(err: FredoError, what: string): CallToolResult {
  const lines = (err.issues ?? []).map(i => {
    const { path, message } = i as { path?: (string | number)[]; message?: string };
    return `- ${path?.length ? `${path.join('.')}: ` : ''}${message ?? 'invalid'}`;
  });
  return {
    ...text(`The ${what} is invalid. Fix these and call again (catalog: resource fredo://catalog):\n${lines.join('\n')}`),
    isError: true,
  };
}

function failure(err: unknown, what?: string): CallToolResult {
  if (what && err instanceof FredoError && err.code === 'invalid') return invalid(err, what);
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
  text(d.status === 'shown' ? `Shown on Fredo (id ${d.id}).` : `In Fredo's mailbox (id ${d.id}): Fredo calls the user's attention and they open it when they want.`);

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
        "Leave a short notification card in the mailbox of the user's desk robot (Fredo). It never covers the screen: Fredo calls for attention and the user opens it when they want; it waits even if the robot is off. Use for brief status updates (build done, task finished).",
      inputSchema: MESSAGES.show.omit({ source: true }),
    },
    async args => deliver(() => fredo.show({ ...args, source: source() })),
  );

  server.registerTool(
    'fredo_ask',
    {
      title: 'Ask the user on Fredo',
      description:
        "Ask the user a question on their desk robot (Fredo) and wait for them to tap approve or deny, or one of 2–4 options. It goes to the top of Fredo's mailbox and Fredo calls for attention. Returns approved: true, false, or null (no answer in time, or withdrawn), and choice: the tapped option. Treat null as no decision: never as approval.",
      inputSchema: MESSAGES.ask.omit({ source: true, id: true }).extend({
        timeoutMs: z.number().int().positive().default(MCP_ASK_TIMEOUT_MS).describe('ms to wait for an answer.'),
      }),
      outputSchema: AskResult,
    },
    async (args, extra) => {
      try {
        const result = await fredo.ask({ ...args, source: source() }, { signal: extra.signal });
        const said = result.approved === null ? `no decision (${result.reason ?? 'none'})` : result.choice !== undefined ? `chose "${result.choice}"` : result.approved ? 'approved' : 'denied';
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

  // ── Views and modules (EXPERIMENTAL) ─────────────────────────────────────────

  server.registerResource(
    'catalog',
    'fredo://catalog',
    {
      title: 'Fredo view catalog',
      description: 'Layouts, components, rules and an example for fredo_view and fredo_save_module.',
      mimeType: 'text/plain',
    },
    async uri => ({ contents: [{ uri: uri.href, mimeType: 'text/plain', text: catalogPrompt() }] }),
  );

  server.registerResource(
    'catalog-schema',
    'fredo://catalog/schema.json',
    {
      title: 'Fredo view JSON Schema',
      description: 'JSON Schema of a view, with the props of every layout and component.',
      mimeType: 'application/schema+json',
    },
    async uri => ({ contents: [{ uri: uri.href, mimeType: 'application/schema+json', text: JSON.stringify(viewJsonSchema(), null, 2) }] }),
  );

  server.registerTool(
    'fredo_view',
    {
      title: 'Show a view on Fredo (experimental)',
      description: [
        "Compose a small screen (a view) from Fredo's catalog and show it on the user's desk robot. It stays until the next message or until the user long-presses it.",
        'The view is checked against the catalog; if it is invalid, the error lists what to fix: correct the view and call again.',
        'To keep it as an app in the robot\'s dial, call fredo_save_module with the same view.',
        'Optional mood: an emotion that Fredo\'s small eyes above the view show (e.g. playful for a joke, worried for an alert). Default: happy if a delta goes up, worried if one goes down, else neutral. Optional progress (0..1): an arc along the rim of Fredo\'s small head; send the view again to move it.',
        '',
        catalogPrompt(),
      ].join('\n'),
      inputSchema: { view: ViewShape, mood: MESSAGES.view.shape.mood, progress: MESSAGES.view.shape.progress },
    },
    async args => {
      try {
        return delivered(
          await fredo.view({
            view: args.view,
            ...(args.mood && { mood: args.mood }),
            ...(args.progress !== undefined && { progress: args.progress }),
            source: source(),
          }),
        );
      } catch (err) {
        return failure(err, 'view');
      }
    },
  );

  server.registerTool(
    'fredo_save_module',
    {
      title: 'Save a view as an app on Fredo (experimental)',
      description:
        "Save a view as a module: an app in Fredo's dial (swipe up from the face). The data stays fixed as saved, unless you give a source: then the hub fills and refreshes the view itself every 15 minutes (for the weather, source {\"weather\":{}} uses the user's location; add city and country for another place) and no view is needed. Saving again with the same id (by default made from the name) replaces it. Give a Lucide icon name (lucide.dev/icons, e.g. \"bitcoin\") or a 1–2 letter monogram. Same view format as fredo_view.",
      inputSchema: {
        name: z.string().min(1).max(24).describe('Shown under the app in the dial.'),
        icon: z.string().optional().describe('Lucide icon name in kebab-case, e.g. "cloud-rain".'),
        monogram: z.string().min(1).max(2).optional().describe('One or two letters, used when there is no icon.'),
        mood: MESSAGES.view.shape.mood,
        id: z.string().optional().describe('Default: made from the name. Same id replaces.'),
        source: ModuleSource.optional(),
        view: ViewShape.optional().describe('Required unless there is a source.'),
      },
    },
    async args => {
      try {
        const m = await fredo.saveModule(args);
        return { ...text(`Saved "${m.name}" as module ${m.id} on Fredo. It is in the dial (swipe up from the face).`), structuredContent: { id: m.id, name: m.name } };
      } catch (err) {
        return failure(err, 'module');
      }
    },
  );

  // ── Status (EXPERIMENTAL) ─────────────────────────────────────────────────────

  server.registerTool(
    'fredo_status',
    {
      title: "Show the agent's status on Fredo",
      description:
        "Tell Fredo what you are doing; it is drawn on Fredo's head without covering the screen. " +
        'thinking while you work, answering when you are done (a moment of happy eyes), alert when you need the person, ' +
        'listening while you take voice, idle to stop. Thinking and listening turn off by themselves after 10 minutes without news.',
      inputSchema: MESSAGES.status.omit({ source: true }),
    },
    async args => {
      try {
        const { state } = await fredo.status({ ...args, source: source() });
        return text(`Fredo's status is now ${state}.`);
      } catch (err) {
        return failure(err);
      }
    },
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
