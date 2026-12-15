// The screens around the face (EXPERIMENTAL): the dial of saved apps and the
// views (an app opened from the dial, or a view sent by an agent).
//
//   face ── swipe up ──▶ dial ── tap an app ──▶ app
//     ▲                   │                      │
//     └──── long press ───┴──────────────────────┘
//     └──── swipe down (from an app or a view) ──┘
//   app ── swipe left / right ──▶ the next / previous app (position arc below)
//
// The mailbox: a tap on the head (the face, or the small head above an app or
// a view) opens it as a list, a few rows per page (swipe sideways for more).
// A tap on a row opens the item on the face; a long press on a row marks its
// source "always first"; swipe down or a long press elsewhere closes it.
//
// The face shrinks above the grid; views open from the eyes and
// close back into them. Styles and timings: PROVISORIO (tokens.ts).

import { rimPath } from './rim-path.ts';
import { defaultSpec, headPath, type Emotion } from '@fredo/face';
import type { InboxItem } from '@fredo/protocol';
import { AppGrid, appColors } from './app-grid.ts';
import { RimTransition } from './rim-transition.ts';
import { viewMood } from './mood.ts';
import { css, fitToCircle, renderView, type ViewLike } from './render.ts';
import { TOKENS } from './tokens.ts';

export type Screen = 'face' | 'dial' | 'app' | 'view' | 'inbox';

/** A saved module, as the dial needs it. */
export interface AppLike {
  id: string;
  name: string;
  icon?: string | undefined;
  monogram?: string | undefined;
  mood?: Emotion | undefined;
  view: ViewLike;
  /** Optional decoration for local samples only. */
  decorate?: (root: HTMLElement) => void;
}

/** What the shell asks of the face while a view is open (the Face in the app). */
export interface FaceHooks {
  show(mode: Emotion): void;
  gaze(x: number | null, y?: number): void;
  /** Optional: a short reaction that returns to `back` (idle mischief). */
  react?(mode: Emotion, back: Emotion): void;
  /** Optional: the current emotion, to come back to after the mischief. */
  readonly mode?: string;
}

/**
 * While a view is open Fredo reads it: its eyes glance across the content on
 * the face's own `look` loop (motion.keyframes.look, motion.animations.look)
 * and, every motion.idle.everyMs, it does the face's idle mischief. All values
 * come from face.json; the pupil offsets are the keyframes' px over gaze.pupilX/Y.
 */
function readingSteps(): { at: number; x: number; y: number }[] {
  const m = defaultSpec.motion;
  const ms = m.animations.look.ms;
  const out: { at: number; x: number; y: number }[] = [];
  for (const k of m.keyframes.look as { at: number[]; translate: [number, number] }[]) {
    // Each keyframe group holds from its first stop; start moving there.
    for (const at of k.at) out.push({ at: (at / 100) * ms, x: k.translate[0] / m.gaze.pupilX, y: k.translate[1] / m.gaze.pupilY });
  }
  return out.sort((a, b) => a.at - b.at);
}

export interface ShellOptions {
  /** The face's host element; the shell wraps it. */
  faceHost: HTMLElement;
  /** Rendered size in px (the face's size). */
  size: number;
  locale?: string;
  /** Go straight back to the grid when exploring the demo apps. */
  returnToGrid?: boolean;
  /** Whether the dial may open now (the robot is resting). */
  canOpenDial?: () => boolean;
  /** The user long-pressed a view an agent sent (the robot forgets it). */
  onDismissView?: () => void;
  /** Called on every screen change. */
  onScreen?: (screen: Screen) => void;
  /** The face, to set its mood for an app and point its eyes at the content. */
  face?: FaceHooks;
  /** A tap on the small head above an app or a view (opens the mailbox). */
  onHeadTap?: () => void;
  /** A tap on a mailbox row. */
  onOpenItem?: (id: string) => void;
  /** A long press on a mailbox row. */
  onTogglePriority?: (id: string) => void;
  /** The person left the mailbox (swipe down, long press, Escape). */
  onCloseInbox?: () => void;
}

const T = TOKENS;
const C = T.canvas / 2;
/** Where the eyes are on the canvas, for views that open from them. */
const EYES_AT = '50% 46%';

// PROVISORIO: when Fredo (eyes on a soft head, face.json defaults) is small —
// above a view or above the grid — it keeps its head, only smaller: the
// face's round screen goes see-through so the head is the shape, its rim gets
// a little thicker, and an optional progress arc runs along it. No glow.
const EYES_ONLY = 'fredo-eyes-only';
/** The status marks: which one shows, their loops, and their size once Fredo is small. */
function statusRules(k: number): string {
  const S = T.status;
  const small = k * T.view.faceScale; // screen px per face unit once small
  return [
    `[data-fredo-status] [data-state] { opacity: 0; transition: opacity ${S.fadeMs}ms ${T.motion.ease}; }`,
    ...(['thinking', 'listening', 'alert'] as const).map(
      s => `[data-fredo-status][data-show="${s}"] [data-state="${s}"] { opacity: 1; }`,
    ),
    `@keyframes fredo-status-turn { from { stroke-dashoffset: 0; } to { stroke-dashoffset: -100; } }`,
    `@keyframes fredo-status-wave { 0%, 100% { transform: scaleY(${S.listening.low}); } 50% { transform: scaleY(1); } }`,
    `@keyframes fredo-status-blink { 0%, 100% { opacity: 1; } 50% { opacity: ${S.alert.low}; } }`,
    `[data-fredo-status] [data-state="thinking"] path { animation: fredo-status-turn ${S.thinking.ms}ms linear infinite; stroke-width: ${(S.thinking.px / k).toFixed(2)}px; }`,
    `[data-fredo-status] [data-state="listening"] rect { transform-box: fill-box; transform-origin: center; }`,
    `[data-fredo-status] [data-state="alert"] circle { animation: fredo-status-blink ${S.alert.ms}ms ease-in-out infinite; }`,
    // Small: the rim mark keeps its screen width; bars and dot grow to stay visible.
    `.${EYES_ONLY} [data-fredo-status] [data-state="thinking"] path { stroke-width: ${(S.thinking.px / small).toFixed(2)}px; }`,
    `.${EYES_ONLY} [data-fredo-status] [data-boost] { transform: scale(${S.smallBoost}); }`,
    `[data-fredo-status] [data-boost] { transform-box: fill-box; transform-origin: center; transition: transform ${T.motion.openMs}ms ${T.motion.spring}; }`,
    // The mailbox badge: the count where the alert dot goes; it blinks while a question waits.
    `[data-fredo-badge] { opacity: 0; transition: opacity ${S.fadeMs}ms ${T.motion.ease}; }`,
    `[data-fredo-badge][data-on] { opacity: 1; }`,
    `[data-fredo-badge][data-urgent] circle { animation: fredo-status-blink ${S.alert.ms}ms ease-in-out infinite; }`,
    `@media (prefers-reduced-motion: reduce) { [data-fredo-status] * { animation: none !important; } }`,
  ].join('\n');
}

