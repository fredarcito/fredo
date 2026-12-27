// EXPERIMENTAL. The assistant's status on Fredo's head: every agent (source)
// says what it is doing, and the robot gets one combined state. The logic lives
// here, in the hub, so the robot only draws (the board will not repeat it).
//
//   alert > listening > thinking   (persist; thinking and listening turn off
//                                    after DEFAULTS.statusTimeoutMs without news)
//   answering                      (a moment of happy eyes, shown only when
//                                    nothing persists; the robot then rests)
//
// While they think, the robot also tells about the one with the latest news: who it is,
// what it does and since when, so that a long wait does not look like a hang.

import { DEFAULTS, type StatusState } from '@fredo/protocol';

type Persistent = 'alert' | 'listening' | 'thinking';
const PRIORITY: Persistent[] = ['alert', 'listening', 'thinking'];

/** Whoever thinks, for the robot. `ms` since it began, `quiet` since its last news, `more` others besides it. */
export interface Task { who: string; where?: string; doing?: string; ms: number; quiet: number; more?: number }
export interface About { who?: string | undefined; where?: string | undefined; doing?: string | undefined; asked?: string | undefined; own?: true | undefined; title?: string | undefined; model?: string | undefined }
/** Each one that works. `asked`: the person's words, if they asked it of Fredo (`own`). `last`: what it did before this. */
export interface Work { source: string; title?: string; model?: string; who: string; where?: string; doing?: string; asked?: string; last?: string; own?: true; done?: true; said?: string; ms: number; quiet: number }

interface Entry extends About {
  state: Persistent;
  since: number;
  at: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Its last step ended: soon it will be only thinking. */
  pause?: ReturnType<typeof setTimeout> | undefined;
  /** It was at work when it asked them something. */
  worked?: boolean;
  /** They took it away: not on the robot until its next turn. */
  away?: boolean;
  /** Too long without news: he rests, until it does something else. */
  lapsed?: boolean;
  /** What it did before, the latest last. */
  did: string[];
  last?: string;
}

const NAMES: Record<string, string> = { 'claude-code': 'Claude Code', codex: 'Codex', hermes: 'Hermes', openclaw: 'OpenClaw' };
/** Steps may come many at a time: the robot gets one a second. */
const EVERY_MS = 1000;
/** With the same step still, it is told again, so that the robot knows there are news. */
const AGAIN_MS = 30_000;
/** Between a step and the next one, what it did stays this long. */
const PAUSE_MS = 4000;
/** One that took less is over without a trace: they were there to see it. */
const KEPT_MS = 30_000;
/** What nobody takes away does not stay for ever, nor more of them than this. */
const OLD_MS = 24 * 60 * 60_000, MOST = 8;
/** Without news for longer, it was interrupted and never told. */
const WORKS_MS = 60 * 60_000;

export class StatusBoard {
  private readonly sources = new Map<string, Entry>();
  /** Over, and they have not said that they saw it. */
  private readonly over = new Map<string, { work: Work; since: number; at: number }>();
  private shown: StatusState = 'idle';
  private told = { text: '[null,[]]', at: 0 };
  private telling: ReturnType<typeof setTimeout> | undefined;
  private readonly emit: (state: StatusState, task?: Task, works?: Work[]) => void;
  private readonly timeoutMs: number;

  /**
   * @param emit Called with the combined state whenever it changes (and for each answering moment), and with the task while its steps change.
   * @param timeoutMs How long thinking or listening lasts without news.
   */
  constructor(emit: (state: StatusState, task?: Task, works?: Work[]) => void, timeoutMs: number = DEFAULTS.statusTimeoutMs) {
    this.emit = emit;
    this.timeoutMs = timeoutMs;
  }

  /** The combined state the robot shows now. */
  get state(): StatusState {
    return this.shown;
  }

