// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { formatNumber, renderView } from '../src/ui/render.ts';
import { initials } from '../src/ui/shell.ts';

const types = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-fredo-type]')].map(e => e.dataset.fredoType);

describe('renderView (experimental)', () => {
  it('renders every catalog type', () => {
    const root = renderView({
      root: 'm',
      elements: {
        m: { type: 'stack', children: ['c', 'r', 'l'] },
        c: { type: 'center', children: ['t', 'lb', 'tx', 'n', 'd', 's', 'tg', 'b', 'i', 'mo'] },
        t: { type: 'title', props: { text: 'Bitcoin' } },
        lb: { type: 'label', props: { text: 'precio' } },
        tx: { type: 'text', props: { text: 'Detalle' } },
        n: { type: 'number', props: { value: 97250.5, prefix: '$', decimals: 0, unit: 'USD' } },
        d: { type: 'delta', props: { value: -1.25 } },
        s: { type: 'sparkline', props: { points: [1, 3, 2] } },
        tg: { type: 'tag', props: { text: 'live', tone: 'good' } },
        b: { type: 'buttons', props: { items: [{ label: 'Ok', tone: 'good' }] } },
        i: { type: 'icon', props: { name: 'bitcoin' } },
        mo: { type: 'monogram', props: { text: 'BT' } },
        r: { type: 'ring', props: { hub: true }, children: ['x1', 'x2', 'x3'] },
        l: { type: 'list', children: ['x4'] },
        x1: { type: 'title', props: { text: 'mid' } },
        x2: { type: 'icon', props: { name: 'sun' } },
        x3: { type: 'icon', props: { name: 'moon' } },
        x4: { type: 'text', props: { text: 'fila' } },
      },
    }, { locale: 'en-US' });
    expect(types(root)).toEqual([
      'stack', 'center', 'title', 'label', 'text', 'number', 'delta', 'sparkline', 'tag', 'buttons', 'icon', 'monogram',
      'ring', 'icon', 'icon', 'title', 'list', 'text',
    ]);
    expect(root.querySelector('[data-fredo-type="number"]')!.textContent).toBe('$97,251USD');
    expect(root.querySelector('[data-fredo-type="delta"]')!.textContent).toBe('−1.3%');
    expect(root.querySelector('[data-fredo-type="icon"] svg path')).not.toBeNull();
    expect(root.querySelectorAll('[data-fredo-fit]')).toHaveLength(3);
  });

  it('skips unknown types and broken references instead of failing', () => {
    const root = renderView({ root: 'm', elements: { m: { type: 'stack', children: ['a', 'zz', 'm'] }, a: { type: 'chart' } } });
    expect(types(root)).toEqual(['stack']);
  });

  it('formats numbers by locale and decimals', () => {
    expect(formatNumber(1234.5, 2, 'es-AR')).toBe('1.234,50');
    expect(formatNumber(0.123456789, undefined, 'en')).toBe('0.123457');
  });

  it('makes monograms from names', () => {
    expect(initials('Precio Bitcoin')).toBe('PB');
    expect(initials('clima')).toBe('CL');
  });
});

describe('legibility (design/principios-ux.md)', () => {
  it('no text is smaller than the minimum or thinner than the minimum weight', async () => {
    const { TOKENS } = await import('../src/ui/tokens.ts');
    const root = renderView({
      root: 'c',
      elements: {
        c: { type: 'center', children: ['t', 'lb', 'tx', 'n', 'd', 'tg', 'b', 'mo'] },
        t: { type: 'title', props: { text: 'Clima' } },
        lb: { type: 'label', props: { text: 'hoy' } },
        tx: { type: 'text', props: { text: 'Lluvia por la tarde' } },
        n: { type: 'number', props: { value: 17, unit: '°C', prefix: '~', size: 'sm' } },
        d: { type: 'delta', props: { value: 2 } },
        tg: { type: 'tag', props: { text: 'hoy' } },
        b: { type: 'buttons', props: { items: [{ label: 'Ok' }] } },
        mo: { type: 'monogram', props: { text: 'CL', size: 'sm' } },
      },
    });
    const min = TOKENS.size.minText.secondary;
    for (const e of root.querySelectorAll<HTMLElement>('*')) {
      const font = e.style.font;
      if (font) {
        const [weight, size] = font.split(' ');
        expect(Number(weight), font).toBeGreaterThanOrEqual(TOKENS.size.minWeight);
        expect(parseFloat(size!), font).toBeGreaterThanOrEqual(min);
      }
      const fs = e.style.fontSize;
      if (fs && !fs.startsWith(`max(${min}px`)) expect(parseFloat(fs), fs).toBeGreaterThanOrEqual(min);
    }
  });
});

describe('app types (experimental)', () => {
  it('renders a row with icon, subtitle, value and unread dot, and a row with a monogram and a change', () => {
    const root = renderView({
      root: 'l',
      elements: {
        l: { type: 'list', children: ['a', 'b'] },
        a: { type: 'row', props: { title: 'Daily', subtitle: 'Sala 2', icon: 'video', trailing: '10:00', unread: true } },
        b: { type: 'row', props: { title: 'Ethereum', monogram: 'ET', delta: -1.4 } },
      },
    });
    const [a, b] = [...root.querySelectorAll<HTMLElement>('[data-fredo-type="row"]')];
    expect(a!.querySelector('svg')).not.toBeNull();
    expect(a!.textContent).toBe('DailySala 210:00');
    expect(a!.querySelector('[data-fredo-unread]')).not.toBeNull();
    expect(b!.textContent).toContain('ET');
    expect(b!.textContent).toContain('1.4%');
    expect(b!.querySelector('[data-fredo-unread]')).toBeNull();
  });

  it('renders a panel with a caption and at most three bullets', () => {
    const root = renderView({
      root: 'p',
      elements: { p: { type: 'panel', props: { title: 'Resumen', items: ['a', 'b', 'c', 'd'] } } },
    });
    const p = root.querySelector<HTMLElement>('[data-fredo-type="panel"]')!;
    expect(p.textContent).toBe('Resumenabc');
  });

  it('shades the area under a sparkline and marks its last point only when asked', () => {
    const view = (extra: object) => renderView({ root: 's', elements: { s: { type: 'sparkline', props: { points: [1, 3, 2], ...extra } } } });
    expect(view({}).querySelector('[data-fredo-area], [data-fredo-dot]')).toBeNull();
    const both = view({ fill: true, dot: true });
    expect(both.querySelector('[data-fredo-area]')).not.toBeNull();
    expect(both.querySelector('[data-fredo-dot]')).not.toBeNull();
  });

  it('draws icon-only buttons as circles, up to three', () => {
    const root = renderView({
      root: 'b',
      elements: { b: { type: 'buttons', props: { items: [{ icon: 'skip-back' }, { icon: 'play', tone: 'info' }, { icon: 'skip-forward' }] } } },
    });
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('button')];
    expect(buttons).toHaveLength(3);
    for (const b of buttons) {
      expect(b.querySelector('svg')).not.toBeNull();
      expect(b.style.width).toBe(b.style.height);
    }
  });
});
