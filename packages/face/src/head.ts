import type { FaceSpec } from './types.ts';

/**
 * The head's outline as an SVG path in canvas px: a superellipse pinched at the
 * middle of each side (spec.layers.head). Sampled finely enough to look smooth.
 * The firmware generator (firmware/components/fredo_ui/generate.mjs) samples it.
 */
export function headPath(head: FaceSpec['layers']['head'], samples = 96, start = 0): string {
  const a = head.w / 2;
  const b = head.h / 2;
  const pts: string[] = [];
  for (let i = 0; i < samples; i++) {
    // From `start` (radians; 0 = middle of the right side, -π/2 = top), clockwise on screen.
    const t = start + (i / samples) * 2 * Math.PI;
    const c = Math.cos(t);
    const s = Math.sin(t);
    // Superellipse radius along this direction, then pinched at 0°, 90°, 180°, 270°.
    const r = 1 / ((Math.abs(c) / a) ** head.n + (Math.abs(s) / b) ** head.n) ** (1 / head.n);
    const k = 1 - head.pinch * (1 + Math.cos(4 * t)) / 2;
    // A lifted right lobe and a softer left shoulder.
    const crest = (head.crest ?? 0) * Math.max(0, -s) ** 2 * Math.sin(2 * t);
    const x = head.cx + r * k * c;
    const y = head.cy + r * k * s + b * crest * (1 + c);
    pts.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return `M${pts.join(' L')} Z`;
}
