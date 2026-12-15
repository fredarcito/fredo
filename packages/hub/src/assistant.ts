// Local conversations. Claude Code starts as the user's own Claude: their
// settings, permission mode, hooks, connectors, skills and CLAUDE.md, in their
// home folder. "Responder" continues the last Claude conversation (--resume) for
// REPLY_MS; it is a real session, so it also shows in `claude --resume`.
// Codex still runs one-shot with only the submitted question.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { MESSAGES } from '@fredo/protocol';
import { Hono } from 'hono';
import { fredoHome } from './modules.ts';

type Agent = 'claude' | 'codex';
type State = 'ready' | 'login' | 'missing' | 'unknown';
const isAgent = (x: unknown): x is Agent => x === 'claude' || x === 'codex';
const names = { claude: 'Claude Code', codex: 'Codex' };

/** How long an answer may take: Claude may use tools and connectors. */
export const ANSWER_MS = 5 * 60_000;

function run(agent: Agent, args: string[], cwd: string, input?: string) {
  const env = { ...process.env };
  for (const key of ['ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','OPENAI_API_KEY','CODEX_API_KEY','CLAUDECODE'])
    delete env[key];
  return new Promise<string>((resolve, reject) => {
    const child = execFile(agent, args, { cwd, env, timeout: input ? ANSWER_MS : 8000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) reject(err);
        else resolve((input ? stdout : stdout + stderr).trim());
      });
    child.stdin?.on('error', () => {}).end(input);
  });
}

async function detect(agent: Agent): Promise<State> {
  try {
    const result = await run(agent, agent === 'claude' ? ['auth','status','--json'] : ['login','status'], tmpdir());
    if (agent === 'claude') {
      const auth = JSON.parse(result);
      return auth.loggedIn && auth.authMethod === 'claude.ai' ? 'ready' : 'login';
    }
    return /logged in using chatgpt/i.test(result) ? 'ready' : 'login';
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === 'ENOENT' ? 'missing' : String(code) === '1' ? 'login' : 'unknown';
  }
}

const weatherRule = `Para el clima actual de una ciudad devolvé únicamente CLIMA|ciudad|código ISO de país de dos letras.
El hub consultará los datos actuales. Nunca inventes datos en vivo. Si falta la ciudad, pedila.`;
// Added to Claude Code's own prompt: the answer is read on Fredo's round screen.
const fredoRule = `Esta pregunta llega desde Fredo, el robot de escritorio, y la respuesta se lee en su pantalla redonda.
Contestá en español, en texto plano sin markdown, breve y al grano: primero la respuesta, después el detalle.
${weatherRule}`;
const codexRule = `Sos Fredo. Contestá en español en texto plano, máximo 110 caracteres. No ejecutes acciones.
${weatherRule}`;

export const claudeArgs = ['-p','--output-format','json','--append-system-prompt',fredoRule];
/** How long after an answer "Responder" still continues that conversation. */
export const REPLY_MS = 10 * 60_000;

export interface Answer { text: string; session?: string }

async function query(agent: Agent, question: string, session?: string): Promise<Answer> {
  if (agent === 'claude') {
    const out = await run(agent, session ? [...claudeArgs, '--resume', session] : claudeArgs, homedir(), question);
    const json = JSON.parse(out) as { result?: unknown; session_id?: unknown; is_error?: unknown };
    if (json.is_error === true || typeof json.result !== 'string') throw Error('claude');
    return { text: json.result, ...(typeof json.session_id === 'string' && { session: json.session_id }) };
  }
  const cwd = await mkdtemp(join(tmpdir(), 'fredo-chat-'));
  try {
    const args = ['exec','--ephemeral','--skip-git-repo-check','--ignore-user-config','--ignore-rules',
      '--sandbox','read-only','-c','features.shell_tool=false','-'];
    return { text: await run(agent, args, cwd, codexRule + '\n\nPregunta: ' + question) };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

// An answer shows up to ANSWER_LINES lines on the card; "Ver más" opens the rest.
const ANSWER_LINES = 6;
const text = (value: string, expand = false) =>
  ({ type: 'text', props: expand ? { text: value, expand, lines: ANSWER_LINES } : { text: value } });
const title = (value: string) => ({ type: 'title', props: { text: value } });
/** Key of the answer card's "Responder" button, for the host to open its composer. */
export const REPLY_KEY = 'reply';
const replyButton = { key: REPLY_KEY, type: 'buttons', props: { items: [{ label: 'Responder', tone: 'info' }] } };
function card(...nodes: {key?: string; type: string; props: object}[]) {
  const entries = nodes.map(({key, ...node}, i) => [key ?? 'n' + i, { ...node, children: [] }] as const);
  const root = { type: 'center', props: {}, children: entries.map(([key]) => key) };
  const view = { root: 'root', elements: { root, ...Object.fromEntries(entries) } };
  return { type: 'view', view: MESSAGES.view.parse({ source: 'Fredo', view }).view };
}

async function weather(city: string, country: string) {
  const get = async (url: string) => {
    const res = await fetch(url, {signal: AbortSignal.timeout(8000)});
    if (!res.ok) throw Error('weather');
    return res.json();
  };
  const geo = await get('https://geocoding-api.open-meteo.com/v1/search?' +
    new URLSearchParams({ name: city, countryCode: country, count: '1', language: 'es' }));
  const place = geo.results?.[0];
  if (!place) return card(title('Clima'), text('No encontré esa ciudad.'));
  const data = await get('https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
    latitude: String(place.latitude), longitude: String(place.longitude), timezone:'auto',
    current:'temperature_2m,relative_humidity_2m,weather_code',
  }));
  const {temperature_2m: value, relative_humidity_2m: humidity, weather_code: code, time} = data.current;
  if (![value,humidity,code].every(Number.isFinite)) throw Error('weather');
  const sky = ['Despejado','Casi despejado','Algo nublado','Nublado'][code] ??
    (code < 50 ? 'Niebla' : code >= 95 ? 'Tormenta' : code >= 71 && code <= 77 || code >= 85 ? 'Nieve' : 'Lluvia');
  return card(title(place.name), {type:'number', props:{value, unit:'°C'}},
    {type:'tag', props:{text:sky, tone:'info'}}, text('Humedad ' + humidity + ' %'),
    text('Open-Meteo · ' + time.slice(11,16)));
}

