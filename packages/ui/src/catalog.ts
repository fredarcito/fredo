// Fredo's view catalog (experimental): what an agent may put on the round
// screen. A view is a flat json-render spec: { root, elements: { key: { type,
// props, children } } }. Layouts take children; components are leaves.
// The data is fixed in the view (no recipes or data sources yet).

import { defineCatalog, defineSchema, type PromptTemplate } from '@json-render/core';
import { z } from 'zod';
import { isIconName, suggestIcons } from './icons.ts';

const line = (max: number) => z.string().min(1).max(max);
const tone = z.enum(['neutral', 'good', 'bad', 'info']);
const size = z.enum(['sm', 'md', 'lg']);

const iconName = z
  .string()
  .min(1)
  .superRefine((name, ctx) => {
    if (isIconName(name)) return;
    const near = suggestIcons(name);
    ctx.addIssue({
      code: 'custom',
      message: `Unknown icon "${name}". Use a Lucide name (lucide.dev/icons)${near.length ? `, e.g. ${near.map(n => `"${n}"`).join(', ')}` : ''}.`,
    });
  });

export const LAYOUTS = ['stack', 'center', 'ring', 'list'] as const;
export const COMPONENTS = [
  'title', 'label', 'text', 'number', 'delta', 'sparkline', 'tag', 'buttons', 'icon', 'monogram', 'row', 'panel',
] as const;
export type LayoutType = (typeof LAYOUTS)[number];
export type ComponentType = (typeof COMPONENTS)[number];
export type ElementType = LayoutType | ComponentType;

export const PROPS = {
  // ── Layouts ────────────────────────────────────────────────────────────────
  stack: z.object({
    direction: z.enum(['column', 'row']).optional().describe('Default column.'),
    gap: size.optional().describe('Default md.'),
    align: z.enum(['start', 'center']).optional().describe('Default center.'),
  }),
  center: z.object({}),
  ring: z.object({
    hub: z.boolean().optional().describe('When true, the first child sits in the middle and the rest go around the edge.'),
  }),
  list: z.object({}),
  // ── Components ─────────────────────────────────────────────────────────────
  title: z.object({ text: line(60) }),
  label: z.object({ text: line(40) }),
  text: z.object({
    text: line(2000),
    expand: z.boolean().optional().describe('When true, a cut text ends in "… Ver más" and tapping it opens the full text.'),
    lines: z.number().int().min(1).max(8).optional().describe('Most lines before it is cut. Default 2.'),
  }),
  number: z.object({
    value: z.number(),
    prefix: z.string().max(4).optional().describe('e.g. "$".'),
    unit: z.string().max(8).optional().describe('e.g. "°C", "%", "BTC".'),
    decimals: z.number().int().min(0).max(6).optional().describe('Default: as given.'),
    size: size.optional().describe('Default lg.'),
  }),
  delta: z.object({
    value: z.number().describe('Change; positive goes up (good), negative goes down (bad).'),
    format: z.enum(['percent', 'number']).optional().describe('Default percent.'),
    decimals: z.number().int().min(0).max(4).optional().describe('Default 1.'),
  }),
  sparkline: z.object({
    points: z.array(z.number()).min(2).max(120),
    tone: z.enum(['auto', 'neutral', 'good', 'bad']).optional().describe('auto (default): good if the last point is >= the first, else bad.'),
    fill: z.boolean().optional().describe('Shade the area under the line. Default false.'),
    dot: z.boolean().optional().describe('Mark the last point. Default false.'),
  }),
  tag: z.object({ text: line(20), tone: tone.optional() }),
  buttons: z.object({
    items: z
      .array(
        z
          .object({ label: line(16).optional(), icon: iconName.optional(), tone: tone.optional() })
          .refine(b => b.label !== undefined || b.icon !== undefined, { message: 'A button needs a label, an icon or both.' }),
      )
      .min(1)
      .max(3),
  }).refine(p => p.items.length <= 2 || p.items.every(b => b.label === undefined), {
    message: 'Three buttons only as icons (no labels); with labels, at most two.',
    path: ['items'],
  }),
  icon: z.object({ name: iconName, size: size.optional(), tone: tone.optional() }),
  monogram: z.object({ text: z.string().min(1).max(2), size: size.optional() }),
  row: z.object({
    title: line(40),
    subtitle: line(60).optional().describe('One line under the title.'),
    icon: iconName.optional().describe('Lucide icon on the left.'),
    monogram: z.string().min(1).max(2).optional().describe('One or two letters on the left (instead of an icon).'),
    trailing: line(10).optional().describe('Short text on the right, e.g. "10:00" or "$97K".'),
    delta: z.number().optional().describe('A change in percent on the right (instead of trailing).'),
    unread: z.boolean().optional().describe('A dot that marks something new.'),
  }),
  panel: z.object({
    title: line(24).optional().describe('Small caption on top, e.g. "Resumen".'),
    icon: iconName.optional(),
    items: z.array(line(48)).min(1).max(3).describe('Bullets, one line each.'),
  }),
} as const satisfies Record<ElementType, z.ZodObject>;

