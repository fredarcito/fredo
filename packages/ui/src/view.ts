// Validating a view: the catalog checks the props (json-render + zod), json-render
// checks the structure (root, children) and Fredo adds what the round screen
// needs (only layouts have children, no cycles, limits per layout). Errors come
// back as short messages an agent can act on.

import { validateSpec, type Spec } from '@json-render/core';
import { z } from 'zod';
import { COMPONENTS, DESCRIPTIONS, LAYOUTS, LIMITS, PROPS, catalog, isLayout, type ElementType } from './catalog.ts';

export interface ViewElement {
  type: ElementType;
  props: Record<string, unknown>;
  children: string[];
}

/** A validated view: a flat json-render spec using Fredo's catalog. */
export interface View {
  root: string;
  elements: Record<string, ViewElement>;
}

export interface ViewIssue {
  /** Where, e.g. ["elements", "price", "props", "value"]. */
  path: (string | number)[];
  message: string;
}

export type ViewResult = { ok: true; view: View } | { ok: false; issues: ViewIssue[] };

/**
 * The loose shape of a view, for transports (HTTP, MCP): it lets anything with
 * the right outline through so validateView() can explain what is wrong.
 */
export const ViewShape = z
  .object({
    root: z.string().describe('Key of the root element.'),
    elements: z
      .record(
        z.string(),
        z.object({
          type: z.string(),
          props: z.record(z.string(), z.unknown()).optional(),
          children: z.array(z.string()).optional(),
        }),
      )
      .describe('Flat map of elements by key.'),
  })
  .describe("A Fredo view (see the fredo://catalog resource or fredo_view's description).");

/** Fill in what agents often leave out: empty props and children. */
function normalize(input: unknown): unknown {
  if (!input || typeof input !== 'object') return input;
  const { root, elements } = input as { root?: unknown; elements?: unknown };
  if (!elements || typeof elements !== 'object' || Array.isArray(elements)) return input;
  const out: Record<string, unknown> = {};
  for (const [key, el] of Object.entries(elements)) {
    out[key] =
      el && typeof el === 'object' && !Array.isArray(el)
        ? { props: {}, children: [], ...(el as object) }
        : el;
  }
  return { root, elements: out };
}

const message = (issue: z.core.$ZodIssue): string => {
  if (issue.code === 'invalid_value' && issue.path.at(-1) === 'type') {
    return `Unknown type. Use one of: ${[...LAYOUTS, ...catalog.componentNames.filter(n => !isLayout(n))].join(', ')}.`;
  }
  return issue.message;
};

export function validateView(input: unknown): ViewResult {
  const normalized = normalize(input);
  const parsed = catalog.validate(normalized);
  if (!parsed.success || !parsed.data) {
    const issues = parsed.error?.issues ?? [{ code: 'custom', path: [], message: 'Not a view.', input } as z.core.$ZodIssue];
    return { ok: false, issues: issues.map(i => ({ path: i.path.map(p => (typeof p === 'symbol' ? String(p) : p)), message: message(i) })) };
  }
  const view = parsed.data as unknown as View;
  const issues: ViewIssue[] = [];

  for (const i of validateSpec(view as unknown as Spec).issues) {
    if (i.severity !== 'error') continue;
    issues.push({ path: i.elementKey ? ['elements', i.elementKey] : ['root'], message: i.message });
  }

  if (Object.values(view.elements).filter(el => el.type === 'qrCode').length > 2)
    issues.push({ path: ['elements'], message: 'At most two QR codes fit in one view.' });
  const count = Object.keys(view.elements).length;
  if (count > LIMITS.elements) issues.push({ path: ['elements'], message: `Too many elements (${count}); at most ${LIMITS.elements}.` });

  let scrolling = false;
  for (const [key, el] of Object.entries(view.elements)) {
    const at = ['elements', key, 'children'];
    const n = el.children.length;
    if (!isLayout(el.type)) {
      if (n > 0) issues.push({ path: at, message: `"${el.type}" is a component and cannot have children; wrap it in a layout.` });
      continue;
    }
    if (n === 0) issues.push({ path: at, message: `Layout "${el.type}" needs at least one child.` });
    const scrollable = el.type === 'list' && el.props.scrollable === true;
    if (scrollable && el.children.some(k => view.elements[k]?.type !== 'row'))
      issues.push({ path: at, message: 'A scrollable list can only contain rows.' });
    if (scrollable && n > LIMITS.listRows) {
      if (scrolling) issues.push({ path: at, message: 'Only one scrolling list per view.' });
      scrolling = true;
    }
    const max = scrollable ? LIMITS.scrollRows :
      el.type === 'ring' ? LIMITS.ringChildren : el.type === 'list' ? LIMITS.listRows : LIMITS.stackChildren;
    if (n > max) issues.push({ path: at, message: `"${el.type}" fits at most ${max} children (has ${n}).` });
  }

  // Walk from the root: a tree, without cycles or shared children, not too deep.
  if (issues.length === 0) {
    const seen = new Set<string>();
    const walk = (key: string, depth: number): void => {
      if (seen.has(key)) {
        issues.push({ path: ['elements', key], message: `"${key}" appears twice (a cycle or two parents); each element has one parent.` });
        return;
      }
      seen.add(key);
      if (depth > LIMITS.depth) {
        issues.push({ path: ['elements', key], message: `Too deep; at most ${LIMITS.depth} levels.` });
        return;
      }
      for (const child of view.elements[key]!.children) walk(child, depth + 1);
    };
    walk(view.root, 1);
  }

  return issues.length ? { ok: false, issues } : { ok: true, view };
}

/** One line per issue, for an agent to fix the view. */
export const formatViewIssues = (issues: ViewIssue[]): string =>
  issues.map(i => `- ${i.path.length ? `${i.path.join('.')}: ` : ''}${i.message}`).join('\n');

/** The catalog for agents: format, layouts, components, rules and an example. */
export const catalogPrompt = (): string => catalog.prompt();

/**
 * JSON Schema of a view with each type's props (json-render's own export
 * leaves props open). Icon names and structure rules are checked by validateView().
 */
export function viewJsonSchema(): Record<string, unknown> {
  const element = (type: ElementType) =>
    z.object({
      type: z.literal(type),
      props: PROPS[type],
      children: z.array(z.string()).optional().describe(isLayout(type) ? 'Keys of the child elements.' : 'Omit or [].'),
    }).describe(DESCRIPTIONS[type]);
  const schema = z.object({
    root: z.string().describe('Key of the root element.'),
    elements: z.record(z.string(), z.discriminatedUnion('type', [...LAYOUTS, ...COMPONENTS].map(element) as never)),
  });
  return z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
}
