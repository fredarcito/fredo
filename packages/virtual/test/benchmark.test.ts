import { expect, it } from 'vitest';
import { summarize } from '../src/benchmark.ts';

it('computes throughput from elapsed time and keeps isolated stalls visible', () => {
  const result = summarize([60, ...Array<number>(19).fill(10)]);
  expect(result).toEqual({ count: 20, fps: 80, p95: 10, worst: 60, slow: 1 });
});