  /** What to tell about, while they think. */
  get task(): Task | undefined {
    if (this.shown !== 'thinking') return undefined;
    const all = [...this.sources.values()].filter(e => e.state === 'thinking' && !e.lapsed && e.who).sort((a, b) => b.at - a.at);
    const [e] = all;
    if (!e) return undefined;
    const now = Date.now();
    return {
      who: e.who!, ...(e.where && { where: e.where }), ...(e.doing && { doing: e.doing }),
      ms: Math.max(0, now - e.since), quiet: Math.max(0, now - e.at), ...(all.length > 1 && { more: all.length - 1 }),
    };
  }

  /** Who works now, the oldest first, so that each keeps its place on the robot. One quiet for long may be at a long step. */
  working(): Work[] {
    const now = Date.now();
    return [...this.sources].filter(([, e]) => e.state === 'thinking' && e.who && now - e.at < WORKS_MS).sort(([, a], [, b]) => a.since - b.since)
      .map(([source, e]) => this.workOf(source, e));
  }

  private workOf(source: string, e: Entry): Work {
    const now = Date.now();
    return { source, ...(e.title && { title: e.title }), who: e.who!, ...(e.model && { model: e.model }), ...(e.where && { where: e.where }), ...(e.doing && { doing: e.doing }), ...(e.asked && { asked: e.asked }), ...(e.own && { own: e.own }), ...(e.did.length > 0 && { last: e.did.slice(-2).join(' · ') }), ms: now - e.since, quiet: now - e.at };
  }

  /** The ones for the robot, the oldest first. None leaves by itself: they may have been away. With too many, the first to go are the ones that ended before. */
  get shows(): Work[] {
    const now = Date.now();
    const going = [...this.sources].filter(([, e]) => (e.state === 'thinking' || e.worked) && e.who && !e.away && now - e.at < OLD_MS)
      .map(([source, e]) => ({ since: e.since, work: this.workOf(source, e) }));
    const over = [...this.over.values()].filter(({ at }) => now - at < OLD_MS).sort((a, b) => b.at - a.at).slice(0, Math.max(0, MOST - going.length))
      .map(({ work, since, at }) => ({ since, work: { ...work, ms: now - since, quiet: now - at } }));
    return [...going, ...over].sort((a, b) => a.since - b.since).map(({ work }) => work);
  }

  /** What it is about, in a few words. */
  title(source: string, title: string): void {
    const e = this.sources.get(source);
    if (!e || e.title === title) return;
    e.title = title;
    this.tell();
  }

  /** They took it away from the robot. It does not stop anything. */
  finish(source: string): void {
    const e = this.sources.get(source);
    if (e) e.away = true;
    if (this.over.delete(source) || e) this.send();
  }

  /** A source says what it is doing; at the end, `said` is its answer. Returns the combined state. */
  set(source: string, state: StatusState, about: About & { said?: string } = {}): StatusState {
    const before = this.sources.get(source);
    this.drop(source);
    const worked = before?.state === 'thinking' || !!before?.worked, at = Date.now();
    if (state === 'thinking' || state === 'alert') this.over.delete(source);
    else if (worked && before!.who && !before!.away && at - before!.since >= KEPT_MS) {
      const { doing: _, ...work } = this.workOf(source, before!);
      const last = [...before!.did, before!.last].filter(Boolean).slice(-2).join(' · ');
      this.over.set(source, { since: before!.since, at, work: { ...work, done: true, ...(last && { last }), ...(about.said && { said: about.said }) } });
    }
    if (state === 'thinking' || state === 'listening' || state === 'alert') {
      const now = Date.now();
      // The same work goes on, for an agent that says it again with each answer of its model.
      // Claude Code and Codex say it once, with each prompt: that is another turn, even if
      // the one before was interrupted and never told its end.
      const again = before?.state === 'thinking' && state === 'thinking' && !before.lapsed;
      const same = again && !/^(claude-code|codex):/.test(source) ? before : worked && state === 'alert' ? before : undefined;
      const entry: Entry = {
        state, since: same?.since ?? now, at: now, timer: undefined,
        who: about.who ?? same?.who ?? NAMES[source.split(':')[0]!], where: about.where ?? same?.where, doing: about.doing,
        asked: about.asked ?? same?.asked, own: about.own ?? same?.own, title: about.title ?? before?.title, model: about.model ?? same?.model, did: same?.did ?? [],
        ...(same?.last && { last: same.last }), ...(same?.away && { away: true }), ...(state === 'alert' && worked && { worked, doing: 'Te espera' }),
      };
      this.sources.set(source, entry);
      this.wait(source, entry);
    }
    const next = this.combined();
    // Answering is a moment, not a state: shown only when nothing else is going on.
    if (state === 'answering' && next === 'idle') {
      this.shown = 'idle';
      this.emit('answering', undefined, this.shows);
      return 'answering';
    }
    this.update(next);
    return next;
  }

