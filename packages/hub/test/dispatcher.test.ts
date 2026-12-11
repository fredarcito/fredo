import type { RobotCommand } from '@fredo/protocol';
import { MESSAGES } from '@fredo/protocol';
import { describe, expect, it } from 'vitest';
import { Dispatcher, NoRobotError, type RobotLink } from '../src/dispatcher.ts';

class FakeRobot implements RobotLink {
  sent: RobotCommand[] = [];
  send(cmd: RobotCommand) {
    this.sent.push(cmd);
  }
}

describe('Dispatcher', () => {
  it('needs a robot to show something', () => {
    const d = new Dispatcher();
    expect(() => d.deliver('ring', MESSAGES.ring.parse({ value: 0.5 }))).toThrow(NoRobotError);
  });

  it('shows a message on every robot at once', () => {
    const d = new Dispatcher();
    const a = new FakeRobot();
    const b = new FakeRobot();
    d.addRobot(a);
    d.addRobot(b);
    const delivery = d.deliver('ring', MESSAGES.ring.parse({ value: 0.5 }));
    expect(delivery).toMatchObject({ status: 'shown' });
    expect(a.sent).toEqual([expect.objectContaining({ type: 'ring', value: 0.5, id: delivery.id })]);
    expect(b.sent).toEqual(a.sent);
    d.removeRobot(b);
    d.deliver('clear', MESSAGES.clear.parse({}));
    expect(a.sent).toHaveLength(2);
    expect(b.sent).toHaveLength(1);
  });

  it('greets a robot as it connects', () => {
    const greeted: RobotLink[] = [];
    const d = new Dispatcher(link => greeted.push(link));
    const robot = new FakeRobot();
    d.addRobot(robot);
    expect(greeted).toEqual([robot]);
    expect(d.robotCount).toBe(1);
  });
});