function installEyesOnlyStyle(k: number): void {
  // Reuse the tag but always refresh its rules (a hot reload keeps the old tag).
  const style = document.getElementById(EYES_ONLY) ?? document.createElement('style');
  style.id = EYES_ONLY;
  style.textContent =
    `.${EYES_ONLY} .fredo-face [role="img"] { background: transparent !important; }\n` +
    `.${EYES_ONLY} [data-part="head"] path { stroke-width: ${(T.pod.rimPx / (k * T.view.faceScale)).toFixed(2)}px; }\n` +
    `[data-fredo-pod] { opacity: 0; transition: opacity ${T.motion.closeMs}ms ${T.motion.ease}; }\n` +
    `.${EYES_ONLY} > [data-fredo-pod] { opacity: 1; }\n` +
    statusRules(k);
  document.head.append(style);
}
const SVG = 'http://www.w3.org/2000/svg';
const HEAD = defaultSpec.layers.head;
const SWIPE_PX = 50;
const TAP_PX = 10;
const PEEK_X = 27;

export class Shell {
  readonly stage: HTMLElement;
  private readonly opts: ShellOptions;
  private readonly faceHost: HTMLElement;
  private readonly rimLayer: HTMLElement;
  private readonly dialLayer: HTMLElement;
  private readonly grid: AppGrid;
  private readonly morph: RimTransition;
  private readonly viewLayer: HTMLElement;
  private readonly podArc: SVGPathElement;
  private readonly positionLayer: HTMLElement;
  private readonly statusLayer: SVGSVGElement;
  private readonly badge: SVGGElement;
  private readonly badgeText: SVGTextElement;
  private readonly badgeRing: SVGCircleElement;
  private inboxItems: InboxItem[] = [];
  private inboxPage = 0;
  private appIndex = -1;
  private screen: Screen = 'face';
  private apps: AppLike[] = [];
  private press: {
    id: number; x: number; y: number; moved: boolean; timer: ReturnType<typeof setTimeout>;
    /** The mailbox row under the finger, if any. */
    row: string | null;
  } | null = null;
  private closeTimer: ReturnType<typeof setTimeout> | undefined;
  private readTimers: ReturnType<typeof setTimeout>[] = [];
  private mischiefTimer: ReturnType<typeof setInterval> | undefined;

