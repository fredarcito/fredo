import { describe, expect, it } from 'vitest';
import { defaultSpec as spec } from '../src/spec.ts';
import { COMPONENTS, EMOTIONS, EYE_STYLES } from '../src/types.ts';

const HEX = /^#[0-9A-F]{6}$/;

function walk(v: unknown, path: string, visit: (path: string, v: unknown) => void): void {
  visit(path, v);
  if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, visit));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`, visit);
}

describe('face.json', () => {
  it('has every emotion, component and eye style', () => {
    expect(Object.keys(spec.emotions).sort()).toEqual([...EMOTIONS].sort());
    expect(Object.keys(spec.components).sort()).toEqual([...COMPONENTS].sort());
    expect(Object.keys(spec.styles.eyes).sort()).toEqual([...EYE_STYLES].sort());
  });

  it('is plain data: finite numbers, uppercase hex colors, no CSS strings', () => {
    walk(spec, 'spec', (path, v) => {
      if (typeof v === 'number') expect(Number.isFinite(v), path).toBe(true);
      if (typeof v === 'string' && !path.startsWith('spec.$comment') && !path.includes('typography')) {
        if (v.startsWith('#')) expect(v, path).toMatch(HEX);
        expect(v, path).not.toMatch(/px|deg|rgba|gradient|cubic-bezier|solid|calc\(/);
      }
    });
  });

  it('uses the approved defaults: neon eyes only (no brows, no mouth) on a soft head, no shine', () => {
    expect(spec.defaults).toEqual({ eyes: 'neon', brows: 'none', mouth: 'never', shine: false, head: true });
  });

  it('keeps the spring curve and squash from the prototype', () => {
    expect(spec.motion.easings.spring).toEqual([0.34, 1.28, 0.64, 1]);
    expect(spec.motion.squash).toEqual({ scale: [1.16, 0.78], ms: 120 });
  });

  it('gives every component a beat emotion that exists', () => {
    for (const c of COMPONENTS) expect(EMOTIONS).toContain(spec.components[c].beat);
  });

  it('uses flat colors for the ask buttons', () => {
    const [no, yes] = spec.components.ask.eyes;
    expect(no.fill).toBe('#F2777C');
    expect(yes.fill).toBe('#5BD39A');
    expect(no.shadow).toBeUndefined();
    expect(yes.shadow).toBeUndefined();
  });
  it('defines the offline and reconnect looks (CLAUDE.md)', () => {
    expect(spec.connection).toEqual({
      offline: { emotion: 'sleepy', opacity: 0.5, gaze: false, idle: false },
      online: { react: 'surprised', back: 'neutral' },
    });
  });
  it('keeps the ask texts clear of the buttons: title 1 line, detail 2 lines', () => {
    const texts = Object.fromEntries(
      spec.components.ask.elements.flatMap(e => (e.kind === 'text' ? [[e.id, e]] : [])),
    );
    expect(texts.label!.y).toBe(56);
    expect(texts.title).toMatchObject({ y: 82, left: 40, right: 40, style: { maxLines: 1 } });
    expect(texts.detail).toMatchObject({ y: 146, style: { maxLines: 2 } });
  });
  it('lets the ask detail open in full (approved values)', () => {
    expect(spec.components.ask.expand).toMatchObject({
      texts: ['detail'],
      more: { gap: 6, style: { size: 13 } },
      panel: { left: 66, right: 66, top: 70, bottom: 58, radius: 14, scrollbar: { width: 3, color: '#79DEFF' } },
      motion: { ms: 320, easing: 'spring' },
    });
    // The panel covers both buttons.
    const p = spec.components.ask.expand!.panel;
    for (const el of spec.components.ask.elements) {
      if (el.kind !== 'button') continue;
      expect(el.x).toBeGreaterThanOrEqual(p.left);
      expect(el.x + el.size).toBeLessThanOrEqual(spec.canvas.size - p.right);
      expect(el.y + el.size).toBeLessThanOrEqual(spec.canvas.size - p.bottom);
    }
  });
  it('clamps every component text and lets the cut ones open in full', () => {
    const style = (kind: 'card' | 'ring' | 'list' | 'focus', id: string) => {
      const el = spec.components[kind].elements.find(e => e.kind === 'text' && e.id === id);
      return el?.kind === 'text' ? el.style.maxLines : undefined;
    };
    expect(style('card', 'title')).toBe(1);
    expect(style('card', 'subtitle')).toBe(2);
    expect(style('ring', 'label')).toBe(2);
    expect(style('list', 'title')).toBe(1);
    expect(style('focus', 'label')).toBe(2);
    const rows = spec.components.list.elements.find(e => e.kind === 'rows');
    expect(rows?.kind === 'rows' && rows.label.maxLines).toBe(1);
    expect(spec.components.card.expand?.texts).toEqual(['title', 'subtitle']);
    expect(spec.components.ring.expand?.texts).toEqual(['label']);
    expect(spec.components.list.expand?.texts).toEqual(['title', 'rows']);
    expect(spec.components.focus.expand?.texts).toEqual(['label']);
    expect(spec.components.rec.expand).toBeUndefined();
    // Every expandable id names a real text element (or the list rows).
    for (const kind of ['card', 'ask', 'ring', 'list', 'focus'] as const) {
      const ids = spec.components[kind].elements.flatMap(e => (e.kind === 'text' ? [e.id] : e.kind === 'rows' ? ['rows'] : []));
      for (const id of spec.components[kind].expand!.texts) expect(ids).toContain(id);
    }
  });
});
