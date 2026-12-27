import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StatusState } from '@fredo/protocol';
import { StatusBoard, type Task } from '../src/status.ts';

describe('StatusBoard (experimental)', () => {
  afterEach(() => vi.useRealTimers());

  const board = (timeoutMs = 1000) => {
    const out: StatusState[] = [];
    return { out, b: new StatusBoard(s => out.push(s), timeoutMs) };
  };

  it('combines sources by priority: alert > listening > thinking', () => {
    const { out, b } = board();
    b.set('a', 'thinking');
    b.set('b', 'alert');
    b.set('c', 'listening');
    expect(b.state).toBe('alert');
    b.set('b', 'idle');
    expect(b.state).toBe('listening');
    b.set('c', 'idle');
    b.set('a', 'idle');
    expect(out).toEqual(['thinking', 'alert', 'listening', 'thinking', 'idle']);
  });

  it('answering is a moment, only when nothing else is going on', () => {
    const { out, b } = board();
    b.set('a', 'thinking');
    b.set('b', 'thinking');
    expect(b.set('a', 'answering')).toBe('thinking'); // b still thinks
    expect(b.set('b', 'answering')).toBe('answering');
    expect(b.state).toBe('idle');
    expect(out).toEqual(['thinking', 'answering']);
  });

  it('turns thinking and listening off after the timeout, but not an alert', () => {
    vi.useFakeTimers();
    const { b } = board(1000);
    b.set('a', 'thinking');
    b.set('b', 'alert');
    b.set('b', 'alert');
    vi.advanceTimersByTime(999);
    b.set('c', 'listening');
    vi.advanceTimersByTime(1);
    expect(b.state).toBe('alert');
    b.seen();
    expect(b.state).toBe('listening');
    vi.advanceTimersByTime(1000);
    expect(b.state).toBe('idle');
  });

  it('keeps the place of each one, and what it did before', () => {
    vi.useFakeTimers();
    const { b } = board(60_000);
    b.set('talk:1:1', 'thinking', { who: 'Claude', own: true, asked: 'los botones' });
    vi.advanceTimersByTime(10);
    b.set('codex:2', 'thinking');
    for (const doing of ['Leyendo a.ts', undefined, 'Editando a.ts', undefined, 'Corriendo las pruebas']) b.step('talk:1:1', doing, 'fredo');
    expect(b.working()).toMatchObject([
      { source: 'talk:1:1', own: true, asked: 'los botones', where: 'fredo', doing: 'Corriendo las pruebas', last: 'Leyendo a.ts · Editando a.ts' }, { source: 'codex:2', who: 'Codex' }]);
    b.close();
  });

  it('takes a task away only when they say so, also when it is over or silent', () => {
    vi.useFakeTimers();
    const out: number[] = [], b = new StatusBoard((_, __, works) => out.push(works!.length), 60_000);
    b.set('talk:1:1', 'thinking', { who: 'Claude', own: true });
    vi.advanceTimersByTime(1);
    b.set('codex:2', 'thinking');
    vi.advanceTimersByTime(1);
    b.set('claude-code:3', 'thinking');
    b.step('claude-code:3', 'Leyendo a.ts');
    b.set('claude-code:3', 'alert');
    expect(b.shows.at(-1)).toMatchObject({ doing: 'Te espera' });
    b.step('claude-code:3', 'Editando a.ts');
    vi.advanceTimersByTime(20 * 60_000); // they went for lunch
    expect(b.state).toBe('idle');
    b.set('talk:1:1', 'idle', { said: 'Listo.' });
    b.set('claude-code:3', 'answering');
    expect(b.shows).toMatchObject([{ source: 'talk:1:1', done: true, said: 'Listo.' }, { source: 'codex:2', who: 'Codex' }, { source: 'claude-code:3', done: true, last: 'Leyendo a.ts · Editando a.ts' }]);
    expect(out.at(-1)).toBe(3);
    b.finish('talk:1:1');
    b.finish('codex:2');
    expect(out.at(-1)).toBe(1);
    b.step('codex:2', 'Leyendo b.ts');
    expect(b.shows).toHaveLength(1);
    b.set('codex:2', 'thinking'); // another turn
    expect(b.shows).toHaveLength(2);
    b.set('codex:2', 'idle'); // a short one leaves no trace
    expect(b.shows).toHaveLength(1);
    vi.advanceTimersByTime(24 * 60 * 60_000);
    expect(b.shows).toEqual([]);
    b.close();
  });

  it('news restarts the timeout', () => {
    vi.useFakeTimers();
    const { b } = board(1000);
    b.set('a', 'thinking');
    vi.advanceTimersByTime(800);
    b.set('a', 'thinking');
    vi.advanceTimersByTime(800);
    expect(b.state).toBe('thinking');
  });
});

