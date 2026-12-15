import { describe, expect, it } from 'vitest';
import { computeFace, headPath } from '../src/compute.ts';
import { defaultSpec as spec } from '../src/spec.ts';
import { COMPONENTS, EMOTIONS, EYE_STYLES } from '../src/types.ts';
import { ALL_MODES, SAMPLE_PROPS, allStyles, state } from './fixtures.ts';

function badValues(v: unknown, path = 'visual', out: string[] = []): string[] {
  if (v === undefined) out.push(`${path} is undefined`);
  else if (typeof v === 'number' && !Number.isFinite(v)) out.push(`${path} is ${v}`);
  else if (Array.isArray(v)) v.forEach((x, i) => badValues(x, `${path}[${i}]`, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) badValues(x, `${path}.${k}`, out);
  return out;
}

describe('computeFace', () => {
  it('resolves every mode × every style combination without undefined or NaN', () => {
    let count = 0;
    for (const style of allStyles())
      for (const mode of ALL_MODES)
        for (const squash of [false, true])
          for (const gaze of [null, [0.5, -0.8] as [number, number]]) {
            const v = computeFace(spec, state(mode, style, { squash, gaze }), SAMPLE_PROPS);
            expect(badValues(v), `${mode} ${JSON.stringify(style)}`).toEqual([]);
            count++;
          }
    expect(count).toBe(144 * 17 * 4); // 144 styles (eyes × brows × mouth × shine × head)
  });

  it('resolves with no props at all', () => {
    for (const mode of ALL_MODES) {
      const v = computeFace(spec, state(mode, spec.defaults));
      expect(badValues(v)).toEqual([]);
    }
  });

  it('rejects unknown modes', () => {
    expect(() => computeFace(spec, state('dancing' as never, spec.defaults))).toThrow(/Unknown face mode/);
  });

  describe('rules that are not data', () => {
    // The full face (brows and mouth) is still a style option; most checks use it.
    const neon = { ...spec.defaults, brows: 'arch' as const, mouth: 'always' as const };
    const white = { ...spec.defaults, eyes: 'white' as const };

    it('pushes the pupil into the visible part of the eye when the lid comes down', () => {
      // smug: lid at -80% → visible center (200-80)/2-1 = 59%
      const v = computeFace(spec, state('smug', white));
      expect(v.eyes[0].pupil.topPct).toBe(59);
      expect(v.eyes[1].pupil.topPct).toBe(54);
      // curious: only the left lid is down
      const c = computeFace(spec, state('curious', white));
      expect(c.eyes[0].pupil.topPct).toBe(Math.max(54, (200 - 70) / 2 - 1));
      expect(c.eyes[1].pupil.topPct).toBe(54);
    });

    it('in sleepy the pupil peeks just under the lid, except in neon (44%)', () => {
      expect(computeFace(spec, state('sleepy', white)).eyes[0].pupil.topPct).toBe(100 - 36 + 6);
      expect(computeFace(spec, state('sleepy', neon)).eyes[0].pupil.topPct).toBe(44);
    });

    it('hides the eyes in content (closed arcs) and starry (stars)', () => {
      const content = computeFace(spec, state('content', neon));
      expect(content.eyes.map(e => e.opacity)).toEqual([0, 0]);
      expect(content.layers.closedArcs.opacity).toBe(1);
      expect(content.mouth.opacity).toBe(0);
      expect(content.brows.map(b => b.opacity)).toEqual([0, 0]);
      const starry = computeFace(spec, state('starry', neon));
      expect(starry.eyes.map(e => e.opacity)).toEqual([0, 0]);
      expect(starry.layers.stars.opacity).toBe(1);
      expect(starry.layers.sparks.opacity).toBe(0);
    });

    it('shows the head behind the eyes in every emotion, never in components or with the head off', () => {
      for (const mode of ALL_MODES) {
        const v = computeFace(spec, state(mode, spec.defaults));
        expect(v.layers.head.opacity, mode).toBe(v.isEmotion ? 1 : 0);
      }
      expect(computeFace(spec, state('neutral', { ...spec.defaults, head: false })).layers.head.opacity).toBe(0);
    });

    it('draws the head as a closed outline inside the screen, pinched at the sides', () => {
      const d = headPath(spec.layers.head);
      expect(d.startsWith('M') && d.endsWith('Z')).toBe(true);
      const pts = d.slice(1, -1).split(' L').map(p => p.split(' ').map(Number) as [number, number]);
      const { cx, cy, w } = spec.layers.head;
      const C = spec.canvas.size / 2;
      for (const [x, y] of pts) expect(Math.hypot(x - C, y - C)).toBeLessThan(C);
      // The middle of the right side sits inside the full width (the pinch).
      expect(pts[0]![0]).toBeLessThan(cx + w / 2);
      expect(pts[0]![1]).toBeCloseTo(cy);
    });

    it('eyes-only expressions: happy closes the eyes (^^), surprised opens them wide, worried slants the lids outward', () => {
      const happy = computeFace(spec, state('happy', spec.defaults));
      expect(happy.layers.closedArcs.opacity).toBe(1);
      const surprised = spec.emotions.surprised.eyes[0]!;
      const neutral = spec.emotions.neutral.eyes[0]!;
      expect(surprised.w * surprised.h).toBeGreaterThan(neutral.w * neutral.h * 1.3);
      const [wl, wr] = spec.emotions.worried.lids;
      const [al, ar] = spec.emotions.angry.lids;
      expect(Math.sign(wl!.rot)).toBe(-Math.sign(al!.rot));
      expect(Math.sign(wr!.rot)).toBe(-Math.sign(ar!.rot));
    });

    it('eyes only by default: no brows or mouth in any emotion, and no smile under closed eyes', () => {
      for (const mode of ALL_MODES) {
        const v = computeFace(spec, state(mode, spec.defaults));
        expect(v.mouth.opacity, mode).toBe(0);
        expect(v.brows.map(b => b.opacity), mode).toEqual([0, 0]);
        expect(v.layers.tongue.opacity, mode).toBe(mode === 'playful' ? 1 : 0); // the tongue stays as an extra
        expect(v.layers.closedArcs.mouth, mode).toBe(false);
      }
      expect(computeFace(spec, state('content', neon)).layers.closedArcs.mouth).toBe(true);
    });

    it('shows the tongue only in playful, with or without a mouth', () => {
      for (const mode of ALL_MODES) {
        const v = computeFace(spec, state(mode, neon));
        expect(v.layers.tongue.opacity, mode).toBe(mode === 'playful' ? 1 : 0);
      }
      expect(computeFace(spec, state('playful', { ...neon, mouth: 'never' })).layers.tongue.opacity).toBe(1);
    });

    it('closed eyes and mouth use the eye style ink (white in white/iris)', () => {
      for (const eyes of EYE_STYLES) {
        const v = computeFace(spec, state('content', { ...neon, eyes }));
        expect(v.layers.closedArcs.color).toBe(spec.styles.eyes[eyes].ink);
        expect(v.mouth.color).toBe(spec.styles.eyes[eyes].ink);
      }
      expect(spec.styles.eyes.white.ink).toBe('#F4F5F7');
      expect(spec.styles.eyes.iris.ink).toBe('#F4F5F7');
    });

    it('has no glow at all with shine off', () => {
      for (const mode of ALL_MODES)
        for (const eyes of EYE_STYLES) {
          const v = computeFace(spec, state(mode, { ...neon, eyes }), SAMPLE_PROPS);
          const glows = [
            ...v.eyes.map(e => e.shadow), ...v.brows.map(b => b.shadow), v.mouth.shadow,
            v.layers.closedArcs.shadow, v.layers.stars.shadow, v.components.ring.progress?.shadow ?? [],
          ];
          expect(glows.every(g => g.length === 0), `${mode}/${eyes}`).toBe(true);
        }
    });

    it('hides pupils in glow style and brows/mouth in components', () => {
      for (const mode of EMOTIONS)
        expect(computeFace(spec, state(mode, { ...neon, eyes: 'glow' })).eyes[0].pupil.opacity).toBe(0);
      for (const mode of COMPONENTS) {
        const v = computeFace(spec, state(mode, neon), SAMPLE_PROPS);
        expect(v.brows[0].opacity + v.mouth.opacity + v.eyes[0].pupil.opacity).toBe(0);
      }
    });

    it('follows the mouth mode', () => {
      const shown = (mode: (typeof EMOTIONS)[number], m: 'never' | 'some' | 'always') =>
        computeFace(spec, state(mode, { ...neon, mouth: m })).mouth.opacity;
      expect(shown('curious', 'always')).toBe(1);
      expect(shown('curious', 'some')).toBe(0);
      expect(shown('smug', 'some')).toBe(1);
      expect(shown('smug', 'never')).toBe(0);
    });

    it('keeps visible pupils inside each eye at all four gaze extremes', () => {
      for (const mode of EMOTIONS) for (const x of [-1, 1]) for (const y of [-1, 1]) {
        const v = computeFace(spec, state(mode, neon, { gaze: [x,y] }));
        for (const e of v.eyes) {
          const p = e.pupil;
          if (!p.opacity) continue;
          const u = p.dx / ((e.w - p.d) / 2);
          const v = (p.dy + e.h * (p.topPct / 100 - .5)) / ((e.h - p.d) / 2);
          expect(Math.hypot(u,v), mode).toBeLessThan(1);
        }
      }
    });

    it('moves pupils with gaze and stops looking around', () => {
      const idle = computeFace(spec, state('neutral', neon));
      expect(idle.eyes[0].pupil.look).not.toBeNull();
      const v = computeFace(spec, state('neutral', neon, { gaze: [1, -1] }));
      expect(v.eyes[0].pupil.dx).toBeGreaterThan(12);
      expect(v.eyes[0].pupil.dy).toBeLessThan(-14);
      expect(computeFace(spec, state('neutral', neon, { gaze: [1, 0] })).eyes[0].pupil.dx).toBe(14);
      expect(computeFace(spec, state('neutral', neon, { gaze: [0, -1] })).eyes[0].pupil.dy).toBe(-16);
      expect(v.brows[0].dx).toBeCloseTo(5.6);
      expect(v.eyes[0].pupil.look).toBeNull();
    });

    it('fills the ring from the value and formats content from props', () => {
      const v = computeFace(spec, state('ring', neon), SAMPLE_PROPS);
      expect(v.components.ring.progress?.dashOffset).toBe(285);
      expect(v.components.ring.texts.map(t => t.text)).toEqual(['68%', 'tokens de hoy']);
      const list = computeFace(spec, state('list', neon), SAMPLE_PROPS).components.list;
      expect(list.texts[0]?.text).toBe('HOY');
      expect(list.rows.map(r => r.opacity)).toEqual([1, 1, 0.6]);
      const rec = computeFace(spec, state('rec', neon, { locale: 'en' }), { rec: { elapsed: 1934 } }).components.rec;
      expect(rec.texts.map(t => t.text)).toEqual(['REC', '32:14']);
    });
  });
  it('expands the current component, and covers the ask buttons while open', () => {
    const open = computeFace(spec, state('ask', spec.defaults, { expanded: true }), SAMPLE_PROPS).components.ask;
    expect(open).toMatchObject({ active: true, expanded: true, interactive: false });
    const closed = computeFace(spec, state('ask', spec.defaults), SAMPLE_PROPS).components.ask;
    expect(closed).toMatchObject({ expanded: false, interactive: true });
    const elsewhere = computeFace(spec, state('card', spec.defaults, { expanded: true }), SAMPLE_PROPS).components;
    expect(elsewhere.ask.expanded).toBe(false);
    expect(elsewhere.card.expanded).toBe(true);
  });
});
