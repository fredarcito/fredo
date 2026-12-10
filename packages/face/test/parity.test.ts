// Parity: visualToStyles(computeFace(...)) must produce the same CSS as the
// prototype's renderVals() for every mode × style × squash × gaze combination.
import { describe, expect, it } from 'vitest';
import { computeFace } from '../src/compute.ts';
import { visualToStyles, type StyleObject } from '../src/css.ts';
import { defaultSpec as spec } from '../src/spec.ts';
import { ALL_MODES, PROTOTYPE_PROPS, allStyles, state } from './fixtures.ts';
import { loadPrototype } from './prototype.ts';

/** prototype renderVals key → our element id */
const KEY_MAP: Record<string, string> = {
  face: 'face', bezel: 'bezel', eyeL: 'eyeL', eyeR: 'eyeR', pupilL: 'pupilL', pupilR: 'pupilR',
  lidL: 'lidL', lidR: 'lidR', lowL: 'lowL', lowR: 'lowR', sparkL: 'highlightL', sparkR: 'highlightR',
  browL: 'browL', browR: 'browR', mouth: 'mouth', tongue: 'tongue', sparks: 'sparks', starsSvg: 'stars',
  gears: 'gears', contentSvg: 'closedArcs', contentStroke: 'closedArcsStroke', blushL: 'blushL', blushR: 'blushR',
  ovCard: 'ov.card', ovAsk: 'ov.ask', ovRing: 'ov.ring', ovList: 'ov.list', ovRec: 'ov.rec', ovFocus: 'ov.focus',
  cardRipple: 'card.ripple', cardCheck: 'card.check', cardTitle: 'card.title', cardSub: 'card.subtitle',
  askLabel: 'ask.label', askTitle: 'ask.title', askCmd: 'ask.detail', askX1: 'ask.no0', askX2: 'ask.no1', askOk: 'ask.yes0',
  arc: 'ring.arc', ringNum: 'ring.value', ringLbl: 'ring.label', listHead: 'list.title',
  li0: 'list.row0', li1: 'list.row1', li2: 'list.row2', recLabel: 'rec.label', recTime: 'rec.elapsed',
  focusTime: 'focus.remaining', focusSub: 'focus.label',
};
/** Not compared: page chrome, controls, and spark2 (always invisible, dropped). */
const SKIP = new Set(['sdk', 'note', 'styleCtl', 'shineCtl', 'browCtl', 'mouthCtl', 'emoCtl', 'compCtl', 'onMove', 'onLeave', 'approve', 'deny', 'spark2', 'bars']);
const ANIM_NAMES: Record<string, string> = { blinkLid: 'blink', lookP: 'look', ripple: 'ripple', recPulse: 'recPulse', recBlink: 'recBlink', wave: 'wave' };
const UNITLESS = /^(opacity|fontWeight|zIndex|flex|lineHeight)$/;

