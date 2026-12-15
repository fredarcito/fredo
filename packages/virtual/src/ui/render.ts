// Renders a view (a flat spec from @fredo/ui's catalog) to DOM on the face's
// 404 canvas. The hub has validated it already; this stays tolerant anyway
// (unknown types are skipped). Styles: PROVISORIO, see tokens.ts.

import { iconNode } from '@fredo/ui';
import { TOKENS } from './tokens.ts';

type Size = 'sm' | 'md' | 'lg';
type Tone = 'neutral' | 'good' | 'bad' | 'info';

/** A view as the robot receives it (props and children may be omitted). */
export interface ViewLike {
  root: string;
  elements: Record<string, { type: string; props?: Record<string, unknown> | undefined; children?: string[] | undefined }>;
}

export interface RenderOptions {
  /** Apps share the top rim with Fredo instead of reserving a separate header. */
  rim?: boolean;
  /** For number formatting (e.g. "es-AR"). */
  locale?: string;
}

const SVG = 'http://www.w3.org/2000/svg';
const T = TOKENS;

type Css = Partial<Record<string, string | number>>;

function el(tag: string, style: Css = {}, text?: string): HTMLElement {
  const e = document.createElement(tag);
  css(e, style);
  if (text !== undefined) e.textContent = text;
  return e;
}

export function css(e: Element, style: Css): void {
  const s = (e as HTMLElement).style;
  for (const [k, v] of Object.entries(style)) {
    if (v === undefined) continue;
    s.setProperty(k.replace(/[A-Z]/g, m => `-${m.toLowerCase()}`), typeof v === 'number' ? `${v}px` : v);
  }
}

const oneLine: Css = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' };
const lines = (n: number): Css => ({
  display: '-webkit-box', WebkitLineClamp: String(n), WebkitBoxOrient: 'vertical', overflow: 'hidden', maxWidth: '100%',
});

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const size = (v: unknown, fallback: Size): Size => (v === 'sm' || v === 'md' || v === 'lg' ? v : fallback);
const tone = (v: unknown, fallback: Tone = 'neutral'): Tone =>
  v === 'neutral' || v === 'good' || v === 'bad' || v === 'info' ? v : fallback;

/** An icon by Lucide name as an SVG (stroke = currentColor). */
export function iconSvg(name: string, px: number): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({
    width: px, height: px, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
  })) svg.setAttribute(k, String(v));
  for (const [tag, attrs] of iconNode(name) ?? []) {
    const child = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined) child.setAttribute(k, String(v));
    svg.append(child);
  }
  css(svg, { display: 'block', flex: 'none' });
  return svg;
}

export function formatNumber(value: number, decimals: number | undefined, locale?: string): string {
  const opts: Intl.NumberFormatOptions =
    decimals === undefined ? { maximumFractionDigits: 6 } : { minimumFractionDigits: decimals, maximumFractionDigits: decimals };
  try {
    return new Intl.NumberFormat(locale, opts).format(value);
  } catch {
    return new Intl.NumberFormat('en', opts).format(value);
  }
}

function sparkline(points: number[], toneName: string, fill = false, dot = false): SVGSVGElement {
  const { w, h, stroke } = T.size.sparkline;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const pad = stroke;
  const xy = points.map((p, i) => [
    pad + (i * (w - 2 * pad)) / (points.length - 1),
    pad + (h - 2 * pad) * (1 - (p - min) / span),
  ]);
  const t: Tone =
    toneName === 'auto' || toneName === '' ? (points.at(-1)! >= points[0]! ? 'good' : 'bad') : tone(toneName);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const color = T.tone[t];
  if (fill) {
    // The area under the line, fading down: a fill of the chart, not a glow.
    const id = `fredo-area-${++areaIds}`;
    const defs = document.createElementNS(SVG, 'defs');
    const grad = document.createElementNS(SVG, 'linearGradient');
    for (const [k, v] of Object.entries({ id, x1: 0, y1: 0, x2: 0, y2: 1 })) grad.setAttribute(k, String(v));
    for (const [offset, opacity] of [[0, T.size.sparkline.fillOpacity], [1, 0]] as const) {
      const stop = document.createElementNS(SVG, 'stop');
      stop.setAttribute('offset', String(offset));
      stop.setAttribute('stop-color', color);
      stop.setAttribute('stop-opacity', String(opacity));
      grad.append(stop);
    }
    defs.append(grad);
    const area = document.createElementNS(SVG, 'polygon');
    const pts = [...xy, [xy.at(-1)![0], h], [xy[0]![0], h]];
    area.setAttribute('points', pts.map(([x, y]) => `${x!.toFixed(1)},${y!.toFixed(1)}`).join(' '));
    area.setAttribute('fill', `url(#${id})`);
    area.dataset.fredoArea = '';
    svg.append(defs, area);
  }
  const line = document.createElementNS(SVG, 'polyline');
  line.setAttribute('points', xy.map(([x, y]) => `${x!.toFixed(1)},${y!.toFixed(1)}`).join(' '));
  for (const [k, v] of Object.entries({
    fill: 'none', stroke: color, 'stroke-width': stroke, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
  })) line.setAttribute(k, String(v));
  svg.append(line);
  if (dot) {
    const [x, y] = xy.at(-1)!;
    const c = document.createElementNS(SVG, 'circle');
    for (const [k, v] of Object.entries({ cx: x!, cy: y!, r: T.size.sparkline.dot, fill: color })) c.setAttribute(k, String(v));
    c.dataset.fredoDot = '';
    svg.append(c);
  }
  css(svg, { display: 'block', flex: 'none', overflow: 'visible' });
  return svg;
}
let areaIds = 0;