  constructor(opts: ShellOptions) {
    this.opts = opts;
    this.faceHost = opts.faceHost;
    const k = opts.size / T.canvas;

    this.stage = document.createElement('div');
    this.stage.dataset.fredoStage = '';
    css(this.stage, {
      position: 'relative', width: `${opts.size}px`, height: `${opts.size}px`, borderRadius: '50%', overflow: 'hidden',
      background: T.background, touchAction: 'none', userSelect: 'none', outline: 'none',
    });
    this.faceHost.replaceWith(this.stage);
    this.stage.append(this.faceHost);
    installEyesOnlyStyle(opts.size / T.canvas);
    css(this.faceHost, {
      position: 'absolute', inset: '0', transformOrigin: '50% 50%',
      transition: `transform ${T.motion.openMs}ms ${T.motion.spring}, opacity ${T.motion.closeMs}ms ${T.motion.ease}`,
    });
    this.podArc = this.buildPod(k);
    this.statusLayer = this.buildStatus();
    [this.badge, this.badgeText, this.badgeRing] = this.buildBadge();

    const layer = (z: number) => {
      const e = document.createElement('div');
      css(e, {
        position: 'absolute', left: '0', top: '0', width: `${T.canvas}px`, height: `${T.canvas}px`, transformOrigin: '0 0',
        transform: `scale(${k})`, zIndex: String(z), pointerEvents: 'none',
      });
      this.stage.append(e);
      return e;
    };

    // Keep one rim across both screens so the grid can fade independently.
    this.rimLayer = layer(4);
    this.rimLayer.className = 'fredo-rim-layer';
    css(this.rimLayer, {
      transformOrigin: 'center', left: '50%', top: '50%', marginLeft: `${-C}px`, marginTop: `${-C}px`,
      opacity: '0', rotate: '0deg',
      transition: `rotate ${T.motion.openMs}ms ${T.motion.spring}, opacity ${T.motion.closeMs}ms ${T.motion.ease}`,
    });
    // A continuous curve flares out of the circular edge around Fredo's eyes.
    const rim = document.createElementNS(SVG, 'svg');
    rim.setAttribute('viewBox', '0 0 404 404');
    rim.setAttribute('class', 'fredo-living-rim');
    rim.setAttribute('aria-hidden', 'true');
    const contour = document.createElementNS(SVG, 'path');
    contour.setAttribute('d', rimPath);
    rim.append(contour);
    this.rimLayer.append(rim);
    this.dialLayer = layer(2);
    this.dialLayer.inert = true;
    css(this.dialLayer, { opacity: '0', transition: `opacity ${T.motion.closeMs}ms ${T.motion.ease}` });
    this.morph = new RimTransition(this.faceHost, this.rimLayer, this.dialLayer, k);
    this.grid = new AppGrid(
      this.dialLayer,
      (x, y) => this.opts.face?.gaze(x, y),
      scrolling => {
        this.rimLayer.classList.toggle('fredo-scrolling', scrolling);
        this.faceHost.style.transform = this.peek(scrolling);
      },
    );

    this.viewLayer = layer(3);
    css(this.viewLayer, { clipPath: `circle(0px at ${EYES_AT})`, opacity: '0' });

    this.positionLayer = layer(5);
    css(this.positionLayer, { opacity: '0', transition: `opacity ${T.motion.closeMs}ms ${T.motion.ease}` });

    this.stage.addEventListener('pointerdown', this.onDown, true);
    // Move and release are heard on the whole window: a swipe that ends
    // outside the circle must still end the gesture.
    window.addEventListener('pointermove', this.onMove, true);
    window.addEventListener('pointerup', this.onUp, true);
    window.addEventListener('pointercancel', this.onCancel, true);
    // A long press must not open the browser's context menu.
    this.stage.addEventListener('contextmenu', e => e.preventDefault());
    this.stage.addEventListener('wheel', this.onWheel, { passive: false });
    this.stage.tabIndex = 0;
    this.stage.addEventListener('keydown', this.onKey);
  }

  get current(): Screen {
    return this.screen;
  }

  get selected(): AppLike | undefined {
    return this.apps[this.grid.index];
  }

  /** The saved modules changed (from the hub). */
  setModules(apps: AppLike[]): void {
    const keep = this.selected?.id;
    const open = this.apps[this.appIndex]?.id;
    this.apps = apps;
    const i = apps.findIndex(a => a.id === keep);
    this.grid.setApps(apps, Math.max(0, i));
    if (this.screen === 'dial' && apps.length === 0) this.close();
    if (this.screen === 'app') {
      this.appIndex = apps.findIndex(a => a.id === open);
      if (this.appIndex < 0) this.close();
      else this.showPosition();
    }
  }

  openDial(): boolean {
    return this.enterGrid(false);
  }

  private enterGrid(fromApp: boolean): boolean {
    if (this.screen !== 'face' || this.apps.length === 0) return false;
    if (this.opts.canOpenDial && !this.opts.canOpenDial()) return false;
    if (!fromApp) this.morph.play(true);
    this.go('dial');
    css(this.faceHost, { transform: this.peek(false), opacity: '1', pointerEvents: 'none', zIndex: '5' });
    this.faceHost.classList.add(EYES_ONLY);
    css(this.dialLayer, { opacity: '1', pointerEvents: 'auto' });
    this.grid.look(C, C);
    return true;
  }

  /** Open the app at index i (default: the selected one). */
  openApp(i = this.grid.index): boolean {
    const app = this.apps[i];
    if (this.screen !== 'dial' || !app) return false;
    this.grid.select(i, false);
    this.go('app');
    this.appIndex = i;
    this.opts.face?.show(viewMood(app.view, app.mood));
    this.showContent(app.view);
    this.respondToApp();
    this.setProgress(null);
    this.showPosition();
    return true;
  }

  /** With an app open: the next (1) or previous (-1) app of the dial, sliding in from that side. */
  pageApp(dir: 1 | -1): boolean {
    const n = this.apps.length;
    if (this.screen !== 'app' || n < 2) return false;
    const i = (((this.appIndex + dir) % n) + n) % n;
    const app = this.apps[i]!;
    this.appIndex = i;
    this.grid.select(i, false);
    this.opts.face?.show(viewMood(app.view, app.mood));
    this.showContent(app.view, dir);
    this.respondToApp(dir);
    this.showPosition();
    return true;
  }

  private showPosition(): void {
    if (this.screen === 'app' && this.apps.length > 1) {
      const n = this.apps.length;
      const layer = this.positionLayer;
      let marker = layer.querySelector<SVGPathElement>('[data-fredo-page]');
      if (!marker) {
        const arc = document.createElementNS(SVG, 'svg');
        arc.setAttribute('viewBox', '0 0 404 404');
        const track = document.createElementNS(SVG, 'path');
        track.setAttribute('d', 'M 123 376 A 191 191 0 0 0 281 376');
        track.setAttribute('pathLength', '100');
        track.setAttribute('fill', 'none');
        track.setAttribute('stroke', '#222932');
        track.setAttribute('stroke-width', '3');
        track.setAttribute('stroke-linecap', 'round');
        marker = track.cloneNode() as SVGPathElement;
        marker.dataset.fredoPage = '';
        arc.append(track, marker);
        layer.replaceChildren(arc);
      }
      const span = Math.max(10, 100 / n);
      marker.setAttribute('stroke', appColors(this.apps[this.appIndex]?.icon, this.appIndex)[1]);
      marker.setAttribute('stroke-dasharray', `${span} 200`);
      marker.style.strokeDashoffset = String(-(100 - span) * this.appIndex / (n - 1));
      marker.dataset.index = String(this.appIndex);
      marker.dataset.count = String(n);
      layer.style.opacity = '1';
      return;
    }
    const D = T.view.dots;
    const n = Math.min(this.inboxPages(), D.max);
    const at = this.inboxPage;
    if (this.screen !== 'inbox' || n < 2) {
      css(this.positionLayer, { opacity: '0' });
      this.positionLayer.replaceChildren();
      return;
    }
    const row = document.createElement('div');
    row.dataset.fredoDots = '';
    css(row, {
      position: 'absolute', left: '0', right: '0', top: `${D.y}px`, display: 'flex', justifyContent: 'center', gap: `${D.gap}px`,
    });
    for (let k = 0; k < n; k++) {
      const dot = document.createElement('div');
      const on = k === Math.min(at, n - 1);
      if (on) dot.dataset.on = '';
      css(dot, { width: `${D.d}px`, height: `${D.d}px`, borderRadius: '50%', background: on ? D.on : D.off });
      row.append(dot);
    }
    this.positionLayer.replaceChildren(row);
    css(this.positionLayer, { opacity: '1' });
  }

