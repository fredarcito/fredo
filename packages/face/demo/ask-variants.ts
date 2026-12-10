// Layout variants of the `ask` screen, side by side, to choose one.
// Each variant is a copy of the approved spec with the ask geometry changed;
// spec/face.json is untouched until a variant is chosen.

import { Face, defaultSpec, type ComponentSpec, type EyeStyle, type FaceSpec, type TextElement } from '../src/index.ts';

interface Variant {
  id: string;
  name: string;
  note: string;
  spec: FaceSpec;
}

function variant(change: (ask: ComponentSpec, text: (id: string) => TextElement) => void): FaceSpec {
  const spec = structuredClone(defaultSpec);
  const ask = spec.components.ask;
  const text = (id: string) => ask.elements.find((e): e is TextElement => e.kind === 'text' && e.id === id)!;
  change(ask, text);
  return spec;
}

/** Buttons and the eyes that morph into them move together. */
function placeButtons(ask: ComponentSpec, no: [number, number], yes: [number, number]): void {
  for (const el of ask.elements) {
    if (el.kind !== 'button') continue;
    [el.x, el.y] = el.answer ? yes : no;
  }
  const [l, r] = ask.eyes;
  [l.x, l.y] = no;
  [r.x, r.y] = yes;
}

const LINE = 22; // one line of the 16 px mono detail, in canvas px

const VARIANTS: Variant[] = [
  {
    id: 'previous',
    name: 'A · Anterior',
    note: 'El diseño del prototipo, sin límites: el texto largo pisa los botones.',
    spec: variant((_ask, text) => {
      for (const id of ['label', 'title', 'detail']) text(id).y += LINE;
      const title = text('title');
      delete title.left;
      delete title.right;
      title.style = { ...title.style };
      delete title.style.maxLines;
      const d = text('detail');
      d.style = { ...d.style };
      delete d.style.maxLines;
    }),
  },
  {
    id: 'one-line',
    name: 'B · 1 línea',
    note: 'Mismo diseño. Título y detalle en una línea con "…".',
    spec: variant((_ask, text) => {
      for (const id of ['label', 'title', 'detail']) text(id).y += LINE;
      const d = text('detail');
      d.style = { ...d.style, maxLines: 1 };
    }),
  },
  {
    id: 'two-lines',
    name: 'C · 2 líneas + Ver más (elegida)',
    note: 'Detalle en hasta dos líneas; textos 22 px más arriba. Si no entra, "Ver más" abre el texto completo y tapa los botones.',
    spec: defaultSpec,
  },
  {
    id: 'sides',
    name: 'D · Botones a los costados',
    note: '✗ y ✓ a media altura, donde la pantalla es más ancha; detalle de hasta 4 líneas en el centro.',
    spec: variant((ask, text) => {
      for (const id of ['label', 'title', 'detail']) text(id).y += LINE;
      placeButtons(ask, [22, 170], [294, 170]);
      const d = text('detail');
      d.left = 116;
      d.right = 116;
      d.style = { ...d.style, maxLines: 4 };
    }),
  },
];

const SAMPLES = {
  short: { label: 'CLAUDE CODE', title: '¿Aprobar?', detail: 'npm run deploy' },
  medium: { label: 'CLAUDE CODE', title: '¿Ejecutar?', detail: 'git push origin main --force-with-lease' },
  hook: { label: 'CLAUDE CODE', title: '¿Ejecutar?', detail: 'git push origin main --force-with-lease && npm publish --ac…' },
  capture: { label: 'CLAUDE CODE', title: '¿Corro los tests?', detail: 'npm test en todo el monorepo (solo lectura, no cambia archivos)' },
  risky: {
    label: 'CLAUDE CODE',
    title: '¿Ejecutar?',
    detail: 'npm test --workspaces && git add -A && git commit -m "wip" && git push --force origin main && rm -rf ~/Library/Caches/*',
  },
} as const;
type SampleId = keyof typeof SAMPLES;

const grid = document.getElementById('variants')!;
const faces: Face[] = [];
let sample: SampleId = 'capture';
let eyes: EyeStyle = 'neon';

for (const v of VARIANTS) {
  const card = document.createElement('section');
  card.className = 'variant';
  card.innerHTML = `<h2>${v.name}</h2><p>${v.note}</p><div class="face"></div>`;
  grid.appendChild(card);
  const host = card.querySelector<HTMLElement>('.face')!;
  faces.push(new Face(host, { spec: v.spec, size: 320, locale: 'es', idle: false }));
}

function showAll(): void {
  for (const f of faces) {
    f.setStyle({ eyes });
    f.show('neutral');
  }
  setTimeout(() => faces.forEach(f => f.show('ask', SAMPLES[sample])), 400);
}

function bind(groupId: string, onPick: (value: string) => void, initial: string): void {
  const group = document.getElementById(groupId)!;
  const buttons = [...group.querySelectorAll<HTMLButtonElement>('button')];
  const mark = (value: string) => buttons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.value === value)));
  mark(initial);
  for (const b of buttons) {
    b.addEventListener('click', () => {
      mark(b.dataset.value!);
      onPick(b.dataset.value!);
    });
  }
}

bind('sample', v => { sample = v as SampleId; showAll(); }, sample);
bind('eyes', v => { eyes = v as EyeStyle; showAll(); }, eyes);
document.getElementById('replay')!.addEventListener('click', showAll);
showAll();
