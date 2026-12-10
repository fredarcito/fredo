import {
  BROW_STYLES, COMPONENTS, EMOTIONS, EYE_STYLES, Face, LOCALES, MOUTH_MODES, resolveLocale,
  type ComponentKind, type Locale, type Mode,
} from '../src/index.ts';
import { strings } from './strings.ts';

const params = new URLSearchParams(location.search);
let locale: Locale = resolveLocale(params.get('lang') ?? navigator.language);

const face = new Face(document.getElementById('face')!, {
  bezel: true,
  locale,
  idle: params.get('idle') !== '0',
  onModeChange: () => renderControls(),
  onAnswer: approved => console.info('[fredo] answer:', approved),
});
// Exposed for the browser console.
(window as unknown as { face: Face }).face = face;

let selected: Mode = 'neutral';

function show(mode: Mode): void {
  selected = mode;
  const isComponent = (COMPONENTS as readonly string[]).includes(mode);
  face.show(mode, isComponent ? strings[locale].props[mode as ComponentKind] : undefined);
  renderControls();
}

function buttons<T extends string | boolean>(
  hostId: string, values: readonly T[], label: (v: T) => string, isOn: (v: T) => boolean, pick: (v: T) => void,
): void {
  const host = document.getElementById(hostId)!;
  host.replaceChildren(...values.map(v => {
    const b = document.createElement('button');
    b.className = 'ctl';
    b.type = 'button';
    b.dataset.value = String(v);
    b.textContent = label(v);
    b.setAttribute('aria-pressed', String(isOn(v)));
    b.addEventListener('click', () => { pick(v); renderControls(); });
    return b;
  }));
}

function renderControls(): void {
  const s = strings[locale];
  const st = face.style;
  document.documentElement.lang = locale;
  for (const el of document.querySelectorAll<HTMLElement>('[data-text]')) {
    el.textContent = s[el.dataset.text as 'kicker'] as string;
  }
  document.getElementById('sdk')!.textContent = s.sdk[selected];
  document.getElementById('note')!.textContent = s.notes[selected];
  buttons('eyes', EYE_STYLES, v => s.eyes[v], v => st.eyes === v, v => face.setStyle({ eyes: v }));
  buttons('shine', [true, false] as const, v => (v ? s.shine.on : s.shine.off), v => st.shine === v, v => face.setStyle({ shine: v }));
  buttons('head', [true, false] as const, v => (v ? s.head.on : s.head.off), v => st.head === v, v => face.setStyle({ head: v }));
  buttons('brows', BROW_STYLES, v => s.brows[v], v => st.brows === v, v => face.setStyle({ brows: v }));
  buttons('mouth', MOUTH_MODES, v => s.mouth[v], v => st.mouth === v, v => face.setStyle({ mouth: v }));
  buttons('emotions', EMOTIONS, v => s.emotions[v], v => face.mode === v, v => show(v));
  buttons('components', COMPONENTS, v => s.components[v], v => face.mode === v, v => show(v));
  buttons('locale', LOCALES, v => v.toUpperCase(), v => locale === v, v => {
    locale = v;
    face.setLocale(v);
    for (const k of COMPONENTS) face.update(k, strings[v].props[k] as never);
  });
}

renderControls();
