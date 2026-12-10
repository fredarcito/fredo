// EXPERIMENTAL. The assistant's status on Fredo's head: every agent (source)
// says what it is doing, and the robot gets one combined state. The logic lives
// here, in the hub, so the robot only draws (the board will not repeat it).
//
//   alert > listening > thinking   (persist; thinking and listening turn off
//                                    after DEFAULTS.statusTimeoutMs without news)
//   answering                      (a moment of happy eyes, shown only when
//                                    nothing persists; the robot then rests)

import { DEFAULTS, type StatusState } from '@fredo/protocol';

type Persistent = 'alert' | 'listening' | 'thinking';
const PRIORITY: Persistent[] = ['alert', 'listening', 'thinking'];

interface Entry {
  state: Persistent;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export class StatusBoard {
  private readonly sources = new Map<string, Entry>();
  private shown: StatusState = 'idle';
  private readonly emit: (state: StatusState) => void;
  private readonly timeoutMs: number;

  /**
   * @param emit Called with the combined state whenever it changes (and for each answering moment).
   * @param timeoutMs How long thinking or listening lasts without news.
   */
  constructor(emit: (state: StatusState) => void, timeoutMs: number = DEFAULTS.statusTimeoutMs) {
    this.emit = emit;
    this.timeoutMs = timeoutMs;
  }

  /** The combined state the robot shows now. */
  get state(): StatusState {
    return this.shown;
  }

  /** A source says what it is doing. Returns the combined state. */
  set(source: string, state: StatusState): StatusState {
    this.drop(source);
    if (state === 'thinking' || state === 'listening' || state === 'alert') {
      const timer =
        state === 'alert' ? undefined : setTimeout(() => this.set(source, 'idle'), this.timeoutMs);
      this.sources.set(source, { state, timer });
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

  /** The person tapped the head: every alert is seen. */
  seen(): void {
    for (const [source, e] of this.sources) if (e.state === 'alert') this.drop(source);
    this.update(this.combined());
  }

  close(): void {
    for (const source of [...this.sources.keys()]) this.drop(source);
  }

  private combined(): StatusState {
    const states = new Set([...this.sources.values()].map(e => e.state));
    return PRIORITY.find(s => states.has(s)) ?? 'idle';
  }

  private update(next: StatusState): void {
    if (next === this.shown) return;
    this.shown = next;
    this.emit(next);
  }

  private drop(source: string): void {
    const e = this.sources.get(source);
    if (!e) return;
    clearTimeout(e.timer);
    this.sources.delete(source);
  }
}
