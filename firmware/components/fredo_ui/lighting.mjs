// Bake the signed distance and the blue lighting ramp in flash, not in the LVGL heap.
export function lightingTables(outline) {
  const points = outline.map(pair => pair.split(' ').map(Number));
  const clamp = x => Math.min(1, Math.max(0, x));
  const smooth = t => clamp(t) ** 2 * (3 - 2 * clamp(t));
  const mix = (a, b, t) => a.map((c, i) => Math.round(c + (b[i] - c) * t));
  const table = (type, name, n, fn) =>
    'constexpr ' + type + ' ' + name + '[] = {' + Array.from({length:n}, (_, i) => fn(i)).join(',') + '};';

  // Two design units per texel. 32 is on the contour, four steps per design unit.
  const field = table('uint8_t', 'headDistance', 169 * 169, index => {
    const x = index % 169 * 2 + 34, y = Math.floor(index / 169) * 2 + 20;
    let inside = false, best = 64 * 64;
    for (let i = 0; i < points.length; i++) {
      const [ax, ay] = points[i], [bx, by] = points[(i+1) % points.length];
      const dx = bx - ax, dy = by - ay, px = x - ax, py = y - ay;
      if ((ay > y) !== (by > y) && px < py * dx / dy) inside = !inside;
      const u = clamp((px * dx + py * dy) / (dx * dx + dy * dy));
      best = Math.min(best, (px - u * dx) ** 2 + (py - u * dy) ** 2);
    }
    return Math.max(0, Math.min(255, 32 + Math.round(Math.sqrt(best) * (inside ? 4 : -4))));
  });
  const halo = table('uint8_t', 'haloIndex', 256, index => {
    const d = Math.max(0, (index - 32) / 4);
    const glow = .28 * clamp(1-d/51)**3 + .12 * clamp(1-d/8) + .27 * clamp(1-d/1.5);
    return Math.round(63 * glow / .67);
  });
  const colors = table('Color', 'blueSurface', 85 * 64, index => {
    const y = Math.floor(index / 64) * 2 - 84;
    const base = mix([3,16,36], y < 0 ? [12,55,81] : [10,34,72], smooth(Math.abs(y)/77));
    const [r,g,b] = mix(base, [53,223,248], .67 * (index % 64) / 63);
    return (r << 16) | (g << 8) | b;
  });
  return [field, halo, colors].join('\n');
}
