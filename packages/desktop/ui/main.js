// The window: Robot, Mascota, Agentes, Buzón and General, and the first run,
// from design/fredo-app.html.

import { EVERY_MS, btn, current, guard, h, invoke, item, now, redraw } from './shared.js';

const ICON = {
  robot: '<rect x="4" y="5" width="16" height="14" rx="6"/><path d="M9.5 11v2M14.5 11v2"/>',
  pet: '<rect x="6" y="3.5" width="12" height="11.5" rx="5"/><path d="M10 8.5V10M14 8.5V10M8.5 19.5h7"/>',
  agents: '<path d="M5 8l4 4-4 4M12 16h7"/>',
  inbox: '<path d="M4 13l2.5-7h11L20 13v5H4zM4 13h4.5l1.5 2.5h4l1.5-2.5H20"/>',
  notes: '<path d="M12 20h8M16.5 4a2.1 2.1 0 0 1 3 3L8 18.5l-4 1 1-4Z"/>',
  general: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
};
const NAMES = { robot: 'Robot', pet: 'Mascota', agents: 'Agentes', inbox: 'Buzón', notes: 'Notas', general: 'General' };
/** The pet's own sizes (firmware/native/pet.mm): 80 there is 60 points. */
const SIZES = [[80, 'Mini'], [100, 'Pequeño'], [120, 'Medio'], [140, 'Normal'], [160, 'Grande'], [180, 'Extra']];
const FAILED = {
  invalid: 'El código tiene 10 letras y números.',
  timeout: 'No lo encontré. Revisá el código y que los dos estén en la misma red Wi-Fi.',
  local_network: '',
  no_hub: 'El hub no responde. Cerrá Fredo y volvé a abrirlo.',
};

