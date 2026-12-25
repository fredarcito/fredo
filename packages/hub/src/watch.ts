// When an agent waits for the person and nobody comes. A command that takes
// long may be stuck behind a dialog the agent cannot see: it gets a card. A
// question, or one of those cards, that nobody touches ends in a call to the
// person's phone, once. It is off until the person turns it on.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Hono } from 'hono';
import { z } from 'zod';
import { call, canCall, type Outcome, sipAddress } from './call.ts';
import type { Inbox } from './inbox.ts';
import { REMINDER } from './notes.ts';
import { keyCheck } from './person.ts';
import type { Voice } from './voice.ts';

const TICK_MS = 5_000;
/** A phone that could not be reached gets this many calls, this far apart. */
const TRIES = 3;
const AGAIN_MS = 60_000;
const Settings = z.object({
  on: z.boolean(),
  to: z.string(),
  /** From the notice on Fredo to the call. */
  minutes: z.number().int().min(1).max(240).default(10),
});
type Settings = z.infer<typeof Settings>;
const Busy = z.object({ source: z.string().min(1).max(64), id: z.string().min(1).max(200).optional(), on: z.boolean() });

export interface WatchOptions {
  /** Where the person's choice is kept (JSON). Default: memory only. */
  file?: string;
  stuckMs?: number;
  /** Instead of the person's minutes. */
  callMs?: number;
  /** Fredo's own, for the call. */
  voice?: Voice;
  /** Reminders that nobody came for and will ring again: they wait too (notes.ts). */
  missed?: () => string[];
  /** For tests. */
  call?: typeof call;
  available?: () => boolean;
}

/** What came of asking for a call now. `unset`: nobody to call; `unable`: this computer cannot. */
export type Ringing = 'calling' | 'busy' | 'unset' | 'unable';

interface Command { source: string; ms: number; card?: string }

export class Watch {
  private readonly inbox: Inbox;
  private readonly opts: WatchOptions;
  private readonly commands = new Map<string, Command>();
  /** A quick command's end can arrive before its start: each comes from its own process. */
  private readonly ended = new Set<string>();
  /** How long each item has waited, whether it had its call, and how many did not reach the phone. */
  private readonly waits = new Map<string, { ms: number; called: boolean; lost: number }>();
  private settings: Settings = { on: false, to: '', minutes: 10 };
  private calling: { hangUp: AbortController; ids: string[] } | undefined;
  private last = Date.now();
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(inbox: Inbox, opts: WatchOptions = {}) {
    this.inbox = inbox;
    this.opts = opts;
    try {
      this.settings = Settings.parse(JSON.parse(readFileSync(opts.file ?? '', 'utf8')));
    } catch {
      // Not set up yet.
    }
    this.timer = setInterval(() => {
      const now = Date.now();
      // Asleep, the computer waited for nobody: that time does not count.
      this.tick(Math.min(now - this.last, 2 * TICK_MS));
      this.last = now;
    }, TICK_MS);
    this.timer.unref();
  }

  /** A command starts or ends; an end with no id is for all of its source. */
  busy({ source, id, on }: z.infer<typeof Busy>): void {
    if (on) {
      if (id && !this.ended.has(id)) this.commands.set(id, { source, ms: 0 });
      return;
    }
    if (id) {
      this.ended.add(id);
      if (this.ended.size > 200) this.ended.delete(this.ended.values().next().value!);
    }
    for (const [key, command] of this.commands) {
      if (id ? key !== id : command.source !== source) continue;
      this.commands.delete(key);
      if (command.card) this.inbox.dismiss(command.card);
    }
  }

  private get callMs(): number {
    return this.opts.callMs ?? this.settings.minutes * 60_000;
  }

