// computeFace: a pure port of the prototype's renderVals(). It turns spec + state +
// props into a data-only description of every part (FaceVisual). Renderers (DOM,
// LVGL) map that description to pixels. Everything numeric comes from the spec;
// this file holds only the rules that are not data.

import { formatPercent, formatTime, t } from './i18n.ts';
import type {
  AnyComponentProps, Animation, ComponentKind, ComponentSpec, ComponentVisual, Emotion,
  EmotionSpec, EyeVisual, FaceSpec, FaceState, FaceVisual, Glow, LayerName, LayerVisual,
  ListItem, Mode, Paint, Pair, RiseMotion, RiseVisual, TextElement, TextVisual, Timing, Transition,
  TransitionProp, BrowVisual, MouthVisual, DrawVisual,
} from './types.ts';
import { COMPONENTS } from './types.ts';

export function isEmotion(spec: FaceSpec, mode: Mode): mode is Emotion {
  return Object.hasOwn(spec.emotions, mode);
}

export function isComponent(mode: Mode): mode is ComponentKind {
  return (COMPONENTS as readonly string[]).includes(mode);
}

const tr = (prop: TransitionProp, timing: Timing, delayMs?: number): Transition => {
  const d = delayMs ?? timing.delayMs;
  return d ? { prop, ms: timing.ms, easing: timing.easing, delayMs: d } : { prop, ms: timing.ms, easing: timing.easing };
};

/** Text and row entrance: fade + slide up with the spring when on, quick fade when off. */
function rise(m: RiseMotion, on: boolean, delayMs: number): RiseVisual {
  return {
    opacity: on ? 1 : 0,
    dy: on ? 0 : m.offset,
    transition: on
      ? [tr('opacity', m.opacity, delayMs), tr('transform', m.move, delayMs)]
      : [tr('opacity', m.out), tr('transform', m.out)],
  };
}

function draw(spec: FaceSpec, on: boolean, dash: number, ms: number, delayMs: number): DrawVisual {
  const { in: tin, out } = spec.motion.draw;
  return {
    dashOffset: on ? 0 : dash,
    transition: on ? [tr('dash', { ms, easing: tin.easing }, delayMs)] : [tr('dash', out)],
  };
}

function propValue(props: AnyComponentProps, kind: ComponentKind, key: string): unknown {
  const p = props[kind] as Record<string, unknown> | undefined;
  return p?.[key];
}

function resolveText(el: TextElement, kind: ComponentKind, props: AnyComponentProps, state: FaceState): string {
  let text: string;
  if ('message' in el.text) {
    text = t(state.locale, el.text.message);
  } else {
    const v = propValue(props, kind, el.text.prop);
    if (v === undefined || v === null) text = '';
    else if (el.text.format === 'percent') text = typeof v === 'number' ? formatPercent(v) : String(v);
    else if (el.text.format === 'time') text = typeof v === 'number' || typeof v === 'string' ? formatTime(v) : '';
    else text = String(v);
  }
  return el.uppercase ? text.toLocaleUpperCase(state.locale) : text;
}

