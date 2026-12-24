// Local conversations. Claude Code starts as the user's own Claude: their
// settings, permission mode, hooks, connectors, skills and CLAUDE.md, in their
// home folder. Claude Code starts with the first question and stays warm
// (warm.ts): every question, and every "Responder", continues that conversation,
// also after the hub restarts, until two hours without questions end it. It is a real session,
// so it also shows in `claude --resume`.
// Codex still runs one-shot with only the submitted question.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MESSAGES } from '@fredo/protocol';
import { answerRule, answerSchema, decode, generated, language, reply, REPLY_KEY } from './answers.ts';
export { REPLY_KEY };
import { Hono } from 'hono';
import { fredoHome } from './modules.ts';
import { forecast, geocode, notFound } from './weather.ts';
import { type Answer, ClaudeSession, cleanEnv } from './warm.ts';

type Agent = 'claude' | 'codex';
type State = 'ready' | 'login' | 'missing' | 'unknown';
const isAgent = (x: unknown): x is Agent => x === 'claude' || x === 'codex';
const names = { claude: 'Claude Code', codex: 'Codex' };

/** Goes with a question that was spoken: the program that wrote it down mishears, above all English in another language. */
const SPOKEN = '[Spoken, and written down by a program: words may be wrong, above all names and English terms, spelled as they sound ("pulol rico este" is "pull request"). Answer what they meant.]';

/** How long an answer may take: Claude may use tools and connectors. */
export const ANSWER_MS = 5 * 60_000;

function run(agent: Agent, args: string[], cwd: string, input?: string) {
  const env = cleanEnv();
  return new Promise<string>((resolve, reject) => {
    const child = execFile(agent, args, { cwd, env, timeout: input ? ANSWER_MS : 8000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) reject(err);
        else resolve((input ? stdout : stdout + stderr).trim());
      });
    child.stdin?.on('error', () => {}).end(input);
  });
}

