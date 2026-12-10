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
  'title', 'label', 'text', 'number', 'delta', 'sparkline', 'tag', 'buttons', 'icon', 'monogram',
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
  text: z.object({ text: line(200) }),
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
  }),
  tag: z.object({ text: line(20), tone: tone.optional() }),
  buttons: z.object({
    items: z.array(z.object({ label: line(16), tone: tone.optional() })).min(1).max(2),
  }),
  icon: z.object({ name: iconName, size: size.optional(), tone: tone.optional() }),
  monogram: z.object({ text: z.string().min(1).max(2), size: size.optional() }),
} as const satisfies Record<ElementType, z.ZodObject>;

export const DESCRIPTIONS: Record<ElementType, string> = {
  stack: 'Layout. Children one after another (column or row), centered inside the round safe zone.',
  center: 'Layout. Children centered in the middle of the screen, tightly grouped. Good for one big value.',
  ring: 'Layout. Children placed around the edge of the round screen, starting at the top, clockwise.',
  list: 'Layout. Children as rows, one line each, with dividers. Up to 5 rows fit.',
  title: 'Main text. One line; longer text ends in "…".',
  label: 'Small caption above or below a value. One line.',
  text: 'Secondary text. Up to two lines; longer text ends in "…".',
  number: 'A big numeric value with optional prefix, unit and decimals.',
  delta: 'A change with an up/down arrow, green when positive and red when negative.',
  sparkline: 'A small line chart of the given points.',
  tag: 'A short pill of text with a tone.',
  buttons: 'One or two buttons. In this experiment they only react on tap; they send nothing back.',
  icon: 'An icon by Lucide name in kebab-case (lucide.dev/icons), e.g. "cloud-rain", "bitcoin".',
  monogram: 'One or two letters in a circle, as an icon.',
};

export const isLayout = (type: string): type is LayoutType => (LAYOUTS as readonly string[]).includes(type);

/** Limits the renderer can honor on a 466 px circle. */
export const LIMITS = {
  elements: 32,
  depth: 4,
  ringChildren: 8,
  listRows: 5,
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