export const DESCRIPTIONS: Record<ElementType, string> = {
  stack: 'Layout. Children one after another (column or row), centered inside the round safe zone.',
  center: 'Layout. Children centered in the middle of the screen, tightly grouped. Good for one big value.',
  ring: 'Layout. Children placed around the edge of the round screen, starting at the top, clockwise.',
  list: 'Layout. Children as rows with dividers, one line each (use row for an icon, a subtitle and a value on the right). Up to 3 rows.',
  title: 'Main text. One line; longer text ends in "…".',
  label: 'Small caption above or below a value. One line.',
  text: 'Secondary text. Up to two lines (or `lines`); longer text ends in "…" (or "… Ver más" with expand).',
  number: 'A big numeric value with optional prefix, unit and decimals.',
  delta: 'A change with an up/down arrow, green when positive and red when negative.',
  sparkline: 'A small line chart of the given points.',
  tag: 'A short pill of text with a tone.',
  buttons: 'One or two buttons with a label and/or an icon, or three icon-only buttons (e.g. player controls). In this experiment they only react on tap; they send nothing back.',
  icon: 'An icon by Lucide name in kebab-case (lucide.dev/icons), e.g. "cloud-rain", "bitcoin".',
  monogram: 'One or two letters in a circle, as an icon.',
  row: 'A list row: an icon or monogram on the left, a title and an optional subtitle, and a short value or a change on the right. Put rows inside a list.',
  panel: 'A framed summary: an optional caption and one to three one-line bullets.',
};

export const isLayout = (type: string): type is LayoutType => (LAYOUTS as readonly string[]).includes(type);

/** Limits the renderer can honor on a 466 px circle. */
export const LIMITS = {
  elements: 32,
  depth: 4,
  ringChildren: 8,
  listRows: 3,
  stackChildren: 6,
} as const;

const RULES = [
  'The screen is a 466 px circle. Keep views short: a title, one value and a detail usually fill it.',
  'Only layouts (stack, center, ring, list) have children. Components may omit "children" or use [].',
  'No images. Use icon or monogram instead.',
];

const EXAMPLE = {
  root: 'main',
  elements: {
    main: { type: 'center', props: {}, children: ['coin', 'name', 'price', 'change', 'chart'] },
    coin: { type: 'icon', props: { name: 'bitcoin', tone: 'info' }, children: [] },
    name: { type: 'label', props: { text: 'Bitcoin' }, children: [] },
    price: { type: 'number', props: { value: 97250.4, prefix: '$', decimals: 0 }, children: [] },
    change: { type: 'delta', props: { value: 2.4 }, children: [] },
    chart: { type: 'sparkline', props: { points: [94100, 95200, 94800, 96100, 97250] }, children: [] },
  },
};

