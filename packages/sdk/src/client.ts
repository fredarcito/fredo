// @fredo/sdk: a thin client of the hub's HTTP API. One method per message of
// the contract; no behavior of its own (the hub and the robot own the rules).

import type {
  AskResult, CancelResult, DeleteResult, Delivery, ErrorResult, MessageInput, MessageType, Module, ModuleInputBody, ModuleList,
  StatusResult, StatusState,
} from '@fredo/protocol';

export const DEFAULT_URL = 'http://127.0.0.1:7777';

export interface FredoOptions {
  /** Hub base URL. Default http://127.0.0.1:7777. */
  url?: string;
  /** Default `source` for every message (e.g. "my-script"); a message's own source wins. */
  source?: string;
  /** Custom fetch (tests, proxies). Default: global fetch. */
  fetch?: typeof fetch;
}

export interface RequestOptions {
  /** Aborting a pending `ask` withdraws it from the robot. */
  signal?: AbortSignal;
}

export type FredoErrorCode = ErrorResult['error'] | 'unreachable' | 'http';

export class FredoError extends Error {
  readonly code: FredoErrorCode;
  readonly status: number | undefined;
  readonly issues: unknown[] | undefined;

  constructor(code: FredoErrorCode, message: string, status?: number, issues?: unknown[]) {
    super(message);
    this.name = 'FredoError';
    this.code = code;
    this.status = status;
    this.issues = issues;
  }
}

export interface Health {
  ok: boolean;
  protocol: number;
  robots: number;
}

type Body<T extends MessageType> = MessageInput<T>;

export interface Fredo {
  /** A card: it waits in Fredo's mailbox (status 'inbox'), even with no robot connected. */
  show(msg: Body<'show'>, opts?: RequestOptions): Promise<Delivery>;
  /**
   * A question: it waits at the top of Fredo's mailbox until the person answers
   * (no time limit unless timeoutMs). approved: null means no decision.
   */
  ask(msg: Body<'ask'>, opts?: RequestOptions): Promise<AskResult>;
  ring(msg: Body<'ring'>, opts?: RequestOptions): Promise<Delivery>;
  list(msg: Body<'list'>, opts?: RequestOptions): Promise<Delivery>;
  record(msg: Body<'record'>, opts?: RequestOptions): Promise<Delivery>;
  focus(msg: Body<'focus'>, opts?: RequestOptions): Promise<Delivery>;
  face(msg: Body<'face'>, opts?: RequestOptions): Promise<Delivery>;
  clear(msg?: Body<'clear'>, opts?: RequestOptions): Promise<Delivery>;
  /** Withdraw a question from the mailbox by id. */
  cancel(id: string, opts?: RequestOptions): Promise<CancelResult>;
  health(opts?: RequestOptions): Promise<Health>;
  /** EXPERIMENTAL. Show a view composed from @fredo/ui's catalog. */
  view(msg: Body<'view'>, opts?: RequestOptions): Promise<Delivery>;
  /** EXPERIMENTAL. Save a view as a module (an app in the dial); same id replaces. */
  saveModule(module: ModuleInputBody, opts?: RequestOptions): Promise<Module>;
  /** EXPERIMENTAL. Every saved module. */
  modules(opts?: RequestOptions): Promise<Module[]>;
  /** EXPERIMENTAL. Delete a saved module by id. */
  deleteModule(id: string, opts?: RequestOptions): Promise<DeleteResult>;
  /**
   * EXPERIMENTAL. What the agent is doing, drawn on Fredo's head: `status('thinking')`,
   * then `status('answering')` or `status('idle')`. Works with no robot connected.
   */
  status(state: StatusState | Body<'status'>, opts?: RequestOptions): Promise<StatusResult>;
}

export function createFredo(options: FredoOptions = {}): Fredo {
  const base = (options.url ?? DEFAULT_URL).replace(/\/+$/, '');
  const doFetch = options.fetch ?? fetch;

  async function call<R>(method: 'GET' | 'POST' | 'DELETE', path: string, body: unknown, opts: RequestOptions = {}): Promise<R> {
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
        ...(opts.signal && { signal: opts.signal }),
      });
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      throw new FredoError('unreachable', `Fredo hub not reachable at ${base}`);
    }
    // A question's answer can take hours: the hub keeps the response alive with
    // spaces before the JSON, so read the whole body and parse it.
    let data: unknown;
    try {
      const text = await res.text();
      data = text.trim() ? JSON.parse(text) : undefined;
    } catch (err) {
      if (opts.signal?.aborted) throw err;
      if (res.ok) throw new FredoError('unreachable', `Fredo hub at ${base} closed the connection before answering`);
    }
    if (res.ok) return data as R;
    const error = data as Partial<ErrorResult> | undefined;
    throw new FredoError(error?.error ?? 'http', `Fredo hub answered ${res.status}${error?.error ? ` (${error.error})` : ''}`, res.status, error?.issues);
  }

  const send = <T extends MessageType>(type: T) => (msg: Body<T>, opts?: RequestOptions) =>
    call<never>('POST', `/${type}`, { ...(options.source !== undefined && { source: options.source }), ...msg }, opts);

  return {
    show: send('show'),
    ask: send('ask'),
    ring: send('ring'),
    list: send('list'),
    record: send('record'),
    focus: send('focus'),
    face: send('face'),
    clear: (msg = {}, opts) => send('clear')(msg, opts),
    cancel: (id, opts) => call('POST', '/cancel', { id }, opts),
    health: opts => call('GET', '/health', undefined, opts),
    view: send('view'),
    saveModule: (module, opts) => call('POST', '/modules', module, opts),
    modules: async opts => (await call<ModuleList>('GET', '/modules', undefined, opts)).modules,
    deleteModule: (id, opts) => call('DELETE', `/modules/${encodeURIComponent(id)}`, undefined, opts),
    status: (state, opts) => send('status')(typeof state === 'string' ? { state } : state, opts) as Promise<StatusResult>,
  };
}
