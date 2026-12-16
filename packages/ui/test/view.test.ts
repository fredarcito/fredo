import { describe, expect, it } from 'vitest';
import {
  COMPONENTS, ICON_NAMES, LAYOUTS, catalog, catalogPrompt, formatViewIssues, iconNode, isIconName, suggestIcons,
  validateView, viewJsonSchema,
} from '../src/index.ts';

const bitcoin = {
  root: 'main',
  elements: {
    main: { type: 'center', props: {}, children: ['coin', 'name', 'price', 'change', 'chart'] },
    coin: { type: 'icon', props: { name: 'bitcoin' }, children: [] },
    name: { type: 'label', props: { text: 'Bitcoin' }, children: [] },
    price: { type: 'number', props: { value: 97250, prefix: '$', decimals: 0 }, children: [] },
    change: { type: 'delta', props: { value: -1.2 }, children: [] },
    chart: { type: 'sparkline', props: { points: [3, 2, 4, 1] }, children: [] },
  },
};

const fail = (input: unknown) => {
  const r = validateView(input);
  if (r.ok) throw new Error('expected an invalid view');
  return r.issues;
};

describe('catalog', () => {
  it('has the four layouts and 26 components', () => {
    expect(COMPONENTS).toHaveLength(26);
    expect(catalog.componentNames.sort()).toEqual([...LAYOUTS, ...COMPONENTS].sort());
  });

  it('describes every type in the prompt, with an example and no json-render streaming jargon', () => {
    const p = catalogPrompt();
    for (const t of [...LAYOUTS, ...COMPONENTS]) expect(p).toContain(`- ${t} {`);
    expect(p).toContain('EXAMPLE');
    expect(p).not.toMatch(/JSONL|\$state|repeat/);
  });
});

describe('validateView', () => {
  it('accepts a valid view', () => {
    const r = validateView(bitcoin);
    expect(r.ok).toBe(true);
  });

  it('fills in missing props and children of components', () => {
    const r = validateView({ root: 'm', elements: { m: { type: 'center', children: ['t'] }, t: { type: 'title', props: { text: 'Hola' } } } });
    expect(r.ok && r.view.elements.t).toEqual({ type: 'title', props: { text: 'Hola' }, children: [] });
  });

  it('explains unknown types and bad props with their path', () => {
    const issues = fail({
      root: 'm',
      elements: { m: { type: 'stack', children: ['a', 'b'] }, a: { type: 'chart' }, b: { type: 'number', props: { value: 'x' } } },
    });
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: ['elements', 'a', 'type'], message: expect.stringContaining('Unknown type. Use one of: stack') }),
        expect.objectContaining({ path: ['elements', 'b', 'props', 'value'] }),
      ]),
    );
  });

  it('suggests Lucide names for an unknown icon', () => {
    const issues = fail({ root: 'i', elements: { i: { type: 'icon', props: { name: 'rain' } } } });
    expect(issues[0]!.message).toMatch(/Unknown icon "rain".*"cloud-rain"/);
  });

  it('reports a missing root or child', () => {
    expect(fail({ root: 'x', elements: { m: { type: 'title', props: { text: 'a' } } } })[0]!.message).toMatch(/Root element "x" not found/);
    expect(fail({ root: 'm', elements: { m: { type: 'stack', children: ['zz'] } } })[0]!.message).toMatch(/child "zz"/);
  });

  it('rejects children on components, empty layouts and too many rows', () => {
    const issues = fail({
      root: 'm',
      elements: {
        m: { type: 'stack', children: ['t', 'l', 'e'] },
        t: { type: 'title', props: { text: 'a' }, children: ['l'] },
        e: { type: 'ring', children: [] },
        l: { type: 'list', children: ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'] },
        ...Object.fromEntries([1, 2, 3, 4, 5, 6].map(i => [`r${i}`, { type: 'text', props: { text: `${i}` } }])),
      },
    });
    const text = formatViewIssues(issues);
    expect(text).toContain('elements.t.children: "title" is a component and cannot have children');
    expect(text).toContain('Layout "ring" needs at least one child');
    expect(text).toContain('"list" fits at most 3 children (has 6)');
  });

  it('rejects cycles, shared children and deep trees', () => {
    expect(fail({ root: 'a', elements: { a: { type: 'stack', children: ['b'] }, b: { type: 'stack', children: ['a'] } } })[0]!.message).toMatch(/appears twice/);
    expect(
      fail({ root: 'a', elements: { a: { type: 'stack', children: ['t', 't'] }, t: { type: 'title', props: { text: 'x' } } } })[0]!.message,
    ).toMatch(/appears twice/);
    const deep = {
      root: 'a',
      elements: {
        a: { type: 'stack', children: ['b'] }, b: { type: 'stack', children: ['c'] }, c: { type: 'stack', children: ['d'] },
        d: { type: 'stack', children: ['t'] }, t: { type: 'title', props: { text: 'x' } },
      },
    };
    expect(fail(deep)[0]!.message).toMatch(/Too deep/);
  });

  it('rejects things that are not views', () => {
    expect(fail(null).length).toBeGreaterThan(0);
    expect(fail({ hello: 1 }).length).toBeGreaterThan(0);
  });
});