  /**
   * What a source that thinks does now; without it, that ended. A source that is not
   * thinking is left alone: a late step must not bring back a turn that is over.
   */
  step(source: string, doing?: string, where?: string): void {
    const e = this.sources.get(source);
    if (!e || (e.state !== 'thinking' && !e.worked)) return;
    if (e.worked) [e.state, e.worked, e.doing] = ['thinking', false, undefined]; // they answered it
    e.at = Date.now();
    e.lapsed = false;
    this.wait(source, e);
    clearTimeout(e.pause);
    e.pause = undefined;
    if (where) e.where = where;
    if (doing) {
      if (e.last && e.last !== doing && e.did.at(-1) !== e.last) e.did = [...e.did.slice(-3), e.last];
      e.last = e.doing = doing;
    }
    else if (e.doing) e.pause = setTimeout(() => {
      e.doing = undefined;
      this.tell();
    }, PAUSE_MS);
    this.update(this.combined());
  }

  /** The person tapped the head: every alert is seen. */
  seen(): void {
    for (const [source, e] of this.sources) if (e.state === 'alert') {
      if (!e.worked) this.drop(source);
      else [e.state, e.worked, e.doing] = ['thinking', false, undefined];
    }
    this.update(this.combined());
  }

  close(): void {
    clearTimeout(this.telling);
    for (const source of [...this.sources.keys()]) this.drop(source);
  }

  /** Without news for too long, it is over, or at least not shown. */
  private wait(source: string, e: Entry): void {
    clearTimeout(e.timer);
    if (e.state === 'alert') return;
    e.timer = setTimeout(() => {
      if (e.state === 'thinking') e.lapsed = true;
      else this.drop(source);
      this.update(this.combined());
    }, this.timeoutMs);
  }

  private combined(): StatusState {
    const states = new Set([...this.sources.values()].filter(e => !e.lapsed).map(e => e.state));
    return PRIORITY.find(s => states.has(s)) ?? 'idle';
  }

  private update(next: StatusState): void {
    if (next === this.shown) return this.tell();
    this.shown = next;
    this.send();
  }

  private send(): void {
    clearTimeout(this.telling);
    this.telling = undefined;
    const task = this.task;
    this.told = { text: this.words(task), at: Date.now() };
    this.emit(this.shown, task, this.shows);
  }

  private words = (task: Task | undefined): string => JSON.stringify([task && [task.who, task.where, task.doing, task.more], this.shows.map(({ ms: _, quiet: __, ...rest }) => rest)]);

  /** The task changed: the robot hears of it, once a second at most. */
  private tell(): void {
    if (this.telling) return;
    const since = Date.now() - this.told.at;
    if (this.words(this.task) === this.told.text && (this.shown !== 'thinking' || since < AGAIN_MS)) return;
    this.telling = setTimeout(() => {
      this.telling = undefined;
      this.send();
    }, Math.max(0, EVERY_MS - since));
  }

  private drop(source: string): void {
    const e = this.sources.get(source);
    if (!e) return;
    clearTimeout(e.timer);
    clearTimeout(e.pause);
    this.sources.delete(source);
  }
}
