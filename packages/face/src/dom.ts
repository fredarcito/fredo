// DOM renderer: builds the face tree once (same structure as the prototype) and,
// on every render, re-applies the inline styles from visualToStyles(). Changes
// animate through the CSS transitions carried in those styles.

import { animation, easing, fontStack, gradient, keyframesCss, textStyle, visualToStyles, type StyleObject } from './css.ts';
import { Motion } from './motion.ts';
import { paletteCss, tones } from './palettes.ts';
import { jellyCss } from './jelly.ts';
import { headPath, pupilOffset } from './compute.ts';
import { t } from './i18n.ts';
import type { ButtonElement, ComponentKind, ExpandSpec, FaceSpec, FaceVisual, Locale, MotionSpec, Pair, StrokeDraw } from './types.ts';
import { COMPONENTS } from './types.ts';

const SVG = 'http://www.w3.org/2000/svg';
const UNITLESS = /^(opacity|fontWeight|zIndex|flex|lineHeight)$/;
let uid = 0;

export interface DomRendererOptions {
  /** Draw the device bezel (accent ring) around the screen, like the prototype. */
  bezel?: boolean;
  /** Build app overlays on first use for expression-only previews. */
  deferComponents?: boolean;
  /** Rendered size in px; omit to fit the container (kept square). */
  size?: number;
  locale?: Locale;
  onPointer?: (gaze: Pair | null) => void;
  onAnswer?: (approved: boolean) => void;
  /** "See more" tapped (true) or the full-text panel tapped (false). */
  onExpand?: (open: boolean) => void;
}

/** DOM for a component's expandable texts (ExpandSpec). */
interface ExpandUi {
  kind: ComponentKind;
  spec: ExpandSpec;
  /** One element per spec text ("rows" = the list's row host). */
  sources: { id: string; el: HTMLElement }[];
  more: HTMLElement;
  panel: HTMLElement;
  full: HTMLElement;
  hint: HTMLElement;
  open: boolean;
  hideTimer: ReturnType<typeof setTimeout> | undefined;
}

/** Same semantics as the prototype runtime: reset, then numbers become px. */
export function applyStyle(el: HTMLElement | SVGElement, style: StyleObject | undefined): void {
  el.style.cssText = '';
  if (!style) return;
  const decl = el.style as unknown as Record<string, string>;
  for (const [k, v] of Object.entries(style)) {
    if (k.startsWith('--')) el.style.setProperty(k, String(v));
    else decl[k] = typeof v === 'number' && !UNITLESS.test(k) ? `${v}px` : String(v);
  }
}

function setStatic(el: HTMLElement | SVGElement, style: StyleObject): void {
  const decl = el.style as unknown as Record<string, string>;
  for (const [k, v] of Object.entries(style)) decl[k] = typeof v === 'number' && !UNITLESS.test(k) ? `${v}px` : String(v);
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, parent: Element | null, style?: StyleObject): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (style) setStatic(el, style);
  parent?.appendChild(el);
  return el;
}

function s<K extends keyof SVGElementTagNameMap>(tag: K, parent: Element | null, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  parent?.appendChild(el);
  return el;
}

const pathD = (points: Pair[]) => points.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join(' ');

export class DomRenderer {
  readonly root: HTMLElement;
  private readonly spec: FaceSpec;
  private readonly opts: DomRendererOptions;
  private readonly lean: HTMLElement;
  private overlaysReady = false;
  private lastEyes: FaceVisual['eyes'] | undefined;
  private readonly motion: Motion;
  private readonly stage: HTMLElement;
  private readonly screen: HTMLElement;
  /** Elements whose inline style is fully driven by visualToStyles, by id. */
  private readonly styled = new Map<string, HTMLElement | SVGElement>();
  private readonly texts = new Map<string, HTMLElement>();
  private readonly buttons: { el: HTMLButtonElement; spec: ButtonElement }[] = [];
  private readonly rowHosts = new Map<ComponentKind, HTMLElement>();
  private readonly rows = new Map<ComponentKind, { el: HTMLElement; time: HTMLElement; label: HTMLElement }[]>();
  private readonly expands: ExpandUi[] = [];
  private resize: ResizeObserver | null = null;
  private locale: Locale;

