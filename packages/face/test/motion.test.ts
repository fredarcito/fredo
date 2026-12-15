import { expect, it } from 'vitest';
import moves from '../spec/moves.json' with { type: 'json' };

for (const [name, keys] of Object.entries(moves)) {
  it(`${name} begins and settles at rest with strictly increasing times`, () => {
    expect(keys[0]).toEqual([0,0,0,0,0]);
    expect(keys.at(-1)?.slice(1)).toEqual([0,0,0,0]);
    for (let i = 1; i < keys.length; i++) {
      expect(keys[i]![0]!).toBeGreaterThan(keys[i-1]![0]!);
    }
  });
}