function component(type: string, p: Record<string, unknown>, opts: RenderOptions): HTMLElement | null {
  switch (type) {
    case 'title':
      return el('div', { ...oneLine, font: `700 ${T.size.title}px/1.15 ${T.font.display}`, color: T.color.title }, str(p.text));
    case 'label':
      return el('div', {
        ...oneLine, font: `600 ${T.size.label}px/1.3 ${T.font.body}`, letterSpacing: '0.14em', textTransform: 'uppercase',
        color: opts.rim ? `var(--app-accent, ${T.color.label})` : T.color.label,
      }, str(p.text));
    case 'text':
      return el('div', { ...lines(2), font: `${T.size.minWeight} ${T.size.text}px/1.35 ${T.font.body}`, color: T.color.text }, str(p.text));
    case 'number': {
      const px = T.size.number[size(p.size, 'lg')];
      const e = el('div', {
        ...oneLine, font: `700 ${px}px/1.05 ${T.font.display}`, color: T.color.title, fontVariantNumeric: 'tabular-nums',
        letterSpacing: '-0.01em',
      });
      const prefix = str(p.prefix);
      const unit = str(p.unit);
      // Prefix and unit are smaller than the digits, but never below the minimum.
      const small = (em: number) => `max(${T.size.minText.secondary}px, ${em}em)`;
      if (prefix) e.append(el('span', { fontSize: small(0.6), marginRight: '0.08em', color: T.color.text }, prefix));
      const value = num(p.value);
      const decimals = typeof p.decimals === 'number' ? p.decimals : undefined;
      e.append(el('span', {}, formatNumber(value, decimals, opts.locale)));
      if (unit) e.append(el('span', { fontSize: small(0.45), marginLeft: '0.2em', color: T.color.text }, unit));
      return e;
    }
    case 'delta': {
      const v = num(p.value);
      const t: Tone = v > 0 ? 'good' : v < 0 ? 'bad' : 'neutral';
      const pct = p.format !== 'number';
      const decimals = typeof p.decimals === 'number' ? p.decimals : 1;
      const e = el('div', {
        display: 'flex', alignItems: 'center', gap: 4, font: `600 ${T.size.delta}px/1.2 ${T.font.body}`,
        color: T.tone[t], fontVariantNumeric: 'tabular-nums',
      });
      e.append(iconSvg(v > 0 ? 'trending-up' : v < 0 ? 'trending-down' : 'minus', T.size.delta + 2));
      e.append(document.createTextNode(`${v > 0 ? '+' : v < 0 ? '−' : ''}${formatNumber(Math.abs(v), decimals, opts.locale)}${pct ? '%' : ''}`));
      return e;
    }
    case 'sparkline': {
      const points = Array.isArray(p.points) ? p.points.filter((x): x is number => typeof x === 'number') : [];
      if (points.length < 2) return null;
      const wrap = el('div', { display: 'flex', justifyContent: 'center' });
      wrap.append(sparkline(points, str(p.tone, 'auto'), p.fill === true, p.dot === true));
      return wrap;
    }
    case 'tag': {
      const t = tone(p.tone);
      return el('div', {
        ...oneLine, font: `600 ${T.size.tag}px/1 ${T.font.body}`, letterSpacing: '0.08em', textTransform: 'uppercase',
        color: T.tone[t], background: `color-mix(in srgb, ${T.tone[t]} 16%, transparent)`, padding: '6px 10px',
        borderRadius: '999px', flex: 'none',
      }, str(p.text));
    }
    case 'buttons': {
      const items = Array.isArray(p.items) ? (p.items as Array<{ label?: unknown; icon?: unknown; tone?: unknown }>).slice(0, 3) : [];
      const row = el('div', { display: 'flex', gap: 12, justifyContent: 'center', alignItems: 'center' });
      for (const item of items) {
        const t = tone(item.tone);
        const label = str(item.label);
        const icon = str(item.icon);
        const round = label === '' && icon !== '';
        const { d } = T.size.iconButton;
        const b = el('button', {
          ...oneLine, font: `600 ${T.size.button}px/1 ${T.font.body}`,
          // Light ink on the dark fills (neutral, info), dark ink on the light ones (good, bad).
          color: t === 'neutral' || t === 'info' ? T.color.title : '#0B0D10',
          background: T.buttonFill[t], border: '0', borderRadius: '999px', cursor: 'pointer',
          padding: round ? '0' : '12px 20px', width: round ? `${d}px` : undefined, height: round ? `${d}px` : undefined,
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, flex: 'none',
          maxWidth: '140px', transition: `transform 160ms ${T.motion.ease}, opacity 160ms ${T.motion.ease}`,
        });
        if (icon) b.append(iconSvg(icon, T.size.iconButton.icon));
        if (label) b.append(el('span', { ...oneLine }, label));
        if (label === '' && icon === '') continue;
        b.dataset.fredoButton = '';
        // Experiment: buttons only react; they send nothing back yet.
        b.addEventListener('click', () => {
          css(b, { transform: 'scale(0.92)', opacity: '0.75' });
          setTimeout(() => css(b, { transform: 'none', opacity: '1' }), 160);
        });
        row.append(b);
      }
      return row;
    }
    case 'icon': {
      const px = T.size.icon[size(p.size, 'md')];
      const e = el('div', { color: T.tone[tone(p.tone, 'info')], display: 'flex', justifyContent: 'center' });
      e.append(iconSvg(str(p.name), px));
      return e;
    }
    case 'monogram':
      return monogram(str(p.text), T.size.monogram[size(p.size, 'md')]);
    case 'row': {
      const R = T.size.row;
      const e = el('div', { display: 'flex', alignItems: 'center', gap: R.gap, width: '100%', minWidth: '0', textAlign: 'left' });
      const icon = str(p.icon);
      const mono = str(p.monogram);
      if (icon) {
        const i = el('div', { color: T.tone.info, display: 'flex', flex: 'none' });
        i.append(iconSvg(icon, R.icon));
        e.append(i);
      } else if (mono) e.append(monogram(mono, R.monogram));
      const mid = el('div', { display: 'flex', flexDirection: 'column', gap: 2, minWidth: '0', flex: '1 1 auto' });
      mid.append(el('div', { ...oneLine, font: `600 ${T.size.text}px/1.2 ${T.font.body}`, color: T.color.title }, str(p.title)));
      const sub = str(p.subtitle);
      if (sub) mid.append(el('div', { ...oneLine, font: `${T.size.minWeight} ${T.size.minText.secondary}px/1.25 ${T.font.body}`, color: T.color.text }, sub));
      e.append(mid);
      if (typeof p.delta === 'number') {
        const d = component('delta', { value: p.delta }, opts)!;
        css(d, { flex: 'none' });
        e.append(d);
      } else if (str(p.trailing)) {
        e.append(el('div', {
          flex: 'none', font: `600 ${T.size.minText.secondary}px/1 ${T.font.body}`, color: T.color.text, fontVariantNumeric: 'tabular-nums',
        }, str(p.trailing)));
      }
      if (p.unread === true) {
        const dot = el('div', { width: R.unread, height: R.unread, borderRadius: '50%', background: T.tone.info, flex: 'none' });
        dot.dataset.fredoUnread = '';
        e.append(dot);
      }
      return e;
    }
    case 'panel': {
      const P = T.size.panel;
      const e = el('div', {
        display: 'flex', flexDirection: 'column', gap: P.gap, width: `${P.width}px`, maxWidth: '100%', textAlign: 'left',
        padding: `${P.padY}px ${P.padX}px`, background: T.color.surface, boxShadow: `inset 0 0 0 1.5px ${T.color.rim}`,
        borderRadius: `${P.radius}px`, boxSizing: 'border-box',
      });
      const title = str(p.title);
      const icon = str(p.icon);
      if (title || icon) {
        const head = el('div', { display: 'flex', alignItems: 'center', gap: 8, color: T.tone.info, minWidth: '0' });
        if (icon) head.append(iconSvg(icon, T.size.minText.body));
        if (title) {
          head.append(el('div', {
            ...oneLine, font: `600 ${T.size.label}px/1.3 ${T.font.body}`, letterSpacing: '0.14em', textTransform: 'uppercase',
            color: T.color.label,
          }, title));
        }
        e.append(head);
      }
      const items = Array.isArray(p.items) ? p.items.filter((x): x is string => typeof x === 'string').slice(0, 3) : [];
      for (const item of items) {
        const li = el('div', { display: 'flex', alignItems: 'baseline', gap: 10, minWidth: '0' });
        li.append(el('div', { width: 6, height: 6, borderRadius: '50%', background: T.tone.info, flex: 'none', transform: 'translateY(-4px)' }));
        li.append(el('div', { ...oneLine, font: `${T.size.minWeight} ${T.size.text}px/1.3 ${T.font.body}`, color: T.color.title }, item));
        e.append(li);
      }
      return e;
    }
    default:
      return null;
  }
}

