// Face: the behavior layer. Holds the state, runs the timing from the prototype
// (squash → emotion beat → component, reactions, idle mischief) and renders
// through computeFace + DomRenderer.

import { computeFace, isComponent, isEmotion } from './compute.ts';
import { DomRenderer } from './dom.ts';
import { resolveLocale } from './i18n.ts';
import { defaultSpec } from './spec.ts';
import type {
  AnyComponentProps, ComponentKind, ComponentProps, Emotion, FaceSpec, FaceState, FaceStyle, FaceVisual,
  Locale, Mode, Pair,
} from './types.ts';

const gestures = ['love', 'dizzy', 'shy', 'yawn', 'kiss', 'sneeze', 'boo', 'suspicious', 'peek'] as const;
type Gesture = typeof gestures[number];
const isGesture = (name: Emotion | Gesture): name is Gesture => gestures.some(g => g === name);

export interface FaceOptions {
  spec?: FaceSpec;
  style?: Partial<FaceStyle>;
  /** 'en' | 'es' or any BCP 47 tag ('es-AR' → 'es'). Defaults to 'en'. */
  locale?: Locale | string;
  /** Draw the bezel (accent ring) like the prototype. Default false. */
  bezel?: boolean;
  /** Build app overlays on first use for expression-only previews. */
  deferComponents?: boolean;
  /** Rendered size in px. Omit to fit the container. */
  size?: number;
  /** Follow the mouse with the eyes. Default true. */
  trackPointer?: boolean;
  /** Idle mischief (playful wink every 15 s while resting). Default true. */
  idle?: boolean;
  /** Called when a button of the `ask` component is pressed. */
  onAnswer?: (approved: boolean) => void;
  /** Called when the full-text panel opens or closes (e.g. to pause a timer while reading). */
  onExpand?: (open: boolean) => void;
  /** Called whenever the displayed mode changes (including beats and reactions). */
  onModeChange?: (mode: Mode) => void;
}

export class Face {
  readonly spec: FaceSpec;
  private readonly renderer: DomRenderer;
  private readonly opts: FaceOptions;
  private state: FaceState;
  private props: AnyComponentProps = {};
  private beatTimer: ReturnType<typeof setTimeout> | undefined;
  private squashTimer: ReturnType<typeof setTimeout> | undefined;
  private idleTimer: ReturnType<typeof setInterval> | undefined;
  private lookTimers: ReturnType<typeof setTimeout>[] = [];
  private sleep: 'yawn' | 'doze' | 'asleep' | undefined;
  private fullRender = false;
  private frame: number | null = null;
  private tracking: boolean;
  private connected = true;

  constructor(container: HTMLElement, opts: FaceOptions = {}) {
    this.opts = opts;
    this.spec = opts.spec ?? defaultSpec;
    const locale = resolveLocale(opts.locale);
    this.tracking = opts.trackPointer !== false;
    this.state = {
      mode: 'neutral',
      squash: false,
      gaze: null,
      style: { ...this.spec.defaults, ...opts.style },
      locale,
    };
    this.renderer = new DomRenderer(container, this.spec, {
      locale,
      deferComponents: opts.deferComponents ?? false,
      ...(opts.bezel !== undefined && { bezel: opts.bezel }),
      ...(opts.size !== undefined && { size: opts.size }),
      onPointer: (g: Pair | null) => {
        if (this.tracking) this.gaze(g);
      },
      onAnswer: approved => this.answer(approved),
      onExpand: open => this.expand(open),
    });
    this.renderer.root.addEventListener('pointerdown', () => {
      if (!this.sleep) return;
      this.clearTimers();
      this.set({ mode: 'neutral', squash: false });
    });
    this.renderNow();
    this.setIdle(opts.idle !== false);
  }

  /** False while the robot has no link to the hub (see setConnected). */
  get isConnected(): boolean {
    return this.connected;
  }

  /** The current component's texts are open in full. */
  get expanded(): boolean {
    return this.state.expanded === true;
  }

  get mode(): Mode {
    return this.state.mode;
  }

  get style(): FaceStyle {
    return { ...this.state.style };
  }

  get locale(): Locale {
    return this.state.locale;
  }

  /** The visual state for the current state (data only; rendered on the next frame). */
  get visual(): FaceVisual {
    return computeFace(this.spec, this.state, this.props);
  }

