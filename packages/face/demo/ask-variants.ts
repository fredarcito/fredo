// Layout variants of the `ask` screen, side by side, to choose one.
// Each variant is a copy of the approved spec with the ask geometry changed;
// spec/face.json is untouched until a variant is chosen.

import { Face, defaultSpec, type ComponentSpec, type EyeStyle, type FaceSpec, type TextElement } from '../src/index.ts';

interface Variant {
  id: string;
  name: string;
  note: string;
  spec: FaceSpec;
  /** Tap the detail to read it in full (prototype, demo only). */
  expand?: boolean;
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
    name: 'C · 2 líneas (elegida)',
    note: 'Detalle en hasta dos líneas; textos 22 px más arriba para no tocar los botones.',
    spec: defaultSpec,
  },
  {
    id: 'expand',
    name: 'E · C + tocar para leer todo',
    note: 'Si el detalle no entra aparece "Ver más": al tocarlo se abre el texto completo y tapa los botones. Otro toque vuelve.',
    spec: defaultSpec,
    expand: true,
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

// ── Expand prototype ──────────────────────────────────────────────────────────
// A panel inside the screen (canvas px) that grows from the detail box to almost
// the whole screen, covering the buttons so nothing can be approved while reading.
// Proposed values, to review: panel inset, line height, 320 ms spring.
const PANEL = { left: 66, right: 66, top: 70, bottom: 58 };
const SPRING = `cubic-bezier(${defaultSpec.motion.easings.spring.join(',')})`;
const collapseAll: Array<() => void> = [];

function enableExpand(host: HTMLElement): void {
  const screen = host.querySelector<HTMLElement>('[role="img"]')!;
  const detail = () => host.querySelectorAll<HTMLElement>('[data-component="ask"] p')[2]!;
  const panel = document.createElement('div');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Detalle completo');
  Object.assign(panel.style, {
    position: 'absolute', boxSizing: 'border-box', zIndex: '5', display: 'none', overflowY: 'auto',
    background: '#16181D', borderRadius: '14px', padding: '16px 18px', cursor: 'pointer',
    fontFamily: "'JetBrains Mono', monospace", fontSize: '16px', lineHeight: '1.45', color: '#C9CDD4',
    textAlign: 'left', wordBreak: 'break-word', whiteSpace: 'pre-wrap',
    transition: `left 320ms ${SPRING}, top 320ms ${SPRING}, width 320ms ${SPRING}, height 320ms ${SPRING}`,
  });
  const text = document.createElement('div');
  Object.assign(text.style, { opacity: '0', transition: 'opacity 180ms ease 140ms' });
  const hint = document.createElement('div');
  hint.textContent = 'Tocá para volver';
  Object.assign(hint.style, { marginTop: '12px', fontFamily: 'Inter, sans-serif', fontSize: '12px', color: '#8B909C', textAlign: 'center' });
  panel.append(text, hint);
  screen.appendChild(panel);

  // Box of an element in canvas px (the screen is scaled to the host size).
  const boxOf = (el: HTMLElement) => {
    const s = screen.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const k = 404 / s.width;
    return { left: (r.left - s.left) * k, top: (r.top - s.top) * k, width: r.width * k, height: r.height * k };
  };
  const place = (b: { left: number; top: number; width: number; height: number }) =>
    Object.assign(panel.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });

  let open = false;
  const collapse = () => {
    if (!open) return;
    open = false;
    text.style.opacity = '0';
    place(boxOf(detail()));
    setTimeout(() => { if (!open) panel.style.display = 'none'; }, 320);
  };
  collapseAll.push(() => { open = false; panel.style.display = 'none'; });

  // "Ver más" under the box, only while the detail is cut.
  const more = document.createElement('div');
  more.textContent = 'Ver más';
  Object.assign(more.style, {
    position: 'absolute', left: '0', right: '0', zIndex: '4', display: 'none', textAlign: 'center', cursor: 'pointer',
    fontFamily: 'Inter, sans-serif', fontSize: '13px', fontWeight: '600', letterSpacing: '0.02em', color: '#8B909C',
  });
  screen.appendChild(more);
  const isCut = (d: HTMLElement) => d.scrollHeight > d.clientHeight + 1;
  setInterval(() => {
    const d = detail();
    const visible = !open && getComputedStyle(d).opacity === '1' && isCut(d);
    more.style.display = visible ? 'block' : 'none';
    if (visible) {
      const b = boxOf(d);
      more.style.top = `${b.top + b.height + 6}px`;
    }
  }, 200);

  const expand = () => {
    const d = detail();
    if (!isCut(d)) return;
    open = true;
    more.style.display = 'none';
    text.textContent = d.textContent;
    place(boxOf(d));
    panel.style.display = 'block';
    void panel.offsetWidth; // start the transition from the detail box
    place({ left: PANEL.left, top: PANEL.top, width: 404 - PANEL.left - PANEL.right, height: 404 - PANEL.top - PANEL.bottom });
    text.style.opacity = '1';
  };

  host.addEventListener('click', e => {
    if (open) return collapse();
    if (e.target === detail() || e.target === more) expand();
  });
}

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
  if (v.expand) enableExpand(host);
}

function showAll(): void {
  collapseAll.forEach(c => c());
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