describe('viewJsonSchema', () => {
  it('types every element with its props', () => {
    const text = JSON.stringify(viewJsonSchema());
    for (const t of [...LAYOUTS, ...COMPONENTS]) expect(text).toContain(`"const":"${t}"`);
    expect(text).toContain('"sparkline"');
    expect(text).toContain('"points"');
  });
});

describe('icons', () => {
  it('names Lucide icons in kebab-case', () => {
    expect(ICON_NAMES.length).toBeGreaterThan(1500);
    for (const n of ['bitcoin', 'cloud-rain', 'arrow-down-0-1', 'clock-10', 'calendar']) expect(isIconName(n)).toBe(true);
    expect(isIconName('CloudRain')).toBe(false);
    expect(iconNode('cloud-rain')?.[0]?.[0]).toBe('path');
  });

  it('suggests close names', () => {
    expect(suggestIcons('rain')).toContain('cloud-rain');
    expect(suggestIcons('weather sun')).toContain('sun');
    expect(suggestIcons('')).toEqual([]);
  });
});

describe('app types', () => {
  it('accepts rows in a list, a panel, an area sparkline and icon buttons', () => {
    const r = validateView({
      root: 'm',
      elements: {
        m: { type: 'stack', children: ['l', 'p', 's', 'b'] },
        l: { type: 'list', children: ['r1', 'r2'] },
        r1: { type: 'row', props: { title: 'Daily', subtitle: 'Sala 2', icon: 'calendar', trailing: '10:00', unread: true } },
        r2: { type: 'row', props: { title: 'Ethereum', monogram: 'ET', delta: -1.4 } },
        p: { type: 'panel', props: { title: 'Resumen', items: ['3 PRs abiertos', 'Deploy ok'] } },
        s: { type: 'sparkline', props: { points: [1, 3, 2], fill: true, dot: true } },
        b: { type: 'buttons', props: { items: [{ icon: 'skip-back' }, { icon: 'play', tone: 'info' }, { icon: 'skip-forward' }] } },
      },
    });
    expect(r.ok).toBe(true);
  });

  it('rejects empty buttons, three labeled buttons, too many bullets and a bad row icon', () => {
    const text = formatViewIssues(fail({
      root: 'm',
      elements: {
        m: { type: 'stack', children: ['b1', 'b2', 'p', 'r'] },
        b1: { type: 'buttons', props: { items: [{ tone: 'info' }] } },
        b2: { type: 'buttons', props: { items: [{ label: 'a' }, { label: 'b' }, { label: 'c' }] } },
        p: { type: 'panel', props: { items: ['a', 'b', 'c', 'd'] } },
        r: { type: 'row', props: { title: 'x', icon: 'rain' } },
      },
    }));
    expect(text).toContain('A button needs a label, an icon or both');
    expect(text).toContain('Three buttons only as icons');
    expect(text).toMatch(/elements\.p\.props\.items/);
    expect(text).toContain('Unknown icon "rain"');
  });
});

describe('catalog prompt examples', () => {
  it('are all valid views', () => {
    const lines = catalogPrompt().split('\n');
    const examples = lines.flatMap((l, i) => (l.startsWith('EXAMPLE (') ? [JSON.parse(lines[i + 1]!)] : []));
    expect(examples.length).toBe(4);
    for (const e of examples) expect(validateView(e).ok).toBe(true);
  });
});

describe('native component limits', () => {
  it.each([
    ['gauge', { value: 101 }], ['progressRing', { value: 5, min: 5, max: 5 }],
    ['slider', { value: 1, step: 0 }], ['counter', { value: -1 }],
    ['timer', { seconds: 60, remaining: 61 }], ['timer', { seconds: 86401 }], ['toggle', { label: 'Audio', value: 1 }],
    ['calendar', { year: 2025, month: 2, day: 29 }],
    ['donutChart', { values: [0, 1] }], ['barChart', { values: [1, 2], labels: ['A'] }],
    ['timeline', { items: [] }], ['waveform', { values: Array(121).fill(1) }],
    ['carousel', { items: Array(9).fill('Slide') }], ['checklist', { items: Array(4).fill('Task') }],
    ['qrCode', { text: 'ñ'.repeat(54) }],
  ])('rejects invalid %s props', (type, props) => {
    fail({ root: 'x', elements: { x: { type, props } } });
  });

  it('limits the QR buffers per view', () => {
    const qr = { type: 'qrCode', props: { text: 'ñ'.repeat(53) } };
    const elements = { a: qr, b: qr, c: qr };
    fail({ root: 'm', elements: { ...elements, m: { type: 'center', children: ['a','b','c'] } } });
    expect(validateView({root:'a', elements:{a:qr}}).ok).toBe(true);
  });
});

it('supports up to 24 rows in an explicitly scrollable list', () => {
  const page = (n: number, type = 'row') => {
    const children = Array.from({length:n}, (_, i) => 'r'+i);
    return validateView({root:'l', elements:{
      l:{type:'list',props:{scrollable:true},children},
      ...Object.fromEntries(children.map(k => [k,{type,props:{title:k,detail:'Details',text:k}}])),
    }});
  };
  expect(page(24).ok).toBe(true);
  expect(page(25).ok).toBe(false);
  expect(page(4,'text').ok).toBe(false);
});
