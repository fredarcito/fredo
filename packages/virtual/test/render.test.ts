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
