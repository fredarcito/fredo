// The window: Robot, Mascota, Agentes, Buzón, Rutinas, Reuniones, Notas, Memoria and General, and the
// first run, from design/fredo-app.html and design/reuniones-propuestas.html.

import { EVERY_MS, btn, current, guard, h, invoke, item, now, redraw } from './shared.js';

const ICON = {
  robot: '<rect x="4" y="5" width="16" height="14" rx="6"/><path d="M9.5 11v2M14.5 11v2"/>',
  pet: '<rect x="6" y="3.5" width="12" height="11.5" rx="5"/><path d="M10 8.5V10M14 8.5V10M8.5 19.5h7"/>',
  agents: '<path d="M5 8l4 4-4 4M12 16h7"/>',
  inbox: '<path d="M4 13l2.5-7h11L20 13v5H4zM4 13h4.5l1.5 2.5h4l1.5-2.5H20"/>',
  routines: '<path d="M5 11a7 7 0 0 1 12.2-3.7L19 9M19 5v4h-4M19 13a7 7 0 0 1-12.2 3.7L5 15M5 19v-4h4"/>',
  recorded: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
  notes: '<path d="M12 20h8M16.5 4a2.1 2.1 0 0 1 3 3L8 18.5l-4 1 1-4Z"/>',
  memory: '<path d="M12 20s-7-4.4-7-9.6A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.4C19 15.6 12 20 12 20Z"/>',
  general: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
};
const NAMES = { robot: 'Robot', pet: 'Mascota', agents: 'Agentes', inbox: 'Buzón', routines: 'Rutinas', recorded: 'Reuniones', notes: 'Notas', memory: 'Memoria', general: 'General' };
/** The pet's own sizes (firmware/native/pet.mm): 80 there is 60 points. */
const SIZES = [[80, 'Mini'], [100, 'Pequeño'], [120, 'Medio'], [140, 'Normal'], [160, 'Grande'], [180, 'Extra']];
const FAILED = {
  invalid: 'El código tiene 10 letras y números.',
  timeout: 'No lo encontré. Revisa el código y que los dos estén en la misma red Wi-Fi.',
  local_network: '',
  no_hub: 'El hub no responde. Cierra Fredo y vuelve a abrirlo.',
  busy: 'Fredo está con algo que le pediste. Prueba de nuevo cuando termine.',
};

const mailbox = guard();
const s = {
  tab: 'robot', view: { hub: { kind: 'starting' }, robots: [], blocked: false, items: [], pet: { available: false, shown: false, settings: null } },
  wifi: false, wifiBusy: false, pairing: false, code: '', busy: false, blocked: false, msg: '', bad: false, sent: false,
  /** Calling the person who does not answer; null until the hub tells. */
  calls: null, callTo: '', wait: '10', called: false,
  /** How the robot's own program is, and the version of this app that may be installed. */
  update: null, newer: null, installing: false,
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
  /** What Fredo does by himself; null until the hub tells. `opened`: the one whose diary is in sight. */
  routines: null, opened: null,
  /** What Fredo remembers of the person; null until the hub tells. `fixing`: the one they are correcting. */
  memory: null, fixing: null,
  /** The meetings that a robot recorded, the one in sight, its part, and whether they are about to delete it. */
  recorded: null, asks: false, meeting: null, side: 'sum', sure: false,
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
  h('p', {}, 'Sin ese permiso no puedo encontrar al robot. Activa Fredo en Red local.'),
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
        robot.connected && updateRow(),
        s.away?.available && row('Usar fuera de casa', 'Con otra red Wi-Fi o la de tu celular. La Mac tiene que quedar prendida, enchufada y abierta.',
          flip('away', 'Usar fuera de casa', s.away.on, () => saveAway(!s.away.on))),
        robot.connected && row('Agregar red Wi-Fi', 'La de tu celular, por ejemplo. Fredo la guarda y se conecta solo cuando la tenga cerca.',
          btn('wifi', s.wifi ? 'Cancelar' : 'Agregar', () => { fields.netKey.value = ''; set({ wifi: !s.wifi, msg: '', bad: false }); if (s.wifi) fields.net.focus(); })),
        robot.connected && s.wifi && wifiForm(),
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
    h('p', { class: 'sub' }, s.part === 'talk' ? 'Cuando le hablas a Fredo, te contesta el que elijas aquí.' : s.part === 'voice' ? 'Fredo puede contestarte solo con texto o también hablando.' : s.part === 'meetings' ? 'Lo que grabas con el robot se pasa a texto en esta Mac. El sonido no sale de aquí.' : 'Los que actives le mandan a Fredo sus avisos y sus permisos.'),
    s.msg && h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
    ...(s.part === 'talk' ? talking() : s.part === 'voice' ? speaking() : s.part === 'meetings' ? writing() : noticing()),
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
      h('p', { class: 'sub' }, 'Lo mismo que espera en el robot. Si lo lees aquí, también sale de allí.'),
      s.msg && h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
      list('Esperan tu respuesta', 'ask'),
      list('Avisos', 'show'),
      !items.length && h('p', { class: 'empty' }, 'No hay nada esperando.'),
    ];
  },
  recorded: () => meeting(),
  routines: () => repeating(),
  notes: () => noting(),
  memory: () => remembering(),
  general: () => [
    h('h2', {}, 'General'),
    h('div', { class: 'rows' },
      row('Abrir al prender la computadora', 'Fredo queda en la barra de menú, sin abrir esta ventana.',
        flip('login', 'Abrir al prender la computadora', s.login, login)),
      ...callRows(),
      s.newer ? row(`Versión ${s.version}`, `Ya está la ${s.newer}. Fredo se cierra y vuelve a abrirse solo.`,
        btn('updateApp', s.installing ? 'Descargando…' : 'Actualizar', updateApp, { class: 'btn main', disabled: s.installing })) : row(`Versión ${s.version}`)),
    s.msg && h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
  ],
};

