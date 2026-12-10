import { MESSAGES, RobotCommand, type MessageInput, type MessageType, type RobotEvent } from '@fredo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VirtualRobot, type FaceLike } from '../src/robot.ts';

type Call = [string, ...unknown[]];

class FakeFace implements FaceLike {
  calls: Call[] = [];
  show = ((...args: unknown[]) => void this.calls.push(['show', ...args])) as FaceLike['show'];
  update = ((...args: unknown[]) => void this.calls.push(['update', ...args])) as FaceLike['update'];
  react = ((...args: unknown[]) => void this.calls.push(['react', ...args])) as FaceLike['react'];
  setConnected = (c: boolean) => void this.calls.push(['setConnected', c]);
  mode: FaceLike['mode'] = 'neutral';
  get last() {
    return this.calls.at(-1);
  }
}

let n = 0;
const cmd = <T extends MessageType>(type: T, body: MessageInput<T>, id = `m${++n}`) =>
  RobotCommand.parse({ ...MESSAGES[type].parse(body), type, id });

let face: FakeFace;
let sent: RobotEvent[];
let robot: VirtualRobot;

beforeEach(() => {
  vi.useFakeTimers();
  face = new FakeFace();
  sent = [];
  robot = new VirtualRobot(face, e => sent.push(e));
});
afterEach(() => {
  robot.destroy();
  vi.useRealTimers();
});

