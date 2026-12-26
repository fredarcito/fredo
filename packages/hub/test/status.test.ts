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
