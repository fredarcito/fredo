// The mailbox: every card (show) and question (ask) waits here instead of
// covering the screen. The robot gets the whole mailbox, in order, and opens an
// item when the person taps it. Questions wait until answered or cancelled (no
// time limit unless the caller sets one); cards wait until read, up to
// DEFAULTS.inboxMax of them and DEFAULTS.inboxMaxAgeMs old. The person can mark
// a source "always first". Cards and those marks survive a restart (inbox.json);
// questions do not (their callers hang up with the hub).

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULTS, InboxItem, type AskResult, type Message } from '@fredo/protocol';

export class ConflictError extends Error {
  constructor(id: string) {
    super(`An ask with id "${id}" is already pending`);
    this.name = 'ConflictError';
  }
}

interface PendingAsk {
  resolve: (result: AskResult) => void;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** Stored form: { cards: InboxItem[], priority: string[] } (the "always first" sources). */
const SavedCards = InboxItem.array();

export interface InboxOptions {
  /** Where cards and marks are kept (JSON). Default: memory only. */
  file?: string;
  max?: number;
  maxAgeMs?: number;
  /** For tests. */
  now?: () => number;
}

export class Inbox {
  private readonly items = new Map<string, InboxItem>();
  private readonly asks = new Map<string, PendingAsk>();
  private readonly priority = new Set<string>();
  private readonly onChange: (items: InboxItem[]) => void;
  private readonly file: string | undefined;
  private readonly max: number;
  private readonly maxAgeMs: number;
  private readonly now: () => number;
  private seq = 0;

  constructor(onChange: (items: InboxItem[]) => void, opts: InboxOptions = {}) {
    this.onChange = onChange;
    this.file = opts.file;
    this.max = opts.max ?? DEFAULTS.inboxMax;
    this.maxAgeMs = opts.maxAgeMs ?? DEFAULTS.inboxMaxAgeMs;
    this.now = opts.now ?? Date.now;
    this.load();
  }

  /** In order: questions (first-marked, then oldest), then cards (first-marked, then newest). */
  list(): InboxItem[] {
    this.prune();
    const rank = (i: InboxItem) => (i.kind === 'ask' ? 0 : 2) + (i.priority ? 0 : 1);
    // Arrival order breaks ties (two items in the same millisecond): the map keeps it.
    const all = [...this.items.values()];
    const arrival = new Map(all.map((item, n) => [item.id, n]));
    return all.sort((a, b) => {
      const r = rank(a) - rank(b);
      if (r !== 0) return r;
      const older = a.at.localeCompare(b.at) || arrival.get(a.id)! - arrival.get(b.id)!;
      return a.kind === 'ask' ? older : -older;
    });
  }

  get size(): number {
    return this.list().length;
  }

  /** The person tapped a card's own button. The card stays until whoever put it there changes it. */
  acted: (id: string) => void = () => {};

  /** A card. One with the same source and title replaces the older one; one of the hub's, with an id, only itself. */
  addCard(msg: Message<'show'>, own?: { id: string; action?: string }): InboxItem {
    if (own) this.items.delete(own.id);
    else for (const old of this.items.values()) {
      if (old.kind === 'show' && old.source === msg.source && old.title === msg.title) this.items.delete(old.id);
    }
    const item = this.item('show', own?.id ?? this.nextId('show'), msg.source, msg.title, {
      ...(own?.action !== undefined && { action: own.action }),
      ...(msg.subtitle !== undefined && { subtitle: msg.subtitle }),
    });
    this.items.set(item.id, item);
    this.changed();
    return item;
  }

  /** A question. The promise resolves with the answer, or approved: null when cancelled or timed out. */
  ask(msg: Message<'ask'>): { id: string; result: Promise<AskResult> } {
    const id = msg.id ?? this.nextId('ask');
    if (this.asks.has(id)) throw new ConflictError(id);
    const item = this.item('ask', id, msg.source, msg.title, {
      ...(msg.label !== undefined && { label: msg.label }),
      ...(msg.detail !== undefined && { detail: msg.detail }),
      ...(msg.options !== undefined && { options: msg.options }),
    });
    let resolve!: (r: AskResult) => void;
    const result = new Promise<AskResult>(r => (resolve = r));
    const timer = msg.timeoutMs !== undefined ? setTimeout(() => this.withdraw(id, 'timeout'), msg.timeoutMs) : undefined;
    this.asks.set(id, { resolve, timer });
    this.items.set(id, item);
    this.changed();
    return { id, result };
  }