const mailbox = guard();
const s = {
  tab: 'robot', view: { hub: { kind: 'starting' }, robots: [], blocked: false, items: [], pet: { available: false, shown: false, settings: null } },
  pairing: false, code: '', busy: false, blocked: false, msg: '', bad: false, sent: false,
  /** Calling the person who does not answer; null until the hub tells. */
  calls: null, callTo: '', wait: '10', called: false,
  version: '', login: false, dragging: false,
  /** What `fredo agents` says; null until it does. */
  agents: null, changing: '',
  /** The part of "Agentes" in sight. */
  part: 'notices',
  /** Who can answer when the person talks to Fredo; null until the hub tells. */
  who: null,
  /** What each program offers, and the model the person uses there (keyOf). */
  models: {},
  /** The one being added; `typed`: its name is the person's, not a suggestion. */
  adding: null,
  /** The first run: its step (null: not in it) and what is chosen in it. */
  step: null, pick: { claude: true, codex: true, hermes: true, openclaw: true }, startAtLogin: true,
  /** Cards opened with "Ver más". */
  whole: new Set(),
  /** Notes and reminders; null until the hub tells. `dropped`: the last one deleted. */
  notes: null, remind: false, dropped: null,
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICON[name];
  return svg;
}
const flip = (key, label, on, onclick, disabled = false) => h('button', { class: 'sw', type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': label, 'data-key': key, onclick, disabled });
const row = (title, text, action) => h('div', { class: 'row' }, h('div', {}, h('h3', {}, title), text && h('p', {}, text)), action ?? '');

const permission = () => h('div', { class: 'note' },
  h('h3', {}, 'macOS no deja que Fredo use tu red'),
  h('p', {}, 'Sin ese permiso no puedo encontrar al robot. Activá Fredo en Red local.'),
  btn('allow', 'Abrir Ajustes del Sistema', () => invoke('open_network_settings')));

const TABS = {
  robot() {
    if (s.pairing) return pairing();
    const [face, off, dot, label, why] = now(s.view, s.blocked);
    const ready = s.view.hub.kind === 'on';
    const robot = ready ? current(s.view) : undefined;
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
        s.away?.available && row('Usar fuera de casa', 'Con otra red Wi-Fi o la de tu celular. La Mac tiene que quedar prendida, enchufada y abierta.',
          flip('away', 'Usar fuera de casa', s.away.on, () => saveAway(!s.away.on))),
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
  agents: () => s.adding ? adding() : [
    h('h2', {}, 'Agentes'),
    h('div', { class: 'tabs', role: 'tablist' }, Object.entries(PARTS).map(([part, name]) =>
      h('button', { type: 'button', role: 'tab', 'data-key': `part ${part}`, 'aria-selected': String(s.part === part), onclick: () => set({ part, msg: '', bad: false }) }, name))),
    h('p', { class: 'sub' }, s.part === 'talk' ? 'Cuando le hablás a Fredo, te contesta el que elijas acá.' : s.part === 'voice' ? 'Fredo puede contestarte solo con texto o también hablando.' : s.part === 'meetings' ? 'Lo que grabás con el robot se pasa a texto en esta Mac. El sonido no sale de acá.' : 'Los que actives le mandan a Fredo sus avisos y sus permisos.'),
    s.msg && h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
    ...(s.part === 'talk' ? talking() : s.part === 'voice' ? speaking() : s.part === 'meetings' ? writing() : [h('div', { class: 'rows' }, Object.keys(AGENTS).map(agentRow))]),
  ],
  inbox() {
    const { items } = s.view;
    const on = { answer, read: id => mailbox.settled() && act('read', { id }), more: id => { s.whole.delete(id) || s.whole.add(id); draw(); } };
    const list = (title, kind) => {
      const some = items.filter(i => i.kind === kind);
      return some.length > 0 && h('section', {}, h('h4', {}, title), some.map(i => item(i, on, s.whole.has(i.id))));
    };
    return [
      h('h2', {}, 'Buzón'),
      h('p', { class: 'sub' }, 'Lo mismo que espera en el robot. Si lo leés acá, también sale de allá.'),
      s.msg && h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
      list('Esperan tu respuesta', 'ask'),
      list('Avisos', 'show'),
      !items.length && h('p', { class: 'empty' }, 'No hay nada esperando.'),
    ];
  },
  notes: () => noting(),
  general: () => [
    h('h2', {}, 'General'),
    h('div', { class: 'rows' },
      row('Abrir al prender la computadora', 'Fredo queda en la barra de menú, sin abrir esta ventana.',
        flip('login', 'Abrir al prender la computadora', s.login, login)),
      ...callRows(),
      row(`Versión ${s.version}`)),
    s.msg && h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
  ],
};

async function away() {
  try { set({ away: await invoke('away') }); } catch { /* the rest of the tab still works */ }
}
async function saveAway(on) {
  const before = s.away;
  set({ away: { ...before, on }, msg: '', bad: false });
  try { await invoke('set_away', { on }); } catch (err) { set({ away: before, msg: explain(err), bad: true }); }
}

function callRows() {
  if (!s.calls) return [];
  const { on, available } = s.calls;
  return [
    row('Llamarme si no respondo', available ? 'Suena tu Linphone si un agente te espera y no venís. La Mac tiene que estar despierta.' : 'Todavía no funciona en esta computadora.',
      flip('calls', 'Llamarme si no respondo', on, () => saveCalls(!on), !available && !on)),
    available && row('Esperar antes de llamar', 'Desde que el aviso aparece en Fredo.',
      h('label', { class: 'minutes' },
        h('input', { class: 'text', type: 'number', inputmode: 'numeric', min: 1, max: 240, step: 1, 'data-key': 'wait', 'aria-label': 'Minutos antes de llamar', value: s.wait,
          oninput: e => { s.wait = e.target.value; }, onchange: () => saveCalls(on) }), 'minutos')),
    available && h('div', { class: 'row' }, h('div', {}, h('h3', {}, 'Tu usuario de Linphone'),
      h('input', { class: 'text', 'data-key': 'callTo', 'aria-label': 'Tu usuario de Linphone', placeholder: 'usuario', maxlength: 120, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
        value: s.callTo, oninput: e => { s.callTo = e.target.value; }, onchange: () => on && saveCalls(true) })),
      btn('callNow', s.called ? 'Llamando…' : 'Probar', callNow, { class: 'btn', disabled: s.called })),
  ].filter(Boolean);
}
async function saveCalls(on) {
  const minutes = Number(s.wait);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) {
    set({ msg: 'Escribí los minutos con un número entero, de 1 a 240.', bad: true });
    return false;
  }
  try {
    await invoke('set_calls', { on, to: s.callTo.trim(), minutes });
    set({ calls: { ...s.calls, on, minutes }, msg: '', bad: false });
    return true;
  } catch (err) {
    set({ msg: err === 'http_400' ? 'Escribí tu usuario de Linphone, sin espacios.' : explain(err), bad: true });
    return false;
  }
}
async function callNow() {
  if (!s.callTo.trim()) return set({ msg: 'Escribí tu usuario de Linphone.', bad: true });
  if (!(await saveCalls(s.calls.on))) return;
  try {
    await invoke('call_now');
    set({ called: true });
    setTimeout(() => set({ called: false }), 20_000);
  } catch (err) {
    set({ msg: err === 'http_400' ? 'Ese usuario de Linphone no es válido.' : explain(err), bad: true });
  }
}

/** Each agent: its name, what the first run says of it, and what is left to the person after connecting it. */
const AGENTS = {
  claude: { name: 'Claude Code', found: 'Lo encontré en tu computadora' },
  codex: { name: 'Codex', found: 'Después te va a pedir autorizarlo', left: 'Falta autorizarlo: escribí /hooks en Codex.' },
  hermes: { name: 'Hermes', found: 'Después vas a tener que reiniciarlo', left: 'Falta reiniciarlo: hermes gateway restart' },
  openclaw: { name: 'OpenClaw', found: 'Lo encontré en tu computadora' },
};

function agentRow(key) {
  const { name, left } = AGENTS[key];
  const agent = s.agents?.[key];
  const review = agent?.connected && agent.review;
  const text = s.changing === key ? (agent.connected ? 'Desconectando…' : 'Conectando…') : !agent ? (s.bad ? '' : 'Buscando…')
    : !agent.installed ? 'No está instalado' : review ? left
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

// ── Who answers ──────────────────────────────────────────────────────────────
const PARTS = { notices: 'Avisos y permisos', talk: 'Quién contesta', voice: 'Voz', meetings: 'Reuniones' };
const MOST = 12;
const keyOf = ({ agent, profile }) => `${agent} ${profile ?? ''}`;

function talking() {
  if (!s.who) return [h('p', { class: 'msg' }, 'Buscando…')];
  const { assistants, selected } = s.who;
  return [
    h('div', { class: 'rows', role: 'radiogroup', 'aria-label': PARTS.talk }, assistants.map(a => {
      const program = AGENTS[a.agent].name, id = `who-${a.id}`, chosen = a.id === selected;
      const off = a.state === 'missing' ? `${program} no está instalado` : a.state === 'login' && `Falta iniciar sesión en ${program}`;
      return h('div', { class: 'row' },
        h('input', { type: 'radio', name: 'who', id, 'data-key': `pick ${a.id}`, checked: chosen, disabled: !!off && !chosen, onchange: () => saveWho({ selected: a.id }) }),
        h('div', {}, h('h3', {}, h('label', { for: id }, a.name)),
          (off || a.name !== program) && h('p', { class: off && 'bad' }, off || [program, a.profile].filter(Boolean).join(' · '))),
        // The first three come by themselves.
        a.id !== a.agent && !chosen && link(`drop ${a.id}`, 'Quitar', () => saveWho({ assistants: assistants.filter(x => x !== a) })),
        !off && modelMenu(`model ${a.id}`, a, model => remodel(a, model)));
    })),
    assistants.length < MOST && h('div', { class: 'actions' }, btn('add', 'Agregar otro', () => program(s.who.programs.find(p => p.state === 'ready')))),
  ];
}
const nameOf = ({ agent, profile }, id) => s.models[keyOf({ agent, profile })]?.models.find(m => m.id === id)?.name ?? (agent === 'hermes' ? id.slice(id.indexOf(':') + 1) : id);
/** The first one is whatever the person uses in that program, and changes with it. */
function modelMenu(key, one, pick) {
  const got = s.models[keyOf(one)], { name } = AGENTS[one.agent];
  const option = (id, text) => h('option', { value: id, selected: id === (one.model ?? '') }, text);
  return h('select', { class: 'text', 'data-key': key, 'aria-label': `Modelo de ${one.name}`, onpointerdown: () => { s.dragging = true; }, onchange: e => pick(e.target.value || undefined) },
    option('', !got ? 'Buscando el modelo…' : got.current ? `${nameOf(one, got.current)} (el de ${name})` : `El de ${name}`),
    one.model && !got?.models.some(m => m.id === one.model) && option(one.model, nameOf(one, one.model)),
    ...[...new Set(got?.models.map(m => m.group))].flatMap(group => {
      const some = got.models.filter(m => m.group === group).map(m => option(m.id, m.name));
      return group ? h('optgroup', { label: group }, some) : some;
    }));
}

/** Asks each program for its models; Hermes takes a few seconds. */
const learn = programs => Promise.all(programs.map(async ({ agent, profile }) => {
  s.models[keyOf({ agent, profile })] = await invoke('models', { agent, profile: profile ?? null }).catch(() => ({ models: [] }));
  while (s.dragging) await new Promise(r => setTimeout(r, 100)); // a menu is open
  if (s.tab === 'agents') draw();
}));
async function who() {
  try {
    set({ who: await invoke('assistants', { change: null }) });
    await learn([...new Map(s.who.assistants.filter(a => a.state !== 'missing' && a.state !== 'login').map(a => [keyOf(a), a])).values()]);
  } catch { /* the rest of the tab still works */ }
}
let saves = 0;
async function saveWho(change) {
  const { who, adding } = s, save = ++saves;
  set({ who: { ...who, ...change }, adding: null, msg: '', bad: false });
  try {
    const now = await invoke('assistants', { change });
    if (save === saves) set({ who: now });
  } catch (err) {
    set({ who, adding, msg: explain(err), bad: true });
  }
}

/** Another model for one of the list. Its name goes along if it was the model's. */
function remodel(a, model) {
  const program = s.who.programs.find(p => keyOf(p) === keyOf(a))?.name;
  const called = id => suggest({ ...a, program, model: id }, id && nameOf(a, id));
  const name = a.id !== a.agent && a.name === called(a.model) ? called(model) : a.name;
  return saveWho({ assistants: s.who.assistants.map(x => (x === a ? { ...a, model, name } : x)) });
}

/** Starts adding one, or changes its program. */
function program(chosen) {
  if (!chosen) return set({ msg: 'Primero instalá Claude Code, Codex o Hermes e iniciá sesión.', bad: true });
  const { agent, profile, name } = chosen;
  set({ adding: { agent, profile, name, program: name, typed: false }, msg: '', bad: false });
  if (!s.models[keyOf(chosen)]) void learn([chosen]);
}
/** "Claude Opus" for one that is always the newest; the others keep their number. */
function suggest({ agent, program, model }, name) {
  if (!model) return program;
  return (agent !== 'claude' ? name : `Claude ${/\d/.test(model) ? name : name.split(' ')[0]}`).slice(0, 24);
}
function adding() {
  const now = s.adding;
  const add = () => {
    const name = now.name.trim();
    if (!name) return set({ msg: 'Escribí un nombre.', bad: true });
    const { agent, profile, model } = now;
    return saveWho({ assistants: [...s.who.assistants, { id: Date.now().toString(36), name, agent, profile, model, state: 'ready' }] });
  };
  return [
    h('h2', {}, 'Agregar otro'),
    h('p', { class: 'sub' }, 'Para tener a mano otro modelo u otra cuenta, y cambiar desde el robot.'),
    s.msg && h('p', { class: 'msg bad', role: 'status' }, s.msg),
    h('div', { class: 'rows' },
      row('Programa', '', h('select', { class: 'text', 'data-key': 'program', 'aria-label': 'Programa', onpointerdown: () => { s.dragging = true; }, onchange: e => program(s.who.programs.find(p => p.name === e.target.value)) },
        s.who.programs.filter(p => p.state === 'ready').map(p => h('option', { value: p.name, selected: p.name === now.program }, p.name)))),
      row('Modelo', '', modelMenu('model', now, model => {
        now.model = model;
        if (!now.typed) now.name = suggest(now, model && nameOf(now, model));
        draw();
      })),
      row('Nombre', '', h('input', { class: 'text', 'data-key': 'name', 'aria-label': 'Nombre', maxlength: 24, autocomplete: 'off', spellcheck: 'false', value: now.name,
        oninput: e => { Object.assign(now, { name: e.target.value, typed: true }); } }))),
    h('div', { class: 'actions' }, btn('save', 'Agregar', add, { class: 'btn main' }), btn('cancel', 'Cancelar', () => set({ adding: null, msg: '', bad: false }))),
  ];
}

// ── His voice ────────────────────────────────────────────────────────────────
const called = id => `${id[0] === 'F' ? 'Femenina' : 'Masculina'} ${id[1]}`;
const size = bytes => `${Math.round(bytes / 1e6)} MB`;
let sample;
function hear(id) {
  sample?.pause();
  sample = new Audio(`voices/${id}.m4a`);
  sample.play().catch(() => set({ msg: 'No se pudo reproducir la muestra.', bad: true }));
}
function speaking() {
  const v = s.voice;
  if (!v) return [h('p', { class: 'msg' }, 'Buscando…')];
  if (v.state === 'unavailable') return [h('p', { class: 'msg' }, 'Por ahora, la voz de Fredo funciona solo en Macs con procesador de Apple.')];
  const choose = (id, listen = true) => { if (listen) hear(id); return saveVoice({ voice: id }); };
  return [
    h('div', { class: 'rows' },
      v.state === 'ready'
        ? row('Leer las respuestas en voz alta', 'Cuando le preguntás hablando. Para callarlo, tocá la pantalla.', flip('aloud', 'Leer las respuestas en voz alta', v.on, () => saveVoice({ on: !v.on })))
        : v.state === 'downloading'
          ? row('Descargando las voces', `${size(v.bytes)} de ${size(v.total)}`, btn('voicesStop', 'Cancelar', () => getVoices(false)))
          : row('Voces de Fredo', v.failed ? 'No se pudo descargar. Revisá tu conexión y probá de nuevo.' : `Se descargan una sola vez (${size(v.total)}) y funcionan sin internet.`,
            btn('voicesGet', 'Descargar', () => getVoices(true), { class: 'btn main' }))),
    h('h2', {}, 'Elegí su voz'),
    h('p', { class: 'sub' }, 'También es la voz de las llamadas.'),
    h('div', { class: 'rows voices', role: 'radiogroup', 'aria-label': 'Elegí su voz' }, v.voices.map(id => h('div', { class: 'row' },
      h('input', { type: 'radio', name: 'voice', id: `voice-${id}`, 'data-key': `voice ${id}`, checked: id === v.voice, onchange: () => choose(id) }),
      h('div', {}, h('h3', {}, h('label', { for: `voice-${id}` }, called(id)))),
      link(`hear ${id}`, 'Escuchar', () => hear(id))))),
  ];
}
async function voice() {
  try { set({ voice: await invoke('voice') }); } catch { /* the rest of the tab still works */ }
}
async function saveVoice(change) {
  const before = s.voice;
  set({ voice: { ...before, ...change }, msg: '', bad: false });
  try { await invoke('set_voice', { change }); } catch (err) { set({ voice: before, msg: explain(err), bad: true }); }
}
async function getVoices(on) {
  try { await invoke('get_voices', { on }); } catch (err) { set({ msg: explain(err), bad: true }); }
  await voice();
}
setInterval(() => { if (s.voice?.state === 'downloading' && s.tab === 'agents') void voice(); }, 1000);

// ── Notes and reminders ──────────────────────────────────────────────────────
/** Kept between drawings, with what the person is writing in them. */
const field = (key, props) => h('input', { class: 'text', 'data-key': key, ...props });
const fields = {
  what: field('what', { maxlength: 500, placeholder: 'Escribí una nota', 'aria-label': 'Nota nueva' }),
  date: field('date', { type: 'date', 'aria-label': 'Día' }),
  hour: field('hour', { type: 'time', 'aria-label': 'Hora', value: '09:00' }),
};
const inDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
const localDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** "Hoy", "Mañana", "Ayer" or "lun, 28 dic". */
function dayName(at) {
  const known = [[0, 'Hoy'], [1, 'Mañana'], [-1, 'Ayer']].find(([n]) => localDay(inDays(n)) === localDay(at));
  return known?.[1] ?? at.toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short', ...(at.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}
const hourOf = at => at.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function noting() {
  const rows = (title, some) => some.length > 0 && h('section', {}, h('h4', {}, title), h('div', { class: 'rows' }, some.map(n => {
    const due = n.due && new Date(n.due);
    return h('div', { class: 'row memo' },
      due && h('time', { class: due <= Date.now() && 'late' }, `${dayName(due)}, ${hourOf(due)}`),
      h('div', { class: 'said' }, n.text),
      link(`forget ${n.id}`, 'Borrar', () => changeNotes('forget', { id: n.id }, { dropped: n })));
  })));
  return [
    h('h2', {}, 'Notas y recordatorios'),
    h('p', { class: 'sub' }, 'Las mismas que ves en Fredo. También podés pedírselas hablando.'),
    h('form', { class: 'new', onsubmit: addNote }, fields.what,
      h('div', { class: 'when' }, flip('remind', 'Recordarme', s.remind, () => {
        if (!s.remind && !fields.date.value) fields.date.value = localDay(inDays(1));
        set({ remind: !s.remind, msg: '', bad: false });
      }), 'Recordarme'),
      s.remind && [fields.date, fields.hour],
      h('button', { class: 'btn main', type: 'submit', 'data-key': 'addNote' }, 'Agregar')),
    h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg || (!!s.dropped && ['Borrada. ', link('undo', 'Deshacer', () => changeNotes('restore', { id: s.dropped.id }))])),
    ...(!s.notes ? [] : s.notes.length ? [rows('Recordatorios', s.notes.filter(n => n.due)), rows('Notas', s.notes.filter(n => !n.due))]
      : [h('p', { class: 'msg' }, 'Todavía no hay ninguna.')]),
  ];
}
async function notes() {
  const { notes } = await invoke('notes').catch(() => ({ notes: s.notes }));
  if (JSON.stringify(notes) !== JSON.stringify(s.notes)) set({ notes });
}
async function changeNotes(act, body, then = {}) {
  try {
    await invoke('change_notes', { act, body });
    set({ msg: '', bad: false, dropped: null, ...then });
    return true;
  } catch (err) {
    set({ msg: act !== 'add' ? explain(err) : { http_409: 'Esa hora ya pasó.', http_413: 'Hay demasiadas notas. Borrá alguna.' }[err] ?? explain(err), bad: true });
  } finally {
    await notes();
  }
}
async function addNote(e) {
  e.preventDefault();
  const text = fields.what.value.trim();
  if (!text) return fields.what.focus();
  if (s.remind && !(fields.date.value && fields.hour.value)) return set({ msg: 'Falta el día o la hora.', bad: true });
  if (await changeNotes('add', { text, ...(s.remind && { when: `${fields.date.value}T${fields.hour.value.slice(0, 5)}` }) }, { remind: false })) {
    fields.what.value = fields.date.value = '';
    fields.what.focus();
  }
}
// One added by voice, or deleted on the robot.
setInterval(() => { if (s.tab === 'notes' && s.step === null && !document.hidden) void notes(); }, 2000);

// ── The meetings ─────────────────────────────────────────────────────────────
const big = bytes => `${(bytes / 1e9).toFixed(1).replace('.', ',')} GB`;
function writing() {
  const m = s.meetings;
  if (!m) return [h('p', { class: 'msg' }, 'Buscando…')];
  if (m.state === 'unavailable') return [h('p', { class: 'msg' }, 'Esta Mac usa la transcripción de Apple. La precisa funciona solo con procesador de Apple.')];
  const title = 'Transcripción precisa';
  const why = { space: 'No hay lugar en el disco. Liberá unos 4 GB y probá de nuevo.', download: 'No se pudo descargar. Revisá tu conexión: sigue donde quedó.' }[m.failed];
  return [h('div', { class: 'rows' },
    m.state === 'ready'
      ? row(title, m.shared ? 'Lista. Usa la copia que ya tiene Lingora.' : 'Lista. Funciona sin internet.',
        !m.shared && link('scribeDrop', 'Borrar', () => getScribe('remove')))
      : m.state === 'installing' ? row('Preparando la transcripción', 'Falta poco. Puede tardar unos minutos.', btn('scribeStop', 'Cancelar', () => getScribe('stop')))
        : m.state === 'downloading' ? row('Descargando la transcripción', `${big(m.bytes)} de ${big(m.total)}`, btn('scribeStop', 'Cancelar', () => getScribe('stop')))
          : row(title, why ?? `Entiende mejor que la de Apple, que se usa mientras tanto. Se descarga una sola vez (${big(m.total)}).`,
            btn('scribeGet', 'Descargar', () => getScribe('download'), { class: 'btn main' })))];
}
async function meetings() {
  try { set({ meetings: await invoke('meetings') }); } catch { /* the rest of the tab still works */ }
}
async function getScribe(act) {
  set({ msg: '', bad: false });
  try { await invoke('get_scribe', { act }); } catch (err) { set({ msg: explain(err), bad: true }); }
  await meetings();
}
setInterval(() => { if (['downloading', 'installing'].includes(s.meetings?.state) && s.tab === 'agents') void meetings(); }, 1000);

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
// A menu that closed without a choice.
addEventListener('pointermove', e => { if (!e.buttons) letGo(); });

const codeForm = () => [
  h('p', { class: 'path' }, 'En el robot: ', h('b', {}, 'Configuración'), ' › ', h('b', {}, 'Conexión'), ' › ', h('b', {}, 'Computadora'), ' › ', h('b', {}, 'Emparejar')),
  h('form', { class: 'pair', onsubmit: pair },
    h('input', { 'data-key': 'code', 'aria-label': 'Código de Fredo', placeholder: 'abcde-fgh23', maxlength: 11, autocomplete: 'off', spellcheck: 'false', value: s.code, disabled: s.busy, oninput: typed }),
    h('button', { class: 'btn main', 'data-key': 'go', disabled: s.busy }, s.busy ? 'Buscando…' : 'Emparejar')),
  h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
  s.blocked && permission(),
];
const link = (key, text, onclick) => h('button', { class: 'link', type: 'button', 'data-key': key, onclick }, text);
const giveUp = changes => { attempt++; set({ busy: false, code: '', msg: '', bad: false, ...changes }); };

const pairing = () => [
  h('h2', {}, 'Emparejar un robot'),
  h('p', { class: 'sub' }, 'Escribí el código que muestra en su pantalla. Es una sola vez.'),
  ...codeForm(),
  link('cancel', 'Cancelar', () => giveUp({ pairing: false })),
];

// ── The first run ────────────────────────────────────────────────────────────
/** Each step: the face, what it says and its buttons. */
const STEPS = [
  () => {
    const chosen = Object.keys(AGENTS).filter(a => s.agents?.[a].installed && s.pick[a]);
    const text = (a, found) => (!s.agents ? 'Buscando…' : s.agents[a].installed ? found : 'No está instalado');
    const pick = ([a, { name, found }]) => row(name, text(a, found),
      flip(a, name, chosen.includes(a), () => set({ pick: { ...s.pick, [a]: !s.pick[a] } }), !s.agents?.[a].installed || s.busy));
    return ['neutral', [
      h('h2', {}, 'Hola, soy Fredo'),
      h('p', { class: 'sub' }, 'Te aviso cuando tus agentes terminan y te muestro los permisos que piden. ¿A cuáles escucho?'),
      h('div', { class: 'rows' }, 
        // The two best known always; the others if they are here.
        Object.entries(AGENTS).filter(([a]) => ['claude', 'codex'].includes(a) || s.agents?.[a].installed).map(pick)),
      s.msg && h('p', { class: 'msg bad', role: 'status' }, s.msg),
    ], [
      btn('next', s.busy ? 'Conectando…' : chosen.length ? 'Conectar' : 'Seguir sin agentes', () => connectAll(chosen), { class: 'btn main', disabled: s.busy || (!s.agents && !s.bad) }),
      s.bad && link('skip', 'Seguir sin conectar', () => giveUp({ step: 1 })),
    ]];
  },
  () => ['curious', [
    h('h2', {}, '¿Tenés el robot?'),
    h('p', { class: 'sub' }, 'Si lo tenés, lo busco en tu red. macOS te va a preguntar si me das permiso: tocá Permitir.'),
    s.msg && h('p', { class: 'msg bad', role: 'status' }, s.msg),
  ], [
    btn('next', 'Buscar mi robot', () => { giveUp({ step: 2 }); document.querySelector('.pair input').focus(); }, { class: 'btn main' }),
    s.view.pet.available ? link('nopet', 'No tengo, usar la mascota', usePet) : link('nopet', 'No tengo', () => giveUp({ step: 3 })),
  ]],
  () => ['curious', [
    h('h2', {}, 'Escribí el código'),
    h('p', { class: 'sub' }, 'Lo muestra el robot en su pantalla. Es una sola vez.'),
    ...codeForm(),
  ], [link('back', 'Volver', () => giveUp({ step: 1 }))]],
  () => ['happy', [
    h('h2', {}, '¡Listo!'),
    h('p', { class: 'sub' }, [current(s.view)?.connected ? 'Ya estamos conectados.' : s.view.pet.shown && 'Me vas a ver flotando en tu pantalla.',
      'Cuando un agente necesite algo, te aviso. Me encontrás en la barra de menú.'].filter(Boolean).join(' ')),
    h('div', { class: 'rows' }, row('Abrir al prender la computadora', 'Para no perderte ningún aviso',
      flip('login', 'Abrir al prender la computadora', s.startAtLogin, () => set({ startAtLogin: !s.startAtLogin })))),
    s.msg && h('p', { class: 'msg bad', role: 'status' }, s.msg),
  ], [btn('done', 'Empezar', finish, { class: 'btn main' })]],
];

async function connectAll(chosen) {
  set({ busy: true, msg: '', bad: false });
  try {
    for (const agent of chosen) if (!s.agents[agent].connected) s.agents = await invoke('connect_agent', { agent, on: true });
    giveUp({ step: 1 });
  } catch {
    set({ busy: false, msg: 'No se pudo conectar. Probá de nuevo.', bad: true });
  }
}
async function usePet() {
  try {
    await invoke('show_pet', { on: true });
    s.view.pet.shown = true;
    giveUp({ step: 3 });
  } catch (err) {
    set({ msg: explain(err), bad: true });
  }
}
async function finish() {
  try {
    if (s.startAtLogin !== s.login) await invoke('open_at_login', { on: s.startAtLogin });
    await invoke('welcomed');
    giveUp({ step: null, tab: 'robot', login: s.startAtLogin });
  } catch {
    set({ msg: 'No se pudo guardar. Probá de nuevo.', bad: true });
  }
}
/** Only for someone new: not if a robot is paired already. */
async function welcome() {
  const { version, login, welcomed, welcome: again } = await invoke('settings');
  Object.assign(s, { version, login });
  while (s.view.hub.kind === 'starting') await new Promise(r => setTimeout(r, 100));
  if (!again && (welcomed || s.view.robots.length || s.view.hub.kind !== 'on')) return;
  set({ step: 0 });
  void agents();
}

function draw() {
  const main = document.getElementById('view');
  const nav = document.getElementById('nav');
  const top = main.scrollTop;
  const count = s.view.items.length;
  document.body.className = s.step === null ? '' : 'first';
  redraw(() => {
    if (s.step !== null) {
      const [face, body, foot] = STEPS[s.step]();
      nav.replaceChildren(h('img', { class: 'face', src: `${face}.webp`, alt: '' }));
      main.replaceChildren(...body.flat().filter(Boolean), h('div', { class: 'foot' }, foot, h('span', {}, `${s.step + 1} de ${STEPS.length}`)));
      return;
    }
    nav.replaceChildren(...Object.keys(NAMES).filter(tab => tab !== 'pet' || s.view.pet.available).map(tab =>
      h('button', { type: 'button', 'data-key': `tab ${tab}`, 'aria-current': s.tab === tab && 'page', onclick: () => open(tab) },
        icon(tab), NAMES[tab], tab === 'inbox' && count > 0 && h('b', {}, String(count)))));
    main.replaceChildren(...TABS[s.tab]().flat().filter(Boolean));
  });
  // "Ver más" only where something was cut.
  for (const text of main.querySelectorAll('.cut')) if (text.scrollHeight > text.clientHeight + 1) text.closest('.item').querySelector('.more').hidden = false;
  main.scrollTop = top;
}
function set(changes) {
  const opens = changes.pairing && !s.pairing;
  Object.assign(s, changes);
  draw();
  if (opens) document.querySelector('.pair input').focus();
}
function open(tab) {
  attempt++;
  set({ tab, pairing: false, adding: null, busy: false, code: '', msg: '', bad: false, sent: false, dropped: null });
  document.getElementById('view').scrollTop = 0;
  if (tab === 'general') void prefs();
  if (tab === 'robot') void away();
  if (tab === 'notes') void notes();
  if (tab === 'agents') void Promise.all([agents(), who(), voice(), meetings()]);
}

const explain = err => FAILED[err] ?? 'No se pudo. Probá de nuevo.';

/** What the window depends on, to draw only when it changed (ages: each minute). */
let drawn = '';
async function look() {
  const view = await invoke('look');
  mailbox.saw(view.items);
  const connected = view.robots.some(r => r.connected);
  if (connected) s.blocked = false;
  else s.sent = false;
  const print = JSON.stringify([view, s.tab === 'inbox' && Math.floor(Date.now() / 60_000)]);
  if (s.dragging) return;
  s.view = view;
  if (!s.away && view.hub.kind === 'on') void away();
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
const answer = (id, approved, choice) => mailbox.settled() && act('answer', { id, approved, choice });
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
  const calls = await invoke('calls').catch(() => null);
  // Not over what the person is writing.
  const writing = document.activeElement?.dataset.key;
  if (calls) set({ calls, ...(writing !== 'callTo' && { callTo: calls.to }), ...(writing !== 'wait' && { wait: String(calls.minutes) }) });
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
    set({ busy: false, pairing: false, code: '', msg: '', ...(s.step !== null && { step: 3 }) });
    await look();
  } catch (err) {
    if (mine !== attempt) return;
    set({ busy: false, blocked: err === 'local_network', msg: explain(err), bad: true });
  }
}

/** From the menu (src-tauri/src/main.rs). */
window.go = tab => { if (s.step === null && tab in TABS) open(tab); };

draw();
void welcome();
(async function watch() {
  try {
    await look();
  } finally {
    setTimeout(watch, EVERY_MS);
  }
})();