  /**
   * Show an emotion or a component. Squashes first; components are preceded by
   * their emotion beat (e.g. card → happy for 700 ms, then the card).
   */
  show<K extends ComponentKind>(mode: K, props?: ComponentProps[K]): void;
  show(mode: Emotion): void;
  show(mode: Mode, props?: ComponentProps[ComponentKind]): void;
  show(mode: Mode, props?: ComponentProps[ComponentKind]): void {
    if (!isEmotion(this.spec, mode)) {
      if (!Object.hasOwn(this.spec.components, mode)) throw new Error(`Unknown face mode: ${String(mode)}`);
      if (props) this.props = { ...this.props, [mode]: props };
    }
    this.clearTimers();
    const beat = isEmotion(this.spec, mode) ? undefined : this.spec.components[mode as ComponentKind].beat;
    this.set({ squash: true, expanded: false });
    this.squashTimer = setTimeout(() => {
      if (mode === 'sleepy' && this.connected) {
        this.fallAsleep();
      } else if (beat && this.state.mode !== beat) {
        this.set({ mode: beat, squash: false });
        this.beatTimer = setTimeout(() => this.set({ mode }), this.spec.motion.beat.holdMs);
      } else {
        this.set({ mode, squash: false });
      }
    }, this.spec.motion.squash.ms);
  }

  // Only a sustained sleepy command or idle nap owns this sequence.
  // Short reactions, component beats and link loss keep their own timing.
  private fallAsleep(): void {
    const data = this.renderer.root.dataset;
    this.sleep = data.sleep = 'yawn';
    data.gesture = 'yawn';
    this.set({ mode: 'sleepy', squash: false, gaze: null });
    this.beatTimer = setTimeout(() => {
      delete data.gesture;
      this.sleep = data.sleep = 'doze';
      this.schedule();
      this.beatTimer = setTimeout(() => {
        this.sleep = data.sleep = 'asleep';
        this.schedule();
      }, 6000);
    }, 3700);
  }

  get sleeping(): boolean {
    return this.sleep !== undefined;
  }

  /** Update a component's content without replaying the beat (e.g. a running timer). */
  update<K extends ComponentKind>(kind: K, props: Partial<ComponentProps[K]>): void {
    this.props = { ...this.props, [kind]: { ...this.props[kind], ...props } };
    this.schedule();
  }

  /** Briefly switch to an emotion, then go back. */
  react(mode: Emotion, back: Mode = 'neutral', ms: number = this.spec.motion.react.holdMs): void {
    this.clearTimers();
    this.set({ squash: true, expanded: false });
    this.squashTimer = setTimeout(() => {
      this.set({ mode, squash: false });
      this.beatTimer = setTimeout(() => this.set({ mode: back }), ms);
    }, this.spec.motion.squash.ms);
  }

  /** A temporary expression on the resting face. Incoming commands take priority. */
  gesture(name: Gesture): void {
    if (!this.connected) return;
    this.clearTimers();
    this.set({ squash: true, expanded: false });
    this.squashTimer = setTimeout(() => {
      this.renderer.root.dataset.gesture = name;
      this.set({ mode: 'neutral', squash: false });
      this.beatTimer = setTimeout(() => {
        delete this.renderer.root.dataset.gesture;
        this.schedule();
      }, name === 'yawn' ? 3700 : name === 'kiss' ? 3200 : 2400);
    }, this.spec.motion.squash.ms);
  }

  setStyle(partial: Partial<FaceStyle>): void {
    this.set({ style: { ...this.state.style, ...partial } });
  }

  setLocale(locale: Locale | string): void {
    const l = resolveLocale(locale);
    this.renderer.setLocale(l);
    this.set({ locale: l });
  }

  /**
   * Call for attention (motion.attention, PROVISIONAL): little hops, a look at
   * the badge with the head tilted toward it, quick blinks back. The emotion
   * stays; the gaze returns to what it was. Nothing while offline, and nothing
   * with reduced motion.
   */
  attention(): void {
    if (this.sleep) this.show('neutral');
    if (!this.connected) return;
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const a = this.spec.motion.attention;
    this.renderer.attention(a, this.spec.motion.squash.scale);
    for (const t of this.lookTimers) clearTimeout(t);
    const before = this.state.gaze;
    const lookAt = a.hops * a.hopMs;
    this.lookTimers = [
      setTimeout(() => this.set({ gaze: a.look }), lookAt),
      // Back to where it looked, unless something else moved the eyes meanwhile.
      setTimeout(() => { if (this.state.gaze === a.look) this.set({ gaze: before }); }, lookAt + a.lookMs),
    ];
  }

