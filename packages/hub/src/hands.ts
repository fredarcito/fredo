// EXPERIMENTAL. Fredo's hands on this Mac: what they ask for by talking and has to be done in an
// app or a page, pressing and typing. The agent only says what to do (`mac` in its answer); another
// program does it (BUADive, apart from Fredo: ~/.fredo/hands/buadive), thinking with the model they
// chose for this. It asks here before it pays, and the first time of all.
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { accessSync, constants, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Inbox } from './inbox.ts';
import { keyCheck } from './person.ts';
import { detect, type Models, models, where } from './programs.ts';
import { QUICK, Quick, type Quicker } from './quick.ts';
import { cleanEnv } from './warm.ts';
import { newest } from './assistant.ts';

/** The programs that the hands know how to think with. Hermes is not one of them. */
export const THINKS = ['claude', 'codex', 'opencode'] as const;
export type Thinks = (typeof THINKS)[number];
export const THINKS_NAMES: Record<Thinks, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' };

const Chosen = z.object({ agent: z.enum(THINKS), model: z.string().min(1).max(200) });
const Kept = z.object({ on: z.boolean().default(false), chosen: Chosen.optional() });
export type Chosen = z.output<typeof Chosen>;
export interface Hand extends Chosen { id: string; who: string; name: string }
export type How = 'done' | 'failed' | 'cancelled' | 'denied' | 'busy' | 'missing' | 'refused' | 'access';
export interface Done { how: How; text: string }
export interface Doing { signal: AbortSignal; step?: (what: string) => void; asking?: () => void }

/** Without a word for this long, and no question open, it is stuck. */
const SILENT_MS = 2 * 60_000;
/** Open but idle, it goes away: the model it keeps ready takes memory. */
const IDLE_MS = 30 * 60_000;
const START_MS = 30_000;
/** What the programs said about their models holds this long. */
const LOOK_MS = 60_000;

/** What the Mac's screen says when the model has no sentence of its own. */
const WORDS = { start: 'Empiezo', ask: 'Espero tu respuesta en Fredo' };
export const HANDS_TITLE = '¿Dejar que maneje tu Mac?';

type Line = Record<string, unknown>;
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const runs = (path: string) => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } };

export interface HandsOptions {
  /** Where the yes and the model are kept. Default: memory only. */
  file?: string;
  /** The program. Default: none, and then Fredo has no hands. */
  program?: string;
  probe?: (agent: Thinks) => Promise<boolean>;
  offer?: (agent: Thinks) => Promise<Models>;
  /** Whether a sentence is for the hands (quick.ts). */
  sort?: (question: string, who: Quicker) => Promise<boolean>;
}

const installed = async (agent: Thinks) => agent === 'opencode'
  ? (process.env.PATH ?? '').split(delimiter).some(dir => dir && runs(join(dir, 'opencode')))
  : await detect(agent) === 'ready';
/** "opencode/deepseek-v4.1-flash-free" is what it wants; "deepseek-v4.1-flash-free" says enough. */
const offered = (agent: Thinks): Promise<Models> => agent !== 'opencode' ? models(agent) : new Promise((resolve, reject) => {
  execFile('opencode', ['models'], { env: cleanEnv(), timeout: 45_000, maxBuffer: 1024 * 1024 }, (err, out) => {
    if (err) return reject(err);
    resolve({ models: out.split('\n').map(id => id.trim()).filter(id => /^[\w.-]+\/[\w./:-]+$/.test(id)).map(id => ({ id, name: id.slice(id.indexOf('/') + 1) })) });
  });
});

/** What a step is, in the words of the person. Never what is typed nor an address. */
export function stepOf(step: string, on: string): string | undefined {
  const what = on ? ` ${on.slice(0, 40)}` : '';
  switch (step) {
    case 'open_app': case 'open_path': case 'switch_tab': case 'open_url': case 'focus_window': return on ? `Abriendo${what}` : 'Abriendo';
    case 'click': case 'click_number': case 'select': case 'toggle': case 'expand': return on ? `Tocando${what}` : 'Tocando';
    case 'type_text': case 'clipboard_write': return 'Escribiendo';
    case 'draw_strokes': case 'drag': case 'drag_drop': return 'Moviendo el mouse';
    case 'scroll': return 'Bajando por la página';
    case 'screenshot': case 'inspect': case 'snippet': return 'Mirando la pantalla';
    default: return undefined;
  }
}

