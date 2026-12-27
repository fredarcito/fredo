// The menu's icons: a white silhouette on a disc that is lighter on top, with at most one
// more tone. Drawn on 64 × 64, the disc's square; what shows the disc through is `hole`.
import { iconNode } from '../../../../packages/ui/src/icons.ts';
const m = '#ff0000', t = '#00ff00', hole = '#000000'; // two masks in one drawing: red and green
const arc = (r, from, to) => {
  const at = deg => [32 + r * Math.cos(deg * Math.PI / 180), 32 + r * Math.sin(deg * Math.PI / 180)].map(v => v.toFixed(2)).join(' ');
  return `M${at(from)}A${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${at(to)}`;
};
const lucide = (name, side, width) => `<g transform="translate(${32 - side / 2} ${32 - side / 2}) scale(${side / 24})" fill="none" stroke="${m}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">` +
  iconNode(name).map(([tag, a]) => `<${tag} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`).join('') + '</g>';
const gear = Array.from({ length: 8 }, (_, i) => `<rect x="27" y="12" width="10" height="12" rx="3.5" transform="rotate(${i * 45} 32 32)" fill="${m}"/>`).join('');
const ring = 'rx="25" ry="8"';

// Names of the icons each one stands for, the disc's two colors, the second tone and the drawing.
// The clock's hands and the calendar's day are drawn live (ui.cpp).
export const appArt = [
  ['calendar-days', '#ffffff', '#eceef2', '#ff3b46', null],
  ['clock', '#22cfc6', '#089a98', '#ff5a3c', `<circle cx="32" cy="32" r="20" fill="${m}"/>`],
  ['timer', '#ffb340', '#fb8a00', '#ffffff', `<rect x="26" y="10" width="12" height="6" rx="3" fill="${m}"/><circle cx="32" cy="35" r="18" fill="${m}"/><path d="M32 35V24A11 11 0 0 1 43 35Z" fill="${hole}"/>`],
  ['settings', '#8b98a9', '#566274', '#ffffff', gear + `<circle cx="32" cy="32" r="15" fill="${m}"/><circle cx="32" cy="32" r="6.5" fill="${hole}"/>`],
  ['target', '#ff6a5c', '#e0312c', '#1f8f4d', `<path d="M32 23C42 17 53 24 53 35C53 46 43 52 32 52S11 46 11 35C11 24 22 17 32 23Z" fill="${m}"/><path d="M32 25C27 31 21 31 17 27C21 26 23 23 25 20C21 19 19 17 18 14C24 13 28 15 30 18L31 11H36L34.5 18C37 15 41 13 46 14C45 17 43 19 39 20C41 23 43 26 47 27C43 31 37 31 32 25Z" fill="${hole}" stroke="${hole}" stroke-width="2.6" stroke-linejoin="round"/><path d="M32 25C27 31 21 31 17 27C21 26 23 23 25 20C21 19 19 17 18 14C24 13 28 15 30 18L31 11H36L34.5 18C37 15 41 13 46 14C45 17 43 19 39 20C41 23 43 26 47 27C43 31 37 31 32 25Z" fill="${t}"/>`],
  ['gamepad-2', '#7a6cff', '#4a3fd6', '#ffd34d', `<g fill="none" stroke="${m}" stroke-width="5" stroke-linecap="round"><path d="${arc(20, -55, 250)}"/><path d="${arc(11, 125, 425)}"/></g><circle cx="32" cy="32" r="4.5" fill="${t}"/>`],
  ['bomb', '#ff8a3d', '#f4511e', '#ffb27a', `<path d="M33 9C36 17 47 21 47 35A15 15.5 0 0 1 17 35C17 28 21 25 23 20C26 22 27 24 27 26C31 22 33 16 33 9Z" fill="${m}"/><ellipse cx="32" cy="39.5" rx="8.5" ry="7" transform="rotate(-18 32 39.5)" fill="${t}"/>`],
  ['orbit', '#a566ff', '#6d2fdc', '#ffd34d', `<g transform="rotate(-24 32 32)" fill="none"><ellipse cx="32" cy="32" ${ring} stroke="${t}" stroke-width="4"/><circle cx="32" cy="32" r="14" fill="${m}"/><path d="M7 32A25 8 0 0 0 57 32" stroke="${hole}" stroke-width="8.5"/><path d="M7 32A25 8 0 0 0 57 32" stroke="${t}" stroke-width="4" stroke-linecap="round"/></g>`],
  ['wifi', '#4fa3ff', '#1c6ff2', '#ffffff', lucide('wifi', 40, 3.4)],
  ['mic', '#ff5d74', '#e01b3f', '#ffffff', `<rect x="24.5" y="11" width="15" height="26" rx="7.5" fill="${m}"/><path d="M17.5 31A14.5 14.5 0 0 0 46.5 31M32 46V52" fill="none" stroke="${m}" stroke-width="4.6" stroke-linecap="round"/>`],
  ['cloud-sun cloud cloud-rain sun', '#52b4ff', '#1a7df0', '#ffd34d', `<circle cx="41" cy="24" r="10.5" fill="${t}"/><path d="M21 49A9.5 9.5 0 0 1 20 30A12.5 12.5 0 0 1 43 31.5A9 9 0 0 1 44 49Z" fill="${m}" stroke="${hole}" stroke-width="3" paint-order="stroke"/>`],
  ['bitcoin', '#ffab3d', '#f0820a', '#ffffff', lucide('bitcoin', 42, 3.2)],
  ['gauge', '#2fcf90', '#0d9462', '#ffffff', `<g fill="none" stroke="${m}" stroke-width="7.5" stroke-linecap="round"><path d="${arc(18, -90, 269)}" opacity=".4"/><path d="${arc(18, -90, 170)}"/></g>`],
  ['notebook-pen pencil-line', '#ffd040', '#efa800', '#6b4700', `<rect x="16" y="14" width="30" height="36" rx="8" fill="${m}"/><path d="M24 25H38M24 33H32" stroke="${hole}" stroke-width="4" stroke-linecap="round"/><path d="M32 51L34 43L46 31A4.2 4.2 0 0 1 52 37L40 49Z" fill="${t}" stroke="${hole}" stroke-width="3" paint-order="stroke" stroke-linejoin="round"/>`],
  ['refresh-cw rotate-ccw repeat', '#58d36c', '#1f9e44', '#ffffff', `<g fill="none" stroke="${m}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="M16.03 26.19A17 17 0 0 1 47.41 24.82M47.97 37.81A17 17 0 0 1 16.59 39.18"/><path d="M48.5 16V25.5H39M15.5 48V38.5H25"/></g>`],
];
// The other apps', by their name.
export const otherDiscs = [['#ff7d95', '#e8375f'], ['#b27bff', '#7a3fe0'], ['#4fa3ff', '#1c6ff2'], ['#22cfc6', '#089a98'], ['#ffb340', '#fb8a00'], ['#58d36c', '#1f9e44']];
// How much of its disc a drawing fills: the rest is air.
export const artScale = .9;
