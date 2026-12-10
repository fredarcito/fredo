// Test helpers shared by the packages that talk to the hub (sdk, mcp, hooks):
// a robot over a real WebSocket that records the commands it receives.

import { PROTOCOL_VERSION, type Module, type RobotCommand, type ScreenCommand, type StatusState } from '@fredo/protocol';
import type { Hub } from './server.ts';

export interface FakeRobot {
  /** Screen commands, in order (the `modules` sync goes to `modules`). */
  readonly received: ScreenCommand[];
  /** Every `modules` list received, in order (one on connect, one per change). */
  readonly modules: Module[][];
  /** Every combined status received, in order (one on connect, one per change). */
  readonly statuses: StatusState[];
  /** Tap the head while it shows an alert. */
  seen(): void;
  /** The next command received, in order (waits if none yet). */
  next(): Promise<ScreenCommand>;
  /** Press ✓ or ✗ on an ask. */
  answer(id: string, approved: boolean): void;
  close(): Promise<void>;
}

/** Poll until cond() is true; throws after timeoutMs. */
export async function waitFor(cond: () => boolean, timeoutMs = 2000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > end) throw new Error('waitFor: condition not met in time');
    await new Promise(r => setTimeout(r, 5));
  }
}

/** Connect a robot to the hub and wait until the hub counts it. */
export async function connectFakeRobot(hub: Hub, name = 'test'): Promise<FakeRobot> {
  const before = hub.dispatcher.robotCount;
  const ws = new WebSocket(`${hub.url.replace('http', 'ws')}/ws`);
  const received: ScreenCommand[] = [];
  const modules: Module[][] = [];
  const statuses: StatusState[] = [];
  const waiters: Array<() => void> = [];
  ws.addEventListener('message', e => {
    const cmd = JSON.parse(String(e.data)) as RobotCommand;
    if (cmd.type === 'modules') modules.push(cmd.modules);
    else if (cmd.type === 'status') statuses.push(cmd.state);
    else received.push(cmd);
    waiters.splice(0).forEach(w => w());
  });
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  ws.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, robot: { kind: 'virtual', name } }));
  await waitFor(() => hub.dispatcher.robotCount > before);
  await waitFor(() => modules.length > 0);
  let cursor = 0;
  return {
    received,
    modules,
    statuses,
    seen() {
      ws.send(JSON.stringify({ type: 'seen' }));
    },
    async next() {
      while (received.length <= cursor) await new Promise<void>(r => waiters.push(r));
      return received[cursor++]!;
    },
    answer(id, approved) {
      ws.send(JSON.stringify({ type: 'answer', id, approved }));
    },
    close() {
      if (ws.readyState === WebSocket.CLOSED) return Promise.resolve();
      return new Promise(r => {
        ws.addEventListener('close', () => r(), { once: true });
        ws.close();
      });
    },
  };
}
