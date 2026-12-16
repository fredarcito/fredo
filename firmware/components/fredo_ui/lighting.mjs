// Bake the signed distance in flash, not in the LVGL heap.
export function lightingTables(outline) {
  const points = outline.map(pair => pair.split(' ').map(Number));
  const clamp = x => Math.min(1, Math.max(0, x));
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
  return field;
}
