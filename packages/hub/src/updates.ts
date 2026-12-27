// EXPERIMENTAL. New versions of the board's own program, over the link it already has. The
// app carries the one that goes with it (FREDO_FIRMWARE), so both always match, and the board
// needs no cable and no server. The person says when: a card, or the app's window.
//
// The board asks for each piece and writes it apart from the one it runs. It only takes what
// carries our signature, and if the new one does not get to talk to a computer, it goes back
// by itself (firmware/board/main/update.cpp).

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { RobotCommand, RobotEvent } from '@fredo/protocol';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Inbox } from './inbox.ts';
import { keyCheck } from './person.ts';

export interface Build { version: string; build: string }
export interface Image extends Build { bytes: Buffer }
/** What it says when it connects. A board from before the updates does not tell its version. */
export interface Board { send(cmd: RobotCommand): void; busy(): boolean; who: string; has?: Build | undefined }
type Told = Extract<RobotEvent, { type: 'update' }>;

export interface UpdatesOptions {
  /** The board's program that the app carries. */
  image?: string;
  /** What was offered already: {"offered":"0.2.0 0123456789abcdef"}. Default: memory only. */
  file?: string;
  /** Without a word from the board for this long, it is over. */
  silenceMs?: number;
}

/** In base64, a message the board has room for. */
const PIECE = 24 * 1024;
const SILENCE_MS = 60_000;
const CARD = 'fredo-update';
const SOURCE = 'Fredo';

/** Reads which one it is from the image itself: ESP-IDF's esp_app_desc_t, after two headers. */
export function readImage(bytes: Buffer): Image | undefined {
  const at = 32;
  if (bytes.length < at + 256 || bytes[0] !== 0xe9 || bytes.readUInt32LE(at) !== 0xabcd5432) return undefined;
  const text = (from: number) => bytes.toString('latin1', at + from, at + from + 32).replace(/\0[^]*$/, '');
  if (text(48) !== 'fredo') return undefined;
  return { version: text(16), build: bytes.toString('hex', at + 144, at + 152), bytes };
}

const numbers = (version: string) => version.split(/[.-]/).slice(0, 3).map(n => Number.parseInt(n, 10) || 0);
/** Never back to an older one. The same version, built again, only happens to who makes Fredo. */
export function isNewer(next: Build, has: Build): boolean {
  const a = numbers(next.version), b = numbers(has.version);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return next.build !== has.build;
}

const WHY: Record<string, string> = {
  battery: 'Me falta batería. Enchúfame y prueba de nuevo.',
  recording: 'Estoy grabando. Cuando termine, prueba de nuevo.',
  playing: 'Termina lo que estás haciendo conmigo y prueba de nuevo.',
  task: 'Estoy con algo que me pediste. Cuando termine, prueba de nuevo.',
  signature: 'La versión nueva no es de Fredo o llegó mal. Sigo con la que tenía.',
  lost: 'Se cortó la conexión. Sigo con la versión que tenía.',
  back: 'La versión nueva no funcionó bien y volví a la anterior.',
};
const why = (reason: string | undefined) => WHY[reason ?? ''] ?? 'No pude instalarla. Sigo con la versión que tenía.';

interface Going { board: Board; from: number; shown: number; timer: NodeJS.Timeout }
type State = 'none' | 'cable' | 'ready' | 'new' | 'going';

export class Updates {
  readonly image: Image | undefined;
  private readonly inbox: Inbox;
  private readonly opts: UpdatesOptions;
  private readonly boards = new Set<Board>();
  private going: Going | undefined;
  /** It has it all and starts again: who, and with what it was. */
  private readonly expected = new Map<string, string>();
  /** It had no room and starts again: who goes on by itself when it is back. Once for each yes of the person. */
  private again: string | undefined;
  private retried = false;
  private offered: string | undefined;
  private trouble: string | undefined;
  private seq = 0;

  constructor(inbox: Inbox, opts: UpdatesOptions = {}) {
    this.inbox = inbox;
    this.opts = opts;
    if (opts.image) try { this.image = readImage(readFileSync(opts.image)); } catch { /* this app carries none */ }
    if (opts.file) try { this.offered = z.object({ offered: z.string() }).parse(JSON.parse(readFileSync(opts.file, 'utf8'))).offered; } catch { /* none yet */ }
  }

  join(board: Board): void {
    this.boards.add(board);
    const { has } = board, before = this.expected.get(board.who);
    this.expected.delete(board.who);
    if (!has) return;
    if (before !== undefined && before !== has.build) {
      this.trouble = undefined;
      this.inbox.dismiss(CARD);
      this.inbox.addCard({ source: SOURCE, title: 'Ya me actualicé', subtitle: `Tengo la versión ${has.version}.` });
    } else if (before !== undefined) this.failed('back');
    else if (this.again === board.who && this.isNew(board)) this.begin(board);
    else if (this.isNew(board)) this.offer();
    else this.inbox.dismiss(CARD);
  }

  leave(board: Board): void {
    this.boards.delete(board);
    if (this.going?.board === board) this.over('lost');
  }

