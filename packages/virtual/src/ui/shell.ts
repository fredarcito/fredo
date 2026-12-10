// The screens around the face (EXPERIMENTAL): the dial of saved apps and the
// views (an app opened from the dial, or a view sent by an agent).
//
//   face ── swipe up ──▶ dial ── tap an app ──▶ app
//     ▲                   │                      │
//     └──── long press ───┴──────────────────────┘
//     └──── swipe down (from an app or a view) ──┘
//
// The face shrinks to the middle of the dial; views open from the eyes and
// close back into them. Styles and timings: PROVISORIO (tokens.ts).

import type { Emotion } from '@fredo/face';
import { angleAt, itemAngle, itemLook, pointAt, selectedIndex, slotDeg } from './dial-math.ts';
import { viewMood } from './mood.ts';
import { css, fitToCircle, iconSvg, monogram, renderView, type ViewLike } from './render.ts';
import { TOKENS } from './tokens.ts';

export type Screen = 'face' | 'dial' | 'app' | 'view';

/** A saved module, as the dial needs it. */
export interface AppLike {
  id: string;
  name: string;
  icon?: string | undefined;
  monogram?: string | undefined;
  mood?: Emotion | undefined;
  view: ViewLike;
}

/** What the shell asks of the face while a view is open (the Face in the app). */
export interface FaceHooks {
  show(mode: Emotion): void;
  gaze(x: number | null, y?: number): void;
}

export interface ShellOptions {
  /** The face's host element; the shell wraps it. */
  faceHost: HTMLElement;
  /** Rendered size in px (the face's size). */
  size: number;
  locale?: string;
  /** Whether the dial may open now (the robot is resting). */
  canOpenDial?: () => boolean;
  /** The user long-pressed a view an agent sent (the robot forgets it). */
  onDismissView?: () => void;
  /** Called on every screen change. */
  onScreen?: (screen: Screen) => void;
  /** The face, to set its mood for an app and point its eyes at the content. */
  face?: FaceHooks;
}

const T = TOKENS;
const C = T.canvas / 2;
/** Where the eyes are on the canvas, for views that open from them. */
const EYES_AT = '50% 46%';

// PROVISORIO: when Fredo (eyes on a soft head, face.json defaults) is small —
// above a view or in the dial's center — it becomes a circle of eyes
// (design/referencia-apps-ojos.png): the head fades out and its round screen
// gets a thin flat border, with an optional progress arc on it. No glow.
const EYES_ONLY = 'fredo-eyes-only';
function installEyesOnlyStyle(): void {
  // Reuse the tag but always refresh its rules (a hot reload keeps the old tag).
  const style = document.getElementById(EYES_ONLY) ?? document.createElement('style');
  style.id = EYES_ONLY;
  style.textContent =
    `.${EYES_ONLY} [data-part="head"] { opacity: 0 !important; }\n` +
    // The circle has its own fill; the face's round screen goes see-through.
    `.${EYES_ONLY} .fredo-face [role="img"] { background: transparent !important; }\n` +
    `[data-fredo-pod] { opacity: 0; transition: opacity ${T.motion.closeMs}ms ${T.motion.ease}; }\n` +
    `.${EYES_ONLY} > [data-fredo-pod] { opacity: 1; }`;
  document.head.append(style);
}
const SVG = 'http://www.w3.org/2000/svg';
const SWIPE_PX = 50;
const TAP_PX = 10;

