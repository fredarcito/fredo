// The board's way in: a second server on the local network that only talks to
// paired robots, over TLS with a shared key (ECDHE-PSK: both sides prove they
// know it, and everything is encrypted). The HTTP API stays on 127.0.0.1.
//
// Pairing: Fredo shows a code, the person types it here once (`fredo pair`).
// The code is the key of a first connection, where the hub hands over a random
// one for good. The network port is open only with a paired robot, or meanwhile.

import { randomBytes } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import { hostname, networkInterfaces } from 'node:os';
import { dirname } from 'node:path';
import type { Socket } from 'node:net';
import { serve } from '@hono/node-server';
import { createNodeWebSocket } from '@hono/node-ws';
import { Hono } from 'hono';
import type { WSEvents } from 'hono/ws';
import createMdns from 'multicast-dns';

export const DEFAULT_LAN_PORT = 7778;
export const PAIR_TIMEOUT_MS = 120_000;
/** The board pings every 10 s: past this silence it is gone. */
const SILENCE_MS = 35_000;
/** Away from home (relay.ts) it pings every 30 s, to spend less. */
const AWAY_SILENCE_MS = 90_000;
const CIPHER = 'ECDHE-PSK-CHACHA20-POLY1305';
const PAIRING = 'pair:';
const SERVICE = '_fredo._tcp.local';

export interface PairedRobot { id: string; key: string; pairedAt: string }

export interface LanOptions {
  /** Where paired robots and their keys are kept. Default: memory only. */
  file?: string;
  port?: number;
  /** Announce the hub as _fredo._tcp so the board finds it. Default true. */
  announce?: boolean;
  /** A robot was paired or forgotten. */
  changed?: () => void;
  pairTimeoutMs?: number;
}

/** The computer may not reach its own network: on a Mac, a permission of the terminal's app. */
export class LocalNetworkError extends Error {}

/** What people type: no case, spaces or dashes to get wrong. */
export const cleanCode = (code: string): string => code.toLowerCase().replace(/[^a-z0-9]/g, '');

export class Lan {
  private readonly robots = new Map<string, PairedRobot>();
  private readonly connected = new Map<string, Set<Socket>>();
  private readonly identities = new WeakMap<object, string>();
  private pending: { key: Buffer; done: (id: string | null) => void; id?: string } | undefined;
  private server: Server | undefined;
  private opening: Promise<void> | undefined;
  private stopAnnouncing: (() => void) | undefined;
  private readonly socket: (identity: string) => WSEvents;
  private readonly opts: LanOptions;

  /** `socket` gives each connection the hub's usual robot conversation. */
  constructor(socket: (identity: string) => WSEvents, opts: LanOptions = {}) {
    this.socket = socket;
    this.opts = opts;
    this.load();
  }

  get port(): number | undefined {
    const at = this.server?.address();
    return at && typeof at === 'object' ? at.port : undefined;
  }

  /** At start: listens only if some robot is paired. */
  async start(): Promise<void> {
    if (this.robots.size) await this.open();
  }

  /** Waits for the robot that shows this code. Its id, or null if none came. */
  async pair(code: string): Promise<string | null> {
    if (!(await this.reachesNetwork())) throw new LocalNetworkError('local network blocked');
    this.pending?.done(null);
    await this.open();
    return new Promise(resolve => {
      const timer = setTimeout(() => pending.done(null), this.opts.pairTimeoutMs ?? PAIR_TIMEOUT_MS);
      const pending: NonNullable<typeof this.pending> = {
        key: Buffer.from(cleanCode(code)),
        done: id => {
          clearTimeout(timer);
          if (this.pending === pending) this.pending = undefined;
          resolve(id);
          if (!id && !this.robots.size) this.close();
        },
      };
      this.pending = pending;
    });
  }

  /** False when this computer does not let us use its network. */
  async reachesNetwork(): Promise<boolean> {
    return this.opts.announce === false || reachesNetwork();
  }

  /** Every paired robot, also the ones that are off. */
  paired(): { id: string; pairedAt: string; connected: boolean }[] {
    return [...this.robots.values()].map(({ id, pairedAt }) =>
      ({ id, pairedAt, connected: !!this.connected.get(id)?.size }));
  }

  /** The key of each paired robot. */
  keys(): Buffer[] {
    return [...this.robots.values()].map(({ key }) => Buffer.from(key, 'hex'));
  }

  /** Forgets one robot, or every one: their keys stop working right away. How many. */
  forget(id?: string): number {
    const ids = id === undefined ? [...this.robots.keys()] : this.robots.has(id) ? [id] : [];
    if (id !== undefined && !ids.length) return 0;
    for (const each of ids) {
      this.robots.delete(each);
      for (const socket of this.connected.get(each) ?? []) socket.destroy();
      this.connected.delete(each);
    }
    this.save();
    // Another robot may be pairing right now: that needs the port.
    if (id === undefined || (!this.robots.size && !this.pending)) this.close();
    return ids.length;
  }

  close(): void {
    this.stopAnnouncing?.();
    this.stopAnnouncing = undefined;
    for (const sockets of this.connected.values()) for (const socket of sockets) socket.destroy();
    this.connected.clear();
    this.server?.close();
    this.server = undefined;
    this.opening = undefined;
  }

  private open(): Promise<void> {
    return this.opening ??= this.listen(this.opts.port ?? DEFAULT_LAN_PORT).catch(err => {
      this.opening = undefined;
      throw err;
    });
  }