/** The only thing it asks: before it spends their money. */
export function questionOf(on: string, window: string): { title: string; detail: string } {
  const button = !on || on === 'pay' ? 'Va a pagar' : `Va a tocar «${on}»`;
  return { title: '¿Hacer este pago?', detail: `${button}${window ? `\nen ${window}` : ''}`.slice(0, 1900) };
}

export class Hands {
  private readonly inbox: Inbox;
  private readonly opts: HandsOptions;
  private kept: z.output<typeof Kept> = { on: false };
  private readonly offers = new Map<Thinks, Models>();
  private child: { process: ChildProcess; ready: Promise<void>; hear: (line: Line) => void } | undefined;
  private busy = false;
  private readonly quick = new Quick();
  private sorting = false;
  private idle: NodeJS.Timeout | undefined;
  private asked = 0;
  /** What to choose from, or the choice, did. */
  changed: () => void = () => {};

  constructor(inbox: Inbox, opts: HandsOptions = {}) {
    this.inbox = inbox;
    this.opts = opts;
    try { this.kept = Kept.parse(JSON.parse(readFileSync(opts.file ?? '', 'utf8'))); } catch { /* nothing chosen yet */ }
  }

  /** Whether Fredo has hands on this computer. */
  get here(): boolean { return !!this.opts.program && runs(this.opts.program); }
  get on(): boolean { return this.here && this.kept.on; }

