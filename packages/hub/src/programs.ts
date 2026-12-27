// The programs on this computer that can answer the person: whether each one is
// ready, which models it has and how to ask it one question. Claude Code answers
// from warm.ts instead: it stays open between questions.

import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { accessSync, constants } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { answerRule, versionOf } from './answers.ts';
import { Effort } from '@fredo/protocol';
import { type Along, type Answer, IDLE_MS, cleanEnv, ownModel, ownSettings, stepOf } from './warm.ts';

export const AGENTS = ['claude', 'codex', 'hermes'] as const;
export type Agent = (typeof AGENTS)[number];
export type State = 'ready' | 'login' | 'missing' | 'unknown';
export const names: Record<Agent, string> = { claude: 'Claude Code', codex: 'Codex', hermes: 'Hermes' };

/** One of a program's models: what the program calls it, its name for a person, and whose it is if it has several. `effort`: how much it thinks if nobody says, when it is known. `efforts`: the ones it takes, if not all of them. */
export interface Model { id: string; name: string; group?: string; effort?: Effort; efforts?: Effort[] }
/** `current`: the one the person uses in that program, which answers unless they chose another here. `effort`: how much it thinks, if they set it there and it has to be told. */
export interface Models { models: Model[]; current?: string; effort?: string }

/** Codex also comes inside the ChatGPT app, which leaves no command in the PATH. */
const INSIDE: Record<string, string> = { codex: 'ChatGPT.app/Contents/Resources/codex-cli/bin/codex' };

/** Where a program is: its own name if it is in the PATH, or if it is nowhere. */
export function where(program: string): string {
  const inside = INSIDE[program];
  if (!inside || process.platform !== 'darwin') return program;
  const runs = (path: string) => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } };
  if ((process.env.PATH ?? '').split(delimiter).some(dir => dir && runs(join(dir, program)))) return program;
  const apps = process.env.FREDO_APPS_DIR ? [process.env.FREDO_APPS_DIR] : ['/Applications', join(homedir(), 'Applications')];
  return apps.map(dir => join(dir, inside)).find(runs) ?? program;
}

/** How long an answer may take: Claude may use tools and connectors. */
export const ANSWER_MS = 5 * 60_000;
/** With a model that is gone Hermes would never finish. */
const HERMES_MS = 2 * 60_000;
/** Once it works, how long one of its tools may take without a word. */
const HERMES_TOOL_MS = 10 * 60_000;
/** The longest task. */
const HERMES_TASK_MS = 2 * 60 * 60_000;

function run(agent: Agent, args: string[], cwd: string, input?: string, timeout = input ? ANSWER_MS : 8000, signal?: AbortSignal, line?: (line: string) => void) {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(where(agent), args, { cwd, env: cleanEnv(), timeout, signal, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) reject(err);
        else resolve((input ? stdout : stdout + stderr).trim());
      });
    child.stdin?.on('error', () => {}).end(input);
    let text = '';
    if (line) child.stdout?.on('data', (piece: string) => {
      const lines = (text += piece).split('\n');
      text = lines.pop()!;
      lines.forEach(line);
    });
  });
}

/** Runs one of the programs until `pick` takes one of the JSON lines it prints. Null: it is not installed. */
export function query<T>(command: string, args: string[], input: string[], pick: (line: any) => T | undefined): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(where(command), args, { cwd: homedir(), env: cleanEnv(), stdio: ['pipe', 'pipe', 'ignore'], timeout: 30_000 });
    child.once('error', (err: NodeJS.ErrnoException) => (err.code === 'ENOENT' ? resolve(null) : reject(err)));
    child.once('close', () => reject(Error(`${command} did not answer`)));
    child.stdin.on('error', () => {});
    let text = '';
    child.stdout.setEncoding('utf8').on('data', (piece: string) => {
      const lines = (text += piece).split('\n');
      text = lines.pop()!;
      for (const line of lines) {
        try {
          const found = pick(JSON.parse(line));
          if (found === undefined) continue;
          resolve(found);
          child.kill();
        } catch (err) {
          if (err instanceof SyntaxError) continue; // not every line is JSON
          reject(err);
          child.kill();
        }
      }
    });
    // Claude Code waits for the end of its input; the others leave when it comes.
    if (input.length) child.stdin.write(input.map(line => `${line}\n`).join(''));
    else child.stdin.end();
  });
}