  constructor(container: HTMLElement, spec: FaceSpec, opts: DomRendererOptions = {}) {
    this.spec = spec;
    this.opts = opts;
    this.locale = opts.locale ?? 'en';
    injectKeyframes(spec);
    const id = ++uid;
    const { canvas } = spec;
    const outer = opts.bezel ? canvas.bezel.size : canvas.size;

    this.root = h('div', container, { position: 'relative', overflow: 'hidden' });
    this.root.className = 'fredo-face';
    this.stage = h('div', this.root, { position: 'absolute', left: '0px', top: '0px', width: `${outer}px`, height: `${outer}px`, transformOrigin: '0 0' });

    const host = opts.bezel ? this.track('bezel', h('div', this.stage)) : this.stage;
    this.screen = h('div', host, {
      position: 'relative', width: `${canvas.size}px`, height: `${canvas.size}px`, borderRadius: '50%',
      background: gradient(canvas.background), overflow: 'hidden',
      fontFamily: `'${spec.typography.fonts.body.family}', ${spec.typography.fonts.body.fallback}`, color: canvas.textColor,
    });
    this.screen.setAttribute('role', 'img');

    // ── Face (everything that moves with the head) ──
    const breath = h('div', this.screen, { position: 'absolute', inset: '0' });
    breath.className = 'fredo-breath';
    this.lean = h('div', breath, { position: 'absolute', inset: '0' });
    this.lean.className = 'fredo-lean';
    const body = h('div', this.lean, { position: 'absolute', inset: '0', transformOrigin: '50% 47%' });
    const face = this.track('face', h('div', body));
    this.motion = new Motion(body, this.buildHead(face, id));
    this.track('blushL', h('div', face));
    this.track('blushR', h('div', face));
    this.track('browL', h('div', face));
    this.track('browR', h('div', face));
    for (const side of ['L', 'R'] as const) {
      const eye = this.track(`eye${side}`, h('div', face));
      const pupil = this.track(`pupil${side}`, h('div', eye));
      this.track(`iris${side}`, h('div', pupil));
      this.track(`highlight${side}`, h('div', eye));
      this.track(`lid${side}`, h('div', eye));
      this.track(`low${side}`, h('div', eye));
    }
    this.buildStars(face, id);
    this.buildGears(face);
    this.buildClosedArcs(face);
    this.track('mouth', h('div', face));
    this.track('tongue', h('div', face));
    this.buildSparks(face);
    for (const part of ['laugh','flush','round']) {
      h('div', face).className = 'fredo-detail fredo-' + part;
    }

    const arc = s('svg', face, { class: 'fredo-arch', viewBox: '0 0 80 30', 'aria-hidden': 'true' });
    s('path', arc, { d: 'M8 23 Q35 -2 70 13', stroke: '#70edff', 'stroke-width': 8, fill: 'none', 'stroke-linecap': 'round' });
    const yawn = s('svg', face, { class: 'fredo-yawn', viewBox: '0 0 60 50', 'aria-hidden': 'true' });
    s('path', yawn, { d: 'M3 23 C3 6 21 3 30 5 C44 3 57 10 57 23 C57 34 48 46 30 46 C12 46 3 34 3 23Z', fill: '#010412' });
    s('path', yawn, { d: 'M12 37 Q26 26 47 38 Q41 45 30 45 Q19 45 12 37', fill: '#fc859c' });
    for (const side of ['first','second']) {
      const heart = s('svg', face, { class: 'fredo-heart ' + side, viewBox: '0 0 48 44', 'aria-hidden': 'true' });
      s('path', heart, { d: 'M24 42 C18 36 2 26 2 14 C2 1 18 -2 24 9 C30 -2 46 1 46 14 C46 26 30 36 24 42Z', fill: '#ff6389' });
      s('path', heart, { d: 'M9 14 Q9 9 15 8', fill: 'none', stroke: '#ffccd4', 'stroke-width': 3, 'stroke-linecap': 'round' });
    }

    // ── Component overlays ──
    if (!opts.deferComponents) this.buildOverlays();

    // ── Pointer: gaze follows the mouse over the screen ──
    this.screen.addEventListener('mousemove', e => {
      const r = this.screen.getBoundingClientRect();
      const clamp = (v: number) => Math.max(-1, Math.min(1, v));
      this.opts.onPointer?.([clamp(((e.clientX - r.left) / r.width) * 2 - 1), clamp(((e.clientY - r.top) / r.height) * 2 - 1)]);
    });
    this.screen.addEventListener('mouseleave', () => this.opts.onPointer?.(null));

    this.setLocale(this.locale);
    this.layout(container);
  }