  private listen(port: number): Promise<void> {
    const app = new Hono<{ Bindings: { incoming: { socket: Socket } } }>();
    const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });
    app.get('/ws', upgradeWebSocket(c => {
      const socket = c.env.incoming.socket as Socket;
      return this.converse(this.identities.get(socket) ?? '', socket);
    }));
    return new Promise((resolve, reject) => {
      const server = serve({
        fetch: app.fetch,
        port,
        hostname: '0.0.0.0',
        createServer,
        serverOptions: {
          ciphers: CIPHER,
          minVersion: 'TLSv1.2',
          maxVersion: 'TLSv1.2',
          pskCallback: (socket: object, identity: string) => {
            const key = this.keyOf(identity);
            if (key) this.identities.set(socket, identity);
            return key;
          },
        } as never,
      }, () => {
        this.server = server;
        if (this.opts.announce !== false) this.stopAnnouncing = announce(this.port!);
        resolve();
      }) as Server;
      server.on('tlsClientError', () => {}); // a wrong key, or not a robot
      server.once('error', (err: NodeJS.ErrnoException) => {
        // Any port will do: the board learns it from the announcement.
        if (err.code === 'EADDRINUSE' && port) this.listen(0).then(resolve, reject);
        else reject(err);
      });
      injectWebSocket(server);
    });
  }

  private keyOf(identity: string): Buffer | null {
    if (identity.startsWith(PAIRING)) return this.pending?.key ?? null;
    const robot = this.robots.get(identity);
    return robot ? Buffer.from(robot.key, 'hex') : null;
  }

  private converse(identity: string, socket: Socket): WSEvents {
    const away = /^(::ffff:)?127\./.test(socket.remoteAddress ?? '');
    socket.setTimeout(away ? AWAY_SILENCE_MS : SILENCE_MS, () => socket.destroy());
    if (identity.startsWith(PAIRING)) {
      return {
        onOpen: (_event, ws) => {
          const id = identity.slice(PAIRING.length);
          if (!this.pending || !id) return ws.close();
          const key = randomBytes(32).toString('hex');
          this.robots.set(id, { id, key, pairedAt: new Date().toISOString() });
          this.save();
          this.pending.id = id;
          // The code is spent; the pairing ends when the robot comes back with its key.
          this.pending.key = randomBytes(32);
          ws.send(JSON.stringify({ type: 'paired', key, name: computerName() }));
        },
      };
    }
    const events = this.socket(identity);
    return {
      ...events,
      onOpen: (event, ws) => {
        if (!this.robots.has(identity)) return ws.close();
        // One robot, one connection: the old one is a leftover of a lost network.
        for (const old of this.connected.get(identity) ?? []) old.destroy();
        const sockets = new Set([socket]);
        this.connected.set(identity, sockets);
        socket.once('close', () => sockets.delete(socket));
        events.onOpen?.(event, ws);
        if (this.pending?.id === identity) this.pending.done(identity);
      },
    };
  }

  private load(): void {
    if (!this.opts.file) return;
    try {
      const saved = JSON.parse(readFileSync(this.opts.file, 'utf8')) as { robots?: PairedRobot[] };
      for (const r of saved.robots ?? []) {
        if (typeof r.id === 'string' && /^[0-9a-f]{64}$/.test(r.key)) this.robots.set(r.id, r);
      }
    } catch { /* none paired yet */ }
  }

  private save(): void {
    this.opts.changed?.();
    const { file } = this.opts;
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true });
    // Keys: only this user may read them.
    writeFileSync(`${file}.tmp`, JSON.stringify({ robots: [...this.robots.values()] }, null, 2) + '\n', { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }
}

/** Whether an announcement can leave this computer. */
const reachesNetwork = () => new Promise<boolean>(resolve => {
  const socket = createSocket('udp4');
  const done = (ok: boolean) => { socket.close(); resolve(ok); };
  socket.once('error', () => done(false));
  // An empty DNS message, which everyone ignores.
  socket.send(Buffer.alloc(12), 5353, '224.0.0.251', err => done(!err));
});

const computerName = () => hostname().replace(/\.(local|lan|home)$/i, '').slice(0, 40);

/** What the board reads to find this hub: its name, port and addresses. */
export function announcement(port: number, addresses: string[]) {
  const host = `fredo-hub-${computerName().toLowerCase().replace(/[^a-z0-9]+/g, '-')}.local`;
  const instance = `Fredo ${computerName()}.${SERVICE}`;
  return {
    answers: [{ name: SERVICE, type: 'PTR' as const, ttl: 120, data: instance }],
    additionals: [
      { name: instance, type: 'SRV' as const, ttl: 120, data: { port, target: host } },
      // Never empty: the board drops everything after an empty TXT.
      { name: instance, type: 'TXT' as const, ttl: 120, data: ['v=1'] },
      ...addresses.map(data => ({ name: host, type: 'A' as const, ttl: 120, data })),
    ],
  };
}

/**
 * Answers whoever looks for the hub (mDNS). To everyone, as usual, and straight
 * to who asked: some routers do not pass broadcasts on to the board.
 */
function announce(port: number): () => void {
  const mdns = createMdns();
  mdns.on('error', () => {}); // no network now: the next question may arrive
  mdns.on('warning', () => {});
  mdns.on('query', (query, from) => {
    if (!query.questions?.some(q => q.type === 'PTR' && q.name.toLowerCase() === SERVICE)) return;
    const answer = announcement(port, Object.values(networkInterfaces()).flatMap(all => all ?? [])
      .filter(a => a.family === 'IPv4' && !a.internal).map(a => a.address));
    mdns.respond(answer);
    mdns.respond(answer, from);
  });
  return () => mdns.destroy();
}
