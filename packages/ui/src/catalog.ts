// Fredo's view catalog (experimental): what an agent may put on the round
// screen. A view is a flat json-render spec: { root, elements: { key: { type,
// props, children } } }. Layouts take children; components are leaves.
// The data is fixed in the view (no recipes or data sources yet).

import { defineCatalog, defineSchema, type PromptTemplate } from '@json-render/core';
import { z } from 'zod';
import { isIconName, suggestIcons } from './icons.ts';

const line = (max: number) => z.string().min(1).max(max);
const tone = z.enum(['neutral', 'good', 'bad', 'info', 'warm']);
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
  'progressRing', 'gauge', 'counter', 'timer', 'toggle', 'slider', 'barChart', 'donutChart',
  'calendar', 'timeline', 'carousel', 'qrCode', 'checklist', 'waveform', 'clock',
  'title', 'label', 'text', 'number', 'delta', 'sparkline', 'tag', 'buttons', 'icon', 'monogram', 'row', 'panel',
] as const;
export type LayoutType = (typeof LAYOUTS)[number];
export type ComponentType = (typeof COMPONENTS)[number];
export type ElementType = LayoutType | ComponentType;

const sample = z.number().min(-1e9).max(1e9);
const range = {
  value: sample, min: sample.optional(), max: sample.optional(),
  unit: line(8).optional(), decimals: z.int().min(0).max(6).optional(), tone: tone.optional(),
};
function inRange(p: {value: number; min?: number | undefined; max?: number | undefined}) {
  const lo = p.min ?? 0, hi = p.max ?? 100;
  return hi > lo && p.value >= lo && p.value <= hi;
}
const rangeError = 'Use min < max and a value within the range (default 0 to 100).';
const meter = z.object({ ...range, label: line(24).optional() }).refine(inRange, rangeError);
const adjustable = { ...range, step: z.number().min(1e-6).max(1e9).optional() };
const itemTitle = line(48);

// The firmware encodes QR versions 1–6 at medium error correction. Version 6
// holds 255 digits, 154 alphanumeric characters or 106 bytes in byte mode.
function fitsQR(value: string) {
  if (/^[0-9]+$/.test(value)) return value.length <= 255;
  if (/^[A-Z0-9 $%*+./:-]+$/.test(value)) return value.length <= 154;
  return !value.includes('\0') && new TextEncoder().encode(value).length <= 106;
}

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
  list: z.object({ scrollable: z.boolean().optional() }),
  // ── Components ─────────────────────────────────────────────────────────────
  title: z.object({
    text: line(500), expand: z.boolean().optional().describe('When true, a cut title ends in "… Ver más" and tapping it opens the full text.'),
    lines: z.number().int().min(1).max(3).optional().describe('Most lines before it is cut. Default 1.'),
  }),
  label: z.object({ text: line(40) }),
  text: z.object({
    text: line(2000), moreLabel: line(16).optional(), backLabel: line(40).optional(),
    expand: z.boolean().optional().describe('When true, a cut text ends in "… Ver más" and tapping it opens the full text.'),
    lines: z.number().int().min(1).max(8).optional().describe('Most lines before it is cut. Default 2.'),
  }),
  number: z.object({
    sky: z.enum(['sun','moon','cloud','rain']).optional(),
    range: z.string().max(24).optional(), // with sky: "22° a 33°"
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
    backLabel: line(40).optional(),
    detail: line(500).optional().describe("Full text shown on tapping the row."),
    subtitle: line(60).optional().describe('One line under the title.'),
    icon: iconName.optional().describe('Lucide icon on the left.'),
    monogram: z.string().min(1).max(2).optional().describe('One or two letters on the left (instead of an icon).'),
    trailing: line(10).optional().describe('Short text on the right, e.g. "10:00" or "$97K".'),
    delta: z.number().optional().describe('A change in percent on the right (instead of trailing).'),
    rail: z.boolean().optional().describe('Draw it as a stop on a timeline: `time` or the icon at the left of a line. For every row of the list.'),
    time: line(5).optional().describe('With rail, e.g. "15:00".'),
    tone: tone.optional().describe('Of the icon.'),
    unread: z.boolean().optional().describe('A dot that marks something new.'),
  }),
  panel: z.object({
    title: line(24).optional().describe('Small caption on top, e.g. "Resumen".'),
    icon: iconName.optional(),
    items: z.array(line(48)).min(1).max(3).describe('Bullets, one line each.'),
  }),
  progressRing: meter.safeExtend({ goal: z.boolean().optional(), goalLabel: line(16).optional(), leftLabel: line(16).optional() }),
  gauge: meter,
  counter: z.object(adjustable).refine(inRange, rangeError),
  timer: z.object({
    ofLabel: line(12).optional(), restartLabel: line(16).optional(),
    seconds: z.int().min(1).max(86400), remaining: z.int().min(0).optional(),
    running: z.boolean().optional(), tone: tone.optional(),
  }).refine(p => (p.remaining ?? p.seconds) <= p.seconds, 'Remaining time cannot exceed the duration.'),
  toggle: z.object({ label: line(40), value: z.boolean(), tone: tone.optional() }),
  slider: z.object({ ...adjustable, label: line(40).optional() }).refine(inRange, rangeError),
  barChart: z.object({
    values: z.array(sample).min(1).max(12), labels: z.array(line(12)).max(12).optional(), tone: tone.optional(),
  }).refine(p => !p.labels || p.labels.length === p.values.length, 'Supply one label per bar or omit labels.'),
  donutChart: z.object({ values: z.array(sample.positive()).min(1).max(6), label: line(24).optional() }),
  calendar: z.object({
    monthLabel: line(32).optional(), weekdays: z.array(line(8)).length(7).optional(),
    year: z.int().min(1900).max(9999), month: z.int().min(1).max(12),
    day: z.int().min(1).max(31).optional(), tone: tone.optional(),
  }).refine(p => !p.day || p.day <= new Date(Date.UTC(p.year, p.month, 0)).getUTCDate(), 'Invalid day for this month.'),
  timeline: z.object({
    items: z.array(z.union([itemTitle, z.object({ time: line(10), title: itemTitle })])).min(1).max(3),
  }),
  carousel: z.object({
    items: z.array(z.union([itemTitle, z.object({
      title: itemTitle, icon: iconName.optional(), detail: line(60).optional(),
    })])).min(1).max(8), tone: tone.optional(),
  }),
  qrCode: z.object({ text: line(255).refine(fitsQR, 'QR must fit version 6 (106 UTF-8 bytes for general text).') }),
  checklist: z.object({
    items: z.array(z.union([itemTitle, z.object({ title: itemTitle, checked: z.boolean().optional() })])).min(1).max(3),
  }),
  clock: z.object({ time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).describe('"HH:MM", 24 hours.'), tone: tone.optional() }),
  waveform: z.object({ values: z.array(sample).min(1).max(120), paused: z.boolean().optional() }),
} as const satisfies Record<ElementType, z.ZodObject>;

