// One Codex conversation for Fredo, kept open through `codex app-server`: the person's own
// Codex, with their settings, connectors and ChatGPT apps, in their home folder. It goes on
// between questions, also after the hub restarts, until two hours without them (as Claude
// Code's, warm.ts). It only looks: the sandbox is read-only, and whatever Codex asks leave
// for is declined, because what they say is misheard at times and nobody confirms it here.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { answerRule } from './answers.ts';
import { ANSWER_MS, CLIENT, where } from './programs.ts';
import { type Along, type Answer, IDLE_MS, cleanEnv, stepOf } from './warm.ts';

type Start = () => ChildProcessWithoutNullStreams;
interface Options { answerMs?: number; idleMs?: number; start?: Start; now?: () => number }
/** What the person has in Codex, or chose here for this question. */
export interface Using { model?: string | undefined; effort?: string | undefined }

const startCodex: Start = () => spawn(where('codex'), ['app-server'], { cwd: homedir(), env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] });

/** `writes`: an app of ChatGPT asks before it changes something, and the answer here is no. */
const SETTINGS = {
  cwd: homedir(), sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user',
  config: { 'apps._default.default_tools_approval_mode': 'writes' },
  developerInstructions: `${answerRule}\nHere you can only read: you cannot send, create, change or delete anything outside of Fredo's own orders. If they ask for that, say so in "text"; never say it was done.`,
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

/** One of the things Codex does, in the words of warm.ts. */
export function doing(item: { type?: string; server?: string; appContext?: { appName?: string | null } | null }): string | undefined {
  switch (item.type) {
    case 'webSearch': return stepOf('WebSearch');
    case 'commandExecution': return stepOf('Bash');
    case 'collabAgentToolCall': return stepOf('Agent');
    case 'mcpToolCall': return item.appContext?.appName ? `Consultando ${item.appContext.appName}` : stepOf(`mcp__${item.server}__`);
  }
  return undefined;
}

const live = new Set<ChildProcessWithoutNullStreams>();
process.once('exit', () => { for (const child of live) child.kill(); });

interface Turn { resolve: (a: Answer) => void; reject: (e: Error) => void; step?: Along['step']; said?: string; timer: NodeJS.Timeout }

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
  private loaded = false;
  private idle: NodeJS.Timeout | undefined;
  private readonly file: string;
  private readonly answerMs: number;
  private readonly idleMs: number;
  private readonly start: Start;
  private readonly now: () => number;

  constructor(home: string, { answerMs = ANSWER_MS, idleMs = IDLE_MS, start = startCodex, now = Date.now }: Options = {}) {
    this.file = join(home, 'codex-session.json');
    this.answerMs = answerMs;
    this.idleMs = idleMs;
    this.start = start;
    this.now = now;
  }

  async ask(question: string, { model, effort }: Using = {}, { step, signal }: Along = {}): Promise<Answer> {
    if (this.busy) throw Error('busy');
    this.busy = true;
    let abort: (() => void) | undefined;
    try {
      if (!this.loaded) await this.load();
      signal?.throwIfAborted();
      // Checked against the clock too: timers stand still while the Mac sleeps.
      if (this.thread && this.now() - this.at >= this.idleMs) await this.renew();
      const answer = await new Promise<Answer>((resolve, reject) => {
        // Stuck, or not wanted any more: this process goes, and the next question resumes the conversation.
        const drop = (why: string) => { reject(Error(why)); this.stop(); };
        const turn: Turn = { resolve, reject, step, timer: setTimeout(() => drop('timeout'), this.answerMs) };
        this.turn = turn;
        abort = () => drop('cancelled');
        signal?.addEventListener('abort', abort, { once: true });
        this.open().then(threadId => this.turn === turn ? this.call('turn/start', {
          threadId, input: [{ type: 'text', text: question, text_elements: [] }], ...(model && { model }), ...(effort && { effort }),
        }) : undefined).catch(reject);
      });
      this.at = this.now();
      this.armIdle();
      await this.save().catch(err => console.error('codex:', (err as Error).message));
      return answer;
    } finally {
      clearTimeout(this.turn?.timer);
      this.turn = undefined;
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
        await this.call('thread/resume', { threadId: this.thread, excludeTurns: true, ...SETTINGS });
        return this.thread;
      } catch (err) {
        if (this.child !== child) throw err;
        this.thread = undefined; // it is gone from Codex: a new one
      }
    }
    const { thread } = await this.call('thread/start', SETTINGS);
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

  private read({ id, method, params, result, error }: any): void {
    if (method && id !== undefined) {
      this.write(NO[method] ? { id, result: NO[method] } : { id, error: { code: -32601, message: 'Fredo does not do this' } });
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
    if (!this.turn || params?.threadId !== this.thread) return;
    this.turn.timer.refresh();
    if (method === 'item/started') {
      const what = doing(params.item);
      if (what) this.turn.step?.(what);
    } else if (method === 'item/completed' && params.item.type === 'agentMessage' && params.item.phase !== 'commentary') {
      this.turn.said = params.item.text;
    } else if (method === 'turn/completed') {
      const { status, error: why } = params.turn;
      if (status === 'completed' && this.turn.said) this.turn.resolve({ text: this.turn.said, session: this.thread! });
      else this.turn.reject(Error(`codex: ${why?.message ?? status}`));
    }
  }

  private ended(err: Error): void {
    this.opening = undefined;
    for (const { reject } of this.calls.values()) reject(err);
    this.calls.clear();
    this.turn?.reject(err);
  }

  /** Ends the conversation, and closes Codex, after two hours without questions. */
  private armIdle(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.busy) this.armIdle();
      else void this.renew();
    }, Math.max(0, this.at + this.idleMs - this.now()));
    this.idle.unref();
  }

  private async renew(): Promise<void> {
    this.thread = undefined;
    this.at = 0;
    this.stop();
    await rm(this.file, { force: true });
  }

  private async load(): Promise<void> {
    this.loaded = true;
    const { session, at } = await readFile(this.file, 'utf8').then(text => JSON.parse(text) ?? {}).catch(() => ({}));
    if (typeof session !== 'string' || typeof at !== 'number' || this.now() - at >= this.idleMs) return;
    this.thread = session;
    this.at = at;
  }

  private async save(): Promise<void> {
    await mkdir(join(this.file, '..'), { recursive: true });
    const tmp = `${this.file}.${process.pid}`;
    await writeFile(tmp, JSON.stringify({ session: this.thread, at: this.at }), { mode: 0o600 });
    await rename(tmp, this.file);
  }
}