const ms = (tok: string) => (tok.endsWith('ms') ? Number.parseFloat(tok) : Math.round(Number.parseFloat(tok) * 1000));
const isTime = (tok: string) => /^-?[\d.]+m?s$/.test(tok);
function normEasing(tok: string): string {
  const m = tok.match(/^cubic-bezier\(([^)]*)\)$/);
  return m ? `cb(${m[1]!.split(',').map(Number).join(',')})` : tok;
}
function splitTop(v: string): string[] {
  const out: string[] = []; let depth = 0; let cur = '';
  for (const ch of v) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
function normTransition(v: string): string {
  return splitTop(v).map(part => {
    const toks = part.split(/\s+/);
    const prop = toks[0]!; const times = toks.filter(isTime).map(ms);
    const eas = toks.slice(1).find(t => !isTime(t)) ?? 'ease';
    return `${prop} ${times[0] ?? 0} ${normEasing(eas)} ${times[1] ?? 0}`;
  }).join(', ');
}
function normAnimation(v: string): string {
  if (v === 'none') return v;
  return splitTop(v).map(part => {
    const toks = part.split(/\s+/);
    let name = toks[0]!.replace(/^fredo-/, ''); name = ANIM_NAMES[name] ?? name;
    const times = toks.filter(isTime).map(ms);
    const rest = toks.slice(1).filter(t => !isTime(t));
    const iter = rest.find(t => t === 'infinite' || /^\d+$/.test(t)) ?? '1';
    const fill = rest.find(t => ['both', 'forwards', 'backwards'].includes(t)) ?? 'none';
    const eas = rest.find(t => t !== iter && t !== fill) ?? 'ease';
    return `${name} ${times[0] ?? 0} ${normEasing(eas)} ${times[1] ?? 0} ${iter} ${fill}`;
  }).join(', ');
}
function normOrigin(v: string): string {
  const kw: Record<string, string> = { left: '0%', center: '50%', right: '100%', top: '0%', bottom: '100%' };
  let [a = '50%', b = '50%'] = v.split(/\s+/);
  if (a === 'top' || a === 'bottom') [a, b] = [b, a];
  return `${kw[a] ?? a} ${kw[b] ?? b}`;
}
function norm(key: string, raw: unknown): string {
  let v = typeof raw === 'number' && !UNITLESS.test(key) ? `${raw}px` : String(raw);
  if (key === 'transition') return normTransition(v);
  if (key === 'animation') return normAnimation(v);
  if (key === 'transformOrigin') return normOrigin(v);
  v = v.replace(/\s+/g, ' ').replace(/,\s+/g, ',').replace(/(^|[\s(,])0%/g, '$10').trim();
  // 1.1500000000000001 → 1.15 style float noise
  return v.replace(/-?\d+\.\d{6,}/g, n => String(Number(Number(n).toFixed(4))));
}
function normalize(style: StyleObject | Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(style ?? {})) if (v !== null && v !== undefined) out[k] = norm(k, v);
  return out;
}
/** Hidden elements: only opacity and transition matter (what you see and how it leaves). */
function comparable(a: Record<string, string>, b: Record<string, string>): [Record<string, string>, Record<string, string>] {
  if (a.opacity === '0' && b.opacity === '0') {
    const pick = (o: Record<string, string>): Record<string, string> => ({ opacity: o.opacity ?? '', transition: o.transition ?? '' });
    return [pick(a), pick(b)];
  }
  return [a, b];
}

describe('parity with the prototype renderVals()', () => {
  const Component = loadPrototype();

  it('produces the same styles for every mode, style, squash and gaze', () => {
    const failures: string[] = [];
    let checked = 0;
    for (const style of allStyles())
      for (const mode of ALL_MODES)
        for (const squash of [false, true])
          for (const gaze of [null, [0.4, -0.7] as [number, number]]) {
            const proto = new Component();
            Object.assign(proto.state, {
              mode, squash, eyeStyle: style.eyes, brows: style.brows, mouthMode: style.mouth, shine: style.shine,
              hover: gaze !== null, gx: gaze?.[0] ?? 0, gy: gaze?.[1] ?? 0,
            });
            const pv = proto.renderVals();
            const ours = visualToStyles(spec, computeFace(spec, state(mode, style, { squash, gaze }), PROTOTYPE_PROPS));
            const label = `${mode} ${style.eyes}/${style.brows}/${style.mouth}/${style.shine ? 'shine' : 'flat'}${squash ? ' squash' : ''}${gaze ? ' gaze' : ''}`;
            for (const [pk, pval] of Object.entries(pv)) {
              if (SKIP.has(pk)) continue;
              const id = KEY_MAP[pk];
              if (!id) { failures.push(`unmapped prototype key ${pk}`); continue; }
              const [a, b] = comparable(normalize(pval as Record<string, unknown>), normalize(ours[id]));
              for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
                if (a[k] !== b[k]) failures.push(`${label} · ${id}.${k}: prototype=${a[k]} ours=${b[k]}`);
              }
              checked++;
            }
            const bars = pv.bars as { style: Record<string, unknown> }[];
            bars.forEach((bar, i) => {
              const [a, b] = comparable(normalize(bar.style), normalize(ours[`rec.bar${i}`]));
              for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
                if (a[k] !== b[k]) failures.push(`${label} · rec.bar${i}.${k}: prototype=${a[k]} ours=${b[k]}`);
            });
          }
    const unique = [...new Set(failures.map(f => f.replace(/^\S+ \S+( squash)?( gaze)? · /, '')))];
    expect(unique.slice(0, 40), `${failures.length} mismatches`).toEqual([]);
    expect(checked).toBeGreaterThan(50000);
  });
});
