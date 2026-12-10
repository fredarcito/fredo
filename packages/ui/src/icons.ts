// Icons by name, from Lucide (ISC; see THIRD_PARTY_NOTICES.md). Views name
// them in kebab-case, as lucide.dev lists them: "cloud-rain", "bitcoin".

import { icons, type IconNode } from 'lucide';

export type { IconNode };

/** Names where Lucide splits a digit pair (checked against lucide's file names). */
const SPECIAL: Record<string, string> = {
  ArrowDown01: 'arrow-down-0-1', ArrowDown10: 'arrow-down-1-0', ArrowUp01: 'arrow-up-0-1', ArrowUp10: 'arrow-up-1-0',
};

const kebab = (pascal: string) =>
  SPECIAL[pascal] ??
  pascal
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1-$2')
    .replace(/([a-zA-Z])([0-9])/g, '$1-$2')
    .toLowerCase();

const BY_NAME = new Map<string, IconNode>(Object.entries(icons).map(([k, node]) => [kebab(k), node]));

/** Every icon name a view may use. */
export const ICON_NAMES: readonly string[] = [...BY_NAME.keys()].sort();

export const isIconName = (name: string): boolean => BY_NAME.has(name);

/** The SVG shapes of an icon (24×24 viewBox, stroke-based), or undefined. */
export const iconNode = (name: string): IconNode | undefined => BY_NAME.get(name);

/** Up to `max` icon names close to `name`, for error messages ("rain" → "cloud-rain"…). */
export function suggestIcons(name: string, max = 5): string[] {
  const q = name.toLowerCase().trim();
  if (!q) return [];
  const words = q.split(/[\s_-]+/).filter(Boolean);
  const scored: Array<[string, number]> = [];
  for (const n of ICON_NAMES) {
    const parts = n.split('-');
    let score = 0;
    if (n === q) score = 100;
    else if (n.startsWith(q)) score = 60;
    else if (parts.includes(q)) score = 50 - parts.length;
    else if (words.every(w => parts.includes(w))) score = 40 - parts.length;
    else if (n.includes(q)) score = 20 - parts.length;
    else if (words.some(w => parts.includes(w))) score = 10 - parts.length;
    if (score > 0) scored.push([n, score]);
  }
  return scored.sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).slice(0, max).map(([n]) => n);
}