  /** Show a view an agent sent (from any screen). progress (0..1) draws an
   *  arc along the small head's rim; null or undefined removes it. */
  showView(view: ViewLike, progress?: number | null): void {
    this.go('view');
    this.showContent(view);
    this.setProgress(progress ?? null);
  }

  /** The app open now (its index in the dial), or -1. */
  appOnScreen(): number {
    return this.screen === 'app' ? this.appIndex : -1;
  }

  /** Open an app again from any screen (after the mailbox). */
  reopenApp(i: number): boolean {
    const app = this.apps[i];
    if (!app) {
      this.close();
      return false;
    }
    this.grid.select(i, false);
    this.go('app');
    this.appIndex = i;
    this.opts.face?.show(viewMood(app.view, app.mood));
    this.showContent(app.view);
    this.respondToApp();
    this.setProgress(null);
    this.showPosition();
    return true;
  }

  // ── Mailbox ─────────────────────────────────────────────────────────────────

  /** The badge on the head: how many items wait; it blinks while a question waits. */
  setInbox(count: number, urgent: boolean): void {
    if (count > 0) this.badge.dataset.on = '';
    else delete this.badge.dataset.on;
    if (urgent) this.badge.dataset.urgent = '';
    else delete this.badge.dataset.urgent;
    this.badgeText.textContent = count > 99 ? '99+' : String(count);
  }

  get inboxCount(): number {
    return this.badge.dataset.on === undefined ? 0 : Number(this.badgeText.textContent?.replace('+', '') ?? 0);
  }

  /** The mailbox as a list, a page at a time; refreshes in place if it is already open. */
  showInbox(items: InboxItem[]): void {
    const already = this.screen === 'inbox';
    this.inboxItems = items;
    const pages = this.inboxPages();
    this.inboxPage = already ? Math.min(this.inboxPage, pages - 1) : 0;
    this.go('inbox');
    this.appIndex = -1;
    this.setProgress(null);
    if (already && this.viewLayer.firstElementChild) this.replaceContent(this.inboxView());
    else this.showContent(this.inboxView());
    this.showPosition();
  }

  private inboxPages(): number {
    return Math.max(1, Math.ceil(this.inboxItems.length / T.inbox.pageRows));
  }

  private pageInbox(dir: 1 | -1): boolean {
    const next = this.inboxPage + dir;
    if (this.screen !== 'inbox' || next < 0 || next >= this.inboxPages()) return false;
    this.inboxPage = next;
    this.showContent(this.inboxView(), dir);
    this.showPosition();
    return true;
  }

  /** The items on the page on screen. */
  private pageItems(): InboxItem[] {
    const n = T.inbox.pageRows;
    return this.inboxItems.slice(this.inboxPage * n, this.inboxPage * n + n);
  }

  /** The page as a view: a small title and one row per item. */
  private inboxView(): ViewLike {
    const es = (this.opts.locale ?? 'en').toLowerCase().startsWith('es');
    const elements: ViewLike['elements'] = {};
    const rows = this.pageItems().map((item, i) => {
      const key = `row${i}`;
      elements[key] = {
        type: 'row',
        props: {
          icon: item.priority ? 'star' : item.kind === 'ask' ? 'circle-help' : 'bell',
          title: item.title,
          subtitle: [sourceName(item.source), timeAgo(item.at, es)].filter(Boolean).join(' · '),
          unread: item.kind === 'ask',
        },
      };
      return key;
    });
    const total = this.inboxItems.length;
    elements.head = { type: 'label', props: { text: `${es ? 'Buzón' : 'Mailbox'} · ${total}` } };
    elements.rows = { type: 'list', children: rows };
    elements.main = { type: 'stack', props: { gap: 'sm' }, children: ['head', 'rows'] };
    return { root: 'main', elements };
  }

  /** The id of the mailbox row under a point, if any. */
  private rowAt(target: EventTarget | null): string | null {
    if (this.screen !== 'inbox') return null;
    const row = (target as HTMLElement | null)?.closest?.('[data-fredo-type="row"]');
    if (!row) return null;
    const rows = [...this.viewLayer.querySelectorAll('[data-fredo-type="row"]')];
    return this.pageItems()[rows.indexOf(row)]?.id ?? null;
  }

  /** The assistant's status on the head (EXPERIMENTAL): idle draws nothing. */
  setStatus(state: 'thinking' | 'listening' | 'alert' | 'idle'): void {
    if (state === 'idle') delete this.statusLayer.dataset.show;
    else this.statusLayer.dataset.show = state;
  }