describe('what the one that thinks is doing (experimental)', () => {
  afterEach(() => vi.useRealTimers());
  const board = () => {
    vi.useFakeTimers();
    const out: [StatusState, Task | undefined][] = [];
    return { out, last: () => out.at(-1)![1], b: new StatusBoard((s, t) => out.push([s, t]), 600_000) };
  };

  it('tells who, where, what and since when, once a second at most', () => {
    const { out, last, b } = board();
    b.set('claude-code:1', 'thinking', { where: 'fredo' });
    expect(last()).toEqual({ who: 'Claude Code', where: 'fredo', ms: 0, quiet: 0 });
    vi.advanceTimersByTime(300);
    b.step('claude-code:1', 'Leyendo a.ts');
    b.step('claude-code:1', 'Leyendo b.ts');
    expect(out).toHaveLength(1);
    vi.advanceTimersByTime(700);
    expect(out).toHaveLength(2);
    expect(last()).toEqual({ who: 'Claude Code', where: 'fredo', doing: 'Leyendo b.ts', ms: 1000, quiet: 700 });
    b.step('claude-code:1');
    vi.advanceTimersByTime(3000);
    expect(last()!.doing).toBe('Leyendo b.ts');
    vi.advanceTimersByTime(2000);
    expect(last()!.doing).toBeUndefined();
  });

  it('follows the one with the latest news, and counts the others', () => {
    const { last, b } = board();
    b.set('claude-code:1', 'thinking');
    vi.advanceTimersByTime(2000);
    b.set('codex:2', 'thinking');
    b.set('talk:1', 'thinking'); // Fredo himself: the robot they talked to already tells
    vi.advanceTimersByTime(2000);
    expect(last()).toMatchObject({ who: 'Codex', more: 1 });
    b.step('claude-code:1', 'Editando x.ts');
    vi.advanceTimersByTime(2000);
    expect(last()).toMatchObject({ who: 'Claude Code', doing: 'Editando x.ts', more: 1 });
    b.set('claude-code:1', 'answering');
    vi.advanceTimersByTime(2000);
    expect(last()).toMatchObject({ who: 'Codex' });
    expect(last()!.more).toBeUndefined();
  });

  it('a late step does not bring back a turn that is over, but one does after a long silence', () => {
    const { b } = board();
    b.set('claude-code:1', 'thinking');
    b.set('claude-code:1', 'answering');
    b.step('claude-code:1', 'Leyendo a.ts');
    expect(b.state).toBe('idle');
    b.set('claude-code:1', 'thinking');
    vi.advanceTimersByTime(600_000);
    expect(b.state).toBe('idle');
    b.step('claude-code:1', 'Leyendo a.ts');
    expect(b.state).toBe('thinking');
    expect(b.task!.ms).toBe(600_000);
    b.set('claude-code:1', 'thinking'); // another prompt
    expect(b.task).toEqual({ who: 'Claude Code', ms: 0, quiet: 0 });
    b.close();
  });
});