  /** The person answered a question on a robot; with options, `choice` is the tapped one's index. */
  answer(id: string, approved: boolean, choice?: number): boolean {
    const item = this.items.get(id);
    if (item?.kind === 'show') {
      if (!approved || !item.action) return false;
      this.acted(id);
      return true;
    }
    const options = item?.options;
    if (options && (choice === undefined || !options[choice])) return false; // options need a choice
    const picked = options && choice !== undefined ? options[choice] : undefined;
    return this.settle(id, { id, approved: picked !== undefined ? true : approved, ...(picked !== undefined && { choice: picked }) });
  }

  /** The caller withdraws its question. */
  cancel(id: string): boolean {
    return this.withdraw(id, 'cancelled');
  }

  /** The person read a card. */
  dismiss(id: string): boolean {
    const item = this.items.get(id);
    if (!item || item.kind !== 'show') return false;
    this.items.delete(id);
    this.changed();
    return true;
  }

  /** Mark a source "always first" (or not). */
  setPriority(source: string, on: boolean): void {
    if (on === this.priority.has(source)) return;
    if (on) this.priority.add(source);
    else this.priority.delete(source);
    for (const [id, item] of this.items) {
      if ((item.source ?? '') === source) this.items.set(id, { ...item, priority: on });
    }
    this.changed();
  }

  get prioritySources(): string[] {
    return [...this.priority];
  }

  /** Resolve every question with approved: null (shutdown). Cards stay saved. */
  close(): void {
    for (const id of [...this.asks.keys()]) {
      const p = this.asks.get(id)!;
      clearTimeout(p.timer);
      p.resolve({ id, approved: null, reason: 'cancelled' });
    }
    this.asks.clear();
  }

  private withdraw(id: string, reason: 'timeout' | 'cancelled'): boolean {
    return this.settle(id, { id, approved: null, reason });
  }

  private settle(id: string, result: AskResult): boolean {
    const p = this.asks.get(id);
    if (!p) return false;
    clearTimeout(p.timer);
    this.asks.delete(id);
    this.items.delete(id);
    p.resolve(result);
    this.changed();
    return true;
  }

  private item(kind: InboxItem['kind'], id: string, source: string | undefined, title: string, extra: Partial<InboxItem>): InboxItem {
    return {
      id,
      kind,
      ...(source !== undefined && { source }),
      title,
      ...extra,
      at: new Date(this.now()).toISOString(),
      priority: this.priority.has(source ?? ''),
    };
  }

  /** Drop cards that are too old, then the oldest unmarked ones over the limit. */
  private prune(): boolean {
    const cutoff = new Date(this.now() - this.maxAgeMs).toISOString();
    let dropped = false;
    const cards = [...this.items.values()].filter(i => i.kind === 'show');
    for (const c of cards) {
      if (c.at < cutoff) {
        this.items.delete(c.id);
        dropped = true;
      }
    }
    const left = cards.filter(c => this.items.has(c.id)).sort((a, b) => Number(a.priority) - Number(b.priority) || a.at.localeCompare(b.at));
    while (left.length > this.max) {
      this.items.delete(left.shift()!.id);
      dropped = true;
    }
    return dropped;
  }

  private changed(): void {
    this.prune();
    this.save();
    this.onChange(this.list());
  }

  private load(): void {
    if (!this.file) return;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.file, 'utf8'));
    } catch {
      return; // no file yet, or unreadable: start empty
    }
    const saved = (raw ?? {}) as { cards?: unknown; priority?: unknown };
    if (Array.isArray(saved.priority)) for (const s of saved.priority) if (typeof s === 'string') this.priority.add(s);
    const cards = SavedCards.safeParse(saved.cards ?? []);
    if (!cards.success) return;
    for (const c of cards.data) {
      if (c.kind === 'show') this.items.set(c.id, { ...c, priority: this.priority.has(c.source ?? '') });
    }
    this.prune();
  }

  private save(): void {
    if (!this.file) return;
    const cards = [...this.items.values()].filter(i => i.kind === 'show');
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify({ cards, priority: [...this.priority] }, null, 2)}\n`, { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (err) {
      console.warn(`[fredo] could not save the mailbox: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${this.now().toString(36)}-${this.seq}`;
  }
}
