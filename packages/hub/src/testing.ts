// Test helpers shared by the packages that talk to the hub (sdk, mcp, hooks):
// a robot over a real WebSocket that records the commands it receives.

import { PROTOCOL_VERSION, type InboxItem, type Module, type RobotCommand, type ScreenCommand, type StatusState } from '@fredo/protocol';
import type { Hub } from './server.ts';

export interface FakeRobot {
  /** Screen commands, in order (the `modules` sync goes to `modules`). */
  readonly received: ScreenCommand[];
  /** Every `modules` list received, in order (one on connect, one per change). */
  readonly modules: Module[][];
  /** Every combined status received, in order (one on connect, one per change). */
  readonly statuses: StatusState[];
  /** Every mailbox received, in order (one on connect, one per change). */
  readonly inboxes: InboxItem[][];
  /** Every list of who can answer, in order (one on connect if the hub answers, one per change). */
  readonly assistants: { assistants: { id: string; name: string; model?: string | undefined }[]; selected: string | null }[];
  /** The latest mailbox. */
  readonly inbox: InboxItem[];
  /** Wait until the latest mailbox passes the check. */
  waitInbox(check: (items: InboxItem[]) => boolean): Promise<InboxItem[]>;
  /** Read a card: it leaves the mailbox. */
  dismiss(id: string): void;
  /** Mark a source "always first" (or not). */
  priority(source: string, on: boolean): void;
  /** Choose who answers what the person says. */
  assistant(id: string): void;
  /** What the person does to a routine in the robot's app. */
  routine(act: 'pause' | 'resume' | 'forget' | 'now', id: string): void;
  /** Delete a note in the notes app. */
  forget(id: string): void;
  /** Tap the head while it shows an alert. */
  seen(): void;
  /** The next command received, in order (waits if none yet). */
  next(): Promise<ScreenCommand>;
  /** Press ✓ or ✗ on a question from the mailbox. */
  answer(id: string, approved: boolean, choice?: number): void;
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
export async function connectFakeRobot(hub: Hub, name = 'test', key?: string): Promise<FakeRobot> {
  const before = hub.dispatcher.robotCount;
  // Node's WebSocket takes headers; the DOM's type does not know.
  const ws = new WebSocket(`${hub.url.replace('http', 'ws')}/ws`,
    (key && { headers: { authorization: `Bearer ${key}` } }) as never);
  const received: ScreenCommand[] = [];
  const modules: Module[][] = [];
  const statuses: StatusState[] = [];
  const inboxes: InboxItem[][] = [];
  const assistants: FakeRobot['assistants'][number][] = [];
  const waiters: Array<() => void> = [];
  ws.addEventListener('message', e => {
    const cmd = JSON.parse(String(e.data)) as RobotCommand;
    if (cmd.type === 'modules') modules.push(cmd.modules);
    else if (cmd.type === 'status') statuses.push(cmd.state);
    else if (cmd.type === 'inbox') inboxes.push(cmd.items);
    else if (cmd.type === 'assistants') assistants.push(cmd);
    else if (cmd.type !== 'voice' && cmd.type !== 'working' && cmd.type !== 'relay' && cmd.type !== 'reminders' && cmd.type !== 'recording' && cmd.type !== 'backup' && cmd.type !== 'update' && cmd.type !== 'clock' && cmd.type !== 'network') received.push(cmd);
    waiters.splice(0).forEach(w => w());
  });
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  ws.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, robot: { kind: 'virtual', name } }));
  await waitFor(() => hub.dispatcher.robotCount > before);
  await waitFor(() => modules.length > 0 && inboxes.length > 0);
  const send = (event: unknown) => ws.send(JSON.stringify(event));
  let cursor = 0;
  return {
    received,
    modules,
    statuses,
    inboxes,
    assistants,
    get inbox() {
      return inboxes[inboxes.length - 1] ?? [];
    },
    async waitInbox(check) {
      await waitFor(() => check(inboxes[inboxes.length - 1] ?? []));
      return inboxes[inboxes.length - 1]!;
    },
    dismiss(id) {
      send({ type: 'dismiss', id });
    },
    priority(source, on) {
      send({ type: 'priority', source, on });
    },
    assistant(id) {
      send({ type: 'assistant', id });
    },
    routine(act, id) {
      send({ type: 'routine', act, id });
    },
    forget(id) {
      send({ type: 'forget', id });
    },
    seen() {
      send({ type: 'seen' });
    },
    async next() {
      while (received.length <= cursor) await new Promise<void>(r => waiters.push(r));
      return received[cursor++]!;
    },
    answer(id, approved, choice) {
      send({ type: 'answer', id, approved, ...(choice !== undefined && { choice }) });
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