/** The robot's own program: the one that goes with this app, or another. */
function updateRow() {
  const { state, has, next, progress, trouble } = s.update ?? {};
  if (state === 'new') return row('Hay una versión nueva para el robot', trouble ?? `Tiene la ${has}${next === has ? '' : ` y la nueva es la ${next}`}. Tarda un par de minutos y vuelve solo.`,
    btn('update', 'Actualizar', () => act('update_robot'), { class: 'btn main' }));
  if (state === 'going') return row('Actualizando el robot', `Va por ${Math.floor(progress * 100)} %. No lo apagues.`);
  if (state === 'cable') return row('Versión del robot', 'Es anterior a las actualizaciones por Wi-Fi. Esta vez necesita el cable.');
  if (state === 'ready') return row('Versión del robot', `Tiene la ${has}. Está al día.`);
  return '';
}
async function updateApp() {
  set({ installing: true, msg: '', bad: false });
  try { await invoke('update_app'); } catch (err) { set({ installing: false, msg: explain(err), bad: true }); }
}
/** Without a network, or before the first one is published, there is nothing to say. */
async function lookForNewer() {
  const newer = await invoke('app_update').catch(() => null);
  if (newer !== s.newer) set({ newer });
}

async function away() {
  try { set({ away: await invoke('away') }); } catch { /* the rest of the tab still works */ }
}
const wifiForm = () => h('form', { class: 'new', onsubmit: addWifi }, fields.net, fields.netKey,
  h('p', { class: 'sub' }, 'El nombre tiene que ser igual, con sus mayúsculas. En un iPhone está en Configuración › General › Información; la contraseña, en Compartir Internet, donde también conviene encender Maximizar compatibilidad.'),
  h('button', { class: 'btn main', type: 'submit', 'data-key': 'addWifi', disabled: s.wifiBusy }, s.wifiBusy ? 'Guardando…' : 'Guardar'));

