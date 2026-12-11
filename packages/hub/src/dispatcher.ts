// The hub's link to the robots, independent of the transport: who is connected,
// and sending them commands. Cards and questions do not come through here: they
// wait in the mailbox (inbox.ts), which the robots get as a whole.
// Rules: CLAUDE.md, "Comportamiento del contrato".

import type { Delivery, Message, MessageType, RobotCommand } from '@fredo/protocol';

/** A connected robot, as the dispatcher sees it. */
export interface RobotLink {
  send(cmd: RobotCommand): void;
}

/** Message types shown on the robot as they arrive (cards and questions go to the mailbox). */
export type DeliverType = Exclude<MessageType, 'show' | 'ask' | 'cancel' | 'status'>;

export class NoRobotError extends Error {
  constructor() {
    super('No robot connected');
    this.name = 'NoRobotError';
  }
}

export class Dispatcher {
  private readonly robots = new Set<RobotLink>();
  private readonly onConnect: (link: RobotLink) => void;
  private seq = 0;

  /** @param onConnect What a robot gets as it connects (the mailbox, saved modules, status). */
  constructor(onConnect: (link: RobotLink) => void = () => {}) {
    this.onConnect = onConnect;
  }

  get robotCount(): number {
    return this.robots.size;
  }

  addRobot(link: RobotLink): void {
    this.robots.add(link);
    this.onConnect(link);
  }

  removeRobot(link: RobotLink): void {
    this.robots.delete(link);
  }

  /** Show a message on every robot now. */
  deliver<T extends DeliverType>(type: T, msg: Message<T>): Delivery {
    this.requireRobot();
    const cmd = { ...msg, type, id: this.nextId(type) } as RobotCommand;
    this.broadcast(cmd);
    return { id: cmd.id, status: 'shown' };
  }

  /** Send a command to every robot (the mailbox, modules and status syncs). */
  sync(cmd: RobotCommand): void {
    this.broadcast(cmd);
  }

  requireRobot(): void {
    if (this.robots.size === 0) throw new NoRobotError();
  }

  private broadcast(cmd: RobotCommand): void {
    for (const r of this.robots) r.send(cmd);
  }

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${Date.now().toString(36)}-${this.seq}`;
  }
}
