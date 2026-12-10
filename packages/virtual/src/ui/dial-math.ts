// Dial geometry, pure (tested without a DOM). Angles are degrees clockwise from
// the top. The rotation is in slots: rotation 2 puts app 2 at the top.
// Up to 6 apps share the whole circle; with more, slots are 60° apart, about
// 6 are visible and the rest wait hidden past the bottom.

export const MAX_VISIBLE = 6;

/** Degrees between neighbor apps. */
export const slotDeg = (n: number): number => (n > 0 && n <= MAX_VISIBLE ? 360 / n : 360 / MAX_VISIBLE);

/** Angle of (x, y) around (cx, cy): 0 at the top, clockwise, in (-180, 180]. */
export function angleAt(x: number, y: number, cx: number, cy: number): number {
  return wrap180((Math.atan2(x - cx, cy - y) * 180) / Math.PI);
}

export function wrap180(deg: number): number {
  const d = (((deg + 180) % 360) + 360) % 360 - 180;
  return d === -180 ? 180 : d;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/**
 * Where app i sits for a rotation: its angle on the dial. Apps keep their
 * order around the circle; the wrap happens at the bottom. With more than 6
 * apps, angles beyond ±180° are hidden.
 */
export function itemAngle(i: number, rotation: number, n: number): number {
  if (n <= 0) return 0;
  const k = mod(i - rotation + n / 2, n) - n / 2;
  return k * slotDeg(n);
}

/** The app at the top for a rotation. */
export function selectedIndex(rotation: number, n: number): number {
  return n <= 0 ? -1 : mod(Math.round(rotation), n);
}

/** Visual weight of an app at an angle: scale grows near the top, opacity fades near the bottom. */
export function itemLook(angle: number, n: number, topScale: number): { scale: number; opacity: number } {
  const a = Math.abs(angle);
  const scale = 1 + (topScale - 1) * Math.max(0, 1 - a / slotDeg(n));
  if (n <= MAX_VISIBLE) return { scale, opacity: 1 };
  // More apps than slots: fade out past the bottom slot.
  const opacity = a <= 150 ? 1 : a >= 210 ? 0 : 1 - (a - 150) / 60;
  return { scale, opacity };
}

/** Position of an angle on a circle of radius r around (cx, cy). */
export function pointAt(angle: number, r: number, cx: number, cy: number): [number, number] {
  const rad = (angle * Math.PI) / 180;
  return [cx + r * Math.sin(rad), cy - r * Math.cos(rad)];
}