  /** What the app's window shows. */
  look() {
    const all = [...this.boards], board = this.going?.board ?? all.find(b => this.isNew(b)) ?? all[0];
    const state: State = !board || !this.image ? 'none' : this.going ? 'going' : !board.has ? 'cable' : this.isNew(board) ? 'new' : 'ready';
    return {
      state,
      // Closing the hub now would cut what they asked for.
      busy: all.some(b => b.busy()),
      ...(board?.has && { has: board.has.version }),
      ...(this.image && { next: this.image.version }),
      ...(this.going && { progress: this.going.from / this.image!.bytes.length }),
      ...(this.trouble !== undefined && state === 'new' && { trouble: why(this.trouble) }),
    };
  }

  /** The person said yes. False: there is nothing to do, or it is under way. */
  start(): boolean {
    const board = [...this.boards].find(b => this.isNew(b));
    if (!board || this.going) return false;
    this.retried = false;
    this.begin(board);
    return true;
  }

  private begin(board: Board): void {
    this.again = undefined;
    if (board.busy()) return this.failed('task');
    this.trouble = undefined;
    this.going = { board, from: 0, shown: -1, timer: setTimeout(() => this.over('lost'), this.opts.silenceMs ?? SILENCE_MS) };
    this.inbox.dismiss(CARD);
    board.send({ type: 'update', id: this.id(), bytes: this.image!.bytes.length });
  }

  /** From the card's button. */
  acted(id: string): boolean {
    if (id !== CARD) return false;
    if (!this.start()) this.inbox.dismiss(CARD);
    return true;
  }

  told(board: Board, msg: Told): void {
    const { going } = this;
    if (going?.board !== board) return;
    going.timer.refresh();
    const { bytes } = this.image!;
    if (msg.state === 'more') {
      const from = msg.from ?? 0;
      if (from >= bytes.length) return;
      going.from = from;
      board.send({ type: 'update', id: this.id(), from, data: bytes.toString('base64', from, Math.min(from + PIECE, bytes.length)) });
      this.show(from / bytes.length, 'Actualizando');
    } else if (msg.state === 'done') {
      this.show(1, 'Reiniciando');
      this.expected.set(board.who, board.has!.build);
      clearTimeout(going.timer);
      this.going = undefined;
    } else if (msg.why === 'room' && !this.retried) {
      this.retried = true;
      this.again = board.who;
      clearTimeout(going.timer);
      this.going = undefined;
    } else this.over(msg.why);
  }

  /** Only for the person (person.ts). */
  routes(key: string): Hono {
    const app = new Hono(), allowed = keyCheck(key);
    app.use('/update/*', async (c, next) => (allowed(c.req.header('authorization')) ? next() : c.json({ error: 'forbidden' }, 403)));
    app.get('/update/settings', c => c.json(this.look()));
    app.post('/update/start', c => (this.start() ? c.json(this.look()) : c.json({ error: 'nothing' }, 409)));
    return app;
  }

  close(): void {
    clearTimeout(this.going?.timer);
    this.going = undefined;
  }

  private isNew(board: Board): boolean {
    return !!this.image && !!board.has && isNewer(this.image, board.has);
  }

  /** Once for each version: who leaves it for later finds it in the app. */
  private offer(): void {
    const { version, build } = this.image!, name = `${version} ${build}`;
    if (this.offered === name) return;
    this.offered = name;
    this.card('Hay una versión nueva', 'Tardo un par de minutos y vuelvo solo.');
    const { file } = this.opts;
    if (!file) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify({ offered: name }) + '\n');
      renameSync(`${file}.tmp`, file);
    } catch (err) { console.error('updates:', (err as Error).message); }
  }

  private card(title: string, subtitle: string): void {
    this.inbox.addCard({ source: SOURCE, title, subtitle }, { id: CARD, action: 'Actualizar' });
  }

  private failed(reason: string | undefined): void {
    this.trouble = reason ?? '';
    console.error(`updates: ${reason ?? 'failed'}`);
    this.card('No me actualicé', why(reason));
  }

  private over(reason: string | undefined): void {
    const { going } = this;
    if (!going) return;
    clearTimeout(going.timer);
    this.going = undefined;
    going.board.send({ type: 'clear', id: this.id() });
    this.failed(reason);
  }

  private show(value: number, label: string): void {
    const { going } = this, percent = Math.floor(value * 100);
    if (!going || percent === going.shown) return;
    going.shown = percent;
    going.board.send({ type: 'ring', id: this.id(), source: SOURCE, value: percent / 100, label });
  }

  private id(): string {
    return `update-${Date.now().toString(36)}-${++this.seq}`;
  }
}

/** This computer's time zone as the board's clock takes it (POSIX): the last line of the system's own file. */
export function zone(file = '/etc/localtime'): string | undefined {
  try {
    const last = readFileSync(file).toString('latin1').trimEnd().split('\n').at(-1)!;
    return /^[\x21-\x7e]{3,60}$/.test(last) ? last : undefined;
  } catch { return undefined; }
}