export function monogram(text: string, px: number): HTMLElement {
  return el('div', {
    width: px, height: px, borderRadius: '50%', background: T.color.surface, boxShadow: `inset 0 0 0 1.5px ${T.color.rim}`, color: T.color.ink, flex: 'none',
    display: 'flex', alignItems: 'center', justifyContent: 'center', font: `700 ${Math.max(T.size.minText.secondary, Math.round(px * 0.42))}px/1 ${T.font.display}`,
    textTransform: 'uppercase', letterSpacing: '0.02em',
  }, text.slice(0, 2));
}

function layout(type: string, p: Record<string, unknown>, kids: HTMLElement[]): HTMLElement {
  switch (type) {
    case 'ring': {
      const box = el('div', { position: 'relative', width: T.canvas, height: T.canvas, flex: 'none' });
      const hub = p.hub === true && kids.length > 0;
      const around = hub ? kids.slice(1) : kids;
      // Items sit on a circle inside the safe zone, leaving the top free for
      // Fredo's small head; fitToCircle() shrinks them if needed.
      const r = T.safeRadius - 46;
      const gap = (T.view.ringGapDeg * Math.PI) / 180;
      around.forEach((k, i) => {
        const a = around.length === 1 ? Math.PI : gap + (i / (around.length - 1)) * (2 * Math.PI - 2 * gap);
        const slot = el('div', {
          position: 'absolute', left: T.canvas / 2 + r * Math.sin(a), top: T.canvas / 2 - r * Math.cos(a),
          transform: 'translate(-50%, -50%)', maxWidth: '110px', display: 'flex', flexDirection: 'column', alignItems: 'center',
          textAlign: 'center',
        });
        slot.dataset.fredoFit = '';
        slot.append(k);
        box.append(slot);
      });
      if (hub) {
        const mid = el('div', {
          position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', maxWidth: '170px',
          display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center',
        });
        mid.dataset.fredoFit = '';
        mid.append(kids[0]!);
        box.append(mid);
      }
      return box;
    }
    case 'list': {
      const rows = kids.some(k => k.dataset.fredoType === 'row');
      const box = el('div', {
        display: 'flex', flexDirection: 'column', width: `${rows ? T.size.row.width : 260}px`, maxWidth: '100%', background: T.color.surface,
        boxShadow: `inset 0 0 0 1.5px ${T.color.rim}`, borderRadius: '16px', overflow: 'hidden',
      });
      kids.forEach((k, i) => {
        const isRow = k.dataset.fredoType === 'row';
        const row = el('div', {
          display: 'flex', alignItems: 'center', gap: 10, minWidth: '0',
          padding: isRow ? `${T.size.row.padY}px ${T.size.row.padX}px` : '12px 18px',
          borderTop: i ? `1px solid ${T.color.divider}` : 'none', whiteSpace: 'nowrap', overflow: 'hidden',
        });
        // Each row is one line: a two-line text becomes one line with "…".
        if (!isRow) css(k, { ...oneLine, display: 'block', minWidth: '0', flex: '1 1 auto' });
        else css(k, { flex: '1 1 auto' });
        row.append(k);
        box.append(row);
      });
      return box;
    }
    case 'center':
    case 'stack':
    default: {
      const row = p.direction === 'row';
      const gap = T.size.gap[size(p.gap, type === 'center' ? 'sm' : 'md')];
      const box = el('div', {
        display: 'flex', flexDirection: row ? 'row' : 'column', gap,
        alignItems: p.align === 'start' && !row ? 'flex-start' : 'center', justifyContent: 'center',
        textAlign: p.align === 'start' && !row ? 'left' : 'center', maxWidth: '100%', minWidth: '0',
      });
      for (const k of kids) box.append(k);
      return box;
    }
  }
}