/** One small example per kind of app, so agents pick the right shape. */
const MORE_EXAMPLES: Record<string, unknown> = {
  'a meetings app (rows)': {
    root: 'm',
    elements: {
      m: { type: 'stack', props: { gap: 'sm' }, children: ['h', 'l'] },
      h: { type: 'label', props: { text: 'Hoy' }, children: [] },
      l: { type: 'list', props: {}, children: ['a', 'b'] },
      a: { type: 'row', props: { title: 'Daily', subtitle: 'Sala 2', icon: 'video', trailing: '10:00' }, children: [] },
      b: { type: 'row', props: { title: 'Almuerzo con Ana', monogram: 'AN', trailing: '12:30', unread: true }, children: [] },
    },
  },
  'a summary (panel)': {
    root: 'p',
    elements: { p: { type: 'panel', props: { title: 'Resumen', icon: 'sparkles', items: ['3 PRs para revisar', 'Deploy en verde'] }, children: [] } },
  },
  'a player (icon buttons)': {
    root: 'm',
    elements: {
      m: { type: 'center', props: {}, children: ['t', 's', 'b'] },
      t: { type: 'title', props: { text: 'Lo-fi para programar' }, children: [] },
      s: { type: 'text', props: { text: 'Playlist · 42 min' }, children: [] },
      b: { type: 'buttons', props: { items: [{ icon: 'skip-back' }, { icon: 'play', tone: 'info' }, { icon: 'skip-forward' }] }, children: [] },
    },
  },
};

const promptTemplate: PromptTemplate = ({ catalog: data, formatZodType, options }) => {
  const entries = (data as { components: Record<string, { props: z.ZodObject; description: string }> }).components;
  const describe = (type: string) => {
    const { props, description } = entries[type]!;
    const fields = Object.entries(props.shape)
      .map(([k, v]) => `${k}${(v as z.ZodType).safeParse(undefined).success ? '?' : ''}: ${formatZodType(v as z.ZodType)}`)
      .join(', ');
    return `- ${type} { ${fields} }: ${description}`;
  };
  return [
    options.system ?? "A Fredo view: what an agent shows on Fredo's round screen (a desk robot, 466 px circle).",
    '',
    'FORMAT: one JSON object { "root": "<key>", "elements": { "<key>": { "type", "props", "children": ["<key>", ...] } } }.',
    'Flat map: children are element keys, not nested objects. Data goes fixed in the props.',
    '',
    'LAYOUTS (have children):',
    ...LAYOUTS.map(describe),
    '',
    'COMPONENTS (leaves, children: []):',
    ...COMPONENTS.map(describe),
    '',
    'RULES:',
    ...[...RULES, ...(options.customRules ?? [])].map(r => `- ${r}`),
    `- At most ${LIMITS.elements} elements, ${LIMITS.depth} levels deep, ${LIMITS.stackChildren} children per stack or center, ${LIMITS.ringChildren} around a ring, ${LIMITS.listRows} rows in a list.`,
    '',
    'EXAMPLE (a bitcoin price app):',
    JSON.stringify(EXAMPLE),
    ...Object.entries(MORE_EXAMPLES).flatMap(([what, view]) => ['', `EXAMPLE (${what}):`, JSON.stringify(view)]),
  ].join('\n');
};

const schema = defineSchema(s => ({
  spec: s.object({
    root: s.string(),
    elements: s.record(
      s.object({
        type: s.ref('catalog.components'),
        props: s.propsOf('catalog.components'),
        children: s.array(s.string()),
      }),
    ),
  }),
  catalog: s.object({
    components: s.map({ props: s.zod(), description: s.string() }),
  }),
}), {
  promptTemplate,
  defaultRules: [...RULES],
});

export const catalog = defineCatalog(schema, {
  components: Object.fromEntries(
    [...LAYOUTS, ...COMPONENTS].map(type => [type, { props: PROPS[type], description: DESCRIPTIONS[type] }]),
  ) as { [K in ElementType]: { props: (typeof PROPS)[K]; description: string } },
});