async function addWifi(e) {
  e.preventDefault();
  const name = fields.net.value.trim(), password = fields.netKey.value, size = text => new TextEncoder().encode(text).length;
  if (!name) return fields.net.focus();
  if (size(name) > 32) return set({ msg: 'Ese nombre es demasiado largo para una red Wi-Fi.', bad: true });
  if (password && (size(password) < 8 || size(password) > 63)) return set({ msg: 'La contraseña de una red Wi-Fi tiene entre 8 y 63 caracteres.', bad: true });
  set({ wifiBusy: true, msg: '', bad: false });
  try {
    await invoke('add_network', { name, password });
    fields.net.value = fields.netKey.value = '';
    set({ wifi: false, wifiBusy: false, msg: `Listo. Fredo guardó "${name}".` });
  } catch (err) {
    set({ wifiBusy: false, bad: true, msg: err === 'http_409' ? 'Fredo no está conectado. Prueba cuando vuelva.' : err === 'http_504' ? 'Fredo no contestó. Puede que primero necesite actualizarse.' : explain(err) });
  }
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
    row('Llamarme si no respondo', available ? 'Suena tu Linphone si un agente te espera y no vienes. La Mac tiene que estar despierta.' : 'Todavía no funciona en esta computadora.',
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
    set({ msg: 'Escribe los minutos con un número entero, de 1 a 240.', bad: true });
    return false;
  }
  try {
    await invoke('set_calls', { on, to: s.callTo.trim(), minutes });
    set({ calls: { ...s.calls, on, minutes }, msg: '', bad: false });
    return true;
  } catch (err) {
    set({ msg: err === 'http_400' ? 'Escribe tu usuario de Linphone, sin espacios.' : explain(err), bad: true });
    return false;
  }
}
async function callNow() {
  if (!s.callTo.trim()) return set({ msg: 'Escribe tu usuario de Linphone.', bad: true });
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
  codex: { name: 'Codex', found: 'Después te va a pedir autorizarlo', left: 'Falta autorizarlo: escribe /hooks en Codex.' },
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
function noticing() {
  const { mac } = s, title = 'Usar la Mac sin preguntar', drives = 'Manejar mis apps cuando se lo pido';
  return [
    h('div', { class: 'rows' }, Object.keys(AGENTS).map(agentRow)),
    ...(mac ? [
      h('h2', {}, 'Cuando le hablas a Fredo'),
      h('div', { class: 'rows' }, row(title, 'Codex maneja tus apps y el navegador, ejecuta comandos y cambia archivos. Enviar algo con un servicio, como Gmail, sí te lo pregunta.', flip('mac', title, mac.on, () => saveMac(!mac.on))),
        s.hands?.here && row(drives, 'Fredo mueve el mouse y escribe. Antes de enviar, borrar o pagar algo, siempre te pregunta.', flip('hands', drives, s.hands.on, () => saveHands({ on: !s.hands.on })))),
    ] : []),
  ];
}
async function macLeave() {
  try { set({ mac: await invoke('mac_leave') }); } catch { /* the rest of the tab still works */ }
}
async function saveMac(on) {
  const before = s.mac;
  set({ mac: { on }, msg: '', bad: false });
  try { await invoke('set_mac_leave', { on }); } catch (err) { set({ mac: before, msg: explain(err), bad: true }); }
}
/** Which model drives this Mac, of the ones they have on it. */
function driving() {
  const now = s.hands, title = 'Quién maneja la Mac';
  if (!now?.here) return [];
  const { hands, selected, looking } = now;
  return [
    h('h2', {}, title),
    h('p', { class: 'sub' }, 'Cuando le pides a Fredo algo en tus apps, este modelo ve la pantalla y mueve el mouse.'),
    h('div', { class: 'rows' }, row('Modelo', hands.length ? 'De lo que tienes instalado en esta Mac.' : looking ? 'Buscando los modelos…' : 'Necesitas Claude Code, Codex u OpenCode con tu sesión iniciada.',
      hands.length > 0 && h('select', { class: 'text', 'data-key': 'hand', 'aria-label': title, onpointerdown: () => { s.dragging = true; }, onchange: e => saveHands({ selected: e.target.value }) },
        [...new Set(hands.map(one => one.who))].map(who => h('optgroup', { label: who },
          hands.filter(one => one.who === who).map(one => h('option', { value: one.id, selected: one.id === selected }, one.name))))))),
  ];
}
async function hands() {
  try {
    const now = await invoke('hands');
    while (s.dragging) await new Promise(r => setTimeout(r, 100)); // a menu is open
    set({ hands: now });
    if (now.looking && s.tab === 'agents') setTimeout(hands, 1500);
  } catch { /* the rest of the tab still works */ }
}
async function saveHands(change) {
  const before = s.hands;
  set({ hands: { ...before, ...change }, msg: '', bad: false });
  try { await invoke('set_hands', { change }); } catch (err) { set({ hands: before, msg: explain(err), bad: true }); }
}
async function agents() {
  try {
    set({ agents: await invoke('agents') });
  } catch {
    set({ msg: 'No pude revisar tus agentes. Prueba de nuevo.', bad: true });
  }
}
async function connect(agent) {
  const on = !s.agents[agent].connected;
  set({ changing: agent, msg: '', bad: false });
  try {
    set({ agents: await invoke('connect_agent', { agent, on }), changing: '' });
  } catch {
    set({ changing: '', msg: on ? 'No se pudo conectar. Prueba de nuevo.' : 'No se pudo desconectar. Prueba de nuevo.', bad: true });
    await agents();
  }
}

// ── Who answers ──────────────────────────────────────────────────────────────
const PARTS = { notices: 'Avisos y permisos', talk: 'Quién contesta', voice: 'Voz', meetings: 'Transcripción' };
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
    ...driving(),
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
  if (s.tab === 'agents' || s.tab === 'recorded') draw();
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
  if (!chosen) return set({ msg: 'Primero instala Claude Code, Codex o Hermes e inicia sesión.', bad: true });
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
    if (!name) return set({ msg: 'Escribe un nombre.', bad: true });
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
const called = id => id[0].toUpperCase() + id.slice(1);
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
        ? row('Leer las respuestas en voz alta', 'Cuando le preguntas hablando. Para callarlo, toca la pantalla.', flip('aloud', 'Leer las respuestas en voz alta', v.on, () => saveVoice({ on: !v.on })))
        : v.state === 'downloading'
          ? row('Descargando las voces', `${big(v.bytes)} de ${big(v.total)}`, btn('voicesStop', 'Cancelar', () => getVoices(false)))
        : v.state === 'installing'
          ? row('Preparando las voces', 'Falta poco. Puede tardar unos minutos.', btn('voicesStop', 'Cancelar', () => getVoices(false)))
          : row('Voces de Fredo', { space: 'No hay lugar en el disco. Libera unos 3 GB y prueba de nuevo.', download: 'No se pudo descargar. Revisa tu conexión: sigue donde quedó.' }[v.failed] ?? `Se descargan una sola vez (${big(v.total)}) y funcionan sin internet.`,
            btn('voicesGet', 'Descargar', () => getVoices(true), { class: 'btn main' }))),
    h('h2', {}, 'Elige su voz'),
    h('p', { class: 'sub' }, 'También es la voz de las llamadas.'),
    h('div', { class: 'rows voices', role: 'radiogroup', 'aria-label': 'Elige su voz' }, v.voices.map(id => h('div', { class: 'row' },
      h('input', { type: 'radio', name: 'voice', id: `voice-${id}`, 'data-key': `voice ${id}`, checked: id === v.voice, onchange: () => choose(id) }),
      h('div', {}, h('h3', {}, h('label', { for: `voice-${id}` }, called(id)))),
      link(`hear ${id}`, 'Escuchar', () => hear(id))))),
    v.state === 'ready' && h('h2', {}, 'Cómo suena en el robot'),
    v.state === 'ready' && h('p', { class: 'sub' }, 'Toca Probar y Fredo lo dice con su propio parlante. La primera vez tarda unos segundos.'),
    v.state === 'ready' && h('div', { class: 'rows voices', role: 'radiogroup', 'aria-label': 'Cómo suena en el robot' }, Object.entries(TONES).map(([id, [name, about]]) => h('div', { class: 'row' },
      h('input', { type: 'radio', name: 'tone', id: `tone-${id}`, 'data-key': `tone ${id}`, checked: id === v.tone, onchange: () => saveVoice({ tone: id }) }),
      h('div', {}, h('h3', {}, h('label', { for: `tone-${id}` }, name)), h('p', {}, about)),
      link(`try ${id}`, 'Probar', () => tryVoice(id))))),
  ].filter(Boolean);
}
const TONES = {
  today: ['Original', 'Sin eco.'],
  light: ['Con un poco de eco', 'La misma voz, en un cuarto chico.'],
  echo: ['Con más eco', 'La misma voz, en un cuarto más amplio.'],
};
async function tryVoice(tone) {
  set({ msg: '', bad: false });
  try { await invoke('try_voice', { tone }); } catch (err) { set({ msg: { http_409: 'Fredo está ocupado o no está conectado. Prueba en un momento.' }[err] ?? explain(err), bad: true }); }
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
setInterval(() => { if (['downloading', 'installing'].includes(s.voice?.state) && s.tab === 'agents') void voice(); }, 1000);

// ── Notes and reminders ──────────────────────────────────────────────────────
/** Kept between drawings, with what the person is writing in them. */
const field = (key, props) => h('input', { class: 'text', 'data-key': key, ...props });
const fields = {
  what: field('what', { maxlength: 500, placeholder: 'Escribe una nota', 'aria-label': 'Nota nueva' }),
  date: field('date', { type: 'date', 'aria-label': 'Día' }),
  hour: field('hour', { type: 'time', 'aria-label': 'Hora', value: '09:00' }),
  fact: field('fact', { maxlength: 200, placeholder: 'Cuéntale algo de ti', 'aria-label': 'Algo para recordar' }),
  net: field('net', { maxlength: 32, placeholder: 'Nombre de la red', 'aria-label': 'Nombre de la red' }),
  netKey: field('netKey', { type: 'password', maxlength: 63, placeholder: 'Contraseña', 'aria-label': 'Contraseña de la red' }),
  fix: field('fix', { maxlength: 200, 'aria-label': 'Corregir', onkeydown: e => { if (e.key === 'Escape') set({ fixing: null }); } }),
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
    h('p', { class: 'sub' }, 'Las mismas que ves en Fredo. También puedes pedírselas hablando.'),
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
    set({ msg: act !== 'add' ? explain(err) : { http_409: 'Esa hora ya pasó.', http_413: 'Hay demasiadas notas. Borra alguna.' }[err] ?? explain(err), bad: true });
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

// ── What Fredo does by himself ───────────────────────────────────────────────
function repeating() {
  const when = one => one.busy ? 'Ahora mismo' : one.kind === 'repeat' ? `${one.when}, ${one.hour}` : `${dayName(new Date(one.next))}, ${hourOf(new Date(one.next))}`;
  const act = (one, act, text, then) => link(`${act} ${one.id}`, text, () => changeRoutines(act, { id: one.id }, then));
  const rows = (title, some) => some.length > 0 && h('section', {}, h('h4', {}, title), h('div', { class: 'rows' }, some.map(one => {
    const open = s.opened === one.id, last = one.log[0];
    return h('div', { class: 'row memo turn' },
      h('time', { class: one.needs && !one.ended && !one.paused && 'late' }, one.ended ? dayName(new Date(one.ended)) : one.paused === 'quiet' ? 'Sin novedades' : one.paused ? 'En pausa' : when(one)),
      h('div', { class: 'said' }, h('h3', {}, one.name), !open && h('p', {}, one.needs && !one.ended ? `Te necesita: ${last?.text ?? ''}` : last && !one.remind ? last.text : one.text),
        open && [h('p', {}, `Lo que pediste: ${one.text}`), ...(one.remind ? [] : one.log.length ? one.log.map(line => h('p', {}, h('b', {}, `${dayName(new Date(line.at))}, ${hourOf(new Date(line.at))}`), ` ${line.theirs ? `Dijiste: ${line.text}` : line.text}`)) : [h('p', {}, 'Todavía no hizo nada.')]),
          h('div', { class: 'actions' }, !one.ended && !one.paused && !one.remind && !one.busy && act(one, 'now', one.kind === 'repeat' ? 'Hacerlo ahora' : 'Revisar ahora'),
            one.ended ? act(one, 'resume', 'Seguir con esto') : one.paused ? act(one, 'resume', 'Reanudar') : act(one, 'pause', 'Pausar'), act(one, 'forget', 'Borrar', { dropped: one, opened: null }))]),
      link(`open ${one.id}`, open ? 'Cerrar' : 'Ver', () => set({ opened: open ? null : one.id })));
  })));
  const all = s.routines ?? [], on = all.filter(one => !one.ended && !one.paused);
  return [
    h('h2', {}, 'Rutinas y seguimientos'),
    h('p', { class: 'sub' }, 'Lo que Fredo hace solo por ti. Se lo pides hablando: «todos los días a las 8 dime mis reuniones» o «hazle seguimiento a mi reembolso». Funciona con la Mac despierta y gasta algo de la cuota de tu agente.'),
    h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg || (!!s.dropped && ['Borrado. ', link('undo', 'Deshacer', () => changeRoutines('restore', { id: s.dropped.id }))])),
    ...(!s.routines ? [] : all.length ? [rows('Seguimientos', on.filter(one => one.kind === 'follow')), rows('Rutinas', on.filter(one => one.kind === 'repeat')),
      rows('En pausa', all.filter(one => one.paused && !one.ended)), rows('Terminados', all.filter(one => one.ended))]
      : [h('p', { class: 'msg' }, 'Todavía no hay ninguna.')]),
  ];
}
async function routines() {
  const { routines } = await invoke('routines').catch(() => ({ routines: s.routines }));
  if (JSON.stringify(routines) !== JSON.stringify(s.routines)) set({ routines });
}
async function changeRoutines(act, body, then = {}) {
  try {
    await invoke('change_routines', { act, body });
    set({ msg: '', bad: false, dropped: null, ...then });
  } catch (err) {
    set({ msg: err === 'http_409' ? 'Eso ya cambió. Míralo de nuevo.' : explain(err), bad: true });
  } finally {
    await routines();
  }
}
// He works while the window is open.
setInterval(() => { if (s.tab === 'routines' && s.step === null && !document.hidden) void routines(); }, 2000);

// ── What Fredo remembers ─────────────────────────────────────────────────────
function remembering() {
  const { on, facts, diary, copied } = s.memory ?? { facts: [], diary: [] };
  const at = copied && new Date(copied);
  const days = [...new Set(diary.map(line => line.day))];
  const drop = one => link(`drop ${one.id}`, 'Borrar', () => changeMemory('forget', { id: one.id }, { dropped: one, fixing: null }));
  return [
    h('h2', {}, 'Memoria'),
    h('p', { class: 'sub' }, 'Lo que Fredo sabe de ti por lo que le dices. Se guarda en esta Mac y acompaña tus preguntas, sin importar quién te conteste.'),
    s.memory && h('div', { class: 'rows' }, row('Aprender solo', 'Después de cada charla se queda con lo importante. Nunca guarda claves ni tarjetas.',
      flip('learn', 'Aprender solo', on, () => changeMemory('learn', { on: !on }))),
      row('Copia en el robot', at ? `Al día. ${dayName(at)}, ${hourOf(at)}.` : 'Se guarda sola cuando el robot se conecta. Si cambias de computadora, vuelve al emparejarlo.')),
    h('form', { class: 'new', onsubmit: addFact }, fields.fact, h('button', { class: 'btn main', type: 'submit', 'data-key': 'addFact' }, 'Agregar')),
    h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg || (!!s.dropped && ['Borrado. ', link('undo', 'Deshacer', () => changeMemory('restore', { id: s.dropped.id }))])),
    facts.length > 0 && h('section', {}, h('h4', {}, 'Lo que sabe de ti'), h('div', { class: 'rows' }, facts.map(one => s.fixing === one.id
      ? h('form', { class: 'row memo', onsubmit: fixFact }, h('div', {}, fields.fix), h('button', { class: 'btn main', type: 'submit', 'data-key': 'saveFix' }, 'Guardar'))
      : h('div', { class: 'row memo' }, h('div', { class: 'said' }, one.text),
        link(`fix ${one.id}`, 'Corregir', () => { fields.fix.value = one.text; set({ fixing: one.id, msg: '', bad: false }); fields.fix.focus(); }), drop(one))))),
    days.map(day => h('section', {}, h('h4', {}, dayName(new Date(`${day}T12:00`))), h('div', { class: 'rows' },
      diary.filter(line => line.day === day).map(line => h('div', { class: 'row memo' }, h('div', { class: 'said' }, line.text), drop(line)))))),
    s.memory && (facts.length || diary.length ? h('div', { class: 'actions' }, s.sure
      ? [btn('wipe', 'Borrar todo', () => changeMemory('clear', {}, { sure: false, fixing: null })), link('keep', 'Cancelar', () => set({ sure: false }))]
      : link('sure', 'Borrar toda la memoria', () => set({ sure: true, dropped: null, msg: '', bad: false })))
      : h('p', { class: 'msg' }, 'Todavía no sabe nada. Háblale como siempre.')),
  ];
}
async function memory() {
  const memory = await invoke('memory').catch(() => s.memory);
  if (JSON.stringify(memory) !== JSON.stringify(s.memory)) set({ memory });
}
async function changeMemory(act, body, then = {}) {
  try {
    await invoke('change_memory', { act, body });
    set({ msg: '', bad: false, dropped: null, ...then });
    return true;
  } catch (err) {
    set({ msg: { http_422: 'Parece una clave o un número de tarjeta: eso no lo guardo.', http_409: 'Eso ya no está.' }[err] ?? explain(err), bad: true });
  } finally {
    await memory();
  }
}
async function addFact(e) {
  e.preventDefault();
  const text = fields.fact.value.trim();
  if (text && !await changeMemory('add', { text })) return;
  if (text) fields.fact.value = '';
  fields.fact.focus();
}
async function fixFact(e) {
  e.preventDefault();
  const text = fields.fix.value.trim();
  if (text) await changeMemory('change', { id: s.fixing, text }, { fixing: null });
}
// He learns while the window is open.
setInterval(() => { if (s.tab === 'memory' && s.step === null && !document.hidden) void memory(); }, 2000);