/** The view as a 404×404 element (circular, centered content). */
export function renderView(view: ViewLike, opts: RenderOptions = {}): HTMLElement {
  const build = (key: string, depth: number, seen: Set<string>): HTMLElement | null => {
    const node = view.elements[key];
    if (!node || seen.has(key) || depth > 8) return null;
    seen.add(key);
    const props = node.props ?? {};
    const kids = (node.children ?? []).map(k => build(k, depth + 1, seen)).filter((k): k is HTMLElement => k !== null);
    const out = ['stack', 'center', 'ring', 'list'].includes(node.type)
      ? layout(node.type, props, kids)
      : component(node.type, props, opts);
    if (out) out.dataset.fredoType = node.type;
    return out;
  };

  const root = el('div', {
    position: 'relative', width: T.canvas, height: T.canvas, borderRadius: '50%', overflow: 'hidden',
    background: T.background, color: T.color.title,
  });
  root.dataset.fredoView = '';
  if (opts.rim) root.dataset.fredoRim = '';
  const content = el('div', {
    position: 'absolute', left: '50%', top: opts.rim ? '50%' : `calc(50% + ${T.view.contentShift}px)`, transform: 'translate(-50%, -50%)', width: '300px',
    display: 'flex', justifyContent: 'center', alignItems: 'center', transformOrigin: '50% 50%',
  });
  content.dataset.fredoContent = '';
  const top = build(view.root, 0, new Set());
  if (top) {
    // A ring takes the whole canvas; everything else is a centered column.
    if (top.dataset.fredoType === 'ring') css(content, { width: `${T.canvas}px`, height: `${T.canvas}px`, top: '50%' });
    content.append(top);
  }
  root.append(content);
  return root;
}