  private keep(next: Partial<z.output<typeof Kept>>): void {
    this.kept = { ...this.kept, ...next };
    const { file } = this.opts;
    if (file) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.new`, `${JSON.stringify(this.kept)}\n`, { mode: 0o600 });
      renameSync(`${file}.new`, file);
    }
    this.changed();
  }

  private looking: Promise<void> | undefined;
  private looked = 0;
  /** Asks each program on this computer for its models. */
  look(): Promise<void> {
    if (!this.here) return Promise.resolve();
    return this.looking ??= Promise.all(THINKS.map(async agent => {
      const got = await (this.opts.probe ?? installed)(agent).then(yes => (yes ? (this.opts.offer ?? offered)(agent) : undefined))
        // It did not answer now; what it said before holds.
        .catch(() => this.offers.get(agent));
      if (got) this.offers.set(agent, got); else this.offers.delete(agent);
    })).then(() => { this.looking = undefined; this.looked = Date.now(); this.changed(); });
  }

  /** What can do it, of what they have on this computer. The robot has room for `most` of each program: the chosen one always goes. */
  list(most = 40): Hand[] {
    return THINKS.flatMap(agent => {
      const got = this.offers.get(agent)?.models ?? [];
      const now = this.kept.chosen?.agent === agent ? this.kept.chosen.model : undefined, all = newest(got, now);
      const at = all.findIndex(m => m.id === now);
      return (at < most ? all.slice(0, most) : [...all.slice(0, most - 1), all[at]!])
        .map(m => ({ id: `${agent} ${m.id}`.slice(0, 200), agent, model: m.id, who: THINKS_NAMES[agent], name: m.name.slice(0, 60) }));
    });
  }

  /** The one they chose; without a choice, the quickest that got it right (Haiku), then Codex's Terra, then the first. */
  chosen(): Hand | undefined {
    const all = this.list(), mine = this.kept.chosen;
    return all.find(h => h.agent === mine?.agent && h.model === mine.model)
      ?? all.find(h => h.agent === 'claude' && /haiku/i.test(h.model)) ?? all.find(h => /terra/i.test(h.model)) ?? all[0];
  }

  choose(id: string): boolean {
    const one = this.list().find(h => h.id === id);
    if (!one) return false;
    this.keep({ chosen: { agent: one.agent, model: one.model } });
    if (!this.busy) this.close();
    return true;
  }

  allow(on: boolean): void {
    this.keep({ on });
    if (!on) this.close();
  }

  /** The hub ends. */
  end(): void {
    this.close();
    this.quick.close();
  }

  /** Who tells quickly, of what they have on this computer. Nobody: there is no shortcut. */
  private quicker(): Quicker | undefined {
    for (const [agent, name] of QUICK) {
      const model = newest(this.offers.get(agent)?.models ?? []).find(m => name.test(m.id));
      if (model) return { agent, model: model.id };
    }
    return undefined;
  }

  /** Whether what they said is for the hands, without waiting for whoever answers. Undefined: it cannot tell here. */
  mine(question: string): Promise<boolean> | undefined {
    const who = this.here && this.chosen() ? this.quicker() : undefined;
    if (!who || this.sorting) return undefined;
    this.sorting = true;
    return (this.opts.sort ?? ((said, by) => this.quick.ask(said, by)))(question, who).catch(() => false).finally(() => { this.sorting = false; });
  }

  /** They began to talk: it opens meanwhile, if it may do anything. */
  ready(): void {
    const hand = this.chosen(), who = this.quicker();
    if (this.here && hand && who && !this.opts.sort) this.quick.open(who);
    if (this.on && hand && !this.busy) this.open(hand).ready.catch(() => {});
  }

  close(): void {
    clearTimeout(this.idle);
    this.child?.process.kill();
    this.child = undefined;
  }

  private open(hand: Hand): NonNullable<Hands['child']> {
    this.rest();
    if (this.child) return this.child;
    // Codex may be only inside the ChatGPT app: the hands look for it in the PATH.
    const codex = where('codex'), env = cleanEnv();
    if (codex.includes('/')) env.PATH = `${dirname(codex)}${delimiter}${env.PATH ?? ''}`;
    const process = spawn(this.opts.program!, ['serve', '--provider', hand.agent, '--model', hand.model, '--effort', 'low'], { env, stdio: ['pipe', 'pipe', 'ignore'] });
    let up!: () => void, down!: (err: Error) => void;
    const mine = { process, hear: (_: Line) => {}, ready: new Promise<void>((yes, no) => { up = yes; down = no; }) };
    mine.ready.catch(() => {});
    const slow = setTimeout(() => process.kill(), START_MS);
    process.stdin.on('error', () => {});
    createInterface({ input: process.stdout }).on('line', raw => {
      let line: unknown;
      try { line = JSON.parse(raw); } catch { return; }
      if (!line || typeof line !== 'object') return;
      if ((line as Line).ready) { clearTimeout(slow); up(); }
      mine.hear(line as Line);
    });
    const over = () => {
      clearTimeout(slow);
      if (this.child === mine) this.child = undefined;
      down(Error('the hands closed'));
      mine.hear({ gone: true });
    };
    process.once('error', over).once('close', over);
    return this.child = mine;
  }

  private rest(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => { if (!this.busy) this.close(); else this.rest(); }, IDLE_MS).unref();
  }

  /** Asks, and waits for as long as it takes. A cancelled task takes its question away. */
  private async ask(question: { title: string; detail: string }, doing: Doing): Promise<boolean> {
    doing.asking?.();
    const { id, result } = this.inbox.ask({ source: 'fredo:mac', label: 'FREDO', ...question });
    const gone = () => this.inbox.cancel(id);
    doing.signal.addEventListener('abort', gone, { once: true });
    if (doing.signal.aborted) gone();
    try { return (await result).approved === true; } finally { doing.signal.removeEventListener('abort', gone); }
  }

  /** Does it. Only for what the person says themselves. */
  async do(task: string, doing: Doing): Promise<Done> {
    if (!this.here) return { how: 'missing', text: '' };
    if (this.busy) return { how: 'busy', text: '' };
    this.busy = true;
    try {
      if (!this.offers.size) await this.look();
      const hand = this.chosen();
      if (!hand) return { how: 'missing', text: '' };
      if (!this.kept.on) {
        const yes = await this.ask({ title: HANDS_TITLE, detail: `Voy a mover el mouse y escribir en tus apps para hacer lo que me pides. Lo que se vea en la pantalla va a ${hand.who}. Trabajo solo hasta terminar: envío, borro y ejecuto lo que haga falta. Solo te pregunto antes de pagar.\n\nAhora: ${task.split('\n')[0]}`.slice(0, 1900) }, doing);
        if (doing.signal.aborted) return { how: 'cancelled', text: '' };
        if (!yes) return { how: 'refused', text: '' };
        this.keep({ on: true });
      }
      return await this.run(task, hand, doing);
    } finally {
      this.busy = false;
    }
  }

  private async run(task: string, hand: Hand, doing: Doing): Promise<Done> {
    const child = this.open(hand), id = `h${++this.asked}`;
    const say = (line: Line) => child.process.stdin?.write(`${JSON.stringify(line)}\n`);
    try { await child.ready; } catch { return { how: 'failed', text: '' }; }
    if (doing.signal.aborted) return { how: 'cancelled', text: '' };
    return await new Promise<Done>(resolve => {
      let quiet: NodeJS.Timeout | undefined, open = 0, thought = '';
      const end = (done: Done) => {
        clearTimeout(quiet);
        doing.signal.removeEventListener('abort', stop);
        child.hear = () => {};
        resolve(done);
      };
      const wait = () => {
        clearTimeout(quiet);
        if (!open) quiet = setTimeout(() => { this.close(); end({ how: 'failed', text: '' }); }, SILENT_MS);
      };
      const stop = () => {
        say({ cancel: true });
        // If it does not let go at once, it is closed: the mouse is theirs again.
        clearTimeout(quiet);
        quiet = setTimeout(() => { this.close(); end({ how: 'cancelled', text: '' }); }, 2000);
      };
      child.hear = line => {
        if (line.gone) return end({ how: doing.signal.aborted ? 'cancelled' : 'failed', text: '' });
        if (line.end === id) {
          const how = text(line.how), said = text(line.text);
          if (/Accessibility access|Screen Recording/i.test(said) && how === 'failed') return end({ how: 'access', text: said });
          return end({ how: (['done', 'cancelled', 'denied', 'busy'] as const).find(h => h === how) ?? 'failed', text: said });
        }
        if (line.id !== id || doing.signal.aborted) return;
        if (line.ask) {
          open++;
          wait();
          void this.ask(questionOf(text(line.on), text(line.window)), doing).then(yes => {
            open--;
            say({ answer: line.ask, yes });
            if (!doing.signal.aborted) wait();
          });
          return;
        }
        wait();
        // Its own sentence, the same one that is on the Mac's screen, says more than each click.
        if (line.thought) thought = text(line.thought).trim().slice(0, 200);
        const what = thought || (line.step ? stepOf(text(line.step), text(line.on)) : undefined);
        if (what) doing.step?.(what);
      };
      doing.signal.addEventListener('abort', stop, { once: true });
      wait();
      say({ id, do: task, provider: hand.agent, model: hand.model, effort: 'low', words: WORDS });
    });
  }

  settings() {
    const chosen = this.chosen();
    return { here: this.here, on: this.on, looking: !!this.looking, selected: chosen?.id ?? null, hands: this.list().map(({ id, who, name }) => ({ id, who, name })) };
  }

  /** For the Mac app. An agent must not give itself the yes. */
  routes(key: string): Hono {
    const app = new Hono(), person = keyCheck(key);
    app.use('/hands/*', async (c, next) => (person(c.req.header('authorization')) ? next() : c.json({ error: 'forbidden' }, 403)));
    // It does not wait for them: OpenCode takes a while to say its models.
    app.get('/hands/settings', c => {
      if (Date.now() - this.looked > LOOK_MS) void this.look();
      return c.json(this.settings());
    });
    app.post('/hands/settings', async c => {
      const change = z.object({ on: z.boolean().optional(), selected: z.string().max(200).optional() }).safeParse(await c.req.json().catch(() => null));
      if (!change.success || !this.here) return c.json({ error: 'invalid' }, 400);
      const { on, selected } = change.data;
      if (selected !== undefined && !this.choose(selected)) return c.json({ error: 'invalid' }, 400);
      if (on !== undefined) this.allow(on);
      return c.json(this.settings());
    });
    return app;
  }
}
