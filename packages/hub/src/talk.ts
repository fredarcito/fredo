// EXPERIMENTAL. Talking to Fredo. A robot sends what the person says while they hold its
// button; a program on this computer turns it into text, and the person's agent answers on
// that robot. The sound only passes through: it is never written down.

import { spawn, type ChildProcess } from 'node:child_process';
import { TALK_PACKET_MS, type Effort, type StatusState } from '@fredo/protocol';
import { language, sayable } from './answers.ts';
import { notice, type Card } from './assistant.ts';
import { sentences, type Speech, type Tone } from './voice.ts';
import type { Along } from './warm.ts';

/** The Mac app carries it (packages/desktop/listen). */
export const program = () => process.env.FREDO_LISTEN ?? 'fredo-listen';
/** From the moment they stop talking. It listens along, so this is a program that hangs. */
const TEXT_MS = 20_000;
/** Longer than a robot lets anyone talk. */
const MAX_PACKETS = 90_000 / TALK_PACKET_MS;
/** The most that Opus puts in one. */
const MAX_PACKET_BYTES = 1275 * TALK_PACKET_MS / 20;

export interface Listener {
  hear(packet: Uint8Array): void;
  /** What they said. Empty if there were no words. */
  text(): Promise<string>;
  cancel(): void;
}

/** Why this computer cannot listen: `fredo-listen`'s exit codes, and not having it. */
export class Deaf extends Error {
  readonly why: 'missing' | 'old' | 'learning';
  constructor(why: Deaf['why']) {
    super(why);
    this.why = why;
  }
}
export const CODES: Record<number, Deaf['why']> = { 3: 'old', 4: 'learning' };

let learning: ChildProcess | undefined;
/** The language comes from Apple, once. */
export function learn(): void {
  if (learning) return;
  learning = spawn(program(), ['install'], { stdio: ['ignore', 'ignore', 'inherit'] });
  const over = () => { learning = undefined; };
  learning.on('error', over).on('exit', over);
}

export function listen(): Listener {
  const child = spawn(program(), { stdio: ['pipe', 'pipe', 'inherit'] });
  let said = '';
  child.stdout.setEncoding('utf8').on('data', (text: string) => { said += text; });
  child.stdin.on('error', () => {}); // it may leave before they finish
  const text = new Promise<string>((resolve, reject) => {
    child.on('error', (err: NodeJS.ErrnoException) => reject(err.code === 'ENOENT' ? new Deaf('missing') : err));
    child.on('close', code => {
      const why = CODES[code ?? 0];
      if (why === 'learning') learn();
      if (why) reject(new Deaf(why));
      else if (code === 0) resolve(said.trim());
      else reject(new Error(`fredo-listen ended with ${code ?? 'a signal'}`));
    });
  });
  text.catch(() => {}); // they may never ask for it
  return {
    hear: packet => {
      const size = Buffer.alloc(2);
      size.writeUInt16LE(packet.byteLength);
      child.stdin.write(Buffer.concat([size, packet]));
    },
    text: () => {
      child.stdin.end();
      const slow = setTimeout(() => child.kill(), TEXT_MS);
      return text.finally(() => clearTimeout(slow));
    },
    cancel: () => void child.kill(),
  };
}

const NOTHING = notice('No te escuché', 'Mantén apretado el botón mientras me hablas.');
const REASONS: Record<Deaf['why'], Card> = {
  missing: notice('Todavía no te escucho', 'Para hablarme hace falta la app de Fredo para Mac.'),
  old: notice('Todavía no te escucho', 'Para entenderte, la Mac necesita macOS 26 o más nuevo.'),
  learning: notice('Estoy aprendiendo tu idioma', 'Lo bajo de Apple una sola vez. Prueba en un minuto.'),
};

/** What he heard stays at least this long before what the agent is doing takes its place. */
const HEARD_MS = 2500;
/** An answer that takes longer than this gets a few words meanwhile, once. */
export const PATIENCE_MS = 20_000;
/** And no more of those words for this long: heard all the time, they tire. The screen shows how it goes. */
export const QUIET_MS = 10 * 60_000;
/** Each time the next one. */
export const MEANWHILE: Record<string, string[]> = {
  es: ['Dame un momento, estoy en eso.', 'Esto me va a tomar un poquito.', 'Sigo aquí, trabajando en lo tuyo.', 'Lo estoy revisando con calma.', 'Voy bien, te aviso cuando termine.'],
  en: ['Give me a moment, I’m on it.', 'This will take me a little while.', 'Still here, working on it.', 'I’m looking into it.', 'It’s going well, I’ll tell you when it’s done.'],
  pt: ['Um momento, estou vendo isso.', 'Isto vai levar um pouquinho.', 'Continuo aqui, trabalhando nisso.', 'Estou olhando com calma.', 'Está indo bem, aviso quando terminar.'],
};
/** The spaces of an answer as the screen has them. */
export const plain = (text: string) => text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n');
/** What a robot shows while the answer is on its way. */
export interface Working { heard?: string; doing?: string; where?: string; ms?: number }