const CHECK: Record<Agent, string[]> = {
  claude: ['auth', 'status', '--json'],
  codex: ['login', 'status'],
  // It may use a different sign-in for each model: only asking tells.
  hermes: ['--version'],
};

export async function detect(agent: Agent): Promise<State> {
  try {
    const result = await run(agent, CHECK[agent], tmpdir());
    if (agent === 'hermes') return 'ready';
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

// ── Models ────────────────────────────────────────────────────────────────────

/** Claude Code without the person's settings, connectors or tools, and without saving a session: only to ask about itself. */
export const BARE = ['--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--setting-sources=', '--strict-mcp-config', '--tools='];
export const CLIENT = { name: 'fredo', title: 'Fredo', version: '0.1.0' };

/** What Codex's app-server reads to answer each of these, with the ids 2, 3… */
export const codexAsks = (...methods: string[]) => [
  { id: 1, method: 'initialize', params: { clientInfo: CLIENT } },
  { method: 'initialized' },
  ...methods.map((method, i) => ({ id: 2 + i, method, params: {} })),
].map(message => JSON.stringify(message));

/** What a program says of a model's effort, in the levels they all share. */
function thinks(takes: string[], usual: unknown): Pick<Model, 'effort' | 'efforts'> {
  const efforts = Effort.options.filter(level => takes.includes(level)), effort = efforts.find(level => level === usual);
  return { ...(effort && { effort }), ...(efforts.length < Effort.options.length && { efforts }) };
}

async function claudeModels(): Promise<Models | null> {
  const settings = await ownSettings(), own = String(settings.model ?? 'default');
  return query('claude', ['-p', '--input-format', 'stream-json', ...BARE],
    [JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } })], line => {
      if (line.type !== 'control_response') return undefined;
      const all = line.response.response.models as { value: string; displayName: string; resolvedModel?: string; supportsEffort?: boolean; supportedEffortLevels?: string[] }[];
      const tells = all.some(m => m.supportsEffort); // an older Claude Code does not
      const named = all.filter(m => m.value !== 'default');
      // "default", or a full name, is one of the others by its short one.
      const real = all.find(m => m.value === own)?.resolvedModel ?? own;
      const current = (named.find(m => m.value === own) ?? named.find(m => m.resolvedModel === real))?.value ?? own;
      return { models: named.map((m): Model => ({ id: m.value, name: m.displayName, ...(tells && thinks(m.supportedEffortLevels ?? [], settings.modelSettings?.[m.resolvedModel ?? m.value]?.effortLevel ?? settings.effortLevel)) })), current };
    });
}

function codexModels(): Promise<Models | null> {
  const got: Record<number, any> = {};
  return query('codex', ['app-server'], codexAsks('model/list', 'config/read'), line => {
    if (line.id > 1) got[line.id] = line.result ?? {};
    if (!got[2] || !got[3]) return undefined;
    const all = got[2].data as { model: string; displayName: string; hidden: boolean; isDefault?: boolean; defaultReasoningEffort?: string; supportedReasoningEfforts?: { reasoningEffort: string }[] }[];
    const { model: current = all.find(m => m.isDefault)?.model, model_reasoning_effort: effort } = got[3].config ?? {};
    return { models: all.filter(m => !m.hidden).map((m): Model => ({ id: m.model, name: m.displayName, ...(m.supportedReasoningEfforts && thinks(m.supportedReasoningEfforts.map(e => e.reasoningEffort), effort ?? m.defaultReasoningEffort)) })), ...(current && { current }), ...(effort && { effort }) };
  });
}

/** Over the Agent Client Protocol: "openai-codex:gpt-6.2-sol", named "ChatGPT or Codex Subscription · gpt-6.2-sol". */
const hermesModels = (profile?: string) => query('hermes', [...inProfile(profile), 'acp'], [
  { id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: CLIENT } },
  { id: 2, method: 'session/new', params: { cwd: homedir(), mcpServers: [] } },
].map(message => JSON.stringify({ jsonrpc: '2.0', ...message })), line => {
  if (line.id !== 2) return undefined;
  const { availableModels, currentModelId } = line.result.models as { availableModels: { modelId: string; name: string }[]; currentModelId: string };
  const own = (id: string) => Number(id.split(':')[0] === currentModelId.split(':')[0]);
  const models = availableModels.map(({ modelId, name }): Model => {
    const [group, ...rest] = name.split(' · ');
    return rest.length ? { id: modelId, name: rest.join(' · '), group: group! } : { id: modelId, name };
  }).sort((a, b) => own(b.id) - own(a.id)); // the account it uses goes first
  return { models, current: currentModelId };
});