// ── The meetings that a robot recorded ───────────────────────────────────────
const search = field('search', { placeholder: 'Buscar', 'aria-label': 'Buscar en las reuniones', oninput: () => { clearTimeout(search.soon); search.soon = setTimeout(recorded, 150); } });
/** As the hub looks for them: without accents or capitals, each letter in its place. */
const plain = text => Array.from({ length: text.length }, (_, i) => text[i].normalize('NFD')[0].toLowerCase()[0]).join('');
const words = () => search.value.trim();
/** A text with what they look for marked. */
function marked(text) {
  const wanted = plain(words()), flat = plain(text), out = [];
  let from = 0;
  for (let at; wanted && (at = flat.indexOf(wanted, from)) >= 0; from = at + wanted.length) out.push(text.slice(from, at), h('mark', {}, text.slice(at, at + wanted.length)));
  return [...out, text.slice(from)];
}
const lasts = seconds => seconds < 60 ? `${Math.round(seconds)} s` : seconds < 3570 ? `${Math.round(seconds / 60)} min` : `${Math.floor(Math.round(seconds / 60) / 60)} h${Math.round(seconds / 60) % 60 ? ` ${Math.round(seconds / 60) % 60} min` : ''}`;
const titled = m => m.title ?? `Reunión de ${lasts(m.seconds)}`;
const DOING = { writing: 'Pasando a texto…', summing: 'Resumiendo…' };