export interface TalkOptions {
  /** The agent's answer. */
  answer: (said: string, along: Along) => Promise<Card>;
  /** On the robot they talked to. */
  show: (card: Card) => void;
  /** They are at something else, talking or listening to another answer: it waits for them. */
  later?: (card: Card, asked: string) => void;
  /** What they asked, as a task among the others: its beginning, its news, its end (null). */
  task?: (id: string, now: { who?: string; model?: string; asked?: string; doing?: string; where?: string } | null, said?: string) => void;
  /** Begins the name of each task. */
  name?: string;
  status: (state: StatusState) => void;
  /** On the robot they talked to. Null: over. */
  working?: (now: Working | null) => void;
  /** Reads an answer aloud on that robot, until it ends or is silenced. */
  say?: (speech: Speech, signal: AbortSignal, tone?: Tone) => Promise<void>;
  /** They started to talk: an answer will be read aloud soon. */
  warm?: () => void;
  listen?: () => Listener;
}

/** The words of an answer, without its title. */
export const textOf = (card: Card): string =>
  card.say?.text ?? Object.values(card.view.elements).map(({ props }) => (props as { text?: string }).text).filter(Boolean).slice(1).join('\n');

/** An answer read aloud while it is still being written, one sentence after another. */
class Reading implements AsyncIterable<string> {
  readonly lang: string;
  private readonly pieces: string[] = [];
  private over = false;
  private wake = () => {};

  constructor(lang: string) {
    this.lang = lang;
  }
  /** All of them so far. False: it is not how it began. */
  add(pieces: string[]): boolean {
    if (pieces.length < this.pieces.length || this.pieces.some((piece, i) => piece !== pieces[i])) return false;
    this.pieces.push(...pieces.slice(this.pieces.length));
    this.wake();
    return true;
  }
  end(): void {
    this.over = true;
    this.wake();
  }
  async *[Symbol.asyncIterator](): AsyncGenerator<string> {
    for (let i = 0; ;) {
      if (i < this.pieces.length) yield this.pieces[i++]!;
      else if (this.over) return;
      else await new Promise<void>(resolve => { this.wake = resolve; });
    }
  }
}

/** What the person says to one robot. */
export class Talk {
  private listener: Listener | undefined;
  private packets = 0;
  /** One for each answer on its way. */
  private readonly answering = new Map<AbortController, Working>();
  private readonly since = new WeakMap<AbortController, number>();
  private saying: AbortController | undefined;
  private count = 0;
  private readonly ids = new Map<string, AbortController>();
  private readonly opts: TalkOptions;

  constructor(opts: TalkOptions) {
    this.opts = opts;
  }

  /** A piece, as they say it. The first one starts it. */
  hear(packet: Uint8Array): void {
    if (!packet.byteLength || packet.byteLength > MAX_PACKET_BYTES) return;
    if (!this.listener) {
      this.hush();
      this.listener = (this.opts.listen ?? listen)();
      this.opts.warm?.();
      this.packets = 0;
      this.tell();
    }
    if (++this.packets <= MAX_PACKETS) this.listener.hear(packet);
  }

  /** When he last asked for a moment, and how many times. */
  private asked = { at: -Infinity, times: 0 };
  /** They let the button go: the answer. */
  async end(about?: string, to?: string, effort?: Effort): Promise<void> {
    const listener = this.listener;
    this.listener = undefined;
    if (!listener) return this.opts.show(NOTHING);
    const asking = new AbortController();
    const id = `${this.opts.name ?? 'talk'}:${++this.count}`;
    this.ids.set(id, asking);
    this.answering.set(asking, {});
    this.since.set(asking, Date.now());
    this.tell();
    this.now(asking, {});
    let lang = 'es', asked = '', meanwhile: Promise<void> | undefined;
    const patience = setTimeout(() => {
      if (this.listener || this.saying || Date.now() - this.asked.at < QUIET_MS) return;
      const ways = MEANWHILE[lang] ?? MEANWHILE.es!;
      this.asked.at = Date.now();
      meanwhile = this.say({ text: ways[this.asked.times++ % ways.length]!, lang });
    }, PATIENCE_MS);
    let early: { reading: Reading; saying: AbortController; over: Promise<void> } | undefined;
    const words = (partial: string) => {
      if (!this.opts.say || asking.signal.aborted || early?.saying.signal.aborted) return;
      const now = sayable(partial);
      // The last one may go on.
      const pieces = now ? sentences({ ...now, text: plain(now.text) }).slice(0, -1) : [];
      if (!now || !pieces.length) return;
      if (!early) {
        // They talk, he reads another answer, or this is not the last thing they asked.
        if (this.listener || (this.saying && !meanwhile) || [...this.answering.keys()].at(-1) !== asking) return;
        clearTimeout(patience);
        this.hush();
        meanwhile = undefined;
        const reading = new Reading(now.lang), over = this.say({ text: '', lang: now.lang, pieces: reading }), saying = this.saying!;
        saying.signal.addEventListener('abort', () => reading.end(), { once: true });
        early = { reading, saying, over };
      }
      early.reading.add(pieces);
    };
    const stopped = new Promise<null>(resolve => asking.signal.addEventListener('abort', () => resolve(null), { once: true }));
    const card = await Promise.race([this.reply(listener, asking, said => { asked = said; lang = language(said); }, words, id, about, to, effort), stopped]);
    clearTimeout(patience);
    this.answering.delete(asking);
    this.ids.delete(id);
    if (!about) this.opts.task?.(id, null, card ? textOf(card) : undefined);
    // An earlier one may still be under way: back to it.
    if (this.answering.size) this.again();
    else this.opts.working?.(null);
    this.tell();
    if (meanwhile) this.hush();
    if (!card) return early?.saying.abort();
    if (this.opts.later && asked && (this.listener || (this.saying && this.saying !== early?.saying))) return this.opts.later(card, asked);
    this.opts.show(card);
    await meanwhile;
    if (early) {
      const { reading, saying, over } = early;
      // They silenced him, or talk again.
      if (saying.signal.aborted) return;
      if (card.say?.lang === reading.lang && reading.add(sentences(card.say))) {
        reading.end();
        return over;
      }
      saying.abort(); // it ended up being something else
      await over;
    }
    // They may be talking again by now.
    if (card.say && !this.listener) await this.say(card.say);
  }