  /**
   * The attention move (motion.attention), added on top of whatever the face is
   * doing (composite add), so it never changes the emotion. The look itself
   * (gaze) is the engine's.
   */
  attention(a: MotionSpec['attention'], squash: Pair): void {
    const face = this.styled.get('face');
    if (!face || typeof face.animate !== 'function') return;
    const add = { composite: 'add' as CompositeOperation, easing: 'ease-in-out' };
    for (let i = 0; i < a.hops; i++) {
      face.animate([
        { transform: 'translateY(0px)' },
        { transform: `translateY(${-a.hopPx}px)`, offset: 0.45 },
        { transform: `translateY(0px) scale(${squash[0]}, ${squash[1]})`, offset: 0.8 },
        { transform: 'translateY(0px)' },
      ], { ...add, duration: a.hopMs, delay: i * a.hopMs });
    }
    const lookAt = a.hops * a.hopMs;
    face.animate([
      { transform: 'rotate(0deg)' },
      { transform: `rotate(${a.tiltDeg}deg)`, offset: 0.3 },
      { transform: `rotate(${a.tiltDeg}deg)`, offset: 0.7 },
      { transform: 'rotate(0deg)' },
    ], { ...add, duration: a.lookMs, delay: lookAt });
    const blinkAt = lookAt + a.lookMs;
    for (const side of ['L', 'R']) {
      const lid = this.styled.get(`lid${side}`);
      if (!lid) continue;
      for (let i = 0; i < a.blinks; i++) {
        // Only the closed frame: open before and after is whatever the emotion has.
        lid.animate([{ top: '0%', offset: 0.5 }], {
          duration: a.blinkMs, delay: blinkAt + i * (a.blinkMs + a.blinkGapMs), easing: 'ease-in-out',
        });
      }
    }
  }

  private track<T extends HTMLElement | SVGElement>(id: string, el: T): T {
    this.styled.set(id, el);
    el.dataset.part = id; // names each part in the DOM (for hosts and tests)
    return el;
  }

  private layout(container: HTMLElement): void {
    const outer = this.opts.bezel ? this.spec.canvas.bezel.size : this.spec.canvas.size;
    const apply = (size: number) => {
      this.root.style.width = `${size}px`;
      this.root.style.height = `${size}px`;
      this.stage.style.transform = size === outer ? 'none' : `scale(${size / outer})`;
    };
    if (this.opts.size !== undefined) return apply(this.opts.size);
    const fit = () => {
      const r = container.getBoundingClientRect();
      const size = Math.min(r.width || outer, r.height || r.width || outer);
      apply(size);
    };
    fit();
    if (typeof ResizeObserver !== 'undefined') {
      this.resize = new ResizeObserver(fit);
      this.resize.observe(container);
    }
  }