  /** Point the eyes at (x, y) in -1..1 (screen-relative); null to stop following. */
  gaze(x: number | Pair | null, y?: number): void {
    if (this.sleep) return;
    if (x === null) return this.set({ gaze: null });
    const clamp = (v: number) => Math.max(-1, Math.min(1, v));
    const [gx, gy] = Array.isArray(x) ? x : [x, y ?? 0];
    const gaze: Pair = [clamp(gx), clamp(gy)];
    if (!this.state.gaze) return this.set({ gaze });
    this.state.gaze = gaze;
    this.schedule(false);
  }

  /**
   * Link to the hub lost or recovered (spec.connection). Offline: the offline
   * emotion, dimmed, without gaze or idle mischief. Back online: full opacity
   * and a short reaction (surprised → neutral).
   */
  setConnected(connected: boolean): void {
    if (connected === this.connected) return;
    this.connected = connected;
    const { offline, online } = this.spec.connection;
    if (!connected) {
      this.renderer.setOpacity(offline.opacity);
      this.tracking = offline.gaze && this.opts.trackPointer !== false;
      if (!this.tracking) this.set({ gaze: null });
      this.setIdle(offline.idle && this.opts.idle !== false);
      this.show(offline.emotion);
      return;
    }
    this.renderer.setOpacity(1);
    this.tracking = this.opts.trackPointer !== false;
    this.setIdle(this.opts.idle !== false);
    this.react(online.react, online.back);
  }

  /**
   * Open (or close) the full texts of the current component, as tapping
   * "See more" does. In ask the buttons are covered and answer() is ignored.
   */
  expand(open = true): void {
    const mode = this.state.mode;
    if (open && !(isComponent(mode) && this.spec.components[mode].expand)) return;
    if (this.expanded === open) return;
    this.set({ expanded: open });
    this.opts.onExpand?.(open);
  }

  /** Answer the current `ask` (same as pressing a button). Ignored while the detail is open. */
  answer(approved: boolean): void {
    if (this.expanded) return;
    const answers = this.spec.components.ask.answers;
    this.opts.onAnswer?.(approved);
    if (answers) this.react((approved ? answers.yes : answers.no).react, answers.back);
  }

  destroy(): void {
    this.clearTimers();
    clearInterval(this.idleTimer);
    for (const t of this.lookTimers) clearTimeout(t);
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.renderer.destroy();
  }

  private setIdle(on: boolean): void {
    clearInterval(this.idleTimer);
    this.idleTimer = undefined;
    if (!on) return;
    const { everyMs, mode, back } = this.spec.motion.idle;
    const antics: (Emotion | Gesture)[] = [mode, 'curious', 'smug', 'content', 'sleepy', ...gestures];
    let next: Emotion | Gesture = mode;
    this.idleTimer = setInterval(() => {
      if (this.state.mode !== 'neutral' || this.state.gaze !== null || this.state.squash) return;
      if (this.renderer.root.dataset.gesture) return;
      if (next === 'sleepy') this.show('sleepy');
      else if (isGesture(next)) this.gesture(next);
      else this.react(next, back);
      const choices = antics.filter(m => m !== next);
      next = choices[Math.floor(Math.random() * choices.length)] ?? mode;
    }, everyMs);
  }

  private clearTimers(): void {
    this.sleep = undefined;
    delete this.renderer.root.dataset.sleep;
    delete this.renderer.root.dataset.gesture;
    clearTimeout(this.beatTimer);
    clearTimeout(this.squashTimer);
  }

  private set(patch: Partial<FaceState>): void {
    const prev = this.state.mode;
    this.state = { ...this.state, ...patch };
    if (this.state.mode !== prev) this.opts.onModeChange?.(this.state.mode);
    this.schedule();
  }

  private schedule(full = true): void {
    this.fullRender ||= full;
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (this.fullRender || !this.state.gaze) this.renderNow();
      else this.renderer.follow(this.state.mode, this.state.gaze);
      this.fullRender = false;
    });
  }

  private renderNow(): void {
    // Start with open eyes. The sleep timeline closes them progressively.
    const state = this.sleep ? { ...this.state, mode: 'neutral' as const, gaze: [0, 0] as Pair } : this.state;
    this.renderer.render(computeFace(this.spec, state, this.props), this.state.gaze);
  }
}
