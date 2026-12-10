// HTTP API for callers and WebSocket for robots, on top of the Dispatcher.
// Listens on 127.0.0.1 only: there is no authentication yet.

import { serve, type ServerType } from '@hono/node-server';
import { createNodeWebSocket } from '@hono/node-ws';
import {
  MESSAGES, ModuleInput, PROTOCOL_VERSION, RobotEvent, type ErrorResult, type RobotCommand, type StatusState,
} from '@fredo/protocol';
import { Hono, type Context } from 'hono';
import { ConflictError, Dispatcher, NoRobotError, type DeliverType, type RobotLink } from './dispatcher.ts';
import { MemoryModuleStore, type ModuleStore } from './modules.ts';
import { StatusBoard } from './status.ts';

export const DEFAULT_PORT = 7777;
export const DEFAULT_HOST = '127.0.0.1';

const DELIVER_TYPES: DeliverType[] = ['show', 'ring', 'list', 'record', 'focus', 'face', 'clear', 'view'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface HubOptions {
  port?: number;
  host?: string;
  /** Where saved modules live (EXPERIMENTAL). Default: in memory. */
  modules?: ModuleStore;
  /** How long thinking or listening lasts without news (EXPERIMENTAL). Default DEFAULTS.statusTimeoutMs. */
  statusTimeoutMs?: number;
}

export interface RobotInfo {
  kind: 'virtual' | 'device';
  name?: string;
  connectedAt: string;
}

export interface Hub {
  readonly url: string;
  readonly port: number;
  readonly dispatcher: Dispatcher;
  readonly modules: ModuleStore;
  readonly status: StatusBoard;
  close(): Promise<void>;
}

/** Browsers send an Origin; only local pages may connect (blocks other websites). */
export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    return LOCAL_HOSTS.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}

const fail = (c: Context, status: 400 | 403 | 404 | 409 | 415 | 503, body: ErrorResult) =>
  c.json(body, status);

async function readJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