export class Shell {
  readonly stage: HTMLElement;
  private readonly opts: ShellOptions;
  private readonly faceHost: HTMLElement;
  private readonly dialLayer: HTMLElement;
  private readonly ring: HTMLElement;
  private readonly name: HTMLElement;
  private readonly viewLayer: HTMLElement;
  private readonly podArc: SVGCircleElement;
  private screen: Screen = 'face';
  private apps: AppLike[] = [];
  private items: HTMLElement[] = [];
  private rotation = 0;
  private snapFrame: number | null = null;
  private press: {
    id: number; x: number; y: number; moved: boolean; angle: number; startRotation: number; timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private closeTimer: ReturnType<typeof setTimeout> | undefined;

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
    installEyesOnlyStyle();
    css(this.faceHost, {
      position: 'absolute', inset: '0', transformOrigin: '50% 50%',
      transition: `transform ${T.motion.openMs}ms ${T.motion.spring}, opacity ${T.motion.closeMs}ms ${T.motion.ease}`,
    });
    this.podArc = this.buildPod(k);

    const layer = (z: number) => {
      const e = document.createElement('div');
      css(e, {
        position: 'absolute', left: '0', top: '0', width: `${T.canvas}px`, height: `${T.canvas}px`, transformOrigin: '0 0',
        transform: `scale(${k})`, zIndex: String(z), pointerEvents: 'none',
      });
      this.stage.append(e);
      return e;
    };

    this.dialLayer = layer(2);
    css(this.dialLayer, { opacity: '0', transition: `opacity ${T.motion.closeMs}ms ${T.motion.ease}` });
    this.ring = document.createElement('div');
    css(this.ring, { position: 'absolute', inset: '0' });
    this.name = document.createElement('div');
    css(this.name, {
      position: 'absolute', left: '60px', right: '60px', top: `${T.dial.nameY}px`, textAlign: 'center',
      font: `600 ${T.dial.nameSize}px/1.2 ${T.font.body}`, color: T.color.title, whiteSpace: 'nowrap', overflow: 'hidden',
      textOverflow: 'ellipsis', transition: `opacity 160ms ${T.motion.ease}`,
    });
    this.dialLayer.append(this.ring, this.name);

    this.viewLayer = layer(3);
    css(this.viewLayer, { clipPath: `circle(0px at ${EYES_AT})`, opacity: '0' });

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
    return this.apps[selectedIndex(this.rotation, this.apps.length)];
  }

  /** The saved modules changed (from the hub). */
  setModules(apps: AppLike[]): void {
    const keep = this.selected?.id;
    this.apps = apps;
    const i = apps.findIndex(a => a.id === keep);
    this.rotation = i >= 0 ? i : 0;
    this.buildDial();
    if (this.screen === 'dial' && apps.length === 0) this.close();
    if (this.screen === 'app' && !apps.some(a => a.id === keep)) this.close();
  }

  openDial(): boolean {
    if (this.screen !== 'face' || this.apps.length === 0) return false;
    if (this.opts.canOpenDial && !this.opts.canOpenDial()) return false;
    this.go('dial');
    // The eyes (not the face's center) land in the middle of the dial.
    const k = this.opts.size / T.canvas;
    const eyes = C + (T.pod.eyesY - C) * T.dial.faceScale;
    css(this.faceHost, {
      transform: `translateY(${((C - eyes) * k).toFixed(1)}px) scale(${T.dial.faceScale})`, opacity: '1', pointerEvents: 'none', zIndex: '',
    });
    this.faceHost.classList.add(EYES_ONLY);
    css(this.dialLayer, { opacity: '1', pointerEvents: 'auto' });
    this.layoutDial();
    return true;
  }

  /** Open the app at index i (default: the one at the top). */
  openApp(i = selectedIndex(this.rotation, this.apps.length)): boolean {
    const app = this.apps[i];
    if (this.screen !== 'dial' || !app) return false;
    this.rotateTo(i);
    this.go('app');
    this.opts.face?.show(viewMood(app.view, app.mood));
    this.showContent(app.view);
    this.setProgress(null);
    return true;
  }

  /** Show a view an agent sent (from any screen). progress (0..1) draws an
   *  arc around the circle of eyes; null or undefined removes it. */
  showView(view: ViewLike, progress?: number | null): void {
    this.go('view');
    this.showContent(view);
    this.setProgress(progress ?? null);
  }

  /** The arc around the circle of eyes: 0..1, or null for none. */
  setProgress(progress: number | null): void {
    const p = progress === null ? 0 : Math.max(0, Math.min(1, progress));
    this.podArc.setAttribute('stroke-dasharray', `${(p * 100).toFixed(2)} 100`);
    this.podArc.style.opacity = progress === null ? '0' : '1';
  }

  /** Back to the face, animated. */
  close(): void {
    const was = this.screen;
    if (was === 'face') return;
    this.go('face');
    if (was === 'app' || was === 'view') this.opts.face?.gaze(null);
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
    this.closeTimer = setTimeout(() => this.viewLayer.replaceChildren(), T.motion.closeMs);
  }

  destroy(): void {
    window.removeEventListener('pointermove', this.onMove, true);
    window.removeEventListener('pointerup', this.onUp, true);
    window.removeEventListener('pointercancel', this.onCancel, true);
    clearTimeout(this.closeTimer);
    clearTimeout(this.press?.timer);
    if (this.snapFrame !== null) cancelAnimationFrame(this.snapFrame);
  }

  // ── Views ───────────────────────────────────────────────────────────────────

