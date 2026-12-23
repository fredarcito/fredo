// The window: Robot, Mascota, Agentes, Buzón and General, from design/fredo-app.html.
// Agents write what is in the mailbox, so everything goes in as text, never as
// HTML: a card must not be able to draw a button here.

const { invoke } = window.__TAURI__.core;
const EVERY_MS = 1000;
/** A click this soon after the mailbox moved was meant for what was there before. */
const SETTLE_MS = 600;

const ICON = {
  robot: '<rect x="4" y="5" width="16" height="14" rx="6"/><path d="M9.5 11v2M14.5 11v2"/>',
  pet: '<rect x="6" y="3.5" width="12" height="11.5" rx="5"/><path d="M10 8.5V10M14 8.5V10M8.5 19.5h7"/>',
  agents: '<path d="M5 8l4 4-4 4M12 16h7"/>',
  inbox: '<path d="M4 13l2.5-7h11L20 13v5H4zM4 13h4.5l1.5 2.5h4l1.5-2.5H20"/>',
  general: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
};
const NAMES = { robot: 'Robot', pet: 'Mascota', agents: 'Agentes', inbox: 'Buzón', general: 'General' };
/** The pet's own sizes (firmware/native/pet.mm): 80 there is 60 points. */
const SIZES = [[80, 'Mini'], [100, 'Pequeño'], [120, 'Medio'], [140, 'Normal'], [160, 'Grande'], [180, 'Extra']];
const FAILED = {
  invalid: 'El código tiene 10 letras y números.',
  timeout: 'No lo encontré. Revisá el código y que los dos estén en la misma red Wi-Fi.',
  local_network: '',
  no_hub: 'El hub no responde. Cerrá Fredo y volvé a abrirlo.',
};

const s = {
  tab: 'robot', view: { hub: { kind: 'starting' }, robots: [], blocked: false, items: [], pet: { available: false, shown: false, settings: null } },
  pairing: false, code: '', busy: false, blocked: false, msg: '', bad: false, sent: false,
  version: '', login: false, movedAt: 0, dragging: false,
  /** What `fredo agents` says; null until it does. */
  agents: null, changing: '',
};

