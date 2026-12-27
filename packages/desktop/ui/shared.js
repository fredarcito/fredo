// What the window and the menu share. Agents write what is in the mailbox, so
// everything goes in as text, never as HTML: a card must not draw a button here.

export const { invoke } = window.__TAURI__.core;
export const EVERY_MS = 1000;
/** A click this soon after the mailbox moved was meant for what was there before. */
const SETTLE_MS = 600;

/** Remembers when the mailbox moved. `settled()`: a click now is for what is there. */
export function guard() {
  let order = '';
  let movedAt = Date.now();
  return {
    saw(items) {
      const now = items.map(i => i.id).join();
      if (now !== order) movedAt = Date.now();
      order = now;
    },
    settled: () => Date.now() - movedAt > SETTLE_MS,
  };
}

/** An element. Strings become text. */
export function h(tag, props = {}, ...children) {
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
/** `key` keeps the focus on the same button when the window is drawn again. */
export const btn = (key, text, onclick, more = {}) => h('button', { class: 'btn', type: 'button', 'data-key': key, onclick, ...more }, text);

/** The robot in use: the connected one, or else the last one paired. */
export const current = view => view.robots.find(r => r.connected) ??
  [...view.robots].sort((a, b) => b.pairedAt.localeCompare(a.pairedAt))[0];

/** Face, whether it is dimmed, dot, words, explanation. */
export function now(view, blocked = false) {
  const { hub } = view;
  if (hub.kind === 'starting') return ['neutral', true, 'wait', 'Iniciando…'];
  if (hub.kind === 'foreign') return ['curious', false, 'wait', 'Ya hay otro hub abierto', 'Ciérralo para que Fredo use el suyo.'];
  if (hub.kind === 'off') return ['doze', true, 'no', 'El hub no arranca', 'Cierra Fredo y vuelve a abrirlo.'];
  const robot = current(view);
  if (robot?.connected) return ['neutral', false, '', 'Conectado'];
  if (view.blocked || blocked) return ['curious', false, 'wait', 'Falta un permiso'];
  if (robot) return ['doze', true, 'no', 'Apagado o fuera de la red', 'Se conecta solo cuando lo prendas. Lo que llegue lo espera en el buzón.'];
  return ['neutral', false, 'no', 'Sin emparejar'];
}

/** The agents whose hooks we know (packages/hooks): their source is "claude-code:<session>". */
const AGENTS = { 'claude-code': 'Claude Code', codex: 'Codex', hermes: 'Hermes', openclaw: 'OpenClaw' };

/** An item in the parts the window shows: who, where, and what they say. */
export function parts(i) {
  const agent = AGENTS[i.source?.split(':')[0]];
  const who = agent ?? i.source ?? i.label ?? 'Aviso';
  let text = (i.kind === 'ask' ? i.detail : i.subtitle) ?? '';
  let where = '';
  // A finished turn says "project · text".
  if (agent && i.kind === 'show' && text.includes(' · ')) {
    where = text.slice(0, text.indexOf(' · '));
    text = text.slice(where.length + 3);
  }
  const options = i.options?.map(label => ({ label, about: '' }));
  if (options) {
    // The hooks repeat the options in the text, numbered: "1. Label — about".
    text = text.split('\n').filter(line => {
      const n = options.findIndex((o, n) => line === `${n + 1}. ${o.label}` || line.startsWith(`${n + 1}. ${o.label} — `));
      if (n >= 0) options[n].about = line.slice(`${n + 1}. ${options[n].label} — `.length);
      return n < 0;
    }).join('\n');
  }
  // What an agent asks permission for is a command, a path or an address.
  return { who, where, text, options, code: !!agent && i.kind === 'ask' && !options };
}

/**
 * A question or a card. `on.answer(id, approved, choice)`, `on.read(id)`. A
 * question shows all of its text: the person approves what they read. A card
 * may be cut (`on.more(id)` opens it).
 */
export function item(i, on, whole = true) {
  const { who, where, text, options, code } = parts(i);
  const ask = i.kind === 'ask';
  const reply = (approved, choice) => () => on.answer(i.id, approved, choice);
  return h('article', { class: ask ? 'item asks' : 'item' },
    h('header', {}, h('b', {}, who), where && h('span', { class: 'where' }, where), h('time', {}, ago(i.at))),
    h('h3', { class: 'said' }, i.title),
    text && h('p', { class: `said${code ? ' code' : ''}${ask || whole ? '' : ' cut'}` }, text),
    options ? h('div', { class: 'options' }, options.map((o, n) =>
      h('button', { class: 'btn', type: 'button', 'data-key': `${n} ${i.id}`, onclick: reply(true, n) }, o.label, o.about && h('span', {}, o.about))))
      : h('footer', {}, ask
        ? [btn(`no ${i.id}`, 'Rechazar', reply(false)), btn(`yes ${i.id}`, 'Aprobar', reply(true), { class: 'btn main' })]
        : [text && on.more && h('button', { class: 'link more', type: 'button', hidden: !whole, 'data-key': `more ${i.id}`, onclick: () => on.more(i.id) }, whole ? 'Ver menos' : 'Ver más'),
          btn(`read ${i.id}`, 'Leído', () => on.read(i.id))]));
}

export function ago(at) {
  const min = Math.floor((Date.now() - Date.parse(at)) / 60_000);
  return min < 1 ? 'recién' : min < 60 ? `hace ${min} min` : `hace ${Math.floor(min / 60)} h`;
}

/** Puts the focus back on the same control after drawing. */
export function redraw(draw) {
  const key = document.activeElement?.dataset?.key;
  draw();
  if (key) [...document.querySelectorAll('[data-key]')].find(el => el.dataset.key === key)?.focus();
}