/** Its sound stays the same while the window is drawn again. */
const player = new Audio();
const place = h('input', { type: 'range', min: 0, step: 1, value: 0, 'data-key': 'place', 'aria-label': 'Posición', oninput: () => { player.currentTime = Number(place.value); clocks(); } });
const clockText = h('span', {});
const PLAY = '<path d="M7 4l13 8-13 8z"/>', PAUSE = '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>';
const playButton = h('button', { type: 'button', 'data-key': 'play', onclick: listen });
const stamp = t => { const s = Math.floor(t), two = n => String(n).padStart(2, '0'), min = Math.floor(s / 60); return min < 60 ? `${min}:${two(s % 60)}` : `${Math.floor(min / 60)}:${two(min % 60)}:${two(s % 60)}`; };
function clocks() {
  const all = Math.floor(s.meeting?.seconds ?? 0);
  place.max = all;
  place.value = player.currentTime;
  clockText.textContent = `${stamp(player.currentTime)} / ${stamp(all)}`;
  playButton.setAttribute('aria-label', player.paused ? 'Escuchar' : 'Pausar');
  playButton.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${player.paused ? PLAY : PAUSE}</svg>`;
}
for (const type of ['timeupdate', 'play', 'pause', 'ended']) player.addEventListener(type, clocks);
function silence() {
  player.pause();
  if (player.src) URL.revokeObjectURL(player.src);
  player.removeAttribute('src');
  player.load();
  player.of = undefined;
  clocks();
}
async function listen() {
  const { id } = s.meeting;
  if (player.of === id) return void (player.paused ? player.play() : player.pause());
  const from = Number(place.value);
  try {
    const sound = await invoke('meeting_sound', { id });
    if (s.meeting?.id !== id || s.tab !== 'recorded') return;
    player.src = URL.createObjectURL(new Blob([sound], { type: 'audio/ogg' }));
    player.of = id;
    player.currentTime = from;
    await player.play();
  } catch (err) {
    if (s.meeting?.id !== id) return;
    silence();
    set({ msg: err?.name === 'NotSupportedError' ? 'Esta versión de macOS no puede reproducirlo aquí.' : explain(err), bad: true });
  }
}

function copy(text) {
  const area = h('textarea', { value: text });
  document.body.append(area);
  area.select();
  document.execCommand('copy');
  area.remove();
  set({ msg: 'Copiado.', bad: false });
}

function meeting() {
  if (!s.recorded) return [h('div', { class: 'read' }, h('h2', {}, 'Reuniones'), h('p', { class: 'msg' }, 'Buscando…'))];
  if (!s.recorded.length && !words()) return [h('div', { class: 'none' }, h('h2', {}, 'Todavía no hay reuniones'), h('p', {}, 'En Fredo, abre Grabar y toca el botón. Al terminar, la reunión llega aquí sola.'))];
  let day;
  const list = s.recorded.flatMap(m => {
    const at = new Date(m.at), name = dayName(at), first = name !== day && h('h4', {}, day = name);
    return [first, h('button', { class: 'one', type: 'button', 'data-key': `meeting ${m.id}`, 'aria-current': String(s.meeting?.id === m.id), onclick: () => show(m.id) },
      h('b', {}, marked(titled(m))),
      h('span', {}, `${hourOf(at)} · `, DOING[m.state] ?? (m.match ? marked(m.match) : `${lasts(m.seconds)}${m.summed ? '' : ' · sin resumen'}`)))];
  });
  return [
    h('div', { class: 'pick' }, h('h2', {}, 'Reuniones'), search, list, !s.recorded.length && h('p', { class: 'msg' }, `Ninguna dice «${words()}».`)),
    h('div', { class: 'read' }, s.meeting ? reading(s.meeting) : h('p', { class: 'msg' }, s.msg)),
  ];
}
function reading(m) {
  const at = new Date(m.at), text = m.text ? m.text.split(/\n+/) : [];
  const said = [h('div', { class: 'long said' }, text.map(p => h('p', {}, marked(p)))), link('copyText', 'Copiar transcripción', () => copy(m.text))];
  const top = [
    h('header', {}, h('div', {}, h('h2', {}, titled(m)), h('p', { class: 'sub' }, `${dayName(at)}, ${hourOf(at)} · ${lasts(m.seconds)}`)),
      ...(s.sure ? [btn('keepIt', 'Cancelar', () => set({ sure: false })), btn('gone', 'Borrar', drop, { class: 'btn bad' })] : [link('sure', 'Borrar', () => set({ sure: true, msg: '', bad: false }))])),
    s.sure && h('p', { class: 'msg bad' }, 'Se borran el audio, la transcripción y el resumen. No se puede deshacer.'),
    h('div', { class: 'play' }, playButton, place, clockText),
    s.msg && h('p', { class: s.bad ? 'msg bad' : 'msg', role: 'status' }, s.msg),
  ];
  if (m.state === 'writing') return [...top, h('p', { class: 'msg' }, 'Pasando a texto en esta Mac. Ya la puedes escuchar.')];
  if (!m.text) return [...top, h('p', { class: 'msg' }, 'No escuché palabras en esta grabación.')];
  if (!m.made) return [...top, asking(m), h('h4', {}, 'Transcripción'), ...said];
  const tab = (side, name) => h('button', { type: 'button', role: 'tab', 'data-key': `side ${side}`, 'aria-selected': String(s.side === side), onclick: () => { set({ side, msg: '', bad: false }); } }, name);
  top.push(h('div', { class: 'tabs', role: 'tablist' }, tab('sum', 'Resumen'), tab('text', 'Transcripción')));
  if (s.side === 'text') return [...top, ...said];
  const { summary, decisions, tasks } = m.made;
  return [...top, h('p', { class: 'said' }, marked(summary)),
    ...(decisions.length ? [h('h4', {}, 'Decisiones'), h('ul', { class: 'said' }, decisions.map(d => h('li', {}, marked(d))))] : []),
    ...(tasks.length ? [h('h4', {}, 'Pendientes'), h('div', { class: 'rows' }, tasks.map((t, n) => {
      const due = t.when && new Date(t.when), ahead = due > Date.now();
      return h('div', { class: 'row' }, h('div', { class: 'said' }, marked(t.text), due && h('p', {}, `${dayName(due)}, ${hourOf(due)}`)),
        (t.kept || ahead) && btn(`task ${n}`, t.kept ? 'Guardado' : 'Recordar', () => change('remind', { id: m.id, task: n }), { disabled: !!t.kept }));
    }))] : []),
    link('copySum', 'Copiar resumen', () => copy([summary, decisions.length && `Decisiones:\n${decisions.map(d => `- ${d}`).join('\n')}`, tasks.length && `Pendientes:\n${tasks.map(t => `- ${t.text}`).join('\n')}`].filter(Boolean).join('\n\n')))];
}
/** Its text leaves the computer only from here, and they read before to whom it goes. */
function asking(m) {
  const one = s.who?.assistants.find(a => a.id === s.who.selected), model = one && (one.model ?? s.models[keyOf(one)]?.current);
  const to = one ? `${one.name}${model && nameOf(one, model) !== one.name ? ` (${nameOf(one, model)})` : ''}` : 'quien te contesta';
  return h('div', { class: 'item' }, h('h3', {}, m.failed ? 'No pude resumirla' : 'Todavía no tiene resumen'),
    h('p', {}, m.failed ?? (s.asks ? `Para hacerlo, el texto va a ${to}. El audio no sale de tu Mac.` : 'Primero elige quién te contesta, en Agentes.')),
    s.asks && h('footer', {}, btn('summarize', m.state === 'summing' ? 'Resumiendo…' : 'Resumir', () => change('summarize', { id: m.id }), { class: 'btn main', disabled: m.state === 'summing' })));
}
let looks = 0;
/** The list, and the one in sight if something of it changed. */
async function recorded() {
  const mine = ++looks, id = s.meeting?.id;
  const got = await invoke('meeting_list', { words: words() }).catch(() => null);
  const one = id && await invoke('meeting', { id }).catch(() => null);
  if (mine !== looks || !got || s.tab !== 'recorded' || s.meeting?.id !== id) return;
  const next = { recorded: got.meetings, asks: got.asks, ...(one && { meeting: one }) };
  if (Object.entries(next).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(s[key]))) set(next);
  if (!s.meeting && got.meetings.length) await show(got.meetings[0].id);
}
async function show(id) {
  const one = await invoke('meeting', { id }).catch(() => null);
  if (!one || s.tab !== 'recorded') return;
  if (id !== s.meeting?.id) silence();
  const wanted = plain(words()), { summary = '', decisions = [], tasks = [] } = one.made ?? {};
  const inSummary = [titled(one), summary, ...decisions, ...tasks.map(t => t.text)].some(text => plain(text).includes(wanted));
  set({ meeting: one, side: inSummary ? 'sum' : 'text', sure: false, msg: '', bad: false });
  document.querySelector('.read').scrollTop = 0;
  clocks();
}
async function change(act, body) {
  try {
    await invoke('change_meeting', { act, body });
    set({ msg: '', bad: false });
  } catch (err) {
    set({ msg: err === 'http_409' && act === 'remind' ? 'Esa hora ya pasó.' : explain(err), bad: true });
    return false;
  } finally {
    await recorded();
  }
  return true;
}
async function drop() {
  const { id } = s.meeting;
  silence();
  try {
    await invoke('change_meeting', { act: 'delete', body: { id } });
    set({ meeting: null, sure: false, recorded: s.recorded.filter(m => m.id !== id) });
  } catch (err) {
    set({ msg: explain(err), bad: true });
  }
  await recorded();
}
setInterval(() => { if (s.tab === 'recorded' && s.step === null && !document.hidden) void recorded(); }, 2000);

// ── What turns them into text ─────────────────────────────────────────────────────────────
const big = bytes => `${(bytes / 1e9).toFixed(1).replace('.', ',')} GB`;
function writing() {
  const m = s.meetings;
  if (!m) return [h('p', { class: 'msg' }, 'Buscando…')];
  if (m.state === 'unavailable') return [h('p', { class: 'msg' }, 'Esta Mac usa la transcripción de Apple. La precisa funciona solo con procesador de Apple.')];
  const title = 'Transcripción precisa';
  const why = { space: 'No hay lugar en el disco. Libera unos 4 GB y prueba de nuevo.', download: 'No se pudo descargar. Revisa tu conexión: sigue donde quedó.' }[m.failed];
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
  h('p', { class: 'sub' }, 'Escribe el código que muestra en su pantalla. Es una sola vez.'),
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
    h('h2', {}, '¿Tienes el robot?'),
    h('p', { class: 'sub' }, 'Si lo tienes, lo busco en tu red. macOS te va a preguntar si me das permiso: toca Permitir.'),
    s.msg && h('p', { class: 'msg bad', role: 'status' }, s.msg),
  ], [
    btn('next', 'Buscar mi robot', () => { giveUp({ step: 2 }); document.querySelector('.pair input').focus(); }, { class: 'btn main' }),
    s.view.pet.available ? link('nopet', 'No tengo, usar la mascota', usePet) : link('nopet', 'No tengo', () => giveUp({ step: 3 })),
  ]],
  () => ['curious', [
    h('h2', {}, 'Escribe el código'),
    h('p', { class: 'sub' }, 'Lo muestra el robot en su pantalla. Es una sola vez.'),
    ...codeForm(),
  ], [link('back', 'Volver', () => giveUp({ step: 1 }))]],
  () => ['happy', [
    h('h2', {}, '¡Listo!'),
    h('p', { class: 'sub' }, [current(s.view)?.connected ? 'Ya estamos conectados.' : s.view.pet.shown && 'Me vas a ver flotando en tu pantalla.',
      'Cuando un agente necesite algo, te aviso. Me encuentras en la barra de menú.'].filter(Boolean).join(' ')),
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
    set({ busy: false, msg: 'No se pudo conectar. Prueba de nuevo.', bad: true });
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
    set({ msg: 'No se pudo guardar. Prueba de nuevo.', bad: true });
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
  const top = main.scrollTop, inner = ['.pick', '.read'].map(part => main.querySelector(part)?.scrollTop ?? 0);
  const count = s.view.items.length;
  document.body.className = s.step === null ? '' : 'first';
  main.className = s.step === null && s.tab === 'recorded' ? s.recorded?.length || words() ? 'split' : 'whole' : '';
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
  ['.pick', '.read'].forEach((part, i) => { const el = main.querySelector(part); if (el) el.scrollTop = inner[i]; });
}
function set(changes) {
  const opens = changes.pairing && !s.pairing;
  Object.assign(s, changes);
  draw();
  if (opens) document.querySelector('.pair input').focus();
}
function open(tab) {
  attempt++;
  set({ tab, pairing: false, adding: null, busy: false, code: '', msg: '', bad: false, sent: false, dropped: null, sure: false, fixing: null, opened: null });
  document.getElementById('view').scrollTop = 0;
  if (tab === 'general') void Promise.all([prefs(), lookForNewer()]);
  if (tab === 'robot') void away();
  if (tab === 'notes') void notes();
  if (tab === 'routines') void routines();
  if (tab === 'memory') void memory();
  if (tab === 'recorded') void Promise.all([recorded(), who()]);
  else silence();
  if (tab === 'agents') void Promise.all([agents(), who(), voice(), meetings(), macLeave(), hands()]);
}

const explain = err => FAILED[err] ?? 'No se pudo. Prueba de nuevo.';

/** What the window depends on, to draw only when it changed (ages: each minute). */
let drawn = '';
async function look() {
  const view = await invoke('look');
  mailbox.saw(view.items);
  const connected = view.robots.some(r => r.connected);
  if (connected) s.blocked = false;
  else s.sent = false;
  if (s.tab === 'robot') s.update = connected ? await invoke('robot_update').catch(() => null) : null;
  const print = JSON.stringify([view, s.update, s.tab === 'inbox' && Math.floor(Date.now() / 60_000)]);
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
    set({ msg: 'No se pudo cambiar. Prueba de nuevo.', bad: true });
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
void lookForNewer();
setInterval(lookForNewer, 24 * 60 * 60_000);
(async function watch() {
  try {
    await look();
  } finally {
    setTimeout(watch, EVERY_MS);
  }
})();