/** An element. Strings become text. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter(c => c !== undefined && c !== false && c !== ''));
  return el;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICON[name];
  return svg;
}
/** `key` keeps the focus on the same button when the window is drawn again. */
const btn = (key, text, onclick, more = {}) => h('button', { class: 'btn', type: 'button', 'data-key': key, onclick, ...more }, text);
const flip = (key, label, on, onclick, disabled = false) => h('button', { class: 'sw', type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': label, 'data-key': key, onclick, disabled });
const row = (title, text, action) => h('div', { class: 'row' }, h('div', {}, h('h3', {}, title), text && h('p', {}, text)), action ?? '');

/** The robot in use: the connected one, or else the last one paired. */
const current = () => s.view.robots.find(r => r.connected) ??
  [...s.view.robots].sort((a, b) => b.pairedAt.localeCompare(a.pairedAt))[0];

/** Face, whether it is dimmed, dot, words, explanation. */
function now() {
  const { hub } = s.view;
  if (hub.kind === 'starting') return ['neutral', true, 'wait', 'Iniciando…'];
  if (hub.kind === 'foreign') return ['curious', false, 'wait', 'Ya hay otro hub abierto', 'Cerralo para que Fredo use el suyo.'];
  if (hub.kind === 'off') return ['doze', true, 'no', 'El hub no arranca', 'Cerrá Fredo y volvé a abrirlo.'];
  const robot = current();
  if (robot?.connected) return ['neutral', false, '', 'Conectado'];
  if (s.view.blocked || s.blocked) return ['curious', false, 'wait', 'Falta un permiso'];
  if (robot) return ['doze', true, 'no', 'Apagado o fuera de la red', 'Se conecta solo cuando lo prendas. Lo que llegue lo espera en el buzón.'];
  return ['neutral', false, 'no', 'Sin emparejar'];
}

const permission = () => h('div', { class: 'note' },
  h('h3', {}, 'macOS no deja que Fredo use tu red'),
  h('p', {}, 'Sin ese permiso no puedo encontrar al robot. Activá Fredo en Red local.'),
  btn('allow', 'Abrir Ajustes del Sistema', () => invoke('open_network_settings')));

const TABS = {
  robot() {
    if (s.pairing) return pairing();
    const [face, off, dot, label, why] = now();
    const ready = s.view.hub.kind === 'on';
    const robot = ready ? current() : undefined;
    const start = () => set({ pairing: true, code: '', msg: '', bad: false });
    return [
      h('div', { class: 'robot' }, h('img', { class: off ? 'face off' : 'face', src: `${face}.webp`, alt: '' }),
        h('div', {}, h('h2', {}, 'Fredo'), h('p', { class: 'state', role: 'status' }, h('span', { class: `dot ${dot}` }), label),
          robot?.connected && h('div', { class: 'actions' }, btn('greet', s.sent ? 'Mensaje enviado' : 'Mandar un saludo', greet, { class: 'btn main' })),
          ready && !robot && h('div', { class: 'actions' }, btn('pair', 'Emparejar', start, { class: 'btn main' })),
          why && h('p', { class: 'sub' }, why))),
      ready && !robot?.connected && (s.view.blocked || s.blocked) && permission(),
      s.msg && h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
      robot && h('div', { class: 'rows' },
        row('Usar otro robot', 'El actual sigue emparejado.', btn('pair', 'Emparejar', start)),
        row('Olvidar este robot', 'Para volver a usarlo vas a necesitar un código nuevo.', btn('forget', 'Olvidar', () => act('forget', { id: robot.id })))),
      ready && !robot && s.view.pet.available && h('div', { class: 'rows' }, petRow()),
    ];
  },
  pet() {
    const { shown, settings } = s.view.pet;
    return [
      h('h2', {}, 'Mascota'),
      h('p', { class: 'sub' }, 'También te deja responder cuando el robot está apagado.'),
      s.msg && h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
      h('div', { class: 'rows' }, petRow(), ...(shown && settings ? [
        slider('size', 'Tamaño en reposo', 0, SIZES.length - 1, 1, Math.max(0, SIZES.findIndex(([size]) => size === settings.size)),
          n => `${SIZES[n][1]} · ${SIZES[n][0] * 0.75} pt`, n => SIZES[n][0]),
        slider('opacity', 'Opacidad en reposo', 20, 100, 10, settings.opacity, n => `${n} %`, n => n),
        row('Solo ojos', 'Sin la cabeza alrededor.', flip('eyes', 'Solo ojos', settings.eyes, () => act('change_pet', { settings: { eyes: !settings.eyes } }))),
      ] : [])),
    ];
  },
  agents: () => [
    h('h2', {}, 'Agentes'),
    h('p', { class: 'sub' }, 'Los que actives le mandan a Fredo sus avisos y sus permisos.'),
    s.msg && h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
    h('div', { class: 'rows' }, agentRow('claude', 'Claude Code'), agentRow('codex', 'Codex')),
  ],
  inbox() {
    const { items } = s.view;
    const cards = items.filter(i => i.kind === 'show');
    return [
      h('h2', {}, 'Buzón'),
      h('p', { class: 'sub' }, 'Lo mismo que espera en el robot. Si lo leés acá, también sale de allá.'),
      s.msg && h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
      items.filter(i => i.kind === 'ask').map(question),
      cards.length > 0 && h('div', { class: 'rows' }, cards.map(i => h('div', { class: 'row' },
        h('div', {}, h('h3', { class: 'said' }, i.title), h('p', { class: 'said' }, [i.source, i.subtitle, ago(i.at)].filter(Boolean).join(' · '))),
        btn(`read ${i.id}`, 'Leído', () => settled() && act('read', { id: i.id }))))),
      !items.length && h('p', { class: 'empty' }, 'No hay nada esperando.'),
    ];
  },
  general: () => [
    h('h2', {}, 'General'),
    h('div', { class: 'rows' },
      row('Abrir al prender la computadora', 'Fredo queda en la barra de menú, sin abrir esta ventana.',
        flip('login', 'Abrir al prender la computadora', s.login, login)),
      row(`Versión ${s.version}`)),
    s.msg && h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
  ],
};

function agentRow(key, name) {
  const agent = s.agents?.[key];
  const review = agent?.connected && agent.review;
  const text = s.changing === key ? (agent.connected ? 'Desconectando…' : 'Conectando…') : !agent ? (s.bad ? '' : 'Buscando…')
    : !agent.installed ? 'No está instalado' : review ? 'Falta autorizarlo: escribí /hooks en Codex.'
      : agent.connected ? 'Conectado. Vale para las sesiones nuevas.' : 'Instalado, sin conectar';
  return h('div', { class: 'row' }, h('div', {}, h('h3', {}, name), h('p', { class: review && s.changing !== key && 'bad' }, text)),
    // One that is gone can still be disconnected.
    flip(key, name, !!agent?.connected, () => connect(key), !agent || !!s.changing || (!agent.installed && !agent.connected)));
}
async function agents() {
  try {
    set({ agents: await invoke('agents') });
  } catch {
    set({ msg: 'No pude revisar tus agentes. Probá de nuevo.', bad: true });
  }
}
async function connect(agent) {
  const on = !s.agents[agent].connected;
  set({ changing: agent, msg: '', bad: false });
  try {
    set({ agents: await invoke('connect_agent', { agent, on }), changing: '' });
  } catch {
    set({ changing: '', msg: on ? 'No se pudo conectar. Probá de nuevo.' : 'No se pudo desconectar. Probá de nuevo.', bad: true });
    await agents();
  }
}

const petRow = () => row('Mostrar la mascota', 'El mismo Fredo, flotando en tu pantalla.',
  flip('pet', 'Mostrar la mascota', s.view.pet.shown, () => act('show_pet', { on: !s.view.pet.shown })));

/** Changes the pet while it moves. The window is not drawn again until it is let go. */
function slider(key, title, min, max, step, value, words, send) {
  const said = h('p', {}, words(value));
  const change = e => {
    said.textContent = words(+e.target.value);
    e.target.setAttribute('aria-valuetext', words(+e.target.value));
    invoke('change_pet', { settings: { [key]: send(+e.target.value) } }).catch(() => {});
  };
  return h('div', { class: 'row' }, h('div', {}, h('h3', {}, title), said),
    h('input', { type: 'range', 'data-key': key, 'aria-label': title, 'aria-valuetext': words(value), min, max, step, value,
      onpointerdown: () => { s.dragging = true; }, oninput: change }));
}
const letGo = () => { s.dragging = false; };
addEventListener('pointerup', letGo);
addEventListener('pointercancel', letGo);

function question(i) {
  const reply = (approved, choice) => () => settled() && act('answer', { id: i.id, approved, choice });
  return h('div', { class: 'ask' },
    h('h3', { class: 'said' }, i.title),
    h('p', {}, [i.source, i.label, ago(i.at)].filter(Boolean).join(' · ')),
    i.detail && h('p', { class: 'said' }, i.detail),
    h('div', { class: 'actions' }, i.options
      ? i.options.map((text, n) => btn(`${n} ${i.id}`, text, reply(true, n)))
      : [btn(`no ${i.id}`, 'Rechazar', reply(false)), btn(`yes ${i.id}`, 'Aprobar', reply(true), { class: 'btn main' })]));
}

function pairing() {
  return [
    h('h2', {}, 'Emparejar un robot'),
    h('p', { class: 'sub' }, 'Escribí el código que muestra en su pantalla. Es una sola vez.'),
    h('p', { class: 'path' }, 'En el robot: ', h('b', {}, 'Configuración'), ' › ', h('b', {}, 'Conexión'), ' › ', h('b', {}, 'Computadora'), ' › ', h('b', {}, 'Emparejar')),
    h('form', { class: 'code', onsubmit: pair },
      h('input', { 'data-key': 'code', 'aria-label': 'Código de Fredo', placeholder: 'abcde-fgh23', maxlength: 11, autocomplete: 'off', spellcheck: 'false', value: s.code, disabled: s.busy, oninput: typed }),
      h('button', { class: 'btn main', 'data-key': 'go', disabled: s.busy }, s.busy ? 'Buscando…' : 'Emparejar')),
    h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
    s.blocked && permission(),
    h('button', { class: 'link', type: 'button', 'data-key': 'cancel', onclick: () => { attempt++; set({ pairing: false, busy: false, msg: '', bad: false }); } }, 'Cancelar'),
  ];
}

function ago(at) {
  const min = Math.floor((Date.now() - Date.parse(at)) / 60_000);
  return min < 1 ? 'recién' : min < 60 ? `hace ${min} min` : `hace ${Math.floor(min / 60)} h`;
}

function draw() {
  const key = document.activeElement?.dataset?.key;
  const main = document.getElementById('view');
  const top = main.scrollTop;
  const count = s.view.items.length;
  document.getElementById('nav').replaceChildren(...Object.keys(NAMES).filter(tab => tab !== 'pet' || s.view.pet.available).map(tab =>
    h('button', { type: 'button', 'data-key': `tab ${tab}`, 'aria-current': s.tab === tab && 'page', onclick: () => open(tab) },
      icon(tab), NAMES[tab], tab === 'inbox' && count > 0 && h('b', {}, String(count)))));
  main.replaceChildren(...TABS[s.tab]().flat().filter(Boolean));
  main.scrollTop = top;
  if (key) [...document.querySelectorAll('[data-key]')].find(el => el.dataset.key === key)?.focus();
}
function set(changes) {
  const opens = changes.pairing && !s.pairing;
  Object.assign(s, changes);
  draw();
  if (opens) document.querySelector('.code input').focus();
}
function open(tab) {
  attempt++;
  set({ tab, pairing: false, busy: false, code: '', msg: '', bad: false, sent: false });
  document.getElementById('view').scrollTop = 0;
  if (tab === 'general') void prefs();
  if (tab === 'agents') void agents();
}

const settled = () => Date.now() - s.movedAt > SETTLE_MS;
const explain = err => FAILED[err] ?? 'No se pudo. Probá de nuevo.';

/** What the window depends on, to draw only when it changed (ages: each minute). */
let drawn = '';
async function look() {
  const view = await invoke('look');
  const order = v => v.items.map(i => i.id).join();
  if (order(view) !== order(s.view)) s.movedAt = Date.now();
  const connected = view.robots.some(r => r.connected);
  if (connected) s.blocked = false;
  else s.sent = false;
  const print = JSON.stringify([view, s.tab === 'inbox' && Math.floor(Date.now() / 60_000)]);
  if (s.dragging) return;
  s.view = view;
  if (print === drawn) return;
  drawn = print;
  draw();
}

async function act(command, args) {
  try {
    await invoke(command, args);
    s.msg = '';
    s.bad = false;
  } catch (err) {
    set({ msg: explain(err), bad: true });
  }
  await look();
}
async function greet() {
  try {
    await invoke('greet');
    set({ sent: true, msg: '', bad: false });
  } catch (err) {
    set({ msg: explain(err), bad: true });
  }
}
async function prefs() {
  const { version, login } = await invoke('settings');
  set({ version, login });
}
async function login() {
  try {
    await invoke('open_at_login', { on: !s.login });
    set({ msg: '', bad: false });
  } catch {
    set({ msg: 'No se pudo cambiar. Probá de nuevo.', bad: true });
  }
  await prefs();
}

function typed(e) {
  const c = e.target.value.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10);
  s.code = e.target.value = c.length > 5 ? `${c.slice(0, 5)}-${c.slice(5)}` : c;
}
/** Someone who cancelled does not want the answer of the old attempt. */
let attempt = 0;
async function pair(e) {
  e.preventDefault();
  if (s.busy) return;
  const code = s.code.replace('-', '');
  if (code.length < 10) return set({ msg: FAILED.invalid, bad: true });
  const mine = ++attempt;
  set({ busy: true, blocked: false, msg: 'Buscando a Fredo en tu red…', bad: false });
  try {
    await invoke('pair', { code });
    if (mine !== attempt) return;
    set({ busy: false, pairing: false, code: '', msg: '' });
    await look();
  } catch (err) {
    if (mine !== attempt) return;
    set({ busy: false, blocked: err === 'local_network', msg: explain(err), bad: true });
  }
}

draw();
void prefs();
(async function watch() {
  try {
    await look();
  } finally {
    setTimeout(watch, EVERY_MS);
  }
})();