function computeComponent(
  spec: FaceSpec, kind: ComponentKind, c: ComponentSpec, state: FaceState, props: AnyComponentProps,
): ComponentVisual {
  const on = state.mode === kind;
  const shine = state.style.shine;
  const expanded = on && c.expand !== undefined && state.expanded === true;
  const out: ComponentVisual = {
    kind, active: on,
    interactive: on && c.pointer && !expanded,
    expanded,
    texts: [], strokes: {}, ripple: null, progress: null, rows: [], bars: [],
  };
  for (const el of c.elements) {
    switch (el.kind) {
      case 'text': {
        const v: TextVisual = {
          id: el.id, text: resolveText(el, kind, props, state), y: el.y,
          left: el.left ?? 0, right: el.right === undefined ? 0 : el.right, style: el.style,
          ...rise(spec.motion.rise, on, el.riseDelayMs),
        };
        out.texts.push(v);
        break;
      }
      case 'stroke':
        out.strokes[el.id] = draw(spec, on, el.dash, el.draw.ms, el.draw.delayMs);
        break;
      case 'button':
        el.icon.strokes.forEach((s, i) => {
          out.strokes[`${el.id}${i}`] = draw(spec, on, s.dash, s.draw.ms, s.draw.delayMs);
        });
        break;
      case 'ripple':
        out.ripple = on ? el.animation : null;
        break;
      case 'progress': {
        const raw = propValue(props, kind, el.valueProp);
        const value = typeof raw === 'number' && Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
        const p = spec.motion.progress;
        out.progress = {
          dashOffset: on ? Math.round(el.dash * (1 - value)) : el.dash,
          shadow: shine ? el.shine : [],
          transition: on ? [tr('dash', p.in)] : [tr('dash', p.out)],
        };
        break;
      }
      case 'rows': {
        const raw = propValue(props, kind, el.prop);
        const items: ListItem[] = Array.isArray(raw) ? (raw as ListItem[]) : [];
        out.rows = items.map((item, i) => {
          const r = rise(spec.motion.rowRise, on, el.riseDelayMs + i * el.staggerMs);
          return { item, ...r, opacity: on ? (item.dim ? el.row.dimOpacity : 1) : 0 };
        });
        break;
      }
      case 'bars': {
        const a = spec.motion.barAppear;
        out.bars = el.heights.map((h, i) => {
          const wave: Animation = {
            keyframes: el.wave.keyframes,
            ms: el.wave.baseMs + (i % el.wave.cycle) * el.wave.stepMs,
            easing: el.wave.easing,
            delayMs: i * el.wave.delayStepMs,
            iterations: 'infinite',
          };
          return {
            h, opacity: on ? 1 : 0, wave,
            transition: on ? [tr('opacity', a.in, el.appear.delayMs + i * el.appear.staggerMs)] : [tr('opacity', a.out)],
          };
        });
        break;
      }
    }
  }
  return out;
}

// Keep the pupil inside the eye even when a pose already looks sideways.
// Share this calculation with the pointer-only rendering path.
export function pupilOffset(w: number, h: number, d: number, topPct: number, x: number, y: number): Pair {
  const rx = Math.max(1, (w - d) / 2);
  const ry = Math.max(1, (h - d) / 2);
  const base = h * (topPct / 100 - .5);
  const distance = Math.hypot(x / rx, (base + y) / ry);
  if (distance <= .94) return [x, y];
  const factor = distance / .94;
  return [x / factor, (base + y) / factor - base];
}