describe('VirtualRobot', () => {
  it('shows a card for 8 s by default, then goes back to neutral', () => {
    robot.handle(cmd('show', { title: 'Build listo', subtitle: 'main' }));
    expect(face.last).toEqual(['show', 'card', { title: 'Build listo', subtitle: 'main' }]);
    vi.advanceTimersByTime(7999);
    expect(face.calls).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(face.last).toEqual(['show', 'neutral']);
    expect(robot.showing).toBeNull();
  });

  it('does not time a card out while its full text is open, then restarts the duration', () => {
    robot.handle(cmd('show', { title: 'Un título larguísimo' }));
    vi.advanceTimersByTime(5000);
    robot.expanded(true);
    vi.advanceTimersByTime(60_000);
    expect(robot.showing?.type).toBe('show');
    robot.expanded(false);
    vi.advanceTimersByTime(7999);
    expect(robot.showing?.type).toBe('show');
    vi.advanceTimersByTime(1);
    expect(face.last).toEqual(['show', 'neutral']);
  });

  it('keeps a card with duration: null and closes it with a tap', () => {
    robot.handle(cmd('show', { title: 'x', duration: null }));
    vi.advanceTimersByTime(60_000);
    expect(face.calls).toHaveLength(1);
    robot.tap();
    expect(face.last).toEqual(['show', 'neutral']);
  });

  it('ignores taps on anything but a card', () => {
    robot.handle(cmd('ring', { value: 0.4 }));
    robot.tap();
    expect(face.last?.[1]).toBe('ring');
  });

  it('shows an ask and sends the answer with its id', () => {
    robot.handle(cmd('ask', { title: '¿Aprobar?', label: 'CLAUDE CODE', detail: 'npm run deploy' }, 'a1'));
    expect(face.last).toEqual(['show', 'ask', { title: '¿Aprobar?', label: 'CLAUDE CODE', detail: 'npm run deploy' }]);
    robot.answer(true);
    expect(sent).toEqual([{ type: 'answer', id: 'a1', approved: true }]);
    robot.answer(false);
    expect(sent).toHaveLength(1);
  });

  it('closes the ask without reaction on cancel, and only for its id', () => {
    robot.handle(cmd('ask', { title: 'x' }, 'a1'));
    robot.handle(cmd('cancel', { id: 'other' }, 'other'));
    expect(face.calls).toHaveLength(1);
    robot.handle(cmd('cancel', { id: 'a1' }, 'a1'));
    expect(face.last).toEqual(['show', 'neutral']);
    expect(face.calls.some(c => c[0] === 'react')).toBe(false);
  });

  it('keeps ring, list, record and focus until the next message', () => {
    for (const [type, body] of [
      ['ring', { value: 0.5 }],
      ['list', { title: 'Hoy', items: [{ time: '10:00', label: 'Daily' }] }],
      ['record', { action: 'start' }],
      ['focus', { seconds: 3 }],
    ] as const) {
      robot.handle(cmd(type, body as never));
      vi.advanceTimersByTime(30_000);
      expect(face.calls.some(c => c[0] === 'show' && c[1] === 'neutral')).toBe(false);
    }
  });

  it('updates the same component without replaying the beat', () => {
    robot.handle(cmd('ring', { value: 0.2, label: 'tokens' }));
    robot.handle(cmd('ring', { value: 0.7, label: 'tokens' }));
    expect(face.calls).toEqual([
      ['show', 'ring', { value: 0.2, label: 'tokens' }],
      ['update', 'ring', { value: 0.7, label: 'tokens' }],
    ]);
  });

  it('runs the recording clock and stops back to neutral', () => {
    robot.handle(cmd('record', { action: 'start' }));
    expect(face.last).toEqual(['show', 'rec', { elapsed: 0 }]);
    vi.advanceTimersByTime(3000);
    expect(face.last).toEqual(['update', 'rec', { elapsed: 3 }]);
    robot.handle(cmd('record', { action: 'stop' }));
    expect(face.last).toEqual(['show', 'neutral']);
    vi.advanceTimersByTime(3000);
    expect(face.last).toEqual(['show', 'neutral']);
  });

  it('counts focus down to zero and stays there', () => {
    robot.handle(cmd('focus', { seconds: 2, label: 'Deep work' }));
    expect(face.last).toEqual(['show', 'focus', { remaining: 2, label: 'Deep work' }]);
    vi.advanceTimersByTime(5000);
    expect(face.last).toEqual(['update', 'focus', { remaining: 0 }]);
    expect(face.calls.filter(c => c[0] === 'update')).toHaveLength(2);
  });

  it('shows an emotion, or reacts and goes back', () => {
    robot.handle(cmd('face', { emotion: 'happy' }));
    expect(face.last).toEqual(['show', 'happy']);
    robot.handle(cmd('face', { emotion: 'angry', back: 'neutral', ms: 900 }));
    expect(face.last).toEqual(['react', 'angry', 'neutral', 900]);
  });

  it('clears to neutral and stops timers', () => {
    robot.handle(cmd('show', { title: 'x' }));
    robot.handle(cmd('clear', {}));
    expect(face.last).toEqual(['show', 'neutral']);
    vi.advanceTimersByTime(10_000);
    expect(face.calls).toHaveLength(2);
  });

  it('a new message cancels the previous timers', () => {
    robot.handle(cmd('show', { title: 'x' }));
    robot.handle(cmd('ring', { value: 0.3 }));
    vi.advanceTimersByTime(10_000);
    expect(face.last?.[1]).toBe('ring');
  });

  it('forgets what is on screen when the link drops', () => {
    robot.handle(cmd('ask', { title: 'x' }, 'a1'));
    robot.setConnected(false);
    expect(face.last).toEqual(['setConnected', false]);
    robot.answer(true);
    expect(sent).toEqual([]);
    robot.setConnected(true);
    expect(face.last).toEqual(['setConnected', true]);
  });
  it('lets the answer reaction play before showing what came next', () => {
    const held = new VirtualRobot(face, e => sent.push(e), 1520);
    held.handle(cmd('ask', { title: 'x' }, 'a1'));
    held.answer(true);
    held.handle(cmd('ring', { value: 0.6 }));
    held.handle(cmd('show', { title: 'después' }));
    expect(face.last).toEqual(['show', 'ask', { title: 'x' }]);
    vi.advanceTimersByTime(1519);
    expect(face.calls).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(face.calls.slice(1).map(c => c[1])).toEqual(['ring', 'card']);
    held.destroy();
  });
});
