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
  onModeChange: mode => {
    if (mode === 'sleepy' || mode === 'neutral') selected = mode;
    renderControls();
  },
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
  const es = locale === 'es';
  const tricks = es ? ['Lengüita', 'Cosquillas', 'Espiar', 'Siesta'] : ['Wink', 'Tickle', 'Peek', 'Nap'];
  document.getElementById('hint')!.textContent = face.sleeping
    ? (es ? 'Fredo se está tomando una siesta. Tocá su cara para despertarlo.' : 'Fredo is napping. Tap to wake him up.')
    : es
    ? 'Tocá dos veces su cara o frotala para hacerle cosquillas.'
    : 'Double tap the face or rub it to tickle Fredo.';
  buttons('antics', ['playful', 'happy', 'curious', 'sleepy'] as const,
    v => tricks[['playful', 'happy', 'curious', 'sleepy'].indexOf(v)]!, () => false, trick);
  const extras = {
    peek: ['Escondidas', 'Peekaboo'], love: ['Enamorado', 'In love'], dizzy: ['Mareado', 'Dizzy'], shy: ['Tímido', 'Shy'],
    yawn: ['Bostezo', 'Yawn'], kiss: ['Besito', 'Kiss'], sneeze: ['Estornudo', 'Sneeze'],
    boo: ['¡Bú!', 'Boo!'], suspicious: ['Sospechoso', 'Suspicious'],
  };
  buttons('extras', Object.keys(extras) as (keyof typeof extras)[], v => extras[v][es ? 0 : 1]!,
    () => false, v => {
      selected = 'neutral';
      face.gesture(v);
    });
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

function trick(mode: 'playful' | 'happy' | 'curious' | 'sleepy'): void {
  selected = 'neutral';
  if (mode === 'sleepy') show(mode);
  else face.react(mode, 'neutral', 1500);
}

const pad = document.getElementById('face')!;
let lastTap = -Infinity;
let start: PointerEvent | undefined;
let distance = 0;
pad.addEventListener('pointerdown', e => {
  if (!e.isPrimary || !face.visual.isEmotion) return;
  start = e;
  distance = 0;
  pad.setPointerCapture(e.pointerId);
});
pad.addEventListener('pointermove', e => {
  if (!start || start.pointerId !== e.pointerId) return;
  distance += Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY);
  start = e;
  if (distance > 140) {
    start = undefined;
    lastTap = -Infinity;
    trick('happy');
  }
});
pad.addEventListener('pointerup', e => {
  if (!start || start.pointerId !== e.pointerId) return;
  start = undefined;
  if (distance > 20) return;
  if (e.timeStamp - lastTap < 450) {
    trick('playful');
    lastTap = -Infinity;
  } else lastTap = e.timeStamp;
});
pad.addEventListener('pointercancel', () => { start = undefined; });

// Opt-in timing of browser frame callbacks, not panel throughput.
if (params.get('fps') === '1') {
  const meter = document.createElement('output');
  meter.style.cssText = 'display:block;position:absolute;top:100%;left:50%;transform:translateX(-50%);white-space:nowrap;background:#07141eee;color:#83f9ff;padding:6px;font:12px monospace;border-radius:6px;pointer-events:none';
  meter.setAttribute('aria-live', 'off');
  pad.style.position = 'relative';
  pad.style.marginBottom = '20px';
  pad.append(meter);
  let last = 0, elapsed = 0;
  const intervals: number[] = [];
  function measure(now: number): void {
    if (last) {
      intervals.push(now - last);
      elapsed += now - last;
    }
    last = now;
    if (elapsed >= 2000) {
      intervals.sort((a, b) => a - b);
      const p95 = intervals[Math.ceil(intervals.length * .95) - 1]!;
      meter.textContent = `Web · ${Math.round(intervals.length * 1000 / elapsed)} fps · p95 ${p95.toFixed(1)} ms`;
      elapsed = intervals.length = 0;
    }
    requestAnimationFrame(measure);
  }
  document.addEventListener('visibilitychange', () => { last = elapsed = intervals.length = 0; });
  requestAnimationFrame(measure);
}
