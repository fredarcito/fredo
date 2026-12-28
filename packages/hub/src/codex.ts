// One Codex conversation for Fredo, kept open through `codex app-server`: the person's own
// Codex, with their settings, connectors and ChatGPT apps, in their home folder. It goes on
// between questions, also after the hub restarts, until a day without them (as Claude
// Code's, warm.ts). It may do what it does in its own app: what it asks leave for goes to
// the person, on Fredo. Without `allow` it only looks, and the answer to all of it is no.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { answerRule, versionOf } from './answers.ts';
import { ANSWER_MS, CLIENT, where } from './programs.ts';
import { type Along, type Answer, IDLE_MS, OPEN_MS, READY_MS, cleanEnv, stepOf } from './warm.ts';

type Start = () => ChildProcessWithoutNullStreams;
interface Options { allow?: Allow | undefined; answerMs?: number; idleMs?: number; start?: Start; now?: () => number }
/** What the person has in Codex, or chose here for this question. */
export interface Using { model?: string | undefined; effort?: string | undefined }

const startCodex: Start = () => spawn(where('codex'), ['app-server'], { cwd: homedir(), env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] });

/** What the person is asked: whole, as they approve what they read. `mac`: it stays on this Mac, and one yes is for all of that (leave.ts). */
export interface Leave { title: string; detail: string; mac?: true }
/** `asking`: called if the person has to be asked. */
export type Allow = (leave: Leave, signal: AbortSignal, asking?: () => void) => Promise<boolean>;

/** `writes`: an app of ChatGPT asks before it changes something. What they say is misheard at times, so they see it first. */
const OWN = {
  cwd: homedir(), approvalsReviewer: 'user', developerInstructions: answerRule,
  config: { 'apps._default.default_tools_approval_mode': 'writes' },
};
const LOOKING = {
  ...OWN, sandbox: 'read-only', approvalPolicy: 'on-request',
  developerInstructions: `${answerRule}\nIn this conversation you can only read: you cannot send, create, change or delete anything outside of Fredo's own orders. If they ask for that, say so in "text"; never say it was done.`,
};

/** How to say no to each thing it may ask for. */
const NO: Record<string, object> = {
  'item/commandExecution/requestApproval': { decision: 'decline' },
  'item/fileChange/requestApproval': { decision: 'decline' },
  'item/permissions/requestApproval': { permissions: {}, scope: 'turn' },
  'item/tool/requestUserInput': { answers: {} },
  'mcpServer/elicitation/request': { action: 'decline', content: null, _meta: null },
  execCommandApproval: { decision: 'denied' },
  applyPatchApproval: { decision: 'denied' },
};

/** Its hands on this Mac: they ask again before each click. */
const HANDS = new Set(['computer-use', 'browser-use']);

const LONG = 700;
const written = (value: unknown) => {
  const all = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
  return all.length > LONG ? `${all.slice(0, LONG)}… (${all.length} caracteres en total)` : all;
};
/** What it asks leave for, for a person, and how to say yes. Undefined: it is not a yes or no. `paths`: the files it wants to change. */
export function leaveOf(method: string, params: any, paths: string[] = []): { leave: Leave; yes: object } | undefined {
  const lines = (...all: unknown[]) => all.filter(line => typeof line === 'string' && line).join('\n').slice(0, 3900);
  switch (method) {
    case 'item/commandExecution/requestApproval': {
      const inside = /^\S*sh -l?c '([^']*)'$/.exec(params.command ?? '')?.[1];
      const network = params.networkApprovalContext && `Conectarse a ${params.networkApprovalContext.host}`;
      const what = lines(network, inside ?? params.command);
      return what ? { leave: { title: network ? '¿Conectarse?' : '¿Ejecutar?', detail: lines(what, params.cwd), mac: true }, yes: { decision: 'accept' } } : undefined;
    }
    case 'item/fileChange/requestApproval':
      return paths.length || params.reason ? { leave: { title: '¿Cambiar archivos?', detail: lines(...paths, params.grantRoot, params.reason), mac: true }, yes: { decision: 'accept' } } : undefined;
    case 'item/permissions/requestApproval':
      return { leave: { title: '¿Dar acceso?', detail: lines(params.reason, JSON.stringify(params.permissions)), mac: true }, yes: { permissions: params.permissions, scope: 'turn' } };
    case 'mcpServer/elicitation/request': {
      // A form to fill in, or a page to open, is not for two buttons.
      if (params.mode === 'url' || Object.keys(params.requestedSchema?.properties ?? {}).length) return undefined;
      const { connector_id: from, connector_name: app, tool_params: raw = {}, tool_params_display: shown } = params._meta ?? {};
      const name = from === 'computer-use' && Array.isArray(shown) && shown.find((p: any) => p.name === 'app')?.value;
      if (name) return { leave: { title: `¿Usar ${name}?`.slice(0, 60), detail: '', mac: true }, yes: { action: 'accept', content: {}, _meta: null } };
      const given = Array.isArray(shown) ? shown.filter((p: any) => p.name !== 'response_fields').map((p: any) => [p.display_name ?? p.name, p.value]) : Object.entries(raw);
      return {
        leave: { title: `¿Usar ${app ?? params.serverName}?`.slice(0, 60), detail: lines(params.message, ...given.map(([name, value]: any) => `${name}: ${written(value)}`)), ...(HANDS.has(from) && { mac: true as const }) },
        yes: { action: 'accept', content: {}, _meta: null },
      };
    }
  }
  return undefined;
}

