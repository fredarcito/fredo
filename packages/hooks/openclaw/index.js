// OpenClaw on Fredo. The rules are those of the Claude Code hooks (packages/hooks):
//
// - An approval waits in both places, and the first answer wins (OpenClaw's
//   Gateway decides which was first). Fredo never approves or denies by itself:
//   with no answer, no robot or any error, OpenClaw goes on as if this plugin
//   was not here.
// - A turn that took a while leaves a card when it ends.
//
// Installed by `fredo agents connect openclaw`. Only public plugin API.
// Env: FREDO_URL (hub), FREDO_LANG (en|es), FREDO_NOTIFY_MIN_MS (default 30000).

import { execFileSync } from 'node:child_process';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { basename } from 'node:path';

const TEXTS = {
  en: { run: 'Run?', done: 'OpenClaw is done' },
  es: { run: '¿Ejecutar?', done: 'OpenClaw terminó' },
};
const MAX_TEXT = 4000;
const KINDS = ['exec', 'plugin'];

function texts() {
  const { FREDO_LANG, LC_ALL, LC_MESSAGES, LANG } = process.env;
  let tag = FREDO_LANG || [LC_ALL, LC_MESSAGES, LANG].find(t => t && !/^(c|posix)(\.|$)/i.test(t));
  if (!tag && process.platform === 'darwin') {
    try {
      tag = /[A-Za-z][-\w]+/.exec(execFileSync('defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8', timeout: 1000 }))?.[0];
    } catch { /* English */ }
  }
  return /^es/i.test(tag ?? '') ? TEXTS.es : TEXTS.en;
}

/** This machine's hub: never through a proxy. It sends a space every 30 s while a question waits. */
function post(path, body, { signal, timeout = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, process.env.FREDO_URL || 'http://127.0.0.1:7777');
    const req = request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal, timeout }, res => {
      let text = '';
      res.setEncoding('utf8').on('data', d => { text += d; }).on('error', reject).on('end', () => {
        try {
          if (res.statusCode >= 300) throw new Error(`the hub said ${res.statusCode}`);
          resolve(JSON.parse(text));
        } catch (err) { reject(err); }
      });
    });
    req.on('error', reject).on('timeout', () => req.destroy(new Error('no answer from the hub')));
    req.end(JSON.stringify(body));
  });
}

const sourceOf = session => `openclaw:${session || 'unknown'}`.slice(0, 64);

/** The approvals waiting in OpenClaw's Gateway, on Fredo too. */
function approvals(log) {
  const asked = new Map(); // id → what takes it off Fredo
  let client;

  async function ask(kind, { id, request: r, expiresAtMs }) {
    const allowed = r?.allowedDecisions;
    if (asked.has(id) || !(expiresAtMs > Date.now()) || (allowed && !(allowed.includes('allow-once') && allowed.includes('deny')))) return;
    const off = new AbortController();
    asked.set(id, off);
    const expired = setTimeout(() => off.abort(), Math.min(expiresAtMs - Date.now(), 2 ** 31 - 1));
    try {
      // Whole, never cut: the person approves what they read. The hub refuses
      // one that is too long, and then only OpenClaw asks.
      const what = kind === 'exec' ? { title: texts().run, detail: [r.command, r.warningText].filter(Boolean).join('\n') } : { title: r.title, detail: r.description };
      const { approved } = await post('/ask', { source: sourceOf(r.sessionKey), label: 'OpenClaw', ...what }, { signal: off.signal, timeout: 90_000 });
      if (typeof approved === 'boolean' && !off.signal.aborted) await client.request('approval.resolve', { id, kind, decision: approved ? 'allow-once' : 'deny' });
    } catch (err) {
      if (!off.signal.aborted) log.debug?.(`Fredo: no decision (${err.message})`);
    } finally {
      clearTimeout(expired);
      asked.delete(id);
    }
  }

  /** What was asked or answered while we were not connected. */
  async function catchUp() {
    const before = [...asked]; // one that arrives meanwhile may not be in the lists
    const lists = await Promise.all(KINDS.map(kind => client.request(`${kind}.approval.list`, {})));
    const waiting = new Set(lists.flat().map(a => a.id));
    for (const [id, off] of before) if (!waiting.has(id)) off.abort();
    lists.forEach((list, i) => list.forEach(a => void ask(KINDS[i], a)));
  }

  return {
    async start(config) {
      const { createOperatorApprovalsGatewayClient } = await import('openclaw/plugin-sdk/gateway-runtime');
      client = await createOperatorApprovalsGatewayClient({
        config,
        clientDisplayName: 'Fredo',
        onHelloOk: () => void catchUp().catch(err => log.warn(`Fredo: ${err.message}`)),
        onConnectError: err => log.debug?.(`Fredo: ${err.message}`),
        onEvent: ({ event, payload }) => {
          const [, kind, what] = /^(exec|plugin)\.approval\.(requested|resolved)$/.exec(event) ?? [];
          if (what === 'requested') void ask(kind, payload);
          else if (what === 'resolved') asked.get(payload.id)?.abort();
        },
      });
      client.start();
    },
    stop() {
      for (const off of asked.values()) off.abort();
      client?.stop();
    },
  };
}

function plain(markdown) {
  const text = markdown.split('\n').map(l => l.replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, '').trim()).filter(Boolean)
    .join(' ').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
  return text.length <= MAX_TEXT ? text : `${text.slice(0, MAX_TEXT - 1)}…`;
}

function lastAnswer(messages) {
  const content = messages?.findLast(m => m?.role === 'assistant')?.content;
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.filter(c => c?.type === 'text').map(c => c.text).join('\n') : '';
}

/** A subagent's turn or a periodic check is not something the person asked and waits for. */
const minor = ctx => /:subagent:/.test(ctx.sessionKey ?? '') || ctx.trigger === 'heartbeat';

function onTurnEnd(event, ctx, tell) {
  if (minor(ctx)) return;
  const source = sourceOf(ctx.sessionKey);
  tell('/status', { state: event.success ? 'answering' : 'idle', source });
  const env = process.env.FREDO_NOTIFY_MIN_MS;
  const least = env && Number(env) >= 0 ? Number(env) : 30_000;
  if (!event.success || !(event.durationMs >= least)) return; // you were likely watching
  const dir = ctx.workspaceDir ?? '';
  const project = !dir || dir === homedir() || dir.includes('/.openclaw/') ? '' : basename(dir);
  const subtitle = [project, plain(lastAnswer(event.messages))].filter(Boolean).join(' · ');
  tell('/show', { title: texts().done, source, label: 'OpenClaw', ...(subtitle && { subtitle }) });
}

export default {
  id: 'fredo',
  name: 'Fredo',
  description: "Answer OpenClaw's approvals on Fredo and see when it is done.",
  register(api) {
    const log = api.logger;
    // One at a time and in order, never making the agent wait.
    let last = Promise.resolve();
    const tell = (path, body) => { last = last.then(() => post(path, body)).catch(err => log.debug?.(`Fredo: ${path} skipped (${err.message})`)); };
    const waiting = approvals(log);
    api.registerService({ id: 'fredo-approvals', start: ctx => waiting.start(ctx.config), stop: () => waiting.stop() });
    api.on('model_call_started', (_event, ctx) => { if (!minor(ctx)) tell('/status', { state: 'thinking', source: sourceOf(ctx.sessionKey) }); });
    api.on('agent_end', (event, ctx) => onTurnEnd(event, ctx, tell));
  },
};