/** The models the person may choose with the account they are signed in to. Nothing is spent. */
export const models = async (agent: Agent, profile?: string): Promise<Models> =>
  (await (agent === 'claude' ? claudeModels() : agent === 'codex' ? codexModels() : hermesModels(profile))) ?? { models: [] };

// ── Asking ────────────────────────────────────────────────────────────────────

/** Codex alone: no settings, tools nor conversation (codex.ts has those). Without settings, their model and effort have to come along. */
async function codexRun(prompt: string, model?: string, effort?: string, signal?: AbortSignal, more: string[] = []): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'fredo-chat-'));
  try {
    const args = ['exec', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules',
      '--sandbox', 'read-only', '-c', 'features.shell_tool=false', ...(model ? ['--model', model] : []),
      ...(effort ? ['-c', `model_reasoning_effort=${effort}`] : []), ...more, '-'];
    return await run('codex', args, cwd, prompt, ANSWER_MS, signal);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

/** What a program printed, a JSON object on each line: its last result. */
const resultOf = (printed: string) => printed.split('\n').map(line => { try { return JSON.parse(line); } catch { return null; } })
  .findLast(line => line?.type === 'result');

/** It cannot go without tools, so it does not get what others said. */
export class HasTools extends Error {}

/**
 * One task outside of any conversation, for text that others said or wrote: it gets no tools,
 * so nothing in that text can become an action, and it leaves no session behind. `own`: it is
 * only what the person said, and Hermes, which cannot go without tools, may have it too.
 */
export async function alone({ agent, model, profile }: { agent: Agent; model?: string | undefined; profile?: string | undefined }, prompt: string, effort?: string, own = false): Promise<string> {
  if (agent === 'codex') return codexRun(prompt, model, effort, undefined, ['-c', 'web_search="disabled"']);
  if (agent === 'hermes') {
    if (!own) throw new HasTools('hermes');
    const [provider, ...name] = (model ?? '').split(':');
    const said = resultOf(await run('hermes', [...inProfile(profile), 'chat', '--query-file', '-', '--format', 'stream-json', '--source', 'tool',
      '--toolsets', 'web', ...(model ? ['--provider', provider!, '--model', name.join(':')] : [])], tmpdir(), prompt, HERMES_MS));
    if (!said || said.exit_code || typeof said.text !== 'string') throw Error(`hermes: ${said?.error ?? 'no answer'}`);
    return said.text;
  }
  const chosen = model ?? await ownModel();
  const result = resultOf(await run('claude', ['-p', ...BARE, ...(chosen === 'default' ? [] : ['--model', chosen])], tmpdir(), prompt, ANSWER_MS));
  if (!result || result.is_error || typeof result.result !== 'string') throw Error(`claude: ${result?.result ?? 'no answer'}`);
  return result.result;
}

const inProfile = (profile?: string) => (profile ? ['--profile', profile] : []);

/** Hermes keeps each account, with its settings, in a profile. These are the ones besides its own. */
export const profiles = (root = process.env.HERMES_HOME ?? join(homedir(), '.hermes')): Promise<string[]> =>
  readdir(join(root, 'profiles'), { withFileTypes: true })
    .then(all => all.filter(d => d.isDirectory() && PROFILE.test(d.name)).map(d => d.name).sort(), () => []);
export const PROFILE = /^[a-z0-9][\w-]{0,63}$/i;

const HERMES_STEPS: Record<string, string> = { web_search: 'WebSearch', web_extract: 'WebFetch', terminal: 'Bash', read_file: 'Read', search_files: 'Grep', write_file: 'Write', patch: 'Write' };
/** What Hermes is doing, from one of the lines it prints. */
function hermesStep(line: string): string | undefined {
  try {
    const { type, name } = JSON.parse(line);
    return type === 'tool_use' ? stepOf(HERMES_STEPS[name] ?? name) : undefined;
  } catch { return undefined; } // not every line is JSON
}

const RULES = versionOf(answerRule);

/** Hermes, with a conversation for each profile and model: one keeps the model and the tools it started with. `home`: where they are kept, so they go on after the hub restarts. It has the tools the person gave it, or `web` alone; what it finds dangerous it does not do, as nobody is at its terminal. */
export class Hermes {
  private talks = new Map<string, { session: string; at: number }>();
  private readonly run: typeof run;
  private readonly now: () => number;
  private readonly file: string | undefined;
  private readonly web: boolean;
  private loaded: Promise<void> | undefined;

  constructor(start = run, now = Date.now, home?: string, web = false) {
    this.web = web;
    this.run = start;
    this.now = now;
    this.file = home && join(home, 'hermes-sessions.json');
  }

  private async load(): Promise<void> {
    const saved: unknown = this.file && await readFile(this.file, 'utf8').then(text => JSON.parse(text)).catch(() => null);
    for (const [key, talk] of Object.entries((saved ?? {}) as Record<string, { session?: unknown; at?: unknown; rules?: unknown } | null>))
      // It was told the rules when it began: after an update that changes them, another one.
      if (typeof talk?.session === 'string' && typeof talk.at === 'number' && talk.rules === RULES) this.talks.set(key, { session: talk.session, at: talk.at });
  }

  private async save(): Promise<void> {
    if (!this.file) return;
    for (const [key, { at }] of this.talks) if (this.now() - at >= IDLE_MS) this.talks.delete(key);
    await mkdir(join(this.file, '..'), { recursive: true });
    const tmp = `${this.file}.${process.pid}`;
    await writeFile(tmp, JSON.stringify(Object.fromEntries([...this.talks].map(([key, talk]) => [key, { ...talk, rules: RULES }]))), { mode: 0o600 });
    await rename(tmp, this.file);
  }

  /** The next question starts another conversation, with any model. */
  async renew(): Promise<void> {
    await (this.loaded ??= this.load());
    this.talks.clear();
    await this.save();
  }

  async ask(question: string, model?: string, profile?: string, along: Along = {}): Promise<Answer> {
    const effort = along.effort ? ['--reasoning', along.effort] : [];
    await (this.loaded ??= this.load());
    const key = `${profile ?? ''} ${model ?? ''}`;
    const talk = this.talks.get(key);
    const session = talk && this.now() - talk.at < IDLE_MS ? talk.session : undefined;
    const [provider, ...name] = (model ?? '').split(':');
    const args = [...inProfile(profile), 'chat', '--query-file', '-', '--format', 'stream-json', '--source', 'tool', ...effort,
      ...(session ? ['--resume', session] : [...(this.web ? ['--toolsets', 'web'] : []), ...(model ? ['--provider', provider!, '--model', name.join(':')] : [])])];
    const rule = session ? '[Fredo UI: only the JSON object, as before, in the language of this question.]' : answerRule;
    const quiet = new AbortController();
    let silence = setTimeout(() => quiet.abort(), HERMES_MS);
    try {
      const signal = along.signal ? AbortSignal.any([along.signal, quiet.signal]) : quiet.signal;
      const result = resultOf(await this.run('hermes', args, homedir(), `${rule}\nQuestion: ${question}`, HERMES_TASK_MS, signal, line => {
        const doing = hermesStep(line);
        if (!doing) return;
        clearTimeout(silence);
        silence = setTimeout(() => quiet.abort(), HERMES_TOOL_MS);
        along.step?.(doing);
      }));
      if (!result || result.exit_code) throw Error(`hermes: ${result?.error ?? 'no answer'}`);
      this.talks.set(key, { session: result.session_id, at: this.now() });
      await this.save().catch(err => console.error('hermes:', (err as Error).message));
      return { text: result.text, session: result.session_id };
    } catch (err) {
      if (along.signal?.aborted) throw err; // the conversation goes on
      this.talks.delete(key);
      // The conversation is gone from Hermes: a new one.
      if (session && !quiet.signal.aborted && !(err as { killed?: boolean }).killed) return this.ask(question, model, profile, along);
      throw err;
    } finally {
      clearTimeout(silence);
    }
  }
}
