// Bake the signed distance in flash, not in the LVGL heap.
export function lightingTables(outline, zones) {
  const points = outline.map(pair => pair.split(' ').map(Number));
  const clamp = x => Math.min(1, Math.max(0, x));
  const table = (type, name, n, fn) =>
    'constexpr ' + type + ' ' + name + '[] = {' + Array.from({length:n}, (_, i) => fn(i)).join(',') + '};';

  // Two design units per texel. 32 is on the contour, four steps per design unit.
  const N = 169, distance = Array.from({length: N * N}, (_, index) => {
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
  const field = table('uint8_t', 'headDistance', N * N, i => distance[i]);
  return zones ? field + '\n' + zoneTable(distance, N, table) : field;
}

// The round screen's head has four flat colors: outside, outline, crescent of depth
// and body. Each texel says which one it is (low bits) and how far, in half units, the
// nearest change is from anywhere in the texel, so a row crosses flat areas in one jump.
function zoneTable(distance, N, table) {
  const fine = 4, M = (N - 1) * fine;
  const sample = (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, at = j * N + i;
    const p = distance[at] * (1 - u) + (distance[at + 1] ?? 0) * u;
    const q = (distance[at + N] ?? 0) * (1 - u) + (distance[at + N + 1] ?? 0) * u;
    return p * (1 - v) + q * v;
  };
  const zone = new Uint8Array(M * M);
  for (let j = 0; j < M; j++)
    for (let i = 0; i < M; i++) {
      const x = (i + .5) / fine, y = (j + .5) / fine, edge = sample(x, y);
      // Same shift as litHead: 5 texels right, 8 down.
      const inner = x < 163 && y < 160 ? sample(x + 5, y + 8) : 0;
      zone[j * M + i] = edge < 32 ? 0 : edge < 48 ? 1 : inner < 48 ? 2 : 3;
    }
  const changes = [];
  for (let j = 0; j < M - 1; j++)
    for (let i = 0; i < M - 1; i++) {
      const at = j * M + i;
      if (zone[at] !== zone[at + 1] || zone[at] !== zone[at + M])
        changes.push([(i + 1) / fine, (j + 1) / fine]);
    }
  return table('uint8_t', 'headZone', N * N, index => {
    const x = index % N, y = Math.floor(index / N);
    if (x === N - 1 || y === N - 1) return 0;
    let best = Infinity;
    for (const [a, b] of changes) {
      // From the texel's nearest point, less the size of a fine cell.
      const dx = Math.max(x - a, a - x - 1, 0), dy = Math.max(y - b, b - y - 1, 0);
      best = Math.min(best, dx * dx + dy * dy);
    }
    const units = 2 * Math.max(0, Math.sqrt(best) - Math.SQRT2 / fine);
    return Math.min(63, Math.floor(units * 2)) << 2 | zone[(y * fine + 2) * M + x * fine + 2];
  });
}