  private buildHead(parent: HTMLElement, id: number): SVGSVGElement {
    const L = this.spec.layers.head;
    const size = this.spec.canvas.size;
    const svg = this.track('head', s('svg', parent, { width: size, height: size, viewBox: `0 0 ${size} ${size}`, 'aria-hidden': 'true' }));
    // CSS angle → SVG gradient vector (180° = top to bottom).
    const rad = (L.fill.angle * Math.PI) / 180;
    const dx = Math.sin(rad) / 2;
    const dy = -Math.cos(rad) / 2;
    const grad = s('linearGradient', s('defs', svg), { id: `fredo-head-${id}`, x1: 0.5 - dx, y1: 0.5 - dy, x2: 0.5 + dx, y2: 0.5 + dy });
    for (const st of L.fill.stops) s('stop', grad, { offset: st.at / 100, 'stop-color': st.color });
    const d = headPath(L, 160);
    const defs = s('defs', svg);
    const clip = `fredo-clip-${id}`;
    s('path', s('clipPath', defs, { id: clip }), { d });
    const body = s('g', svg, { 'clip-path': `url(#${clip})` });
    s('path', body, { d, fill: `url(#fredo-head-${id})` });
    for (const [blur, width, alpha] of [[13, 24, .28], [4, 5, .48]] as const) {
      const filter = `fredo-rim-${id}-${blur}`;
      s('feGaussianBlur', s('filter', defs, { id: filter }), { stdDeviation: blur });
      s('path', body, { d, fill: 'none', stroke: L.stroke.color, 'stroke-width': width,
        opacity: alpha, filter: `url(#${filter})` });
    }
    s('path', svg, { d, fill: 'none', stroke: L.stroke.color, 'stroke-width': L.stroke.width, opacity: L.stroke.alpha ?? 1 });
    s('path', body, { d: 'M267 67 Q292 60 303 81 M308 95 l0 1', class: 'fredo-glint', stroke: '#65ffe1', fill: 'none',
      'stroke-width': 7, 'stroke-linecap': 'round', style: 'filter:drop-shadow(0 0 5px var(--glint-glow,#00efd4))' });
    return svg;
  }

  private buildStars(parent: HTMLElement, id: number): void {
    const L = this.spec.layers.stars;
    const size = this.spec.canvas.size;
    const svg = this.track('stars', s('svg', parent, { width: size, height: size, viewBox: `0 0 ${size} ${size}`, 'aria-hidden': 'true' }));
    const grad = s('radialGradient', s('defs', svg), { id: `fredo-star-${id}`, cx: (L.fill.at?.[0] ?? 50) / 100, cy: (L.fill.at?.[1] ?? 50) / 100, r: (L.fill.radius ?? 50) / 100 });
    for (const st of L.fill.stops) s('stop', grad, { offset: st.at / 100, 'stop-color': st.color });
    for (const poly of L.polygons) {
      s('polygon', svg, {
        points: poly.map(p => p.join(',')).join(' '), fill: `url(#fredo-star-${id})`,
        stroke: L.stroke.color, 'stroke-width': L.stroke.width, 'stroke-linejoin': 'round',
      });
    }
  }

  private buildGears(parent: HTMLElement): void {
    const L = this.spec.layers.gears;
    const svg = this.track('gears', s('svg', parent, { width: L.size, height: L.size, viewBox: `0 0 ${L.size} ${L.size}`, 'aria-hidden': 'true' }));
    for (const g of L.gears) {
      const group = s('g', svg);
      setStatic(group, { transformOrigin: `${g.center[0]}px ${g.center[1]}px`, animation: animation(this.spec, g.animation) });
      s('polygon', group, { points: g.polygon.map(p => p.join(',')).join(' '), fill: L.color });
      s('circle', group, { cx: g.center[0], cy: g.center[1], r: g.hole, fill: L.holeColor });
    }
  }

  private buildClosedArcs(parent: HTMLElement): void {
    const L = this.spec.layers.closedArcs;
    const size = this.spec.canvas.size;
    const svg = this.track('closedArcs', s('svg', parent, { width: size, height: size, viewBox: `0 0 ${size} ${size}`, 'aria-hidden': 'true' }));
    const g = this.track('closedArcsStroke', s('g', svg, { fill: 'none', 'stroke-linecap': 'round' }));
    for (const p of L.paths) {
      if (!p.mouth) continue; // Eye contours now animate directly.
      const path = s('path', g, { d: `M${p.from[0]} ${p.from[1]} Q${p.ctrl[0]} ${p.ctrl[1]} ${p.to[0]} ${p.to[1]}`, 'stroke-width': p.width });
      if (p.mouth) this.track('closedArcsMouth', path);
    }
  }

