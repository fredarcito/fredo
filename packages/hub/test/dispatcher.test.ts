import type { RobotCommand } from '@fredo/protocol';
import { MESSAGES } from '@fredo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, Dispatcher, NoRobotError, type RobotLink } from '../src/dispatcher.ts';

class FakeRobot implements RobotLink {
  sent: RobotCommand[] = [];
  send(cmd: RobotCommand) {
    this.sent.push(cmd);
  }
  get types() {
    return this.sent.map(c => c.type);
  }
}

const show = (title: string, source?: string) => MESSAGES.show.parse({ title, ...(source && { source }) });
const ask = (body: Record<string, unknown> = {}) => MESSAGES.ask.parse({ title: '¿Aprobar?', ...body });

let d: Dispatcher;
let robot: FakeRobot;

beforeEach(() => {
  vi.useFakeTimers();
  d = new Dispatcher();
  robot = new FakeRobot();
  d.addRobot(robot);
});
afterEach(() => vi.useRealTimers());

describe('Dispatcher', () => {
  it('refuses to deliver without robots', () => {
    const empty = new Dispatcher();
    expect(() => empty.deliver('show', show('x'))).toThrow(NoRobotError);
    expect(() => empty.ask(ask())).toThrow(NoRobotError);
  });

  it('shows messages right away when no ask is pending', () => {
    expect(d.deliver('show', show('hola')).status).toBe('shown');
    expect(robot.sent[0]).toMatchObject({ type: 'show', title: 'hola', duration: 8000 });
  });

  it('resolves an ask with the robot answer', async () => {
    const { id, result } = d.ask(ask());
    expect(robot.sent[0]).toMatchObject({ type: 'ask', id });
    expect(d.answer(id, true, robot)).toBe(true);
    await expect(result).resolves.toEqual({ id, approved: true });
    expect(d.pendingAsk).toBeNull();
  });

  it('closes the question on the other robots when one answers', () => {
    const other = new FakeRobot();
    d.addRobot(other);
    const { id } = d.ask(ask());
    d.answer(id, false, robot);
    expect(robot.types).toEqual(['ask']);
    expect(other.sent.at(-1)).toEqual({ type: 'cancel', id });
  });

  it('times out with approved: null and closes the question without reaction', async () => {
    const { id, result } = d.ask(ask({ timeoutMs: 5000 }));
    vi.advanceTimersByTime(4999);
    expect(d.pendingAsk).toBe(id);
    vi.advanceTimersByTime(1);
    await expect(result).resolves.toEqual({ id, approved: null, reason: 'timeout' });
    expect(robot.sent.at(-1)).toEqual({ type: 'cancel', id });
  });

  it('defaults the timeout to 120 s', async () => {
    const { result } = d.ask(ask());
    vi.advanceTimersByTime(119_999);
    let done = false;
    void result.then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    vi.advanceTimersByTime(1);
    await expect(result).resolves.toMatchObject({ approved: null, reason: 'timeout' });
  });

  it('queues messages behind a pending ask and shows them in order after the answer', () => {
    const { id } = d.ask(ask());
    expect(d.deliver('show', show('a')).status).toBe('queued');
    expect(d.deliver('ring', MESSAGES.ring.parse({ value: 0.5 })).status).toBe('queued');
    expect(robot.types).toEqual(['ask']);
    d.answer(id, true, robot);
    expect(robot.types).toEqual(['ask', 'show', 'ring']);
  });

  it('keeps only the last queued message of the same type and source, in place', () => {
    const { id } = d.ask(ask());
    d.deliver('show', show('a1', 'ci'));
    d.deliver('ring', MESSAGES.ring.parse({ value: 0.1 }));
    d.deliver('show', show('b', 'mail'));
    d.deliver('show', show('a2', 'ci'));
    expect(d.queueLength).toBe(3);
    d.answer(id, true, robot);
    expect(robot.sent.slice(1).map(c => ('title' in c ? c.title : c.type))).toEqual(['a2', 'ring', 'b']);
  });

  it('queues asks and shows the next one after the answer', async () => {
    const first = d.ask(ask({ source: 'a' }));
    const second = d.ask(ask({ source: 'b' }));
    expect(second.status).toBe('queued');
    d.answer(first.id, true, robot);
    expect(d.pendingAsk).toBe(second.id);
    expect(robot.sent.at(-1)).toMatchObject({ type: 'ask', id: second.id });
    d.answer(second.id, false, robot);
    await expect(second.result).resolves.toEqual({ id: second.id, approved: false });
  });

  it('supersedes a queued ask from the same source', async () => {
    d.ask(ask({ source: 'x' }));
    const older = d.ask(ask({ source: 'claude-code' }));
    const newer = d.ask(ask({ source: 'claude-code' }));
    await expect(older.result).resolves.toEqual({ id: older.id, approved: null, reason: 'superseded' });
    expect(d.queueLength).toBe(1);
    expect(newer.status).toBe('queued');
  });

  it('cancels the ask on screen and moves on to the queue', async () => {
    const { id, result } = d.ask(ask({ id: 'mine' }));
    d.deliver('show', show('next'));
    expect(d.cancel('mine')).toBe(true);
    await expect(result).resolves.toEqual({ id, approved: null, reason: 'cancelled' });
    expect(robot.types).toEqual(['ask', 'cancel', 'show']);
  });

  it('cancels a queued ask without touching the screen', async () => {
    d.ask(ask());
    const queued = d.ask(ask({ id: 'q', source: 'other' }));
    expect(d.cancel('q')).toBe(true);
    await expect(queued.result).resolves.toMatchObject({ approved: null, reason: 'cancelled' });
    expect(robot.types).toEqual(['ask']);
    expect(d.cancel('nope')).toBe(false);
  });

  it('times out a queued ask', async () => {
    d.ask(ask({ timeoutMs: 60_000 }));
    const queued = d.ask(ask({ source: 'b', timeoutMs: 1000 }));
    vi.advanceTimersByTime(1000);
    await expect(queued.result).resolves.toMatchObject({ approved: null, reason: 'timeout' });
    expect(d.queueLength).toBe(0);
  });

  it('rejects a duplicate ask id and ignores answers to other ids', () => {
    d.ask(ask({ id: 'same' }));
    expect(() => d.ask(ask({ id: 'same' }))).toThrow(ConflictError);
    expect(d.answer('other', true)).toBe(false);
  });

  it('replays the pending ask to a robot that connects later', () => {
    const { id } = d.ask(ask());
    const late = new FakeRobot();
    d.addRobot(late);
    expect(late.sent).toEqual([expect.objectContaining({ type: 'ask', id })]);
  });

  it('keeps the ask pending when every robot disconnects', () => {
    const { id } = d.ask(ask());
    d.removeRobot(robot);
    expect(d.pendingAsk).toBe(id);
  });
});
