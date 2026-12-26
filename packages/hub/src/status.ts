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
export interface About { who?: string | undefined; where?: string | undefined; doing?: string | undefined }

interface Entry extends About {
  state: Persistent;
  since: number;
  at: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Its last step ended: soon it will be only thinking. */
  pause?: ReturnType<typeof setTimeout> | undefined;
  /** Too long without news: not shown, until it does something else. */
  lapsed?: boolean;
}

const NAMES: Record<string, string> = { 'claude-code': 'Claude Code', codex: 'Codex', hermes: 'Hermes', openclaw: 'OpenClaw' };
/** Steps may come many at a time: the robot gets one a second. */
const EVERY_MS = 1000;
/** With the same step still, it is told again, so that the robot knows there are news. */
const AGAIN_MS = 30_000;
/** Between a step and the next one, what it did stays this long. */
const PAUSE_MS = 4000;

export class StatusBoard {
  private readonly sources = new Map<string, Entry>();
  private shown: StatusState = 'idle';
  private told = { text: '', at: 0 };
  private telling: ReturnType<typeof setTimeout> | undefined;
  private readonly emit: (state: StatusState, task?: Task) => void;
  private readonly timeoutMs: number;

  /**
   * @param emit Called with the combined state whenever it changes (and for each answering moment), and with the task while its steps change.
   * @param timeoutMs How long thinking or listening lasts without news.
   */
  constructor(emit: (state: StatusState, task?: Task) => void, timeoutMs: number = DEFAULTS.statusTimeoutMs) {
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

  /** A source says what it is doing. Returns the combined state. */
  set(source: string, state: StatusState, about: About = {}): StatusState {
    const before = this.sources.get(source);
    this.drop(source);
    if (state === 'thinking' || state === 'listening' || state === 'alert') {
      const now = Date.now();
      // The same work goes on, for an agent that says it again with each answer of its model.
      // Claude Code and Codex say it once, with each prompt: that is another turn, even if
      // the one before was interrupted and never told its end.
      const again = before?.state === 'thinking' && state === 'thinking' && !before.lapsed;
      const same = again && !/^(claude-code|codex):/.test(source) ? before : undefined;
      const entry: Entry = {
        state, since: same?.since ?? now, at: now, timer: undefined,
        who: about.who ?? same?.who ?? NAMES[source.split(':')[0]!], where: about.where ?? same?.where, doing: about.doing,
      };
      this.sources.set(source, entry);
      this.wait(source, entry);
    }
    const next = this.combined();
    // Answering is a moment, not a state: shown only when nothing else is going on.
    if (state === 'answering' && next === 'idle') {
      this.shown = 'idle';
      this.emit('answering');
      return 'answering';
    }
    this.update(next);
    return next;
  }

  /**
   * What a source that thinks does now; without it, that ended. A source that is not
   * thinking is left alone: a late step must not bring back a turn that is over.
   */
  step(source: string, doing?: string): void {
    const e = this.sources.get(source);
    if (e?.state !== 'thinking') return;
    e.at = Date.now();
    e.lapsed = false;
    this.wait(source, e);
    clearTimeout(e.pause);
    e.pause = undefined;
    if (doing) e.doing = doing;
    else if (e.doing) e.pause = setTimeout(() => {
      e.doing = undefined;
      this.tell();
    }, PAUSE_MS);
    this.update(this.combined());
  }

  /** The person tapped the head: every alert is seen. */
  seen(): void {
    for (const [source, e] of this.sources) if (e.state === 'alert') this.drop(source);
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
    this.emit(this.shown, task);
  }

  private words = (task: Task | undefined): string => (task ? JSON.stringify([task.who, task.where, task.doing, task.more]) : '');

  /** The task changed: the robot hears of it, once a second at most. */
  private tell(): void {
    if (this.telling || this.shown !== 'thinking') return;
    const since = Date.now() - this.told.at;
    if (this.words(this.task) === this.told.text && since < AGAIN_MS) return;
    this.telling = setTimeout(() => {
      this.telling = undefined;
      if (this.shown === 'thinking') this.send();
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
