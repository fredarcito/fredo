// The hub's core, independent of the transport: who is connected, the pending
// ask, the queue and the ask lifecycle (answer, timeout, cancel, superseded).
// Rules: CLAUDE.md, "Comportamiento del contrato".

import type { AskResult, Delivery, Message, MessageType, RobotCommand } from '@fredo/protocol';

/** A connected robot, as the dispatcher sees it. */
export interface RobotLink {
  send(cmd: RobotCommand): void;
}

/** Message types delivered as-is (ask and cancel have their own lifecycle). */
export type DeliverType = Exclude<MessageType, 'ask' | 'cancel'>;

export class NoRobotError extends Error {
  constructor() {
    super('No robot connected');
    this.name = 'NoRobotError';
  }
}

export class ConflictError extends Error {
  constructor(id: string) {
    super(`An ask with id "${id}" is already pending`);
    this.name = 'ConflictError';
  }
}

interface PendingAsk {
  id: string;
  cmd: RobotCommand;
  resolve: (result: AskResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface QueueItem {
  key: string;
  cmd: RobotCommand;
  ask?: PendingAsk;
}

export class Dispatcher {
  private readonly robots = new Set<RobotLink>();
  private readonly asks = new Map<string, PendingAsk>();
  private queue: QueueItem[] = [];
  private current: PendingAsk | null = null;
  private seq = 0;

  get robotCount(): number {
    return this.robots.size;
  }

  /** Id of the ask on screen, if any. */
  get pendingAsk(): string | null {
    return this.current?.id ?? null;
  }

  get queueLength(): number {
    return this.queue.length;
  }

  addRobot(link: RobotLink): void {
    this.robots.add(link);
    if (this.current) link.send(this.current.cmd);
  }

  removeRobot(link: RobotLink): void {
    this.robots.delete(link);
  }

  /** Show a message now, or queue it behind the pending ask. */
  deliver<T extends DeliverType>(type: T, msg: Message<T>): Delivery {
    this.requireRobot();
    const cmd = { ...msg, type, id: this.nextId(type) } as RobotCommand;
    if (this.current) {
      this.enqueue({ key: queueKey(cmd), cmd });
      return { id: cmd.id, status: 'queued' };
    }
    this.broadcast(cmd);
    return { id: cmd.id, status: 'shown' };
  }

  /**
   * Send a command to every robot right away, outside the screen queue
   * (e.g. the saved modules list, which shows nothing by itself).
   */
  sync(cmd: RobotCommand): void {
    this.broadcast(cmd);
  }

  /** Ask a question. The promise resolves with the answer or with approved: null. */
  ask(msg: Message<'ask'>): { id: string; status: Delivery['status']; result: Promise<AskResult> } {
    this.requireRobot();
    const id = msg.id ?? this.nextId('ask');
    if (this.asks.has(id)) throw new ConflictError(id);
    const cmd = { ...msg, type: 'ask', id } as RobotCommand;
    let resolve!: (r: AskResult) => void;
    const result = new Promise<AskResult>(r => (resolve = r));
    const pending: PendingAsk = {
      id,
      cmd,
      resolve,
      timer: setTimeout(() => this.withdraw(id, 'timeout'), msg.timeoutMs),
    };
    this.asks.set(id, pending);
    if (this.current) {
      this.enqueue({ key: queueKey(cmd), cmd, ask: pending });
      return { id, status: 'queued', result };
    }
    this.current = pending;
    this.broadcast(cmd);
    return { id, status: 'shown', result };
  }

  /** A robot answered. Only the ask on screen can be answered. */
  answer(id: string, approved: boolean, from?: RobotLink): boolean {
    const p = this.current;
    if (!p || p.id !== id) return false;
    this.settle(p, { id, approved });
    this.current = null;
    // The answering robot reacts on its own; the others just close the question.
    this.broadcast({ type: 'cancel', id }, from);
    this.advance();
    return true;
  }

  /** The sender withdraws its ask (on screen or queued). */
  cancel(id: string): boolean {
    return this.withdraw(id, 'cancelled');
  }

  /** Resolve every pending ask with approved: null (shutdown). */
  close(): void {
    for (const p of [...this.asks.values()]) this.settle(p, { id: p.id, approved: null, reason: 'cancelled' });
    this.current = null;
    this.queue = [];
  }

  private withdraw(id: string, reason: 'timeout' | 'cancelled'): boolean {
    const p = this.asks.get(id);
    if (!p) return false;
    this.settle(p, { id, approved: null, reason });
    if (this.current === p) {
      this.current = null;
      this.broadcast({ type: 'cancel', id });
      this.advance();
    } else {
      this.queue = this.queue.filter(item => item.ask !== p);
    }
    return true;
  }

  /** FIFO; a newer message of the same type and source replaces the queued one in place. */
  private enqueue(item: QueueItem): void {
    const i = this.queue.findIndex(q => q.key === item.key);
    if (i === -1) {
      this.queue.push(item);
      return;
    }
    const old = this.queue[i]!;
    if (old.ask) this.settle(old.ask, { id: old.ask.id, approved: null, reason: 'superseded' });
    this.queue[i] = item;
  }

  /** After an ask closes, show the queue in order until the next ask. */
  private advance(): void {
    while (!this.current && this.queue.length > 0) {
      const item = this.queue.shift()!;
      if (item.ask) this.current = item.ask;
      this.broadcast(item.cmd);
    }
  }

  private settle(p: PendingAsk, result: AskResult): void {
    clearTimeout(p.timer);
    this.asks.delete(p.id);
    p.resolve(result);
  }

  private broadcast(cmd: RobotCommand, except?: RobotLink): void {
    for (const r of this.robots) if (r !== except) r.send(cmd);
  }

  private requireRobot(): void {
    if (this.robots.size === 0) throw new NoRobotError();
  }

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${Date.now().toString(36)}-${this.seq}`;
  }
}

const queueKey = (cmd: RobotCommand): string => `${cmd.type}\u0000${'source' in cmd ? (cmd.source ?? '') : ''}`;