  private showContent(view: ViewLike): void {
    clearTimeout(this.closeTimer);
    const el = renderView(view, this.opts.locale !== undefined ? { locale: this.opts.locale } : {});
    this.viewLayer.replaceChildren(el);
    // Glanceable: the content is there at once (no staggered rise or counting).
    requestAnimationFrame(() => fitToCircle(el));
    // From the eyes: the view grows out of them while Fredo moves up, small,
    // and keeps watching the content.
    css(this.faceHost, { transform: this.miniFace(), opacity: '1', pointerEvents: 'none', zIndex: '4' });
    this.faceHost.classList.add(EYES_ONLY);
    this.opts.face?.gaze(0, T.view.gazeY);
    css(this.dialLayer, { opacity: '0', pointerEvents: 'none' });
    css(this.viewLayer, { transition: 'none', clipPath: `circle(18px at ${EYES_AT})`, opacity: '0', pointerEvents: 'auto' });
    void this.viewLayer.offsetWidth; // start the transition from the eyes
    css(this.viewLayer, {
      transition: `clip-path ${T.motion.openMs}ms ${T.motion.spring}, opacity 200ms ${T.motion.ease}`,
      clipPath: `circle(${T.canvas}px at ${EYES_AT})`, opacity: '1',
    });
  }

  /** The face's transform above a view: the eyes centered at TOKENS.view.podY. */
  private miniFace(): string {
    const k = this.opts.size / T.canvas;
    const s = T.view.faceScale;
    const eyes = C + (T.pod.eyesY - C) * s; // where the eyes land after scaling around the center
    return `translateY(${((T.view.podY - eyes) * k).toFixed(1)}px) scale(${s})`;
  }

  /** The circle around the eyes (fill, border and progress arc), drawn behind
   *  the face so it scales with it. Shown only while the face is small. */
  private buildPod(k: number): SVGCircleElement {
    const s = T.view.faceScale;
    const unit = 1 / (k * s); // face units per screen px once small
    const R = T.pod.radius / s; // the circle's radius in face units
    const svg = document.createElementNS(SVG, 'svg');
    svg.dataset.fredoPod = '';
    svg.setAttribute('viewBox', `0 0 ${T.canvas} ${T.canvas}`);
    svg.setAttribute('aria-hidden', 'true');
    css(svg, {
      position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible',
    });
    const cy = T.pod.eyesY;
    const circle = (color: string, px: number, fill = 'none') => {
      const c = document.createElementNS(SVG, 'circle');
      const w = px * unit;
      for (const [a, v] of Object.entries({
        cx: C, cy, r: R - w / 2, fill, stroke: color, 'stroke-width': w.toFixed(2),
      })) c.setAttribute(a, String(v));
      svg.append(c);
      return c;
    };
    circle(T.pod.border, T.pod.borderPx, T.pod.fill);
    const arc = circle(T.pod.arc, T.pod.arcPx);
    arc.setAttribute('pathLength', '100');
    arc.setAttribute('stroke-linecap', 'round');
    arc.setAttribute('transform', `rotate(-90 ${C} ${cy})`); // from the top, clockwise
    arc.setAttribute('stroke-dasharray', '0 100');
    css(arc, { opacity: '0', transition: `stroke-dasharray ${T.pod.arcMs}ms ${T.motion.ease}, opacity ${T.pod.arcMs}ms ${T.motion.ease}` });
    this.faceHost.prepend(svg); // behind the eyes
    return arc;
  }

  // ── Dial ────────────────────────────────────────────────────────────────────

  private buildDial(): void {
    this.items = this.apps.map((app, i) => {
      const e = document.createElement('div');
      e.dataset.fredoApp = app.id;
      e.dataset.index = String(i);
      const d = T.dial.item;
      css(e, {
        position: 'absolute', left: '0', top: '0', width: `${d}px`, height: `${d}px`, borderRadius: '50%',
        background: T.color.surface, color: T.color.ink, display: 'flex', alignItems: 'center', justifyContent: 'center',
        cursor: 'pointer', willChange: 'transform',
      });
      if (app.icon) e.append(iconSvg(app.icon, T.dial.iconSize));
      else {
        const m = monogram(app.monogram ?? initials(app.name), d);
        css(m, { background: 'transparent' });
        e.append(m);
      }
      return e;
    });
    this.ring.replaceChildren(...this.items);
    this.layoutDial();
  }

