// The menu under Fredo's icon: how the robot is, the first question, and the
// way to the rest. src-tauri/src/menu.rs opens and closes it.

import { EVERY_MS, guard, h, invoke, item, now, redraw } from './shared.js';

const pop = document.getElementById('pop');
const mailbox = guard();
let isOpen = false;
let timer;
let failed = '';

const entry = (key, text, onclick) => h('button', { type: 'button', 'data-key': key, onclick }, text);

function draw(view) {
  const [face, off, dot, label] = now(view);
  const ask = view.items.find(i => i.kind === 'ask');
  const count = view.items.length;
  redraw(() => pop.replaceChildren(
    h('div', { class: 'robot' }, h('img', { class: off ? 'face off' : 'face', src: `${face}.webp`, alt: '' }),
      h('div', {}, h('h3', {}, 'Fredo'), h('p', { class: 'state' }, h('span', { class: `dot ${dot}` }), label))),
    ...(ask ? [item(ask, { answer })] : []),
    ...(failed ? [h('p', { class: 'msg bad', role: 'status' }, failed)] : []),
    h('div', { class: 'list' },
      entry('inbox', count ? `Buzón (${count})` : 'Buzón', () => invoke('open_window', { tab: 'inbox' })),
      entry('open', 'Abrir Fredo', () => invoke('open_window', { tab: null })),
      entry('quit', 'Salir', () => invoke('quit')))));
}

let drawn = '';
async function look() {
  const view = await invoke('look');
  if (!isOpen) return;
  mailbox.saw(view.items);
  // Ages count too: drawn again each minute.
  const print = JSON.stringify([view, failed, Math.floor(Date.now() / 60_000)]);
  if (print === drawn) return;
  drawn = print;
  draw(view);
  await invoke('menu_ready', { height: document.body.offsetHeight });
}
async function answer(id, approved, choice) {
  if (!mailbox.settled()) return;
  try {
    await invoke('answer', { id, approved, choice });
    failed = '';
  } catch {
    failed = 'No se pudo. Prueba de nuevo.';
  }
  await look();
}
async function watch() {
  clearTimeout(timer);
  try {
    await look();
  } finally {
    if (isOpen) timer = setTimeout(watch, EVERY_MS);
  }
}

window.opened = () => { isOpen = true; drawn = ''; failed = ''; void watch(); };
window.closed = () => { isOpen = false; clearTimeout(timer); document.activeElement?.blur(); };
addEventListener('keydown', e => { if (e.key === 'Escape') void invoke('close_menu'); });