  tick(ms: number): void {
    for (const command of this.commands.values()) {
      command.ms += ms;
      if (command.card || command.ms < (this.opts.stuckMs ?? 5 * 60_000)) continue;
      command.card = this.inbox.addCard({
        source: command.source, title: 'Un comando no termina', subtitle: 'Fijate si macOS te está pidiendo un permiso en la computadora.',
      }).id;
    }
    const stuck = new Set([...this.commands.values()].map(c => c.card));
    const waiting = this.inbox.list().filter(i => i.kind === 'ask' || stuck.has(i.id));
    const ids = new Set([...waiting.map(i => i.id), ...(this.opts.missed?.() ?? [])]);
    for (const id of this.waits.keys()) if (!ids.has(id)) this.waits.delete(id);
    for (const id of ids) {
      const wait = this.waits.get(id);
      if (wait) wait.ms += ms;
      else this.waits.set(id, { ms: 0, called: false, lost: 0 });
    }
    if (this.calling) {
      // The person came: stop ringing.
      if (this.calling.ids.length > 0 && !this.calling.ids.some(id => ids.has(id))) this.calling.hangUp.abort();
      return;
    }
    const all = [...this.waits.values()];
    if (!this.settings.on || !all.some(w => !w.called && w.ms >= this.callMs)) return;
    // One call for everything that waits now.
    for (const wait of all) wait.called = true;
    // Only who waits: the call goes through Linphone's servers.
    const source = waiting[0]?.source ?? '';
    const who = /^claude/.test(source) ? 'Claude' : /^codex/.test(source) ? 'Codex' : /^hermes/.test(source) ? 'Hermes' : /^openclaw/.test(source) ? 'OpenClaw' : 'Un agente';
    const text = [...ids][0]!.startsWith(REMINDER) ? 'Tenés un recordatorio.' : `${who} te está esperando en la computadora.`;
    void this.dial(`Hola, soy Fredo. ${text}`, [...ids]);
  }

  /** The person wants their phone to ring, to find it. It only ever calls theirs. `lost`: it did not get there. */
  ring(text: string, lost: () => void): Ringing {
    if (!sipAddress(this.settings.to)) return 'unset';
    if (!(this.opts.available ?? canCall)()) return 'unable';
    if (this.calling) return 'busy';
    void this.dial(text, []).then(outcome => { if (outcome === 'unreached') lost(); });
    return 'calling';
  }

  private async dial(text: string, ids: string[]): Promise<Outcome | undefined> {
    const to = sipAddress(this.settings.to);
    if (!to) return;
    const hangUp = new AbortController();
    this.calling = { hangUp, ids };
    try {
      const outcome = await (this.opts.call ?? call)(to, text, hangUp.signal, this.opts.voice);
      if (hangUp.signal.aborted) return;
      if (outcome === 'unreached') this.again(ids);
      return outcome;
    } catch (err) {
      console.error(`Fredo could not call: ${err instanceof Error ? err.message : String(err)}`);
      return 'unreached';
    } finally {
      this.calling = undefined;
    }
  }

  private again(ids: string[]): void {
    for (const id of ids) {
      const wait = this.waits.get(id);
      if (!wait || ++wait.lost >= TRIES) continue;
      wait.called = false;
      wait.ms = this.callMs - AGAIN_MS;
    }
  }

  /** `/busy` is for the agents' hooks; who gets called, only for the person (person.ts). */
  routes(key?: string): Hono {
    const app = new Hono();
    app.post('/busy', async c => {
      const parsed = Busy.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) return c.json({ error: 'invalid', issues: parsed.error.issues }, 400);
      this.busy(parsed.data);
      return c.json({ ok: true }, 202);
    });
    if (!key) return app;
    const allowed = keyCheck(key);
    app.use('/call/*', async (c, next) => (allowed(c.req.header('authorization')) ? next() : c.json({ error: 'forbidden' }, 403)));
    app.get('/call/settings', c => c.json({ ...this.settings, available: (this.opts.available ?? canCall)() }));
    app.post('/call/settings', async c => {
      const parsed = Settings.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success || (parsed.data.on && !sipAddress(parsed.data.to))) return c.json({ error: 'invalid' }, 400);
      if (this.opts.file) {
        mkdirSync(dirname(this.opts.file), { recursive: true });
        writeFileSync(this.opts.file, `${JSON.stringify(parsed.data)}\n`, { mode: 0o600 });
      }
      this.settings = parsed.data;
      return c.json({ ok: true });
    });
    app.post('/call/now', c => {
      if (!sipAddress(this.settings.to)) return c.json({ error: 'invalid' }, 400);
      if (this.calling) return c.json({ error: 'conflict' }, 409);
      void this.dial('Hola, soy Fredo. Así te voy a llamar cuando un agente te necesite.', []);
      return c.json({ ok: true }, 202);
    });
    return app;
  }

  close(): void {
    clearInterval(this.timer);
    this.calling?.hangUp.abort();
  }
}