export function createApp(
  dispatcher: Dispatcher,
  modules: ModuleStore = new MemoryModuleStore(),
  status: StatusBoard = new StatusBoard(() => {}),
) {
  const app = new Hono();
  const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });
  const robots = new Map<RobotLink, RobotInfo>();
  const sockets = new Set<{ close(code?: number, reason?: string): void }>();

  // JSON only: forces a CORS preflight, so other websites cannot post to the hub.
  app.use('*', async (c, next) => {
    if (c.req.method === 'POST' && !c.req.header('content-type')?.includes('application/json')) {
      return fail(c, 415, { error: 'unsupported_media_type' });
    }
    await next();
  });

  app.get('/health', c => c.json({ ok: true, protocol: PROTOCOL_VERSION, robots: dispatcher.robotCount }));
  app.get('/robots', c => c.json({ robots: [...robots.values()] }));

  for (const type of DELIVER_TYPES) {
    app.post(`/${type}`, async c => {
      const parsed = MESSAGES[type].safeParse(await readJson(c));
      if (!parsed.success) return fail(c, 400, { error: 'invalid', issues: parsed.error.issues });
      try {
        return c.json(dispatcher.deliver(type, parsed.data as never), 202);
      } catch (err) {
        if (err instanceof NoRobotError) return fail(c, 503, { error: 'no_robot' });
        throw err;
      }
    });
  }

  app.post('/ask', async c => {
    const parsed = MESSAGES.ask.safeParse(await readJson(c));
    if (!parsed.success) return fail(c, 400, { error: 'invalid', issues: parsed.error.issues });
    let pending;
    try {
      pending = dispatcher.ask(parsed.data);
    } catch (err) {
      if (err instanceof NoRobotError) return fail(c, 503, { error: 'no_robot' });
      if (err instanceof ConflictError) return fail(c, 409, { error: 'conflict' });
      throw err;
    }
    // A caller that hangs up withdraws its question.
    c.req.raw.signal.addEventListener('abort', () => dispatcher.cancel(pending.id), { once: true });
    return c.json(await pending.result);
  });

  // ── Modules (EXPERIMENTAL) ──────────────────────────────────────────────────
  let modulesSeq = 0;
  const modulesCommand = async (): Promise<RobotCommand> => ({
    type: 'modules',
    id: `modules-${Date.now().toString(36)}-${++modulesSeq}`,
    modules: await modules.list(),
  });

  app.get('/modules', async c => c.json({ modules: await modules.list() }));

  app.post('/modules', async c => {
    const parsed = ModuleInput.safeParse(await readJson(c));
    if (!parsed.success) return fail(c, 400, { error: 'invalid', issues: parsed.error.issues });
    const module = await modules.save(parsed.data);
    dispatcher.sync(await modulesCommand());
    return c.json(module, 201);
  });

  app.delete('/modules/:id', async c => {
    const id = c.req.param('id');
    if (!(await modules.remove(id))) return fail(c, 404, { error: 'not_found' });
    dispatcher.sync(await modulesCommand());
    return c.json({ id, deleted: true as const });
  });

  // ── Status (EXPERIMENTAL) ───────────────────────────────────────────────────
  // Accepted with no robot too: hooks report status whether or not Fredo is on.
  app.post('/status', async c => {
    const parsed = MESSAGES.status.safeParse(await readJson(c));
    if (!parsed.success) return fail(c, 400, { error: 'invalid', issues: parsed.error.issues });
    const state = status.set(parsed.data.source ?? '', parsed.data.state);
    return c.json({ state }, 202);
  });
  app.get('/status', c => c.json({ state: status.state }));

  app.post('/cancel', async c => {
    const parsed = MESSAGES.cancel.safeParse(await readJson(c));
    if (!parsed.success) return fail(c, 400, { error: 'invalid', issues: parsed.error.issues });
    if (!dispatcher.cancel(parsed.data.id)) return fail(c, 404, { error: 'not_found' });
    return c.json({ id: parsed.data.id, cancelled: true as const });
  });

  app.use('/ws', async (c, next) => {
    if (!isAllowedOrigin(c.req.header('origin'))) return fail(c, 403, { error: 'forbidden_origin' });
    await next();
  });

  app.get(
    '/ws',
    upgradeWebSocket(() => {
      let link: RobotLink | null = null;
      return {
        onOpen(_event, ws) {
          sockets.add(ws);
        },
        onMessage(event, ws) {
          let data: unknown;
          try {
            data = JSON.parse(String(event.data));
          } catch {
            return;
          }
          const parsed = RobotEvent.safeParse(data);
          if (!parsed.success) return;
          const msg = parsed.data;
          if (msg.type === 'hello') {
            if (link) return;
            const self: RobotLink = { send: (cmd: RobotCommand) => ws.send(JSON.stringify(cmd)) };
            link = self;
            robots.set(self, {
              kind: msg.robot.kind,
              ...(msg.robot.name !== undefined && { name: msg.robot.name }),
              connectedAt: new Date().toISOString(),
            });
            dispatcher.addRobot(self);
            void modulesCommand().then(cmd => {
              if (link === self) self.send(cmd);
            });
            self.send(statusCommand(status.state));
          } else if (link && msg.type === 'seen') {
            status.seen();
          } else if (link && msg.type === 'answer') {
            dispatcher.answer(msg.id, msg.approved, link);
          }
        },
        onClose(_event, ws) {
          sockets.delete(ws);
          if (!link) return;
          dispatcher.removeRobot(link);
          robots.delete(link);
          link = null;
        },
      };
    }),
  );

  /** Close every robot socket (on shutdown, so the server can stop). */
  const closeSockets = () => {
    for (const ws of sockets) ws.close(1001, 'hub shutting down');
    sockets.clear();
  };

  return { app, injectWebSocket, closeSockets };
}

let statusSeq = 0;
const statusCommand = (state: StatusState): RobotCommand => ({
  type: 'status',
  id: `status-${Date.now().toString(36)}-${++statusSeq}`,
  state,
});

export function startHub(opts: HubOptions = {}): Promise<Hub> {
  const dispatcher = new Dispatcher();
  const modules = opts.modules ?? new MemoryModuleStore();
  const status = new StatusBoard(state => dispatcher.sync(statusCommand(state)), opts.statusTimeoutMs);
  const { app, injectWebSocket, closeSockets } = createApp(dispatcher, modules, status);
  const host = opts.host ?? DEFAULT_HOST;
  return new Promise(resolve => {
    let server: ServerType;
    server = serve({ fetch: app.fetch, port: opts.port ?? DEFAULT_PORT, hostname: host }, info => {
      const url = `http://${host}:${info.port}`;
      resolve({
        url,
        port: info.port,
        dispatcher,
        modules,
        status,
        close: () =>
          new Promise<void>(done => {
            dispatcher.close();
            status.close();
            closeSockets();
            if ('closeAllConnections' in server) server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
    injectWebSocket(server);
  });
}
