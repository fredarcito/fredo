// visualToStyles: maps a FaceVisual (data) to inline CSS style objects, one per
// element id. Pure: no DOM access, so it can be tested against the prototype's
// renderVals() output.

import type {
  Animation, EasingName, FaceSpec, FaceVisual, Glow, Gradient, Hex, KeyframeName, Paint, Pair,
  PctRadius, PupilPaint, Radius, TextStyle, Transition, TransitionProp,
} from './types.ts';
import { COMPONENTS } from './types.ts';

export type StyleValue = string | number;
export type StyleObject = Record<string, StyleValue>;
export type Styles = Record<string, StyleObject>;

export const KEYFRAME_PREFIX = 'fredo-';

// ── Primitives ──────────────────────────────────────────────────────────────

export function rgba(hex: Hex, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

const stopColor = (s: { color: Hex; alpha?: number }) => (s.alpha === undefined ? s.color : rgba(s.color, s.alpha));

export function gradient(g: Gradient): string {
  const stops = g.stops.map(s => `${stopColor(s)} ${s.at}%`).join(', ');
  if (g.kind === 'linear') return `linear-gradient(${g.angle}deg, ${stops})`;
  return g.at ? `radial-gradient(circle at ${g.at[0]}% ${g.at[1]}%, ${stops})` : `radial-gradient(circle, ${stops})`;
}

export function paint(p: Paint): string {
  if (p === null) return 'transparent';
  return typeof p === 'string' ? p : gradient(p);
}

export function boxShadow(glows: Glow[]): string {
  return glows.length ? glows.map(g => `0 0 ${g.blur}px ${rgba(g.color, g.alpha)}`).join(', ') : 'none';
}

export function dropShadow(glows: Glow[]): string {
  return glows.length ? glows.map(g => `drop-shadow(0 0 ${g.blur}px ${rgba(g.color, g.alpha)})`).join(' ') : 'none';
}

export function easing(spec: FaceSpec, name: EasingName): string {
  switch (name) {
    case 'ease': return 'ease';
    case 'easeOut': return 'ease-out';
    case 'easeInOut': return 'ease-in-out';
    case 'linear': return 'linear';
    default: return `cubic-bezier(${spec.motion.easings[name].join(',')})`;
  }
}

const CSS_PROP: Record<TransitionProp, string> = {
  x: 'left', y: 'top', w: 'width', h: 'height', radius: 'border-radius', fill: 'background',
  border: 'border', opacity: 'opacity', transform: 'transform', shadow: 'box-shadow', all: 'all',
  dash: 'stroke-dashoffset',
};

export function transition(spec: FaceSpec, list: Transition[]): string {
  return list
    .map(t => `${CSS_PROP[t.prop]} ${t.ms}ms ${easing(spec, t.easing)}${t.delayMs ? ` ${t.delayMs}ms` : ''}`)
    .join(', ');
}

export function animation(spec: FaceSpec, a: Animation | null): string {
  if (!a) return 'none';
  return `${KEYFRAME_PREFIX}${a.keyframes} ${a.ms}ms ${easing(spec, a.easing)} ${a.delayMs ?? 0}ms ${a.iterations}${a.fill ? ` ${a.fill}` : ''}`;
}

function pctRadius(r: PctRadius): string {
  const same = (a: number[]) => a.every(v => v === a[0]);
  const list = (a: number[]) => a.map(v => `${v}%`).join(' ');
  if (same(r.x) && same(r.y)) return r.x[0] === r.y[0] ? `${r.x[0]}%` : `${r.x[0]}% / ${r.y[0]}%`;
  return r.x.every((v, i) => v === r.y[i]) ? list(r.x) : `${list(r.x)} / ${list(r.y)}`;
}

export function radius(r: Radius): string {
  return r.unit === 'px' ? `${r.value}px` : pctRadius(r);
}

export function origin(o: Pair): string {
  return `${o[0]}% ${o[1]}%`;
}

export function pupilPaint(p: PupilPaint, d: number): string {
  const c = p.catchlight;
  const light = `circle at ${c.at[0]}% ${c.at[1]}%, ${c.color} 0px, ${c.color} ${c.r}px`;
  const half = d / 2;
  if (p.kind === 'iris') {
    const { core, ring } = p;
    return `radial-gradient(${light}, ${rgba(c.color, 0)} ${c.r + 1}px), ` +
      `radial-gradient(circle, ${core.color} 0px, ${core.color} ${core.r}px, ${ring.inner} ${core.r + 1}px, ` +
      `${ring.mid} ${half - ring.midInset}px, ${ring.outer} ${half - ring.outerInset}px)`;
  }
  if (p.edgeInset === undefined) {
    return `radial-gradient(${light}, transparent ${c.r + 1}px), ` +
      `radial-gradient(circle at 24% 53%, #c3faff 0 2px, transparent 3px), ` +
      `radial-gradient(ellipse at 52% 9%, #214683, ${p.color} 48%, #020a20 74%, #124677 100%)`;
  }
  const end = `${p.color} ${half - p.edgeInset}px, rgba(0,0,0,0) ${half - p.edgeInset + 1}px`;
  return `radial-gradient(${light}, ${p.color} ${c.r + 1}px, ${end})`;
}

export function fontStack(spec: FaceSpec, role: TextStyle['font']): string {
  const f = spec.typography.fonts[role];
  return `'${f.family}', ${f.fallback}`;
}

export function textStyle(spec: FaceSpec, s: TextStyle): StyleObject {
  const out: StyleObject = {};
  // Body text inherits the root font (set once on the screen element).
  if (s.font !== 'body') out.fontFamily = fontStack(spec, s.font);
  out.fontSize = `${s.size}px`;
  if (s.weight !== undefined) out.fontWeight = s.weight;
  if (s.letterSpacing !== undefined) out.letterSpacing = `${s.letterSpacing}em`;
  out.color = s.color;
  if (s.padY !== undefined) out.padding = `${s.padY}px 0`;
  if (s.background !== undefined) out.background = s.background;
  if (s.radius !== undefined) out.borderRadius = `${s.radius}px`;
  if (s.maxLines === 1) {
    out.whiteSpace = 'nowrap';
    out.overflow = 'hidden';
    out.textOverflow = 'ellipsis';
  } else if (s.maxLines !== undefined) {
    // Padding would show the first hidden line; a border of the same color looks
    // the same and sits outside the clip.
    if (s.padY !== undefined) {
      out.padding = '0';
      out.border = `${s.padY}px solid ${s.background ?? 'transparent'}`;
      out.borderLeftWidth = '0';
      out.borderRightWidth = '0';
    }
    out.display = '-webkit-box';
    out.webkitBoxOrient = 'vertical';
    out.webkitLineClamp = String(s.maxLines);
    out.overflow = 'hidden';
  }
  return out;
}

function transform(parts: { dy?: number; rot?: number; scale?: number }): string {
  const fns: string[] = [];
  if (parts.dy) fns.push(`translateY(${parts.dy}px)`);
  if (parts.rot) fns.push(`rotate(${parts.rot}deg)`);
  if (parts.scale !== undefined && parts.scale !== 1) fns.push(`scale(${parts.scale})`);
  return fns.length ? fns.join(' ') : 'none';
}

// ── Keyframes ───────────────────────────────────────────────────────────────

export function keyframesCss(spec: FaceSpec): string {
  const blocks: string[] = [];
  for (const [name, frames] of Object.entries(spec.motion.keyframes) as [KeyframeName, FaceSpec['motion']['keyframes'][KeyframeName]][]) {
    const body = frames.map(f => {
      const decl: string[] = [];
      if (f.lidTopPct !== undefined) decl.push(`top:${f.lidTopPct}%`);
      if (f.translate) decl.push(`translate:${f.translate[0]}px ${f.translate[1]}px`);
      const tf: string[] = [];
      if (f.rotate !== undefined) tf.push(`rotate(${f.rotate}deg)`);
      if (f.scale !== undefined) tf.push(`scale(${f.scale})`);
      if (f.scaleY !== undefined) tf.push(`scaleY(${f.scaleY})`);
      if (tf.length) decl.push(`transform:${tf.join(' ')}`);
      if (f.opacity !== undefined) decl.push(`opacity:${f.opacity}`);
      if (f.shadow) decl.push(`box-shadow:${boxShadow(f.shadow)}`);
      return `${f.at.map(a => `${a}%`).join(',')}{${decl.join(';')}}`;
    }).join('');
    blocks.push(`@keyframes ${KEYFRAME_PREFIX}${name}{${body}}`);
  }
  return blocks.join('\n');
}

// ── Element styles ──────────────────────────────────────────────────────────

/** Ids of the elements visualToStyles styles (see dom.ts for the tree). */
export function visualToStyles(spec: FaceSpec, v: FaceVisual, includeComponents = true): Styles {
  const s: Styles = {};
  const { canvas, parts } = spec;

  s.bezel = {
    width: `${canvas.bezel.size}px`, height: `${canvas.bezel.size}px`, borderRadius: '50%',
    padding: `${canvas.bezel.padding}px`, boxSizing: 'border-box', background: v.accent.color,
    transition: transition(spec, v.accent.transition),
    boxShadow: `0 ${canvas.bezel.shadow.y}px ${canvas.bezel.shadow.blur}px ${rgba(canvas.bezel.shadow.color, canvas.bezel.shadow.alpha)}`,
  };

  s.face = {
    position: 'absolute', inset: '0px', transform: transform(v.face),
    transformOrigin: origin(v.face.origin), transition: transition(spec, v.face.transition),
  };

  const sides = ['L', 'R'] as const;
  v.eyes.forEach((e, i) => {
    const side = sides[i]!;
    // The eye itself becomes the smiling arc. Only the optional mouth
    // remains on the old SVG layer. Compress uniformly during anticipation.
    const arc = v.layers.closedArcs.opacity > 0;
    const size = v.isEmotion ? 1 - (1 - e.squash[1]) * .16 : e.squash[1];
    const eye: StyleObject = {
      position: 'absolute', left: `${e.x}px`, top: `${e.y}px`, width: `${e.w}px`, height: `${e.h}px`,
      borderRadius: radius(e.radius), background: paint(e.fill),
      border: e.border ? `${e.border.width}px solid ${rgba(e.border.color, e.border.alpha)}` : '0px solid transparent',
      boxSizing: 'border-box', transition: transition(spec, e.transition) + ', scale 280ms ease, rotate 320ms ease, clip-path 280ms cubic-bezier(.3,0,.2,1)', opacity: arc ? 1 : e.opacity, overflow: 'hidden',
      transform: `scale(${v.isEmotion ? size : e.squash[0]}, ${size})${arc || e.pop === null ? '' : ` scale(${e.pop})`}`,
      boxShadow: boxShadow(e.shadow),
    };
    if (e.animation) eye.animation = animation(spec, e.animation);
    s[`eye${side}`] = eye;

    s[`lid${side}`] = {
      position: 'absolute', left: `${parts.lid.xPct}%`, width: `${parts.lid.wPct}%`, height: '100%',
      top: `${e.lid.topPct}%`, background: parts.lid.color, borderRadius: pctRadius(parts.lid.radius),
      transform: `rotate(${e.lid.rot}deg)`, transformOrigin: origin(parts.lid.origin),
      transition: transition(spec, e.lid.transition), animation: animation(spec, e.lid.blink),
    };
    s[`low${side}`] = {
      position: 'absolute', left: `${parts.lowLid.xPct}%`, width: `${parts.lowLid.wPct}%`, height: '100%',
      top: `${e.lowLid.topPct}%`, background: parts.lowLid.color, borderRadius: pctRadius(parts.lowLid.radius),
      transition: transition(spec, e.lowLid.transition),
    };
    const p = e.pupil;
    s[`pupil${side}`] = {
      position: 'absolute', left: `calc(50% - ${p.d / 2}px)`, top: `calc(${p.topPct}% - ${p.d / 2}px)`,
      width: `${p.d}px`, height: `${p.d}px`, borderRadius: '50%',
      opacity: p.opacity, transform: `translate(${p.dx}px,${p.dy}px)`,
      transition: transition(spec, p.transition) + ', scale 280ms ease, translate 310ms ease, top 280ms ease, left 280ms ease', animation: animation(spec, p.look),
    };
    s[`iris${side}`] = {
      position: 'absolute', inset: '0', borderRadius: '50%', background: pupilPaint(p.paint, p.d),
    };
    const h = e.highlight;
    s[`highlight${side}`] = 'w' in h
      ? {
          position: 'absolute', right: `${h.rightPct}%`, top: `${h.topPct}%`, width: `${h.w}px`, height: `${h.h}px`,
          borderRadius: `${h.r}px`, background: h.color, opacity: h.opacity,
          transition: transition(spec, spec.motion.transitions.highlight),
        }
      : { position: 'absolute', opacity: 0, transition: transition(spec, spec.motion.transitions.highlight) };
  });

  v.brows.forEach((b, i) => {
    const shape: StyleObject = b.shape.kind === 'arch'
      ? { height: `${b.shape.h}px`, borderTop: `${b.shape.stroke}px solid ${b.color}`, borderRadius: '50% 50% 0 0 / 100% 100% 0 0', background: 'transparent' }
      : { height: `${b.shape.h}px`, marginTop: `${b.shape.offsetY}px`, borderRadius: `${b.shape.radius}px`, background: b.color, borderTop: '0px solid transparent' };
    s[`brow${sides[i]}`] = {
      position: 'absolute', left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, boxSizing: 'border-box',
      opacity: b.opacity, filter: dropShadow(b.shadow),
      transform: `translate(${b.dx}px,${b.dy}px) rotate(${b.rot}deg)`,
      transition: transition(spec, b.transition), ...shape,
    };
  });

  const m = v.mouth;
  const mouth: StyleObject = {
    position: 'absolute', boxSizing: 'border-box', transition: transition(spec, m.transition),
    opacity: m.opacity, filter: dropShadow(m.shadow),
  };
  if (m.shape) {
    const { kind, x, y, w, h, stroke = 0, radius: r = 0, rot } = m.shape;
    Object.assign(mouth, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    switch (kind) {
      case 'smile': Object.assign(mouth, { borderBottom: `${stroke}px solid ${m.color}`, borderRadius: `0 0 ${r}px ${r}px` }); break;
      case 'frown': Object.assign(mouth, { borderTop: `${stroke}px solid ${m.color}`, borderRadius: `${r}px ${r}px 0 0` }); break;
      case 'bar': Object.assign(mouth, { background: m.color, borderRadius: `${r}px` }); break;
      case 'o': Object.assign(mouth, { border: `${stroke}px solid ${m.color}`, borderRadius: '50%' }); break;
      case 'crescent': {
        const c = m.crescent;
        Object.assign(mouth, {
          border: '0px solid transparent', borderRadius: '0 0 50% 50% / 0 0 100% 100%',
          background: `radial-gradient(ellipse ${c.ellipse[0]}% ${c.ellipse[1]}% at 50% 0%, rgba(0,0,0,0) ${c.edgePct}%, ${m.fill} 100%)`,
        });
        break;
      }
    }
    if (rot !== undefined) mouth.transform = `rotate(${rot}deg)`;
  }
  s.mouth = mouth;

  const L = spec.layers;
  const lv = v.layers;
  const tg = L.tongue;
  s.tongue = {
    position: 'absolute', left: `${tg.x}px`, top: `${tg.y}px`, width: `${tg.w}px`, height: `${tg.h}px`,
    borderRadius: tg.radius.map(r => `${r}px`).join(' '), background: gradient(tg.fill),
    transformOrigin: origin(tg.origin), transform: `scaleY(${lv.tongue.scale})`, opacity: lv.tongue.opacity,
    transition: transition(spec, lv.tongue.transition),
  };
  s.closedArcs = {
    position: 'absolute', left: '0px', top: '0px', opacity: lv.closedArcs.opacity, transform: `scale(${lv.closedArcs.scale})`,
    transformOrigin: origin(L.closedArcs.origin), transition: transition(spec, lv.closedArcs.transition),
    filter: dropShadow(lv.closedArcs.shadow),
  };
  s.closedArcsStroke = { stroke: lv.closedArcs.color };
  s.closedArcsMouth = { opacity: lv.closedArcs.mouth ? 1 : 0 };
  s.stars = {
    position: 'absolute', left: '0px', top: '0px', opacity: lv.stars.opacity, transform: `scale(${lv.stars.scale})`,
    transformOrigin: origin(L.stars.origin), transition: transition(spec, lv.stars.transition), filter: dropShadow(lv.stars.shadow),
  };
  s.gears = {
    position: 'absolute', left: `${L.gears.x}px`, top: `${L.gears.y}px`, opacity: lv.gears.opacity,
    transform: `scale(${lv.gears.scale})`, transformOrigin: origin(L.gears.origin), transition: transition(spec, lv.gears.transition),
  };
  s.sparks = {
    position: 'absolute', left: `${L.sparks.x}px`, top: `${L.sparks.y}px`, width: `${L.sparks.size}px`, height: `${L.sparks.size}px`,
    opacity: lv.sparks.opacity, transform: `scale(${lv.sparks.scale})`, transformOrigin: origin(L.sparks.origin),
    transition: transition(spec, lv.sparks.transition),
  };
  s.head = {
    position: 'absolute', left: '0px', top: '0px', opacity: lv.head.opacity, transition: transition(spec, lv.head.transition),
  };
  L.blush.x.forEach((x, i) => {
    s[`blush${sides[i]}`] = {
      position: 'absolute', left: `${x}px`, top: `${L.blush.y}px`, width: `${L.blush.w}px`, height: `${L.blush.h}px`,
      borderRadius: '50%', background: gradient(L.blush.fill), opacity: lv.blush.opacity,
      transition: transition(spec, lv.blush.transition),
    };
  });

  // Components
  if (!includeComponents) return s;
  for (const kind of COMPONENTS) {
    const c = v.components[kind];
    const cs = spec.components[kind];
    s[`ov.${kind}`] = { position: 'absolute', inset: '0px', pointerEvents: c.interactive ? 'auto' : 'none' };
    for (const t of c.texts) {
      s[`${kind}.${t.id}`] = {
        position: 'absolute', left: `${t.left}px`, right: t.right === null ? 'auto' : `${t.right}px`, top: `${t.y}px`,
        margin: '0px', textAlign: 'center', opacity: t.opacity, transform: `translateY(${t.dy}px)`,
        transition: transition(spec, t.transition), ...textStyle(spec, t.style),
      };
    }
    for (const [id, d] of Object.entries(c.strokes)) {
      s[`${kind}.${id}`] = { strokeDashoffset: d.dashOffset, transition: transition(spec, d.transition) };
    }
    for (const el of cs.elements) {
      if (el.kind === 'ripple') {
        s[`${kind}.${el.id}`] = {
          position: 'absolute', left: `${el.x}px`, top: `${el.y}px`, width: `${el.size}px`, height: `${el.size}px`,
          borderRadius: '50%', boxSizing: 'border-box', border: `${el.width}px solid ${el.color}`, opacity: 0,
          animation: animation(spec, c.ripple),
        };
      } else if (el.kind === 'progress' && c.progress) {
        s[`${kind}.${el.id}`] = {
          strokeDashoffset: c.progress.dashOffset, filter: dropShadow(c.progress.shadow),
          transition: transition(spec, c.progress.transition),
        };
      } else if (el.kind === 'rows') {
        c.rows.forEach((r, i) => {
          s[`${kind}.row${i}`] = {
            display: 'flex', gap: `${el.row.gap}px`, alignItems: 'center', padding: `${el.row.padY}px ${el.row.padX}px`,
            borderRadius: `${el.row.radius}px`, background: el.row.background, opacity: r.opacity,
            transform: `translateY(${r.dy}px)`, transition: transition(spec, r.transition),
          };
        });
      } else if (el.kind === 'bars') {
        c.bars.forEach((b, i) => {
          s[`${kind}.bar${i}`] = {
            width: `${el.bar.w}px`, height: `${b.h}px`, borderRadius: `${el.bar.radius}px`, background: el.bar.color,
            opacity: b.opacity, transition: transition(spec, b.transition), animation: animation(spec, b.wave),
          };
        });
      }
    }
  }
  return s;
}
