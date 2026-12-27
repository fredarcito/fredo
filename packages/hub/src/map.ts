// EXPERIMENTAL. "¿Dónde queda…?" and "¿cómo llego…?": the agent says which place and Fredo shows
// its map. On the Mac Apple draws it (packages/desktop/map, without a key); a hub on a server
// needs another one that answers the same (Drawn), and the robot sees no difference.

import { spawn } from 'node:child_process';
import type { View } from '@fredo/ui';

export interface Way { place?: string | undefined; from?: string | undefined; to?: string | undefined; by?: 'car' | 'walk' | undefined; name?: string | undefined }
export interface Drawn { name: string; address: string; image: string; seconds?: number; meters?: number; steps?: { text: string; meters: number }[] }
export interface MapOf { image: string; title: string; subtitle?: string; steps?: View }

/** Why there is no map: this computer cannot, a place was not found, or there is no way. */
export class Lost extends Error {
  readonly why: 'missing' | 'place' | 'way' | 'failed';
  constructor(why: Lost['why']) { super(`map: ${why}`); this.why = why; }
}

const TIMEOUT_MS = 20_000, MOST = 1024 * 1024;

export const draw = (way: Way, lang: string): Promise<Drawn> => new Promise((resolve, reject) => {
  const child = spawn(process.env.FREDO_MAP ?? 'fredo-map', ['-AppleLanguages', `(${/^[a-z]{2}$/.test(lang) ? lang : 'es'})`], { stdio: ['pipe', 'pipe', 'ignore'], timeout: TIMEOUT_MS });
  let out = '';
  child.once('error', err => reject(new Lost((err as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'failed')));
  child.stdin.on('error', () => {});
  child.stdout.setEncoding('utf8').on('data', (piece: string) => { if ((out += piece).length > MOST) child.kill(); });
  child.once('close', code => {
    if (code) return reject(new Lost(code === 2 ? 'place' : code === 3 ? 'way' : 'failed'));
    try { resolve(JSON.parse(out)); } catch { reject(new Lost('failed')); }
  });
  child.stdin.end(JSON.stringify(way));
});

const number = (value: number, digits: number, lang: string) => new Intl.NumberFormat(lang, { maximumFractionDigits: digits }).format(value);
export const distance = (meters: number, lang: string) =>
  meters < 1000 ? `${Math.max(10, Math.round(meters / 10) * 10)} m` : `${number(meters / 1000, meters < 20_000 ? 1 : 0, lang)} km`;
export function duration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}

/** Which arrow goes with a direction, in the languages that Fredo speaks. */
function arrow(text: string): string {
  if (/rotonda|óvalo|roundabout|rotatória/i.test(text)) return 'rotate-cw';
  if (/vuelta en u|cambio de sentido|u-turn|retorno/i.test(text)) return 'undo-2';
  if (/izquierda|\bleft\b|esquerda/i.test(text)) return 'corner-up-left';
  if (/derecha|\bright\b|direita/i.test(text)) return 'corner-up-right';
  if (/destino|llegad|arrive|destination|chegar/i.test(text)) return 'map-pin';
  return 'arrow-up';
}
const cut = (text: string, most: number) => (Array.from(text).length > most ? `${Array.from(text).slice(0, most - 1).join('').trim()}…` : text);

/** As street signs have it. */
const brief = (text: string) => text.replace(/^(?:Avenida|Avenue) /, 'Av. ').replace(/^Autopista /, 'Aut. ');

/** "Gira a la derecha en Calle Berlín": the street, and what to do there. */
function row({ text, meters }: { text: string; meters: number }, lang: string) {
  const [, turn, street] = /^(.+?) (?:en dirección a|hacia|en|por|onto|on|toward|na|no|em) (?:la |el )?(\p{Lu}.*)$/u.exec(text) ?? [];
  return { title: cut(brief(street ?? text), 40), ...(turn && { subtitle: cut(turn.replace(/^(?:Gira|Turn|Vire) (a la )?(.)/, (_, to = '', first: string) => (to ? `A la ${first}` : first.toUpperCase())), 60) }), icon: arrow(text), ...(meters >= 10 && { trailing: cut(distance(meters, lang), 10) }), detail: cut(text, 500) };
}

/** What the robot shows, and what he says. */
export function mapOf(drawn: Drawn, way: Way, lang: string): { map: MapOf; said: string } {
  // What they call it, more than its address.
  const name = way.name || drawn.name.split(' - ')[0]!;
  const words = { es: ['a pie', 'en auto', 'Hacia'], en: ['on foot', 'by car', 'To'], pt: ['a pé', 'de carro', 'Até'] }[lang] ?? ['a pie', 'en auto', 'Hacia'];
  if (drawn.seconds === undefined || drawn.meters === undefined)
    return { map: { image: drawn.image, title: name, ...(drawn.address && drawn.address !== name && { subtitle: drawn.address }) }, said: [name, drawn.address].filter(Boolean).join(', ') };
  const time = duration(drawn.seconds), far = `${distance(drawn.meters, lang)} ${words[way.by === 'walk' ? 0 : 1]}`;
  // The last ones do not fit: the beginning is what they need first.
  const rows = (drawn.steps ?? []).slice(0, 24).map((step, i) => [`s${i}`, { type: 'row' as const, props: row(step, lang), children: [] }] as const);
  return {
    map: { image: drawn.image, title: time, subtitle: `${far} · ${name}`, ...(rows.length > 0 && { steps: { root: 'root', elements: {
      root: { type: 'center', props: {}, children: ['title', 'list'] },
      title: { type: 'title', props: { text: cut(`${words[2]} ${name}`, 60) }, children: [] },
      list: { type: 'list', props: { scrollable: true }, children: rows.map(([key]) => key) },
      ...Object.fromEntries(rows),
    } } as View }) },
    said: `${time}, ${far}.`,
  };
}