export const DESCRIPTIONS: Record<ElementType, string> = {
  stack: 'Layout. Children one after another (column or row), centered inside the round safe zone.',
  center: 'Layout. Children centered in the middle of the screen, tightly grouped. Good for one big value.',
  ring: 'Layout. Children placed around the edge of the round screen, starting at the top, clockwise.',
  list: 'Layout. Children as rows with dividers, one line each (use row for an icon, a subtitle and a value on the right). Up to 3 rows, or set scrollable:true for up to 24 row children with vertical scrolling.',
  title: 'Main text. One line (or `lines`); longer text ends in "…".',
  label: 'Small caption above or below a value. One line.',
  text: 'Secondary text. Up to two lines (or `lines`); longer text ends in "…" (or "… Ver más" with expand).',
  number: 'A big numeric value. For weather use sky and a large temperature.',
  delta: 'A change with an up/down arrow, green when positive and red when negative.',
  sparkline: 'A small line chart of the given points.',
  tag: 'A short pill of text with a tone.',
  buttons: 'One or two buttons with a label and/or an icon, or three icon-only buttons (e.g. player controls). In this experiment they only react on tap; they send nothing back.',
  icon: 'An icon by Lucide name in kebab-case (lucide.dev/icons), e.g. "cloud-rain", "bitcoin".',
  monogram: 'One or two letters in a circle, as an icon.',
  row: 'A list row: an icon or monogram on the left, a title and an optional subtitle, and a short value or a change on the right. Put rows inside a list.',
  progressRing: 'Circular progress beside a value. Set goal to show the target and remaining amount. Range defaults to 0–100.',
  gauge: 'Dial with ticks and optional center caption. Range defaults to 0–100.',
  counter: 'Tap minus or plus to count. Defaults to 0–100, step 1.',
  timer: 'Countdown in seconds (1–86400). Set remaining to resume partway. Starts paused unless running is true. Tap to pause or restart.',
  toggle: 'Labeled on/off switch.',
  slider: 'Drag to adjust a value. Defaults to 0–100, step 1.',
  barChart: '1–12 bars. If using labels, supply one short label per bar.',
  donutChart: '1–6 positive weights with an optional center label.',
  calendar: 'Month grid with selectable day. Use year 1900–9999, month 1–12 and a valid day.',
  timeline: '1–3 events, each a string or { time, title }.',
  carousel: 'Tap left or right to browse 1–8 slides, each a string or { title, icon?, detail? }.',
  qrCode: 'Scannable text or URL. Keep within 106 UTF-8 bytes, at most two codes per view.',
  checklist: 'Tap to check 1–3 tasks, each a string or { title, checked? }.',
  clock: 'A time of day, very large, with the edge of the screen as its dial. One per view.',
  waveform: '1–120 amplitude samples. Tap to pause the animation. No audio playback.',
  panel: 'A framed summary: an optional caption and one to three one-line bullets.',
};

export const isLayout = (type: string): type is LayoutType => (LAYOUTS as readonly string[]).includes(type);

/** Limits the renderer can honor on a 466 px circle. */
export const LIMITS = {
  elements: 32,
  depth: 4,
  ringChildren: 8,
  listRows: 3,
  scrollRows: 24,
  stackChildren: 6,
} as const;

const RULES = [
  'The screen is a 466 px circle. Keep views short: a title, one value and a detail usually fill it.',
  'Only layouts (stack, center, ring, list) have children. Components may omit "children" or use [].',
  'Controls update locally while the view is open. They do not run commands, persist edits or notify the agent.',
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
    `- At most ${LIMITS.elements} elements, ${LIMITS.depth} levels deep, ${LIMITS.stackChildren} children per stack or center, ${LIMITS.ringChildren} around a ring, ${LIMITS.listRows} rows in a list (or ${LIMITS.scrollRows} with scrollable:true).`,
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