/**
 * Shrink the content until every element's box is inside the safe circle and
 * below Fredo. Needs layout: call it once
 * the view is in the document.
 */
export function fitToCircle(root: HTMLElement): number {
  const content = root.querySelector<HTMLElement>('[data-fredo-content]');
  if (!content) return 1;
  const box = root.getBoundingClientRect();
  if (!box.width) return 1;
  const k = box.width / TOKENS.canvas; // screen px per canvas px
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  const r = TOKENS.safeRadius * k;
  // The content scales around its own center.
  const own = content.getBoundingClientRect();
  const ccx = own.left + own.width / 2;
  const ccy = own.top + own.height / 2;
  // A ring keeps its own top free (TOKENS.view.ringGapDeg); everything else stays below the line.
  const ring = content.firstElementChild instanceof HTMLElement && content.firstElementChild.dataset.fredoType === 'ring';
  const contentTop = root.hasAttribute('data-fredo-rim') ? T.view.rimContentTop : T.view.contentTop;
  const ceiling = ring ? -Infinity : box.top + contentTop * k;
  let need = 1;
  const leaves = content.querySelectorAll<HTMLElement>('[data-fredo-fit], [data-fredo-type]');
  for (const e of leaves) {
    const t = e.dataset.fredoType;
    if (t === 'stack' || t === 'center' || t === 'ring') continue; // containers are as big as their parts
    const b = e.getBoundingClientRect();
    if (!b.width && !b.height) continue;
    // Shrink until the farthest corner, scaled around the content's center, is in the circle.
    for (const [x, y] of [[b.left, b.top], [b.right, b.top], [b.left, b.bottom], [b.right, b.bottom]] as const) {
      let lo = 0;
      let hi = need;
      const inside = (s: number) => Math.hypot(ccx + (x - ccx) * s - cx, ccy + (y - ccy) * s - cy) <= r;
      if (inside(hi)) continue;
      for (let i = 0; i < 20; i++) {
        const mid = (lo + hi) / 2;
        if (inside(mid)) lo = mid;
        else hi = mid;
      }
      need = lo;
    }
    if (b.top < ceiling && ccy > ceiling) need = Math.min(need, (ccy - ceiling) / (ccy - b.top));
  }
  if (need < 1) css(content, { transform: `translate(-50%, -50%) scale(${need.toFixed(3)})` });
  return need;
}