/** One of the things Codex does, in the words of warm.ts. */
export function doing(item: { type?: string; server?: string; appContext?: { appName?: string | null } | null }): string | undefined {
  switch (item.type) {
    case 'webSearch': return stepOf('WebSearch');
    case 'commandExecution': return stepOf('Bash');
    case 'fileChange': return stepOf('Write');
    case 'collabAgentToolCall': return stepOf('Agent');
    case 'mcpToolCall': return item.appContext?.appName ? `Consultando ${item.appContext.appName}` : stepOf(`mcp__${item.server}__`);
  }
  return undefined;
}

const live = new Set<ChildProcessWithoutNullStreams>();
process.once('exit', () => { for (const child of live) child.kill(); });

interface Turn { resolve: (a: Answer) => void; reject: (e: Error) => void; step?: Along['step']; words?: Along['words']; said?: string; writing?: string | undefined; told?: boolean; timer: NodeJS.Timeout; over: AbortController; asking: number; id?: string }

/** The longest that a new question waits for the turn before to close. */
const CLOSE_MS = 3000;

export class CodexSession {
  private child: ChildProcessWithoutNullStreams | undefined;
  /** The thread, once this process has it open. */
  private opening: Promise<string> | undefined;
  private calls = new Map<number, { resolve: (result: any) => void; reject: (e: Error) => void }>();
  private id = 0;
  private turn: Turn | undefined;
  private busy = false;
  private thread: string | undefined;
  private at = 0;
  private loading: Promise<void> | undefined;
  /** The last turn, answered but not closed yet. */
  private closing: { over: Promise<void>; end: () => void } | undefined;
  private idle: NodeJS.Timeout | undefined;
  /** The files each change of this turn is about. */
  private changes = new Map<string, string[]>();
  private readonly allow: Allow | undefined;
  private readonly settings: typeof OWN;
  /** Which rules it goes by. */
  private readonly rules: string;
  private readonly file: string;
  private readonly answerMs: number;
  private readonly idleMs: number;
  private readonly start: Start;
  private readonly now: () => number;

  constructor(home: string, { allow, answerMs = ANSWER_MS, idleMs = IDLE_MS, start = startCodex, now = Date.now }: Options = {}) {
    this.file = join(home, 'codex-session.json');
    this.allow = allow;
    this.settings = allow ? OWN : LOOKING;
    this.rules = versionOf(this.settings.developerInstructions);
    this.answerMs = answerMs;
    this.idleMs = idleMs;
    this.start = start;
    this.now = now;
  }

  /** Tells it something while it works. False: it is not at anything. */
  async tell(text: string): Promise<boolean> {
    const expectedTurnId = this.turn?.id;
    if (!expectedTurnId) return false;
    this.turn!.told = true;
    return this.call('turn/steer', { threadId: this.thread, input: [{ type: 'text', text, text_elements: [] }], expectedTurnId }).then(() => true, () => false);
  }

  get running(): string | undefined { return this.thread; }

