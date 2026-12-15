import { expect, it } from 'vitest';
import { headPath } from '../src/head.ts';
import { defaultSpec as spec } from '../src/spec.ts';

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