export function computeFace(spec: FaceSpec, state: FaceState, props: AnyComponentProps = {}): FaceVisual {
  const { mode, style } = state;
  const m = spec.motion;
  const es = spec.styles.eyes[style.eyes];
  const emo: EmotionSpec | null = isEmotion(spec, mode) ? spec.emotions[mode] : null;
  const comp: ComponentSpec | null = emo ? null : spec.components[mode as ComponentKind];
  if (!emo && !comp) throw new Error(`Unknown face mode: ${String(mode)}`);

  const hover = state.gaze !== null;
  const gx = state.gaze?.[0] ?? 0;
  const gy = state.gaze?.[1] ?? 0;
  const px = hover ? gx * m.gaze.pupilX : 0;
  const py = hover ? gy * m.gaze.pupilY : 0;
  const squash: Pair = state.squash ? m.squash.scale : [1, 1];
  const eyeGlow: Glow[] = style.shine ? es.shine.eye : [];
  const replaced = emo?.eyesReplacedBy ?? null;
  const layerOn = (name: LayerName) => emo?.layers.includes(name) ?? false;
  const inkGlow = (blur: number, alpha: number): Glow[] =>
    style.shine && es.shine.ink ? [{ blur, color: es.shine.ink.color, alpha: alpha * es.shine.ink.alphaScale }] : [];

  const eyes = ([0, 1] as const).map((i): EyeVisual => {
    // Body: emotion geometry, or the component shape the eye morphs into.
    let body: Pick<EyeVisual, 'x' | 'y' | 'w' | 'h' | 'radius' | 'fill' | 'border' | 'opacity' | 'pop' | 'shadow' | 'animation'>;
    if (emo) {
      const g = emo.eyes[i];
      body = {
        x: g.x, y: g.y, w: g.w, h: g.h,
        radius: { unit: '%', x: es.shape.x, y: es.shape.y },
        fill: es.fill, border: null,
        // Replaced eyes (closed arcs in content, stars in starry) shrink and fade out.
        opacity: replaced ? 0 : 1,
        pop: replaced ? m.hiddenEyeScale : null,
        shadow: eyeGlow, animation: null,
      };
    } else {
      const c = comp!.eyes[i];
      const fill: Paint = c.fill === 'eye' ? es.fill : c.fill === 'ink' ? es.ink : c.fill;
      const shadow: Glow[] = !style.shine || !c.shadow ? [] : c.shadow === 'eye' ? es.shine.eye : c.shadow;
      body = {
        x: c.x, y: c.y, w: c.w, h: c.h,
        radius: { unit: 'px', value: c.radius },
        fill, border: c.border ?? null,
        opacity: c.opacity ?? 1, pop: null, shadow,
        animation: c.animation ? (style.shine ? c.animation.shine : c.animation.plain) : null,
      };
    }

    const lidPose = emo ? emo.lids[i] : { topPct: spec.parts.lid.restTopPct, rot: 0 };
    const ps = es.pupil;
    const big = emo ? emo.pupils.big[i] : false;
    const d = big ? ps.dBig : ps.d;
    // Pupil height: resting spot, pushed down into the visible part of the eye when
    // the upper lid comes down. Drowsy (sleepy): fixed (neon) or just under the lid.
    let topPct: number;
    if (emo?.drowsy) {
      topPct = ps.drowsy.kind === 'fixed' ? ps.drowsy.topPct : 100 + lidPose.topPct + ps.drowsy.offsetPct;
    } else {
      const rest = mode === 'neutral' ? ps.restTopPctNeutral : ps.restTopPct;
      const visibleCenter = lidPose.topPct > spec.parts.lid.restTopPct ? (200 + lidPose.topPct) / 2 + ps.lidBiasPct : 0;
      topPct = Math.max(rest, Math.min(64, visibleCenter));
    }
    const offset = emo ? emo.pupils.offset : [0, 0];
    const [dx, dy] = emo
      ? pupilOffset(body.w, body.h, d, topPct, px + offset[0]!, py + offset[1]!)
      : [0, 0];
    const showInner = emo !== null && !emo.drowsy;

    return {
      ...body,
      squash,
      transition: m.transitions.eye,
      lid: {
        topPct: lidPose.topPct,
        rot: lidPose.rot,
        blink: emo?.blink ? m.animations.blink : null,
        transition: m.transitions.lid,
      },
      lowLid: { topPct: emo ? emo.lowLids[i] : spec.parts.lowLid.restTopPct, transition: m.transitions.lowLid },
      pupil: {
        d, topPct,
        dx, dy,
        opacity: emo && ps.visible && !replaced ? 1 : 0,
        paint: ps.paint,
        look: emo?.lookAround && !hover ? m.animations.look : null,
        transition: m.transitions.pupil,
      },
      highlight: es.highlight ? { ...es.highlight, opacity: showInner ? es.highlight.alpha : 0 } : { opacity: 0 },
    };
  }) as [EyeVisual, EyeVisual];

  // Brows: hidden in components, with no brows, and when the eyes are replaced.
  const browOn = emo !== null && style.brows !== 'none' && !replaced;
  const browSet = emo ? emo.brows : spec.parts.brow.rest;
  const browShape = style.brows === 'arch' ? spec.styles.brows.arch : spec.styles.brows.straight;
  const brows = (['left', 'right'] as const).map((side): BrowVisual => {
    const pose = browSet[side];
    return {
      x: pose.x, y: pose.y, w: browSet.w, rot: pose.rot,
      dx: px * m.gaze.browFactor, dy: py * m.gaze.browFactor,
      opacity: browOn ? spec.styles.brows.opacity : 0,
      color: mode === 'starry' ? spec.layers.sparks.color : es.ink, shape: browShape,
      shadow: style.shine && es.shine.brow ? es.shine.brow : [],
      transition: m.transitions.brow,
    };
  }) as [BrowVisual, BrowVisual];

  const mouthShown = emo !== null && !emo.hideMouth && spec.styles.mouth[style.mouth].includes(mode as Emotion);
  const mouth: MouthVisual = {
    shape: emo ? emo.mouth : null,
    color: es.ink,
    fill: mode === 'starry' ? spec.layers.sparks.color : es.mouthFill,
    crescent: spec.styles.mouthShapes.crescent,
    opacity: mouthShown ? 1 : 0,
    shadow: inkGlow(spec.parts.mouth.shine.blur, spec.parts.mouth.shine.alpha),
    transition: m.transitions.mouth,
  };

  const L = spec.layers;
  const layer = (on: boolean, hiddenScale: number, shadow: Glow[], transition: Transition[]): LayerVisual => ({
    opacity: on ? 1 : 0, scale: on ? 1 : hiddenScale, shadow, transition,
  });
  // The tongue only sticks out in playful, and never when the mouth is off.
  // The tongue is an extra of its own: it peeks out in playful even with no mouth.
  const tongueOn = layerOn('tongue');

  const components = Object.fromEntries(
    COMPONENTS.map(k => [k, computeComponent(spec, k, spec.components[k], state, props)]),
  ) as Record<ComponentKind, ComponentVisual>;

  const pose = emo ? emo.face : { dy: 0, rot: 0, scale: 1 };
  return {
    mode,
    isEmotion: emo !== null,
    accent: { color: emo ? emo.accent : comp!.accent, transition: m.transitions.accent },
    face: { ...pose, origin: spec.parts.face.origin, transition: m.transitions.face },
    eyes,
    brows,
    mouth,
    layers: {
      closedArcs: {
        ...layer(layerOn('closedArcs'), L.closedArcs.hiddenScale, inkGlow(L.closedArcs.shine.blur, L.closedArcs.shine.alpha), m.transitions.closedArcs),
        color: es.ink,
        mouth: style.mouth !== 'never',
      },
      stars: layer(layerOn('stars'), L.stars.hiddenScale, style.shine ? L.stars.shine : [], m.transitions.stars),
      sparks: layer(layerOn('sparks'), L.sparks.hiddenScale, [], m.transitions.sparks),
      gears: layer(layerOn('gears'), L.gears.hiddenScale, [], m.transitions.gears),
      tongue: layer(tongueOn, 0, [], m.transitions.tongue),
      blush: { opacity: L.blush.enabled ? 1 : 0, transition: m.transitions.blush },
      head: { opacity: emo !== null && style.head ? 1 : 0, transition: m.transitions.head },
    },
    components,
  };
}

