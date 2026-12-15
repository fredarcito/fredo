// Shared cubic control points in Fredo's 404-unit design space.
export const rimCubics = [
  [48, 68, -9, 147, 55, 146, 55, 184],
  [55, 184, 55, 192, 52, 196, 52, 202],
  [52, 202, 52, 208, 54, 213, 54, 220],
  [54, 220, 54, 258, -9, 257, 48, 336],
] as const;

export const rimPath = 'M ' + rimCubics[0].slice(0, 2).join(' ') +
  rimCubics.map(curve => ' C ' + curve.slice(2).join(' ')).join('') + ' H -16 V 68 Z';
