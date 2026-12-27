// What Fredo says is not always what he shows: "27 °C" stays on the screen, and is "27 grados
// centígrados" aloud. Here goes what a voice would read wrong; what writes the numbers out
// (voice-files.ts) comes after. For now, only in Spanish.

/** English words that are said in Spanish, as someone who speaks Spanish says them. */
const WORDS: Record<string, string> = {
  'pull request': 'pul ricuest', 'pull requests': 'pul ricuests', 'code review': 'coud riviú', merge: 'merch', github: 'guítjab', git: 'guit', gitlab: 'guítlab',
  branch: 'branch', deploy: 'diplói', deploys: 'diplóis', build: 'bild', builds: 'bilds', release: 'rilís', bug: 'bag', bugs: 'bags', issue: 'íshu', issues: 'íshus',
  frontend: 'fróntend', backend: 'bákend', feedback: 'fídbak', review: 'riviú', readme: 'rídmi', typescript: 'táipscript', javascript: 'yávascript', python: 'páiton',
  'claude code': 'clod coud', claude: 'clod', codex: 'códex', linear: 'línear', slack: 'eslák', opus: 'ópus', sonnet: 'sónet', haiku: 'jáiku',
  wifi: 'guaifai', 'wi-fi': 'guaifai', email: 'imeil', online: 'onláin', offline: 'ofláin', update: 'ápdeit', dashboard: 'dáshbord', endpoint: 'éndpoint',
  api: 'a pe i', apis: 'a pe is', url: 'u erre ele', pr: 'pe erre', prs: 'pe erres', ui: 'u i', css: 'ce ese ese', html: 'hache te eme ele', json: 'yéison', mac: 'mac',
};
const SAID = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|')})(?![\\p{L}\\p{N}_])`, 'giu');
const HAS_VERSIONS = 'versión|version|opus|sonnet|haiku|fable|claude|gpt|codex|macos|ios|node|python';
const COINS: Record<string, string> = { $: 'dólares', US$: 'dólares', '€': 'euros', '£': 'libras', 'S/': 'soles' };
const NUMBER = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)*`;

/** "97,450.5" and "2.5" as they are written in Spanish: "97450,5" and "2,5". */
const plain = (number: string) => {
  if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(number)) return number.replaceAll(',', '').replace('.', ',');
  if (/^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(number)) return number.replaceAll('.', '');
  return number.replace(/^(\d+)\.(\d+)$/, '$1,$2');
};
const partOfDay = (hour: number, letter: string) =>
  letter === 'a' ? (hour === 12 ? 'de la noche' : 'de la mañana') : hour === 12 ? 'de la tarde' : hour >= 7 ? 'de la noche' : 'de la tarde';

export function aloud(text: string, lang: string): string {
  if (lang !== 'es') return text;
  return text
    // Hours first: their dots are not the end of a sentence.
    .replace(/\b(\d{1,2})(:\d{2})?\s?([apAP])\.?\s?[mM]\b\.?/gu, (all, hour: string, minutes: string | undefined, letter: string, at: number, whole: string) =>
      `${hour}${minutes ?? ''} ${partOfDay(Number(hour), letter.toLowerCase())}${all.endsWith('.') && /^(\s+\p{Lu}|\s*$)/u.test(whole.slice(at + all.length)) ? '.' : ''}`)
    .replace(/\bEE\.\s?UU\./g, 'Estados Unidos')
    // A version has dots, and is not an hour nor a number.
    .replace(new RegExp(`\\b((?:${HAS_VERSIONS})\\s+)v?(\\d+(?:\\.\\d+)+)`, 'giu'), (_, name: string, version: string) => name + version.replaceAll('.', ' punto '))
    .replace(/(?<![\p{L}\d.,])(v?)(\d+(?:\.\d+){2,})(?![\d,])/giu, (all, v: string, version: string) =>
      /^\d{1,3}(\.\d{3})+$/.test(version) || /\.\d{4}$/.test(version) ? all : (v && 'versión ') + version.replaceAll('.', ' punto '))
    .replace(/#(?=\d)/g, 'número ')
    .replace(new RegExp(`(US\\$|S/|[$€£])\\s?(${NUMBER})`, 'g'), (_, coin: string, number: string) => `${plain(number)} ${COINS[coin]}`)
    .replace(new RegExp(`(?<![\\d.,:/-])(?:${NUMBER})(?![\\d:/-])`, 'g'), plain)
    .replace(/(?<![\p{L}\p{N}])[-−](?=\d)/gu, 'menos ')
    .replace(/(\d)\s?°\s?C\b/g, '$1 grados centígrados').replace(/(\d)\s?°\s?F\b/g, '$1 grados Fahrenheit').replace(/(\d)\s?°/g, '$1 grados')
    .replace(/(?<![\d,.])1 grados/g, 'un grado')
    // "ui.cpp", "usefredo.com".
    .replace(/(?<=[\p{L}\d_-])\.(?=\p{Ll}{2,4}(?![\p{L}\d]))/gu, ' punto ')
    .replace(/\s*[→⇒]\s*/g, ', ').replace(/\s+·\s+/g, ', ').replace(/\s+[—–]\s+/g, ', ').replace(/\s&\s/g, ' y ').replace(/[≈~](?=\s?\d)/g, 'unos ')
    .replace(SAID, word => WORDS[word.toLowerCase()]!);
}
