// EXPERIMENTAL. What the person says to an agent that is already working ("dile a Claude
// que..."). It waits here until that agent ends the step it is at: a hook of Claude Code or
// Codex asks for it then (packages/hooks/src/told.ts) and the agent goes on knowing it.
// Only the person's voice, or the app, puts something here (assistant.ts).

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface TellsOptions {
  /** There while something waits, so that the hooks need not ask after every step. */
  file?: string | undefined;
  /** It ended without hearing this. */
  lost: (who: string, text: string) => void;
  /** After its turn ends, the hook may still be on its way. */
  graceMs?: number;
  /** A step may be long, but not this long: it was interrupted. */
  lateMs?: number;
}

interface Waiting { who: string; texts: string[]; late: ReturnType<typeof setTimeout>; over?: ReturnType<typeof setTimeout> }

export class Tells {
  private readonly waiting = new Map<string, Waiting>();
  private readonly taken = new Map<string, number>();
  private readonly opts: Required<Omit<TellsOptions, 'file'>> & { file: string | undefined };

  constructor({ file, lost, graceMs = 5000, lateMs = 30 * 60_000 }: TellsOptions) {
    this.opts = { file, lost, graceMs, lateMs };
    this.mark(); // what waited when the hub closed is gone
  }

  add(source: string, who: string, text: string): void {
    const before = this.waiting.get(source);
    if (before) this.clear(before);
    const late = setTimeout(() => this.lose(source), this.opts.lateMs);
    late.unref();
    this.waiting.set(source, { who, texts: [...(before?.texts ?? []), text], late });
    this.mark();
  }

  /** For its hook, once. */
  take(source: string): string[] {
    const mine = this.waiting.get(source);
    if (!mine) return [];
    this.drop(source, mine);
    this.taken.set(source, Date.now());
    return mine.texts;
  }

  /** Something waits for it, or it has just heard it: its turn does not end yet. */
  goesOn(source: string): boolean {
    return this.waiting.has(source) || Date.now() - (this.taken.get(source) ?? 0) < this.opts.graceMs;
  }

  /** Its turn ended. */
  over(source: string): void {
    const mine = this.waiting.get(source);
    if (!mine || mine.over) return;
    mine.over = setTimeout(() => this.lose(source), this.opts.graceMs);
    mine.over.unref();
  }

  close(): void {
    for (const [source, mine] of [...this.waiting]) this.drop(source, mine);
  }

  private lose(source: string): void {
    const mine = this.waiting.get(source);
    if (!mine) return;
    this.drop(source, mine);
    this.opts.lost(mine.who, mine.texts.join('\n'));
  }

  private clear(mine: Waiting): void {
    clearTimeout(mine.late);
    clearTimeout(mine.over);
  }

  private drop(source: string, mine: Waiting): void {
    this.clear(mine);
    this.waiting.delete(source);
    this.mark();
  }

  private mark(): void {
    const { file } = this.opts;
    if (!file) return;
    try {
      if (!this.waiting.size) return rmSync(file, { force: true });
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '');
    } catch (err) {
      console.error('told:', (err as Error).message);
    }
  }
}