  private layoutDial(): void {
    const n = this.apps.length;
    this.items.forEach((e, i) => {
      const a = itemAngle(i, this.rotation, n);
      const [x, y] = pointAt(a, T.dial.radius, C, C);
      const { scale, opacity } = itemLook(a, n, T.dial.topScale);
      css(e, {
        transform: `translate(${(x - T.dial.item / 2).toFixed(2)}px, ${(y - T.dial.item / 2).toFixed(2)}px) scale(${scale.toFixed(3)})`,
        opacity: String(opacity),
        pointerEvents: opacity > 0.5 ? 'auto' : 'none',
      });
    });
    this.name.textContent = this.selected?.name ?? '';
  }

  private rotateTo(target: number, animate = true): void {
    if (this.snapFrame !== null) cancelAnimationFrame(this.snapFrame);
    this.snapFrame = null;
    const n = this.apps.length;
    if (n === 0) return;
    // Take the short way around.
    let to = target;
    while (to - this.rotation > n / 2) to -= n;
    while (this.rotation - to > n / 2) to += n;
    if (!animate) {
      this.rotation = to;
      this.layoutDial();
      return;
    }
    const from = this.rotation;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / T.motion.snapMs);
      const eased = 1 - (1 - t) ** 3;
      this.rotation = from + (to - from) * eased;
      this.layoutDial();
      this.snapFrame = t < 1 ? requestAnimationFrame(step) : null;
    };
    this.snapFrame = requestAnimationFrame(step);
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
    if (this.screen === 'dial' && this.snapFrame !== null) {
      cancelAnimationFrame(this.snapFrame);
      this.snapFrame = null;
    }
    this.press = {
      id: e.pointerId, x, y, moved: false, angle: angleAt(x, y, C, C), startRotation: this.rotation,
      timer: setTimeout(() => this.onLongPress(), T.motion.longPressMs),
    };
  };

  private onMove = (e: PointerEvent): void => {
    const p = this.press;
    if (!p || e.pointerId !== p.id) return;
    const [x, y] = this.local(e);
    if (!p.moved && Math.hypot(x - p.x, y - p.y) > TAP_PX) {
      p.moved = true;
      clearTimeout(p.timer);
      if (this.screen === 'dial') this.stage.setPointerCapture?.(e.pointerId);
    }
    if (p.moved && this.screen === 'dial' && this.apps.length > 0) {
      // Dragging around the center turns the dial: clockwise brings earlier apps to the top.
      const a = angleAt(x, y, C, C);
      let delta = a - p.angle;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;
      p.angle = a;
      this.rotation -= delta / slotDeg(this.apps.length);
      this.layoutDial();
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
    if (this.screen === 'app' || this.screen === 'view') {
      const dx = x - p.x;
      const dy = y - p.y;
      if (dy > SWIPE_PX && dy > Math.abs(dx)) this.back();
      return;
    }
    if (this.screen !== 'dial') return;
    if (p.moved) {
      this.rotateTo(Math.round(this.rotation));
      return;
    }
    const target = (e.target as HTMLElement | null)?.closest?.('[data-fredo-app]') as HTMLElement | null;
    if (target?.dataset.index !== undefined) this.openApp(Number(target.dataset.index));
  };

  private onCancel = (e: PointerEvent): void => {
    if (!this.press || e.pointerId !== this.press.id) return;
    clearTimeout(this.press.timer);
    this.press = null;
    if (this.screen === 'dial') this.rotateTo(Math.round(this.rotation));
  };

  private onLongPress(): void {
    this.press = null;
    this.back();
  }

  /** The user goes back to the face (long press, swipe down, Escape). */
  private back(): void {
    const was = this.screen;
    if (was === 'face') return;
    this.close();
    if (was === 'view') this.opts.onDismissView?.();
  }

  private onWheel = (e: WheelEvent): void => {
    if (this.screen !== 'dial') return;
    e.preventDefault();
    this.rotateTo(Math.round(this.rotation) + Math.sign(e.deltaY || e.deltaX));
  };

  private onKey = (e: KeyboardEvent): void => {
    const keys: Record<string, () => void> = {
      ArrowUp: () => this.openDial(),
      ArrowRight: () => this.screen === 'dial' && this.rotateTo(Math.round(this.rotation) + 1),
      ArrowLeft: () => this.screen === 'dial' && this.rotateTo(Math.round(this.rotation) - 1),
      Enter: () => this.screen === 'dial' && this.openApp(),
      Escape: () => this.back(),
    };
    const run = keys[e.key];
    if (!run) return;
    e.preventDefault();
    run();
  };

  private go(screen: Screen): void {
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
