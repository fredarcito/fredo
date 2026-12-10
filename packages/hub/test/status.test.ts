import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StatusState } from '@fredo/protocol';
import { StatusBoard } from '../src/status.ts';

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