  private buildSparks(parent: HTMLElement): void {
    const L = this.spec.layers.sparks;
    const host = this.track('sparks', h('div', parent));
    for (const l of L.lines) {
      h('span', host, {
        position: 'absolute', left: `${l.x}px`, top: `${l.y}px`, width: `${l.w}px`, height: `${l.h}px`,
        borderRadius: `${L.radius}px`, background: L.color, transform: `rotate(${l.rot}deg)`,
      });
    }
  }

  private strokeSvg(parent: Element, w: number, h: number, strokes: StrokeDraw[], idFor: (i: number) => string): void {
    const svg = s('svg', parent, { width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' });
    strokes.forEach((st, i) => {
      this.track(idFor(i), s('path', svg, {
        d: pathD(st.points), stroke: st.color, 'stroke-width': st.width, fill: 'none',
        'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': st.dash,
      }));
    });
  }

  private buildComponent(kind: ComponentKind): void {
    const cs = this.spec.components[kind];
    const size = this.spec.canvas.size;
    const ov = this.track(`ov.${kind}`, h('div', this.screen));
    ov.dataset.component = kind;
    for (const el of cs.elements) {
      const id = `${kind}.${el.id}`;
      switch (el.kind) {
        case 'text':
          this.texts.set(id, this.track(id, h('p', ov)));
          break;
        case 'ripple':
          this.track(id, h('div', ov));
          break;
        case 'stroke': {
          const svg = s('svg', ov, { width: size, height: size, viewBox: `0 0 ${size} ${size}`, 'aria-hidden': 'true' });
          setStatic(svg, { position: 'absolute', left: '0px', top: '0px' });
          this.track(id, s('path', svg, {
            d: pathD(el.points), stroke: el.color, 'stroke-width': el.width, fill: 'none',
            'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': el.dash,
          }));
          break;
        }
        case 'button': {
          const btn = h('button', ov, {
            position: 'absolute', left: `${el.x}px`, top: `${el.y}px`, width: `${el.size}px`, height: `${el.size}px`,
            borderRadius: `${el.size / 2}px`, border: '0', background: 'transparent', cursor: 'pointer', padding: '0',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          });
          btn.type = 'button';
          btn.dataset.answer = el.answer ? 'yes' : 'no';
          btn.addEventListener('click', ev => { ev.stopPropagation(); this.opts.onAnswer?.(el.answer); });
          this.strokeSvg(btn, el.icon.w, el.icon.h, el.icon.strokes, i => `${kind}.${el.id}${i}`);
          this.buttons.push({ el: btn, spec: el });
          break;
        }
        case 'progress': {
          const svg = s('svg', ov, { width: size, height: size, viewBox: `0 0 ${size} ${size}`, 'aria-hidden': 'true' });
          this.track(id, s('circle', svg, {
            cx: el.cx, cy: el.cy, r: el.r, fill: 'none', stroke: el.color, 'stroke-width': el.width,
            'stroke-linecap': 'round', 'stroke-dasharray': el.dash, transform: `rotate(${el.startDeg} ${el.cx} ${el.cy})`,
          }));
          break;
        }
        case 'rows': {
          const host = h('div', ov, {
            position: 'absolute', left: `${el.x}px`, width: `${el.w}px`, top: `${el.y}px`,
            display: 'flex', flexDirection: 'column', gap: `${el.gap}px`,
          });
          this.rowHosts.set(kind, host);
          this.rows.set(kind, []);
          break;
        }
        case 'bars': {
          const host = h('div', ov, {
            position: 'absolute', left: `${el.x}px`, width: `${el.w}px`, top: `${el.y}px`, height: `${el.h}px`,
            display: 'flex', gap: `${el.gap}px`, alignItems: 'center', justifyContent: 'center',
          });
          el.heights.forEach((_, i) => this.track(`${kind}.bar${i}`, h('span', host)));
          break;
        }
      }
    }
  }

  private buildExpand(kind: ComponentKind): void {
    const spec = this.spec.components[kind].expand;
    if (!spec) return;
    const sources = spec.texts.flatMap(id => {
      const el = id === 'rows' ? this.rowHosts.get(kind) : this.texts.get(`${kind}.${id}`);
      return el ? [{ id, el }] : [];
    });
    if (sources.length === 0) return;
    const { panel: p, motion: m } = spec;
    const ease = easing(this.spec, m.easing);
    const more = h('div', this.screen, {
      ...textStyle(this.spec, spec.more.style),
      position: 'absolute', left: '0px', right: '0px', zIndex: '4', display: 'none', textAlign: 'center', cursor: 'pointer',
    });
    more.setAttribute('role', 'button');
    const panel = h('div', this.screen, {
      ...textStyle(this.spec, p.style),
      position: 'absolute', boxSizing: 'border-box', zIndex: '5', display: 'none', overflowY: 'auto', cursor: 'pointer',
      background: p.background, borderRadius: `${p.radius}px`, padding: `${p.padY}px ${p.padX}px`,
      lineHeight: String(p.lineHeight), textAlign: 'left', wordBreak: 'break-word', whiteSpace: 'pre-wrap',
      transition: ['left', 'top', 'width', 'height'].map(prop => `${prop} ${m.ms}ms ${ease}`).join(', '),
    });
    panel.setAttribute('role', 'dialog');
    const full = h('div', panel, { opacity: '0', transition: `opacity ${m.textFadeMs}ms ease ${m.textDelayMs}ms` });
    const hint = h('div', panel, {
      ...textStyle(this.spec, spec.hint.style),
      fontFamily: fontStack(this.spec, spec.hint.style.font), // the panel's own font would win otherwise
      marginTop: `${spec.hint.gap}px`, textAlign: 'center', whiteSpace: 'normal',
    });
    const ui: ExpandUi = { kind, spec, sources, more, panel, full, hint, open: false, hideTimer: undefined };
    // A tap on a cut text opens the panel; on a whole text it falls through (e.g. closes a card).
    const open = (ev: Event) => {
      if (!this.isExpandCut(ui)) return;
      ev.stopPropagation();
      this.opts.onExpand?.(true);
    };
    more.addEventListener('click', open);
    for (const src of sources) src.el.addEventListener('click', open);
    panel.addEventListener('click', ev => {
      ev.stopPropagation();
      this.opts.onExpand?.(false);
    });
    this.expands.push(ui);
  }

  /** Elements whose overflow decides whether "See more" shows. */
  private cutTargets(ui: ExpandUi): HTMLElement[] {
    return ui.sources.flatMap(({ id, el }) =>
      id === 'rows' ? (this.rows.get(ui.kind) ?? []).map(r => r.label) : [el]);
  }

  private isExpandCut(ui: ExpandUi): boolean {
    return this.cutTargets(ui).some(isCut);
  }

  /** Full texts, one paragraph per source (rows: one line per item). */
  private fillPanel(ui: ExpandUi): void {
    ui.full.replaceChildren();
    ui.sources.forEach(({ id, el }, i) => {
      const text = id === 'rows'
        ? (this.rows.get(ui.kind) ?? []).map(r => `${r.time.textContent ?? ''}  ${r.label.textContent ?? ''}`).join('\n')
        : el.textContent ?? '';
      if (!text) return;
      h('div', ui.full, i > 0 && ui.full.childElementCount > 0 ? { marginTop: `${ui.spec.hint.gap}px` } : {}).textContent = text;
    });
  }

  /** "See more" under a cut text, and the full-text panel opening or closing. */
  private renderExpand(ui: ExpandUi, v: FaceVisual, styles: Record<string, StyleObject>): void {
    const cv = v.components[ui.kind];
    const { more, panel, full, spec } = ui;
    const cut = cv.active && this.isExpandCut(ui);
    for (const t of this.cutTargets(ui)) t.style.cursor = cut ? 'pointer' : '';

    // The link sits under the last text and follows its rise (opacity, offset and timing).
    const last = ui.sources[ui.sources.length - 1]!;
    const anchor = last.id === 'rows' ? this.rows.get(ui.kind)?.at(-1)?.el ?? last.el : last.el;
    const anchorKey = last.id === 'rows' ? `${ui.kind}.row${(this.rows.get(ui.kind)?.length ?? 1) - 1}` : `${ui.kind}.${last.id}`;
    const showMore = cut && !cv.expanded;
    more.style.display = showMore ? 'block' : 'none';
    if (showMore) {
      const ts = styles[anchorKey] ?? {};
      more.style.top = `${offsetIn(anchor, this.screen).top + anchor.offsetHeight + spec.more.gap}px`;
      for (const k of ['opacity', 'transform', 'transition'] as const) {
        const value = ts[k];
        more.style[k] = value === undefined ? '' : String(value);
      }
    }

    const box = () => ({ ...offsetIn(last.el, this.screen), width: last.el.offsetWidth, height: last.el.offsetHeight });
    const place = (b: { left: number; top: number; width: number; height: number }) =>
      Object.assign(panel.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });

    // The component's own texts hide behind the open panel (wider ones would peek out at its sides).
    const hideTexts = cv.active && cv.expanded;
    for (const [id, el] of this.texts) if (id.startsWith(`${ui.kind}.`)) el.style.visibility = hideTexts ? 'hidden' : '';
    const rowHost = this.rowHosts.get(ui.kind);
    if (rowHost) rowHost.style.visibility = hideTexts ? 'hidden' : '';

    if (!cv.active) {
      // Component gone: close at once.
      clearTimeout(ui.hideTimer);
      ui.open = false;
      panel.style.display = 'none';
      full.style.opacity = '0';
      return;
    }
    if (cv.expanded && !ui.open) {
      ui.open = true;
      clearTimeout(ui.hideTimer);
      this.fillPanel(ui);
      panel.scrollTop = 0;
      place(box());
      panel.style.display = 'block';
      void panel.offsetWidth; // start the transition from the text box
      const p = spec.panel;
      const size = this.spec.canvas.size;
      place({ left: p.left, top: p.top, width: size - p.left - p.right, height: size - p.top - p.bottom });
      full.style.opacity = '1';
    } else if (!cv.expanded && ui.open) {
      ui.open = false;
      full.style.opacity = '0';
      place(box());
      ui.hideTimer = setTimeout(() => {
        if (!ui.open) panel.style.display = 'none';
      }, spec.motion.ms);
    }
  }

  /** Make sure the list has one DOM row per item (rows are the only dynamic count). */
  private syncRows(kind: ComponentKind, v: FaceVisual): void {
    const host = this.rowHosts.get(kind);
    const rows = this.rows.get(kind);
    const el = this.spec.components[kind].elements.find(e => e.kind === 'rows');
    if (!host || !rows || !el || el.kind !== 'rows') return;
    const data = v.components[kind].rows;
    while (rows.length > data.length) rows.pop()?.el.remove();
    while (rows.length < data.length) {
      const row = h('div', host);
      const time = h('span', row, { ...textStyle(this.spec, el.time), flexShrink: '0' });
      // minWidth 0 lets a long label shrink and end in "…" (maxLines).
      const label = h('span', row, { ...textStyle(this.spec, el.label), minWidth: '0' });
      rows.push({ el: row, time, label });
      this.styled.set(`${kind}.row${rows.length - 1}`, row);
    }
    data.forEach((r, i) => {
      const row = rows[i]!;
      if (row.time.textContent !== r.item.time) row.time.textContent = r.item.time;
      if (row.label.textContent !== r.item.label) row.label.textContent = r.item.label;
    });
  }

  /** Opacity of the whole screen (e.g. dimmed while offline). */
  setOpacity(opacity: number): void {
    this.screen.style.opacity = String(opacity);
  }

  setLocale(locale: Locale): void {
    this.locale = locale;
    this.screen.setAttribute('aria-label', t(locale, 'faceLabel'));
    for (const b of this.buttons) b.el.setAttribute('aria-label', t(locale, b.spec.answer ? 'approve' : 'deny'));
    for (const ui of this.expands) {
      ui.more.textContent = t(locale, 'more');
      ui.hint.textContent = t(locale, 'back');
    }
  }

  private buildOverlays(): void {
    for (const kind of COMPONENTS) this.buildComponent(kind);
    for (const kind of COMPONENTS) this.buildExpand(kind);
    this.overlaysReady = true;
  }

  private orient(mode: string, gaze: Pair | null): void {
    const [x, y] = mode === 'neutral' && !this.root.dataset.gesture && gaze ? gaze : [0, 0];
    this.lean.style.transform = `translate(${x * 8}px,${y * 6}px) rotate(${x * 5}deg)`;
  }

  render(v: FaceVisual, gaze: Pair | null = null): void {
    this.lastEyes = v.eyes;
    this.orient(v.mode, gaze);
    if (!this.overlaysReady && !v.isEmotion) {
      this.buildOverlays();
      this.setLocale(this.locale);
    }
    if (this.overlaysReady) for (const kind of COMPONENTS) {
      this.syncRows(kind, v);
      for (const tv of v.components[kind].texts) {
        const el = this.texts.get(`${kind}.${tv.id}`);
        if (el && el.textContent !== tv.text) el.textContent = tv.text;
      }
    }
    this.root.toggleAttribute('data-emotion', v.isEmotion);
    if (this.root.dataset.mode !== v.mode) this.root.dataset.mode = v.mode;
    const expression = this.root.dataset.gesture ?? this.root.dataset.sleep ?? v.mode;
    const tone = tones.get(expression);
    if (tone) this.root.dataset.tone = tone;
    else delete this.root.dataset.tone;
    this.root.toggleAttribute('data-neon', v.isEmotion && v.eyes[0].fill === this.spec.styles.eyes.neon.fill);
    this.motion.play(expression);
    this.styled.get('gears')!.toggleAttribute('data-inactive', !v.layers.gears.opacity);
    const styles = visualToStyles(this.spec, v, this.overlaysReady);
    for (const [id, el] of this.styled) applyStyle(el, styles[id]);
    for (const b of this.buttons) b.el.tabIndex = v.components.ask.interactive ? 0 : -1;
    for (const ui of this.expands) this.renderExpand(ui, v, styles);
  }

  // Pointer events do not change any component, geometry or paint.
  follow(mode: string, gaze: Pair): void {
    this.orient(mode, gaze);
    const emo = this.spec.emotions[mode as keyof FaceSpec['emotions']];
    if (!emo || !this.lastEyes) return;
    const g = this.spec.motion.gaze;
    const x = gaze[0] * g.pupilX, y = gaze[1] * g.pupilY;
    for (const side of ['L', 'R']) {
      const angle = (side === 'L' ? emo.brows.left : emo.brows.right).rot;
      const e = this.lastEyes[side === 'L' ? 0 : 1];
      const [dx, dy] = pupilOffset(e.w, e.h, e.pupil.d, e.pupil.topPct,
        x + emo.pupils.offset[0], y + emo.pupils.offset[1]);
      this.styled.get('pupil' + side)!.style.transform = `translate(${dx}px,${dy}px)`;
      this.styled.get('brow' + side)!.style.transform =
        `translate(${x * g.browFactor}px,${y * g.browFactor}px) rotate(${angle}deg)`;
    }
  }

  destroy(): void {
    this.motion.stop();
    for (const ui of this.expands) clearTimeout(ui.hideTimer);
    this.resize?.disconnect();
    this.root.remove();
  }
}

/** The text overflows its clamp (maxLines: extra lines, or a single line cut). */
/** Position of `el` relative to `root` (offsetParent chain). */
function offsetIn(el: HTMLElement, root: HTMLElement): { left: number; top: number } {
  let left = 0;
  let top = 0;
  for (let n: HTMLElement | null = el; n && n !== root; n = n.offsetParent as HTMLElement | null) {
    left += n.offsetLeft;
    top += n.offsetTop;
  }
  return { left, top };
}

function isCut(el: HTMLElement): boolean {
  return el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
}

function injectKeyframes(spec: FaceSpec): void {
  if (typeof document === 'undefined' || document.getElementById('fredo-face-keyframes')) return;
  const style = document.createElement('style');
  style.id = 'fredo-face-keyframes';
  style.textContent = keyframesCss(spec) + jellyCss + paletteCss;
  document.head.appendChild(style);
}