  /** They do not want the answer any more: of that task, or none. */
  stop(id?: string): void {
    if (id) return this.ids.get(id)?.abort();
    for (const asking of this.answering.keys()) asking.abort();
  }

  /** Whether something they asked has no answer yet. */
  get busy(): boolean {
    return this.answering.size > 0;
  }

  /** The robot was away and is back: what it missed of the answer on its way. */
  again(): void {
    const last = [...this.answering].at(-1);
    if (last) this.opts.working?.({ ...last[1], ms: Date.now() - (this.since.get(last[0]) ?? Date.now()) });
  }

  /** The robot shows the last thing they asked. */
  private now(asking: AbortController, working: Working): void {
    if (!this.answering.has(asking)) return;
    this.answering.set(asking, working);
    if ([...this.answering.keys()].at(-1) === asking) this.opts.working?.(working);
  }

  /** Something to compare how he sounds, unless he is busy with what they asked. */
  sample(speech: Speech, tone: Tone): boolean {
    if (!this.opts.say || this.busy || this.listener) return false;
    this.hush();
    void this.say(speech, tone);
    return true;
  }

  private async say(speech: Speech, tone?: Tone): Promise<void> {
    if (!this.opts.say) return;
    const saying = this.saying = new AbortController();
    await this.opts.say(speech, saying.signal, tone).catch(err => console.error('voice:', (err as Error).message));
    if (this.saying === saying) this.saying = undefined;
  }

  /** They silenced him, talk again, or the robot left. */
  hush(): void {
    this.saying?.abort();
    this.saying = undefined;
  }

  /** Only a tap, or the robot left. */
  cancel(): void {
    if (!this.listener) return;
    this.listener.cancel();
    this.listener = undefined;
    this.tell();
  }

  private async reply(listener: Listener, asking: AbortController, heard: (said: string) => void, words: (partial: string) => void, id: string, about?: string, to?: string, effort?: Effort): Promise<Card> {
    const seconds = this.packets * TALK_PACKET_MS / 1000;
    const began = Date.now(), signal = asking.signal;
    try {
      const said = await listener.text();
      // Never what they said: this goes to a file.
      console.log(`talk: ${seconds.toFixed(1)} s, ${said ? said.split(/\s+/).length : 0} words, ready in ${Date.now() - began} ms`);
      if (!said) return NOTHING;
      signal.throwIfAborted();
      heard(said);
      this.now(asking, { heard: said });
      const shown = Date.now();
      let doing = '', where: string | undefined, next: NodeJS.Timeout | undefined;
      const step = (now: string, project?: string) => {
        doing = now;
        where = project ?? where;
        if (!about) this.opts.task?.(id, { doing: now, ...(project && { where: project }) });
        next ??= setTimeout(() => {
          next = undefined;
          if (!signal.aborted) this.now(asking, { heard: said, doing, ...(where && { where }) });
        }, Math.max(0, shown + HEARD_MS - Date.now()));
      };
      try {
        return await this.opts.answer(said, { step, words, signal, id, ...(about && { about }), ...(to && { to }), ...(effort && { effort }), who: (who, model) => { if (!about) this.opts.task?.(id, { who, ...(model && { model }), asked: said }); } });
      } finally {
        clearTimeout(next);
      }
    } catch (err) {
      if (!signal.aborted) console.error('talk:', (err as Error).message);
      return err instanceof Deaf ? REASONS[err.why] : notice('No pude escucharte', 'Prueba de nuevo.');
    }
  }

  private tell(): void {
    this.opts.status(this.listener ? 'listening' : this.answering.size ? 'thinking' : 'idle');
  }
}