/**
 * The head's outline as an SVG path in canvas px: a superellipse pinched at the
 * middle of each side (spec.layers.head). Sampled finely enough to look smooth.
 */
export function headPath(head: FaceSpec['layers']['head'], samples = 96, start = 0): string {
  const a = head.w / 2;
  const b = head.h / 2;
  const pts: string[] = [];
  for (let i = 0; i < samples; i++) {
    // From `start` (radians; 0 = middle of the right side, -π/2 = top), clockwise on screen.
    const t = start + (i / samples) * 2 * Math.PI;
    const c = Math.cos(t);
    const s = Math.sin(t);
    // Superellipse radius along this direction, then pinched at 0°, 90°, 180°, 270°.
    const r = 1 / ((Math.abs(c) / a) ** head.n + (Math.abs(s) / b) ** head.n) ** (1 / head.n);
    const k = 1 - head.pinch * (1 + Math.cos(4 * t)) / 2;
    // A lifted right lobe and a softer left shoulder. Shape is periodic
    // so the outline also works as the virtual robot's progress path.
    const crest = (head.crest ?? 0) * Math.max(0, -s) ** 2 * Math.sin(2 * t);
    const x = head.cx + r * k * c;
    const y = head.cy + r * k * s + b * crest * (1 + c);
    pts.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return `M${pts.join(' L')} Z`;
}