  get status(): 'thinking' | 'listening' | 'alert' | 'idle' {
    return (this.statusLayer.dataset.show as 'thinking' | 'listening' | 'alert' | undefined) ?? 'idle';
  }

  /** The arc along the small head's rim: 0..1, or null for none. */
  setProgress(progress: number | null): void {
    const p = progress === null ? 0 : Math.max(0, Math.min(1, progress));
    this.podArc.setAttribute('stroke-dasharray', `${(p * 100).toFixed(2)} 100`);
    this.podArc.style.opacity = progress === null ? '0' : '1';
  }

  /** Back to the face, animated. */
  close(): void {
    const was = this.screen;
    if (was === 'face') return;
    if (was === 'dial') this.morph.play(false);
    this.go('face');
    this.stopReading();
    this.opts.face?.gaze(null);
    // An app's mood is the shell's; a view's mood is the robot's to undo.
    if (was === 'app') this.opts.face?.show('neutral');
    clearTimeout(this.closeTimer);
    css(this.viewLayer, {
      transition: `clip-path ${T.motion.closeMs}ms ${T.motion.ease}, opacity ${T.motion.closeMs}ms ${T.motion.ease}`,
      clipPath: `circle(0px at ${EYES_AT})`, opacity: '0', pointerEvents: 'none',
    });
    css(this.dialLayer, { opacity: '0', pointerEvents: 'none' });
    css(this.faceHost, { transform: 'none', opacity: '1', pointerEvents: '', zIndex: '' });
    this.faceHost.classList.remove(EYES_ONLY);
    this.setProgress(null);
    this.appIndex = -1;
    css(this.positionLayer, { opacity: '0' });
    this.closeTimer = setTimeout(() => this.viewLayer.replaceChildren(), T.motion.closeMs);
  }

  destroy(): void {
    this.morph.stop();
    window.removeEventListener('pointermove', this.onMove, true);
    window.removeEventListener('pointerup', this.onUp, true);
    window.removeEventListener('pointercancel', this.onCancel, true);
    clearTimeout(this.closeTimer);
    clearTimeout(this.press?.timer);
    this.stopReading();
    this.grid.stop();
  }

  // ── Reading: subtle life while a view is open ───────────────────────────────