export async function detect(agent: Agent): Promise<State> {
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

export const claudeArgs = ['-p','--input-format','stream-json','--output-format','stream-json','--verbose',
  '--append-system-prompt',answerRule + '\nUse StructuredOutput. Encode the view in viewJson.',
  '--json-schema',answerSchema];

type Ask = (agent: Agent, question: string) => Promise<Answer>;

async function codex(question: string): Promise<Answer> {
  const agent = 'codex';
  const cwd = await mkdtemp(join(tmpdir(), 'fredo-chat-'));
  try {
    const args = ['exec','--ephemeral','--skip-git-repo-check','--ignore-user-config','--ignore-rules',
      '--sandbox','read-only','-c','features.shell_tool=false','-'];
    return { text: await run(agent, args, cwd, answerRule + '\nNo tools are available. Do not claim access to private data.\nQuestion: ' + question) };
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

// An answer shows up to ANSWER_LINES lines on the card, the most a view text
// takes and as tall as the Mac pet grows; "Ver más" opens the rest.
const ANSWER_LINES = 8;
const text = (value: string, expand = false) =>
  ({ type: 'text', props: expand ? { text: value, expand, lines: ANSWER_LINES } : { text: value } });
/** What an answer looks like. `fallback`: its text alone, if the view does not fit the screen. */
export type Card = ReturnType<typeof card> & { fallback?: ReturnType<typeof card> };
const title = (value: string) => ({ type: 'title', props: { text: value } });
function card(...nodes: {key?: string; type: string; props: object}[]) {
  const entries = nodes.map(({key, ...node}, i) => [key ?? 'n' + i, { ...node, children: [] }] as const);
  const root = { type: 'center', props: {}, children: entries.map(([key]) => key) };
  const view = { root: 'root', elements: { root, ...Object.fromEntries(entries) } };
  return { type: 'view', view: MESSAGES.view.parse({ source: 'Fredo', view }).view };
}

export const notice = (heading: string, body: string): Card => card(title(heading), text(body));

async function weather(city: string, country: string, lang: string, labels: string[]) {
  const place = await geocode(city, country, lang);
  return card(...(place ? await forecast(place, lang, labels) : notFound(lang)));
}

export function assistant(home = fredoHome(), probe = detect, given?: Ask) {
  const app = new Hono();
  const file = join(home, 'agent.json');
  let busy = false;
  // Without a given ask (tests), Claude is the one warm session of this hub.
  const session = given ? undefined : new ClaudeSession(home, claudeArgs, { answerMs: ANSWER_MS });
  const turn = '[Fredo UI: use StructuredOutput in the language of this question. For lists use rows and a short localized heading in title. Preserve the original source title verbatim in detail. For a timer, chart, calendar or other visual result ALWAYS set viewJson to a JSON string of one catalog component {"type":"...","props":{...}} or a full {root,elements} view.]';
  const ask: Ask = given ?? ((agent, question) => agent === 'claude'
    ? session!.ask(question + '\n' + turn) : codex(question));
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
    if (typeof question !== 'string' || !question.trim() || question.length > 1000)
      return c.json({error:'invalid'},400);
    return c.json(await answer(question.trim()));
  });
  /** The card with the answer. `spoken`: a program wrote down what they said to a robot. */
  async function answer(question: string, spoken = false): Promise<Card> {
    const fallback = language(question);
    const local = (es: string, en: string, pt: string) => fallback === 'en' ? en : fallback === 'pt' ? pt : es;
    if (busy) return notice('Fredo', local('Hay una pregunta en curso.', 'One question is in progress.', 'Há uma pergunta em andamento.'));
    busy = true;
    try {
      const state = await agents();
      const agent = state.selected;
      if (!agent) return notice(local('Elegí un agente','Choose an agent','Escolha um agente'), local('Clic derecho · Configuración · IA','Right click · Settings · AI','Clique direito · Configuração · IA'));
      if (state[agent] !== 'ready') return notice(names[agent], local('Revisá tu sesión o cambiá de agente.', 'Sign in or switch agents.', 'Entre ou mude de agente.'));
      const result = await ask(agent, spoken ? `${question}\n${SPOKEN}` : question);
      const raw = result.text.trim();
      const match = /^CLIMA\|([^|\n]{1,60})\|([A-Z]{2})$/iu.exec(raw);
      if (!raw) throw Error('empty');
      const a = decode(raw, fallback);
      const city = match?.[1]?.trim() || a.city;
      const country = match?.[2]?.toUpperCase() || a.country;
      if (city && /^[A-Z]{2}$/.test(country)) {
        try { return await weather(city, country, a.lang, a.conditions); }
        catch { return notice('Open-Meteo', local('Clima no disponible.', 'Weather unavailable.', 'Clima indisponível.')); }
      }
      // By voice there is nothing to tap to go on: they talk again.
      const talks = agent === 'claude' && !spoken;
      const view = generated(a, talks);
      const full = (a.text || local('No pude mostrar la respuesta.', 'Could not display the answer.', 'Não consegui mostrar a resposta.'))
        .replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n');
      const body = text(full.length > 2000 ? full.slice(0,1999) + '…' : full, true);
      if (a.lang !== 'es') Object.assign(body.props, {moreLabel:a.more,backLabel:a.back});
      const replyButton = {key:REPLY_KEY, ...reply(a.label)};
      const plain = talks ? card(title(names[agent]), body, replyButton) : card(title(names[agent]), body);
      // The native renderer is authoritative for layout height and font metrics.
      return view ? {type:'view',view,fallback:plain} : plain;
    } catch (e) {
      console.error('assistant:', (e as Error).message);
      return notice('Fredo', local('El agente no respondió. Revisá tu sesión.', 'Agent unavailable. Check your login.', 'O agente não respondeu. Verifique a sessão.'));
    } finally { busy = false; }
  }
  return Object.assign(app, { answer });
}
