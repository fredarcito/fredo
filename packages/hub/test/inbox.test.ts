import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MESSAGES, type InboxItem } from '@fredo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, Inbox } from '../src/inbox.ts';

const card = (title: string, source?: string) => MESSAGES.show.parse({ title, ...(source && { source }) });
const ask = (body: Record<string, unknown> = {}) => MESSAGES.ask.parse({ title: '¿Aprobar?', ...body });

let changes: InboxItem[][];
let now: number;
let inbox: Inbox;

beforeEach(() => {
  vi.useFakeTimers();
  changes = [];
  now = Date.parse('2026-12-10T20:00:00Z');
  inbox = new Inbox(items => changes.push(items), { now: () => now });
});
afterEach(() => vi.useRealTimers());

const later = (ms: number) => {
  now += ms;
};
const titles = () => inbox.list().map(i => i.title);

describe('Inbox', () => {
  it('keeps cards until read, newest first, and tells every change', () => {
    const a = inbox.addCard(card('Build listo'));
    later(1000);
    inbox.addCard(card('Tests verdes'));
    expect(titles()).toEqual(['Tests verdes', 'Build listo']);
    expect(changes).toHaveLength(2);
    expect(inbox.dismiss(a.id)).toBe(true);
    expect(titles()).toEqual(['Tests verdes']);
    expect(inbox.dismiss(a.id)).toBe(false);
  });

  it('replaces a card with the same source and title', () => {
    inbox.addCard(card('Claude terminó', 'claude-code:s1'));
    inbox.addCard(card('Claude terminó', 'claude-code:s2'));
    later(1000);
    inbox.addCard(card('Claude terminó', 'claude-code:s1'));
    expect(inbox.list().map(i => i.source)).toEqual(['claude-code:s1', 'claude-code:s2']);
  });

  it('puts questions first, oldest first, and waits for the answer with no time limit', async () => {
    inbox.addCard(card('Build listo'));
    const first = inbox.ask(ask({ id: 'q1', title: 'Primero' }));
    later(1000);
    inbox.ask(ask({ id: 'q2', title: 'Segundo' }));
    expect(titles()).toEqual(['Primero', 'Segundo', 'Build listo']);
    vi.advanceTimersByTime(24 * 3_600_000); // no default timeout
    expect(inbox.answer('q1', true)).toBe(true);
    expect(await first.result).toEqual({ id: 'q1', approved: true });
    expect(titles()).toEqual(['Segundo', 'Build listo']);
    expect(inbox.answer('q1', false)).toBe(false);
  });

  it('answers a question with options only with one of them', async () => {
    const q = inbox.ask(ask({ id: 'q3', title: '¿Dónde?', options: ['GitHub', 'Linear'] }));
    expect(changes.at(-1)?.[0]?.options).toEqual(['GitHub', 'Linear']);
    expect(inbox.answer('q3', true)).toBe(false); // no choice
    expect(inbox.answer('q3', true, 5)).toBe(false); // no such option
    expect(inbox.answer('q3', false, 1)).toBe(true);
    expect(await q.result).toEqual({ id: 'q3', approved: true, choice: 'Linear' });
  });

  it('times a question out only when the caller asks for it', async () => {
    const q = inbox.ask(ask({ timeoutMs: 5000 }));
    vi.advanceTimersByTime(5000);
    expect(await q.result).toMatchObject({ approved: null, reason: 'timeout' });
    expect(inbox.size).toBe(0);
  });

  it('withdraws a cancelled question and rejects a duplicate id', async () => {
    const q = inbox.ask(ask({ id: 'mine' }));
    expect(() => inbox.ask(ask({ id: 'mine' }))).toThrow(ConflictError);
    expect(inbox.cancel('mine')).toBe(true);
    expect(await q.result).toMatchObject({ approved: null, reason: 'cancelled' });
    expect(inbox.cancel('mine')).toBe(false);
  });

  it('puts "always first" sources on top, cards and questions alike', () => {
    inbox.addCard(card('Deploy falló', 'deploy-bot'));
    later(1000);
    inbox.addCard(card('Build listo', 'ci'));
    inbox.ask(ask({ id: 'q1', title: 'Pregunta', source: 'claude-code' }));
    inbox.ask(ask({ id: 'q2', title: 'Urgente', source: 'deploy-bot' }));
    inbox.setPriority('deploy-bot', true);
    expect(titles()).toEqual(['Urgente', 'Pregunta', 'Deploy falló', 'Build listo']);
    expect(inbox.list()[0]).toMatchObject({ priority: true });
    later(1000);
    inbox.addCard(card('Otro deploy', 'deploy-bot'));
    expect(inbox.list().find(i => i.title === 'Otro deploy')).toMatchObject({ priority: true });
    inbox.setPriority('deploy-bot', false);
    expect(inbox.list().every(i => !i.priority)).toBe(true);
  });

  it('drops cards older than the limit, and the oldest unmarked ones over the count', () => {
    const small = new Inbox(() => {}, { now: () => now, max: 2, maxAgeMs: 60_000 });
    small.addCard(card('a'));
    later(1000);
    small.addCard(card('b'));
    later(1000);
    small.addCard(card('c'));
    expect(small.list().map(i => i.title)).toEqual(['c', 'b']);
    later(60_001);
    expect(small.size).toBe(0);
  });

  it('keeps cards and marks in a file, but not questions', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fredo-inbox-'));
    try {
      const file = join(dir, 'inbox.json');
      const a = new Inbox(() => {}, { file, now: () => now });
      a.addCard(card('Build listo', 'ci'));
      a.setPriority('ci', true);
      a.ask(ask({ id: 'q' }));
      expect(JSON.parse(readFileSync(file, 'utf8')).cards).toHaveLength(1);
      a.close();
      const b = new Inbox(() => {}, { file, now: () => now });
      expect(b.list()).toEqual([expect.objectContaining({ title: 'Build listo', priority: true })]);
      expect(b.prioritySources).toEqual(['ci']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