  private startReading(): void {
    this.stopReading();
    const face = this.opts.face;
    if (!face || matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const steps = readingSteps();
    const loopMs = defaultSpec.motion.animations.look.ms;
    const loop = (): void => {
      this.readTimers = steps.map(s => setTimeout(() => face.gaze(s.x, T.view.gazeY + s.y), s.at));
      this.readTimers.push(setTimeout(loop, loopMs));
    };
    loop();
    const { everyMs, mode } = defaultSpec.motion.idle;
    if (face.react) {
      this.mischiefTimer = setInterval(() => {
        const back = (face.mode ?? 'neutral') as Emotion;
        if (back === mode) return;
        face.react?.(mode as Emotion, back);
      }, everyMs);
    }
  }

  private reactionTimer?: ReturnType<typeof setTimeout>;
  private sway: Animation[] = [];

  private respondToApp(dir?: 1 | -1): void {
    const app = this.apps[this.appIndex];
    if (!app || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (dir) {
      this.opts.face?.gaze(-dir * .65, .58);
      // Both layers follow the outgoing content, then settle together.
      const frames = [0, -dir * 3.8, dir * .7, 0].map(deg => ({ rotate: deg + 'deg' }));
      this.sway = [this.faceHost, this.rimLayer].flatMap(layer => {
        const animation = layer.animate?.(frames, { duration: 440, easing: 'ease-out', composite: 'add' });
        return animation ? [animation] : [];
      });
    }
    const reactions: Partial<Record<string, Emotion>> = {
      music: 'playful', 'cloud-rain': 'curious', 'message-circle': 'happy',
      'calendar-days': 'curious', mail: 'surprised', moon: 'content', heart: 'happy',
      compass: 'curious', camera: 'playful', headphones: 'content', sun: 'happy',
      'list-checks': 'happy', 'notebook-pen': 'curious',
    };
    const reaction = reactions[app.icon ?? ''];
    this.reactionTimer = setTimeout(() => {
      this.opts.face?.gaze(0, T.view.gazeY);
      // Respect explicit moods and any positive/negative result in the view.
      if (reaction && !app.mood && viewMood(app.view) === 'neutral') {
        this.opts.face?.react?.(reaction, 'neutral');
      }
    }, dir ? T.motion.snapMs : T.motion.openMs);
  }

  private stopReading(): void {
    clearTimeout(this.reactionTimer);
    for (const animation of this.sway) {
      // A second swipe can interrupt the return to rest.
      void animation.finished.catch(error => {
        if (error.name !== 'AbortError') throw error;
      });
      animation.cancel();
    }
    this.sway = [];
    for (const t of this.readTimers) clearTimeout(t);
    this.readTimers = [];
    clearInterval(this.mischiefTimer);
    this.mischiefTimer = undefined;
  }

  // ── Views ───────────────────────────────────────────────────────────────────

  private showContent(view: ViewLike, slideFrom?: 1 | -1): void {
    clearTimeout(this.closeTimer);
    const el = renderView(view, {
      rim: this.screen === 'app',
      ...(this.opts.locale !== undefined ? { locale: this.opts.locale } : {}),
    });
    if (this.screen === 'app') {
      const app = this.apps[this.appIndex]!;
      const [, ink] = appColors(app.icon, this.appIndex);
      el.style.setProperty('--app-accent', ink);
      if (typeof app.decorate === 'function') app.decorate(el);
    }
    const old = this.viewLayer.firstElementChild as HTMLElement | null;
    if (slideFrom !== undefined && old && !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      // Sideways to the next app: the old content leaves, the new one comes in from that side.
      // Keep adjacent app columns separated while both are visible.
      const px = this.screen === 'app' ? 300 : T.motion.pageSlidePx;
      const move = `transform ${T.motion.snapMs}ms ${T.motion.ease}, opacity ${T.motion.snapMs}ms ${T.motion.ease}`;
      for (const e of [...this.viewLayer.children].slice(0, -1)) e.remove(); // a slide still leaving
      css(old, { position: 'absolute', inset: '0', transition: move, transform: `translateX(${-slideFrom * px}px)`, opacity: '0' });
      css(el, { position: 'absolute', inset: '0', transition: 'none', transform: `translateX(${slideFrom * px}px)`, opacity: '0' });
      this.viewLayer.append(el);
      void el.offsetWidth;
      css(el, { transition: move, transform: 'none', opacity: '1' });
      setTimeout(() => old.remove(), T.motion.snapMs);
      requestAnimationFrame(() => fitToCircle(el));
      this.startReading();
      return;
    }
    this.viewLayer.replaceChildren(el);
    // Glanceable: the content is there at once (no staggered rise or counting).
    requestAnimationFrame(() => fitToCircle(el));
    // From the eyes: the view grows out of them while Fredo moves up, small,
    // and keeps watching the content.
    css(this.faceHost, { transform: this.screen === 'app' ? this.peek(false) : this.miniFace(), opacity: '1', pointerEvents: 'none', zIndex: '5' });
    this.faceHost.classList.add(EYES_ONLY);
    this.opts.face?.gaze(0, T.view.gazeY);
    this.startReading();
    css(this.dialLayer, { opacity: '0', pointerEvents: 'none' });
    css(this.viewLayer, { transition: 'none', clipPath: `circle(18px at ${EYES_AT})`, opacity: '0', pointerEvents: 'auto' });
    void this.viewLayer.offsetWidth; // start the transition from the eyes
    css(this.viewLayer, {
      transition: `clip-path ${T.motion.openMs}ms ${T.motion.spring}, opacity 200ms ${T.motion.ease}`,
      clipPath: `circle(${T.canvas}px at ${EYES_AT})`, opacity: '1',
    });
  }

  /** New content in place, without opening it again from the eyes (a mailbox refresh). */
  private replaceContent(view: ViewLike): void {
    const el = renderView(view, this.opts.locale !== undefined ? { locale: this.opts.locale } : {});
    this.viewLayer.replaceChildren(el);
    requestAnimationFrame(() => fitToCircle(el));
  }

  /** Orbit with the rim and counter-rotate so the eyes always stay upright. */
  private peek(scrolling: boolean): string {
    const k = this.opts.size / T.canvas;
    const x = PEEK_X - (scrolling ? 4 : 0);
    const scale = .18;
    const dy = (C - HEAD.cy) * scale * k;
    const angle = this.screen === 'app' ? 90 : 0;
    return `rotate(${angle}deg) translateX(${(x - C) * k}px) rotate(${-angle}deg) translateY(${dy}px) scale(${scale})`;
  }

  /** The face's transform above a view: the eyes centered at TOKENS.view.podY. */
  private miniFace(s: number = T.view.faceScale, podY: number = T.view.podY): string {
    const k = this.opts.size / T.canvas;
    const eyes = C + (HEAD.cy - C) * s; // where the head's center lands after scaling around the center
    return `translateY(${((podY - eyes) * k).toFixed(1)}px) scale(${s})`;
  }

  /** The progress arc along the head's rim, over the face so it scales with
   *  it. Shown only while the face is small and a view brings progress. */
  /** Status marks around the head, in face units, so they follow it big or small. */
  private buildStatus(): SVGSVGElement {
    const S = T.status;
    const make = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) => {
      const e = document.createElementNS(SVG, tag);
      for (const [a, v] of Object.entries(attrs)) e.setAttribute(a, String(v));
      return e;
    };
    const svg = make('svg', { viewBox: `0 0 ${T.canvas} ${T.canvas}`, 'aria-hidden': 'true' });
    svg.dataset.fredoStatus = '';
    css(svg, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible' });

    // Thinking: a piece of the rim goes around, from the top, clockwise.
    const thinking = make('g', {});
    thinking.dataset.state = 'thinking';
    thinking.append(make('path', {
      d: headPath(HEAD, 96, -Math.PI / 2), fill: 'none', stroke: S.color, 'stroke-linecap': 'round', pathLength: 100,
      'stroke-dasharray': `${S.thinking.dash} ${100 - S.thinking.dash}`,
    }));

    // Listening: bars on each side of the head, out of phase like the rec bars.
    const listening = make('g', {});
    listening.dataset.state = 'listening';
    const L = S.listening;
    const span = L.heights.length * L.w + (L.heights.length - 1) * L.gap;
    for (const side of [-1, 1]) {
      const g = make('g', {});
      g.dataset.boost = '';
      const edge = HEAD.cx + side * (HEAD.w / 2 + L.offset);
      L.heights.forEach((h, i) => {
        const x = side < 0 ? edge - span + i * (L.w + L.gap) : edge + i * (L.w + L.gap);
        const bar = make('rect', { x, y: HEAD.cy - h / 2, width: L.w, height: h, rx: L.w / 2, fill: S.color });
        css(bar, {
          animation: `fredo-status-wave ${L.baseMs + i * L.stepMs}ms ease-in-out ${i * L.delayStepMs}ms infinite`,
        });
        g.append(bar);
      });
      listening.append(g);
    }

    // Alert: a dot at the head's top right.
    const alert = make('g', {});
    alert.dataset.state = 'alert';
    const dot = make('g', {});
    dot.dataset.boost = '';
    dot.append(make('circle', {
      cx: HEAD.cx + HEAD.w / 2 - S.alert.inset, cy: HEAD.cy - HEAD.h / 2 + S.alert.inset, r: S.alert.r, fill: S.color,
    }));
    alert.append(dot);

    svg.append(thinking, listening, alert);
    this.faceHost.append(svg); // over the head, under nothing: it never takes a touch
    return svg;
  }

  /** The mailbox badge where the alert dot goes, in face units so it follows the head. */
  private buildBadge(): [SVGGElement, SVGTextElement, SVGCircleElement] {
    const B = T.inbox.badge;
    const g = document.createElementNS(SVG, 'g');
    g.dataset.fredoBadge = '';
    const boost = document.createElementNS(SVG, 'g');
    boost.dataset.boost = '';
    const cx = HEAD.cx + HEAD.w / 2 - B.inset;
    const cy = HEAD.cy - HEAD.h / 2 + B.inset;
    const circle = document.createElementNS(SVG, 'circle');
    for (const [a, v] of Object.entries({ cx, cy, r: B.r, fill: T.status.color })) circle.setAttribute(a, String(v));
    const text = document.createElementNS(SVG, 'text');
    for (const [a, v] of Object.entries({
      x: cx, y: cy, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: B.ink,
      'font-family': T.font.body, 'font-size': B.font, 'font-weight': 700,
    })) text.setAttribute(a, String(v));
    // The pulse when Fredo calls for attention: face.json's ripple, as a ring.
    const ring = document.createElementNS(SVG, 'circle');
    for (const [a, v] of Object.entries({ cx, cy, r: B.r, fill: 'none', stroke: T.status.color, 'stroke-width': 3, opacity: 0 })) {
      ring.setAttribute(a, String(v));
    }
    ring.style.transformBox = 'fill-box';
    ring.style.transformOrigin = 'center';
    boost.append(ring, circle, text);
    g.append(boost);
    this.statusLayer.append(g); // over the alert dot
    return [g, text, ring];
  }

  /** The badge's pulse (face.json motion.attention.badge → its keyframes). */
  pulseBadge(): void {
    if (this.badge.dataset.on === undefined || typeof this.badgeRing.animate !== 'function') return;
    const P = defaultSpec.motion.attention.badge;
    const frames = defaultSpec.motion.keyframes[P.keyframes] ?? [];
    const [x1, y1, x2, y2] = defaultSpec.motion.easings[P.easing];
    this.badgeRing.animate(
      frames.flatMap(f => f.at.map(at => ({
        offset: at / 100,
        transform: `scale(${f.scale ?? 1})`,
        opacity: f.opacity ?? 1,
      }))).sort((a, b) => a.offset - b.offset),
      { duration: P.ms, easing: `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2})` },
    );
  }

  private buildPod(k: number): SVGPathElement {
    const unit = 1 / (k * T.view.faceScale); // face units per screen px once small
    const svg = document.createElementNS(SVG, 'svg');
    svg.dataset.fredoPod = '';
    svg.setAttribute('viewBox', `0 0 ${T.canvas} ${T.canvas}`);
    svg.setAttribute('aria-hidden', 'true');
    css(svg, {
      position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible',
    });
    const arc = document.createElementNS(SVG, 'path');
    for (const [a, v] of Object.entries({
      // The rim from the top, clockwise.
      d: headPath(HEAD, 96, -Math.PI / 2), fill: 'none', stroke: T.pod.arc, 'stroke-width': (T.pod.arcPx * unit).toFixed(2),
      'stroke-linecap': 'round', pathLength: 100, 'stroke-dasharray': '0 100',
    })) arc.setAttribute(a, String(v));
    css(arc, { opacity: '0', transition: `stroke-dasharray ${T.pod.arcMs}ms ${T.motion.ease}, opacity ${T.pod.arcMs}ms ${T.motion.ease}` });
    svg.append(arc);
    this.faceHost.append(svg); // over the head's rim
    return arc;
  }

  // ── Gestures ────────────────────────────────────────────────────────────────

  private local(e: PointerEvent | WheelEvent): [number, number] {
    const r = this.stage.getBoundingClientRect();
    const k = T.canvas / (r.width || this.opts.size);
    return [(e.clientX - r.left) * k, (e.clientY - r.top) * k];
  }

  private onDown = (e: PointerEvent): void => {
    if (e.button > 0) return;
    // A gesture whose release was lost must not block the next one.
    if (this.press) clearTimeout(this.press.timer);
    const [x, y] = this.local(e);
    if (this.screen === 'dial') this.grid.begin(x, y, e.timeStamp, e.target);
    this.press = {
      id: e.pointerId, x, y, moved: false,
      timer: setTimeout(() => this.onLongPress(), T.motion.longPressMs),
      row: this.rowAt(e.target),
    };
  };

  private onMove = (e: PointerEvent): void => {
    const p = this.press;
    if (!p && this.screen === 'dial' && this.stage.contains(e.target as Node)) {
      this.grid.look(...this.local(e));
      return;
    }
    if (!p || e.pointerId !== p.id) return;
    const [x, y] = this.local(e);
    if (!p.moved && Math.hypot(x - p.x, y - p.y) > TAP_PX) {
      p.moved = true;
      clearTimeout(p.timer);
      if (this.screen === 'dial') this.stage.setPointerCapture?.(e.pointerId);
    }
    if (p.moved && this.screen === 'dial' && this.apps.length > 0) {
      this.grid.drag(x, y, p.y, e.timeStamp);
    }
  };

  private onUp = (e: PointerEvent): void => {
    const p = this.press;
    if (!p || e.pointerId !== p.id) return;
    clearTimeout(p.timer);
    this.press = null;
    const [x, y] = this.local(e);
    if (this.screen === 'face') {
      const dx = x - p.x;
      const dy = y - p.y;
      if (dy < -SWIPE_PX && Math.abs(dy) > Math.abs(dx) && this.openDial()) e.stopPropagation();
      return;
    }
    if (this.screen === 'app' || this.screen === 'view' || this.screen === 'inbox') {
      const dx = x - p.x;
      const dy = y - p.y;
      if (dy > SWIPE_PX && dy > Math.abs(dx)) this.back();
      else if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) {
        if (this.screen === 'app') this.pageApp(dx < 0 ? 1 : -1);
        else if (this.screen === 'inbox') this.pageInbox(dx < 0 ? 1 : -1);
      } else if (!p.moved && this.screen === 'inbox') {
        if (p.row) this.opts.onOpenItem?.(p.row);
      } else if (!p.moved && p.y < (this.screen === 'app' ? T.view.rimContentTop : T.view.contentTop)) {
        // The small head above the content.
        if (this.screen === 'app' && this.opts.returnToGrid) this.back();
        else this.opts.onHeadTap?.();
      }
      return;
    }
    if (this.screen !== 'dial') return;
    const moved = p.moved || Math.hypot(x - p.x, y - p.y) > TAP_PX;
    const i = this.grid.end(e.timeStamp, moved);
    if (i >= 0) this.openApp(i);
    else if (!moved && Math.hypot(p.x - PEEK_X, p.y - C) < 36) this.close();
  };

  private onCancel = (e: PointerEvent): void => {
    if (!this.press || e.pointerId !== this.press.id) return;
    clearTimeout(this.press.timer);
    this.press = null;
    if (this.screen === 'dial') this.grid.end(e.timeStamp, true, true);
  };

  private onLongPress(): void {
    const row = this.press?.row ?? null;
    this.press = null;
    if (row) this.opts.onTogglePriority?.(row);
    else this.back();
  }

  /** The user goes back to the face (long press, swipe down, Escape). */
  private back(): void {
    const was = this.screen;
    if (was === 'face') return;
    // The robot brings back what was under the mailbox.
    if (was === 'inbox' && this.opts.onCloseInbox) return this.opts.onCloseInbox();
    this.close();
    if (was === 'app' && this.opts.returnToGrid) this.enterGrid(true);
    if (was === 'view') this.opts.onDismissView?.();
  }

  private onWheel = (e: WheelEvent): void => {
    if (this.screen !== 'dial') return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 258 : T.canvas / this.opts.size;
    this.grid.wheel((e.deltaY || e.deltaX) * unit);
  };

  private onKey = (e: KeyboardEvent): void => {
    const keys: Record<string, () => void> = {
      ArrowUp: () => this.screen === 'dial' ? this.grid.key(-3) : this.openDial(),
      ArrowDown: () => this.screen === 'dial' && this.grid.key(3),
      ArrowRight: () =>
        this.screen === 'app' ? this.pageApp(1) : this.screen === 'inbox' ? this.pageInbox(1) : this.screen === 'dial' && this.grid.key(1),
      ArrowLeft: () =>
        this.screen === 'app' ? this.pageApp(-1) : this.screen === 'inbox' ? this.pageInbox(-1) : this.screen === 'dial' && this.grid.key(-1),
      Enter: () => {
        if (this.screen === 'dial') this.openApp();
        const first = this.pageItems()[0];
        if (this.screen === 'inbox' && first) this.opts.onOpenItem?.(first.id);
      },
      // The mailbox, from the keyboard.
      i: () => this.screen !== 'inbox' && this.screen !== 'dial' && this.opts.onHeadTap?.(),
      Escape: () => this.back(),
    };
    const run = keys[e.key];
    if (!run) return;
    e.preventDefault();
    run();
  };

  private go(screen: Screen): void {
    if (screen !== 'dial' && screen !== 'face') this.morph.stop();
    if (this.screen === 'dial' && screen !== 'dial') {
      this.grid.stop();
      this.stage.focus({ preventScroll: true });
    }
    if (screen !== 'app' && screen !== 'inbox') this.positionLayer.style.opacity = '0';
    const onRim = screen === 'dial' || screen === 'app';
    this.faceHost.classList.toggle('fredo-rim-eyes', onRim);
    this.rimLayer.style.opacity = onRim ? '1' : '0';
    if (onRim) this.rimLayer.style.rotate = screen === 'app' ? '90deg' : '0deg';
    this.dialLayer.inert = screen !== 'dial';
    this.screen = screen;
    this.opts.onScreen?.(screen);
  }
}

/** "Precio Bitcoin" → "PB"; "clima" → "CL". */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase();
  return (words[0] ?? '?').slice(0, 2).toUpperCase();
}

/** "claude-code:sess-1" → "claude-code". */
export function sourceName(source: string | undefined): string {
  return (source ?? '').split(':')[0] ?? '';
}

/** How long ago, short: "ahora", "hace 5 min", "hace 2 h" (or English). */
export function timeAgo(at: string, es: boolean, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - Date.parse(at)) / 60_000));
  if (!Number.isFinite(min)) return '';
  if (min < 1) return es ? 'ahora' : 'now';
  if (min < 60) return es ? `hace ${min} min` : `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return es ? `hace ${h} h` : `${h} h ago`;
  const d = Math.round(h / 24);
  return es ? `hace ${d} d` : `${d} d ago`;
}