export function assistant(home = fredoHome(), probe = detect, ask: typeof query = query, now = Date.now) {
  const app = new Hono();
  const file = join(home, 'agent.json');
  let busy = false;
  let last: {agent: Agent; session: string; at: number} | undefined;
  let pending: Promise<{claude: State; codex: State}> | undefined;
  async function agents() {
    pending ??= Promise.all([probe('claude'), probe('codex')])
      .then(([claude, codex]) => ({claude, codex})).finally(() => { pending = undefined; });
    const states = await pending;
    const saved = await readFile(file, 'utf8').catch(() => '');
    const favorite: unknown = saved ? JSON.parse(saved) : null;
    const ready = (['claude','codex'] as const).filter(key => states[key] === 'ready');
    return { ...states, favorite: isAgent(favorite) ? favorite : null,
      selected: isAgent(favorite) ? favorite : ready.length === 1 ? ready[0]! : null };
  }
  app.use('*', async (c,next) => {
    if (c.req.header('origin') || !/^127\.0\.0\.1(:\d+)?$/.test(c.req.header('host') ?? ''))
      return c.json({error:'local_only'},403);
    return next();
  });
  app.get('/agents', async c => c.json(await agents()));
  app.post('/agents', async c => {
    const agent: unknown = (await c.req.json().catch(() => null))?.favorite;
    if (!isAgent(agent) && agent !== null) return c.json({error:'invalid'},400);
    await mkdir(home, {recursive:true});
    const tmp = file + '.' + crypto.randomUUID();
    await writeFile(tmp, JSON.stringify(agent), {mode:0o600});
    await rename(tmp, file);
    return c.json(await agents());
  });
  app.post('/question', async c => {
    const body = await c.req.json().catch(() => null);
    const question: unknown = body?.question;
    const reply = body?.reply === true;
    if (typeof question !== 'string' || !question.trim() || question.length > 1000)
      return c.json({error:'invalid'},400);
    if (busy) return c.json(card(title('Fredo'), text('Hay una pregunta en curso.')));
    busy = true;
    try {
      const state = await agents();
      const agent = state.selected;
      if (!agent) return c.json(card(title('Elegí un agente'), text('Clic derecho · Configuración · IA')));
      if (state[agent] !== 'ready') return c.json(card(title(names[agent]), text('Revisá tu sesión o cambiá de agente.')));
      const thread = reply && last && last.agent === agent && now() - last.at < REPLY_MS ? last.session : undefined;
      if (reply && !thread) return c.json(card(title(names[agent]), text('Esa conversación ya terminó. Preguntá de nuevo.')));
      const result = await ask(agent, question.trim(), thread);
      last = result.session ? { agent, session: result.session, at: now() } : undefined;
      const answer = result.text.trim();
      const match = /^CLIMA\|([^|\n]{1,60})\|([A-Z]{2})$/iu.exec(answer);
      if (match) {
        try { return c.json(await weather(match[1]!.trim(), match[2]!.toUpperCase())); }
        catch { return c.json(card(title('Clima'), text('No pude consultar Open-Meteo.'))); }
      }
      if (!answer) throw Error('empty');
      // The whole answer in one text: the card shows its start, "Ver más" opens the rest.
      const full = answer.replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n');
      const body = text(full.length > 2000 ? full.slice(0,1999) + '…' : full, true);
      return c.json(last ? card(title(names[agent]), body, replyButton) : card(title(names[agent]), body));
    } catch {
      return c.json(card(title('Fredo'), text('El agente no respondió. Revisá tu sesión.')));
    } finally { busy = false; }
  });
  return app;
}
