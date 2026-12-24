// EXPERIMENTAL. Away from home. The board cannot reach this computer from another network,
// so both go out to a small server (packages/relay) that joins them. What passes through it
// is the TLS connection the board opens at home too, with the key they share: it ends here,
// in the port of the local network (lan.ts), and that server cannot read it.
//
// Off until the person turns it on. While it is on, a Mac that is plugged in stays awake.

import { spawn, type ChildProcess } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { dirname } from 'node:path';
import { Hono } from 'hono';
import WebSocket from 'ws';
import { z } from 'zod';
import { keyCheck } from './person.ts';

/** Ours. */
export const RELAY_URL = 'wss://fredo-relay.usefredo.workers.dev';
const PING_MS = 30_000;
const MAX_WAIT_MS = 60_000;
/** More than this waiting to go out: that network is not keeping up. */
const MAX_BEHIND = 4 * 1024 * 1024;

export interface RelayOptions {
  /** Where the choice is kept: {"on":true,"url":"wss://..."} (`url`, only for a server of their own). Default: memory only. */
  file?: string;
  url?: string;
  /** The first wait before trying again. */
  retryMs?: number;
  /** Keep the computer awake. Default true. */
  awake?: boolean;
}
const Saved = z.object({ on: z.boolean().default(false), url: z.string().regex(/^wss?:\/\/[^\s/]+$/).optional() });

/** The name of a pair's room: only who has the key can tell. */
export const roomOf = (key: Buffer): string => createHmac('sha256', key).update('fredo relay room').digest('hex');

export class Relay {
  private saved: z.output<typeof Saved> = { on: false };
  private readonly rooms = new Map<string, Room>();
  private readonly opts: RelayOptions;
  private readonly home: { keys: () => Buffer[]; port: () => number | undefined };
  private readonly changed: () => void;
  private caffeine: ChildProcess | undefined;

  /** `home`: the paired robots and the port they use on the local network. `changed`: where the robots find it did. */
  constructor(home: { keys: () => Buffer[]; port: () => number | undefined }, opts: RelayOptions = {}, changed: () => void = () => {}) {
    this.home = home;
    this.opts = opts;
    this.changed = changed;
    if (opts.file) try { this.saved = Saved.parse(JSON.parse(readFileSync(opts.file, 'utf8'))); } catch { /* never chosen */ }
  }

  /** Undefined: there is no server to use. */
  private get server(): string | undefined { return this.saved.url ?? (this.opts.url || RELAY_URL || undefined); }
  /** What the robots are told. */
  get url(): string | null { return (this.saved.on && this.server) || null; }
  look() {
    return { available: !!this.server, on: this.saved.on, connected: [...this.rooms.values()].some(room => room.connected) };
  }

  /** At start, and whenever the robots or the choice change. */
  refresh(): void {
    const url = this.url;
    const names = new Set(url ? this.home.keys().map(roomOf) : []);
    for (const [name, room] of this.rooms) {
      if (names.has(name) && room.url === url) continue;
      room.close();
      this.rooms.delete(name);
    }
    for (const name of names) if (!this.rooms.has(name)) this.rooms.set(name, new Room(url!, name, this.home.port, this.opts.retryMs));
    const awake = this.rooms.size > 0 && this.opts.awake !== false && process.platform === 'darwin';
    if (awake && !this.caffeine) {
      // Only while it is plugged in: on battery it sleeps as always.
      this.caffeine = spawn('caffeinate', ['-s', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => {});
    } else if (!awake) {
      this.caffeine?.kill();
      this.caffeine = undefined;
    }
  }

  change(next: { on: boolean }): void {
    this.saved = { ...this.saved, ...next };
    const { file } = this.opts;
    if (file) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(this.saved) + '\n', { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    }
    this.refresh();
    this.changed();
  }

  close(): void {
    for (const room of this.rooms.values()) room.close();
    this.rooms.clear();
    this.caffeine?.kill();
    this.caffeine = undefined;
  }

  /** Only for the person (person.ts). */
  routes(key: string): Hono {
    const app = new Hono(), allowed = keyCheck(key);
    app.use('/away/settings', async (c, next) => (allowed(c.req.header('authorization')) ? next() : c.json({ error: 'forbidden' }, 403)));
    app.get('/away/settings', c => c.json(this.look()));
    app.post('/away/settings', async c => {
      const parsed = z.object({ on: z.boolean() }).safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) return c.json({ error: 'invalid' }, 400);
      this.change(parsed.data);
      return c.json(this.look());
    });
    return app;
  }
}

/** This computer's place in one robot's room: it waits there for the robot to come. */
class Room {
  readonly url: string;
  connected = false;
  private readonly name: string;
  private readonly port: () => number | undefined;
  private readonly retryMs: number;
  private wait: number;
  private ws: WebSocket | undefined;
  private visit: { number: number; socket: Socket } | undefined;
  private timer: NodeJS.Timeout | undefined;
  private closed = false;

  constructor(url: string, name: string, port: () => number | undefined, retryMs = 1000) {
    this.url = url;
    this.name = name;
    this.port = port;
    this.retryMs = this.wait = retryMs;
    this.open();
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
    this.leave();
    this.ws?.terminate();
  }

  private open(): void {
    const ws = this.ws = new WebSocket(`${this.url}/hub/${this.name}`, { handshakeTimeout: 10_000, perMessageDeflate: false, maxPayload: 512 * 1024 });
    // The server answers these by itself, asleep: they cost nothing.
    let heard = true;
    const ping = setInterval(() => {
      if (!heard) return ws.terminate();
      heard = false;
      ws.ping();
    }, PING_MS);
    ws.on('pong', () => { heard = true; });
    ws.on('open', () => {
      this.connected = true;
      this.wait = this.retryMs;
    });
    ws.on('message', (data: Buffer, binary: boolean) => {
      heard = true;
      if (binary) {
        const { visit } = this;
        if (visit && visit.number === data[0]) visit.socket.write(data.subarray(1));
        return;
      }
      const [what, number] = String(data).split(' ');
      if (what === 'open') this.receive(ws, Number(number));
      else if (what === 'close' && this.visit?.number === Number(number)) this.leave();
    });
    ws.on('error', () => {}); // and then it closes
    ws.on('close', () => {
      clearInterval(ping);
      this.connected = false;
      this.leave();
      if (this.closed) return;
      this.timer = setTimeout(() => this.open(), this.wait * (0.75 + Math.random() / 2));
      this.wait = Math.min(2 * this.wait, MAX_WAIT_MS);
    });
  }

  /** The robot came: its bytes go to the port of the local network, and back. */
  private receive(ws: WebSocket, number: number): void {
    this.leave();
    const over = () => {
      if (this.visit?.socket !== socket) return;
      this.visit = undefined;
      if (ws.readyState === WebSocket.OPEN) ws.send(`close ${number}`);
    };
    const socket = connect({ port: this.port() ?? 0, host: '127.0.0.1', noDelay: true });
    this.visit = { number, socket };
    socket.on('data', (data: Buffer) => {
      if (ws.bufferedAmount > MAX_BEHIND) return socket.destroy();
      ws.send(Buffer.concat([Buffer.of(number), data]));
    });
    socket.on('error', () => {}).on('close', over);
  }

  private leave(): void {
    const visit = this.visit;
    this.visit = undefined;
    visit?.socket.destroy();
  }
}
