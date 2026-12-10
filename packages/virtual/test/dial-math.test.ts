import { describe, expect, it } from 'vitest';
import { angleAt, itemAngle, itemLook, pointAt, selectedIndex, slotDeg, wrap180 } from '../src/ui/dial-math.ts';

describe('dial geometry', () => {
  it('measures angles clockwise from the top', () => {
    expect(angleAt(0, -10, 0, 0)).toBeCloseTo(0);
    expect(angleAt(10, 0, 0, 0)).toBeCloseTo(90);
    expect(angleAt(0, 10, 0, 0)).toBeCloseTo(180);
    expect(angleAt(-10, 0, 0, 0)).toBeCloseTo(-90);
    expect(wrap180(270)).toBe(-90);
    expect(wrap180(-180)).toBe(180);
  });

  it('places points on the circle', () => {
    const [x, y] = pointAt(90, 100, 200, 200);
    expect(x).toBeCloseTo(300);
    expect(y).toBeCloseTo(200);
  });

  it('spreads up to six apps over the whole circle', () => {
    expect(slotDeg(3)).toBe(120);
    expect(slotDeg(4)).toBe(90);
    expect(slotDeg(6)).toBe(60);
    expect(slotDeg(9)).toBe(60);
    expect([0, 1, 2, 3].map(i => itemAngle(i, 0, 4))).toEqual([0, 90, -180, -90]);
  });

  it('turns: rotation r puts app r at the top, wrapping around', () => {
    expect(itemAngle(2, 2, 4)).toBe(0);
    expect(itemAngle(0, 3, 4)).toBe(90);
    expect(selectedIndex(2.4, 4)).toBe(2);
    expect(selectedIndex(-1, 4)).toBe(3);
    expect(selectedIndex(5, 4)).toBe(1);
    expect(selectedIndex(0, 0)).toBe(-1);
  });

  it('moves smoothly between slots (no jumps except at the bottom)', () => {
    for (let r = 0; r < 4; r += 0.1) {
      for (let i = 0; i < 4; i++) {
        const a = itemAngle(i, r, 4);
        const b = itemAngle(i, r + 0.1, 4);
        const jump = Math.abs(a - b);
        if (jump > 20) expect(Math.abs(a)).toBeGreaterThan(160);
      }
    }
  });

  it('grows the top app and hides apps past the bottom when there are more than six', () => {
    expect(itemLook(0, 4, 1.3).scale).toBeCloseTo(1.3);
    expect(itemLook(90, 4, 1.3).scale).toBe(1);
    expect(itemLook(180, 4, 1.3).opacity).toBe(1);
    expect(itemLook(120, 9, 1.3).opacity).toBe(1);
    expect(itemLook(180, 9, 1.3).opacity).toBeCloseTo(0.5);
    expect(itemLook(240, 9, 1.3).opacity).toBe(0);
    const visible = Array.from({ length: 9 }, (_, i) => itemLook(itemAngle(i, 0, 9), 9, 1.3).opacity).filter(o => o === 1);
    expect(visible.length).toBe(5);
  });
});