  /** They are about to ask: opens it now, for it takes seconds to bring its connectors. */
  async ready(): Promise<void> {
    if (this.busy || this.child) return;
    await this.load();
    if (!this.busy && this.thread && this.now() - this.at >= this.idleMs) await this.renew();
    if (this.busy || this.child) return;
    await this.open();
    if (this.busy) return;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => { if (!this.busy) this.stop(); }, READY_MS);
    this.idle.unref();
  }

  async ask(question: string, { model, effort }: Using = {}, { step, words, signal }: Along = {}): Promise<Answer> {
    if (this.busy) throw Error('busy');
    this.busy = true;
    let abort: (() => void) | undefined;
    try {
      await this.load();
      // Codex takes one turn at a time.
      if (this.closing) await Promise.race([this.closing.over, new Promise(resolve => setTimeout(resolve, CLOSE_MS).unref())]);
      this.closing = undefined;
      signal?.throwIfAborted();
      // Checked against the clock too: timers stand still while the Mac sleeps.
      if (this.thread && this.now() - this.at >= this.idleMs) await this.renew();
      const answer = await new Promise<Answer>((resolve, reject) => {
        // Stuck, or not wanted any more: this process goes, and the next question resumes the conversation.
        const drop = (why: string) => { reject(Error(why)); this.stop(); };
        const turn: Turn = { resolve, reject, step, words, over: new AbortController(), asking: 0, timer: setTimeout(() => {
          if (turn.asking) turn.timer.refresh(); // the person takes the time they need
          else drop('timeout');
        }, this.answerMs) };
        this.turn = turn;
        abort = () => drop('cancelled');
        signal?.addEventListener('abort', abort, { once: true });
        this.open().then(threadId => this.turn === turn ? this.call('turn/start', {
          threadId, input: [{ type: 'text', text: question, text_elements: [] }], ...(model && { model }), ...(effort && { effort }),
        }).then(started => { turn.id = started?.turn?.id; }) : undefined).catch(reject);
      });
      this.at = this.now();
      this.armIdle();
      await this.save().catch(err => console.error('codex:', (err as Error).message));
      return answer;
    } finally {
      clearTimeout(this.turn?.timer);
      this.turn?.over.abort();
      this.turn = undefined;
      this.changes.clear();
      this.busy = false;
      if (abort) signal?.removeEventListener('abort', abort);
    }
  }

  stop(): void {
    clearTimeout(this.idle);
    const child = this.child;
    this.child = undefined;
    this.ended(Error('codex stopped'));
    child?.kill();
  }

  /** The conversation, open in a running Codex. */
  private open(): Promise<string> {
    if (this.child && this.opening) return this.opening;
    const child = this.child = this.start();
    let text = '', complaint = '';
    child.stdout.setEncoding('utf8').on('data', (piece: string) => {
      if (this.child !== child) return;
      const lines = (text += piece).split('\n');
      text = lines.pop()!;
      for (const line of lines) {
        let message;
        try { message = JSON.parse(line); } catch { continue; } // not every line is JSON
        this.read(message);
      }
    });
    child.stderr.setEncoding('utf8').on('data', (piece: string) => { complaint = piece.trim().slice(-300); });
    child.stdin.on('error', () => {});
    const gone = (err: Error) => {
      live.delete(child);
      if (this.child !== child) return;
      this.child = undefined;
      this.ended(err);
    };
    child.on('error', gone);
    child.on('exit', () => gone(Error(`codex exited${complaint && `: ${complaint}`}`)));
    live.add(child);
    const opening = this.opening = this.begin();
    // A failed start is not kept: the next question tries again.
    opening.catch(() => { if (this.opening === opening) this.opening = undefined; });
    return opening;
  }

  private async begin(): Promise<string> {
    await this.call('initialize', { clientInfo: CLIENT, capabilities: { experimentalApi: true } });
    this.write({ method: 'initialized', params: {} });
    if (this.thread) {
      const child = this.child;
      try {
        await this.call('thread/resume', { threadId: this.thread, excludeTurns: true, ...this.settings });
        return this.thread;
      } catch (err) {
        if (this.child !== child) throw err;
        this.thread = undefined; // it is gone from Codex: a new one
      }
    }
    const { thread } = await this.call('thread/start', this.settings);
    this.at = this.now();
    return this.thread = thread.id as string;
  }

  private write(message: object): void {
    this.child?.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private call(method: string, params: object): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.child) return reject(Error('codex stopped'));
      const id = ++this.id;
      this.calls.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }

  /** Codex asks for something. Only the person's tap on "Aprobar" is a yes, now or the one they gave for all of the Mac. */
  private async answer(id: unknown, method: string, params: any): Promise<void> {
    if (!NO[method]) return this.write({ id, error: { code: -32601, message: 'Fredo does not do this' } });
    const { turn, child } = this, asked = leaveOf(method, params ?? {}, this.changes.get(params?.itemId));
    let yes = false;
    if (this.allow && turn && asked) {
      turn.asking++;
      yes = await this.allow(asked.leave, turn.over.signal, () => turn.step?.('Esperando tu permiso')).catch(() => false);
      turn.asking--;
      turn.timer.refresh();
      if (this.child !== child) return; // that Codex is gone
    }
    this.write({ id, result: yes ? asked!.yes : NO[method] });
  }

  private read({ id, method, params, result, error }: any): void {
    if (method && id !== undefined) {
      void this.answer(id, method, params);
      return;
    }
    if (id !== undefined) {
      const call = this.calls.get(id);
      this.calls.delete(id);
      if (error) call?.reject(Error(`codex: ${error.message}`));
      else call?.resolve(result);
      return;
    }
    // Its helpers talk in threads of their own.
    if (params?.threadId !== this.thread) return;
    if (this.closing) {
      if (method === 'turn/completed') this.closing.end();
      return;
    }
    if (!this.turn) return;
    this.turn.timer.refresh();
    if (method === 'item/started') {
      if (params.item.type === 'fileChange') this.changes.set(params.item.id, (params.item.changes ?? []).map((change: any) => String(change.path)));
      const what = doing(params.item);
      if (what) this.turn.step?.(what);
      if (params.item.type === 'agentMessage') this.turn.writing = params.item.phase === 'commentary' ? undefined : '';
    } else if (method === 'item/agentMessage/delta') {
      if (this.turn.writing !== undefined) this.turn.words?.(this.turn.writing += params.delta);
    } else if (method === 'item/completed' && params.item.type === 'agentMessage' && params.item.phase !== 'commentary') {
      this.turn.said = params.item.text;
      // Its last word: closing the turn takes it almost half a second more. Not if they told it something meanwhile.
      if (params.item.phase === 'final_answer' && params.item.text && !this.turn.told) {
        let end = () => {};
        this.closing = { over: new Promise<void>(resolve => { end = resolve; }), end: () => end() };
        this.turn.resolve({ text: params.item.text, session: this.thread! });
      }
    } else if (method === 'turn/completed') {
      const { status, error: why } = params.turn;
      if (status === 'completed' && this.turn.said) this.turn.resolve({ text: this.turn.said, session: this.thread! });
      else this.turn.reject(Error(`codex: ${why?.message ?? status}`));
    }
  }

  private ended(err: Error): void {
    this.opening = undefined;
    this.closing?.end();
    this.closing = undefined;
    for (const { reject } of this.calls.values()) reject(err);
    this.calls.clear();
    this.turn?.reject(err);
  }

  /** Closes Codex after a while without questions, and ends the conversation if that long is all it lasts. */
  private armIdle(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.busy) this.armIdle();
      else if (this.idleMs <= OPEN_MS) void this.renew();
      else this.stop();
    }, Math.max(0, this.at + Math.min(this.idleMs, OPEN_MS) - this.now()));
    this.idle.unref();
  }

  /** The next question starts another conversation. */
  async renew(): Promise<void> {
    this.thread = undefined;
    this.at = 0;
    this.stop();
    await rm(this.file, { force: true });
  }

  private load(): Promise<void> {
    return this.loading ??= this.recall();
  }
  private async recall(): Promise<void> {
    const { session, at, own, rules } = await readFile(this.file, 'utf8').then(text => JSON.parse(text) ?? {}).catch(() => ({}));
    if (typeof session !== 'string' || typeof at !== 'number' || this.now() - at >= this.idleMs) return;
    // It keeps the permissions and the rules it began with: after an update that changes them, another one.
    if (!!own !== !!this.allow || rules !== this.rules) return;
    this.thread = session;
    this.at = at;
  }

  private async save(): Promise<void> {
    await mkdir(join(this.file, '..'), { recursive: true });
    const tmp = `${this.file}.${process.pid}`;
    await writeFile(tmp, JSON.stringify({ session: this.thread, at: this.at, rules: this.rules, ...(this.allow && { own: true }) }), { mode: 0o600 });
    await rename(tmp, this.file);
  }
}
