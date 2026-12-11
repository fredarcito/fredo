import { MESSAGES, RobotCommand, type InboxItem, type MessageInput, type MessageType, type RobotEvent } from '@fredo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VirtualRobot, type FaceLike, type ScreensLike } from '../src/robot.ts';
import type { AppLike, Screen } from '../src/ui/shell.ts';
import type { ViewLike } from '../src/ui/render.ts';

class FakeFace implements FaceLike {
  calls: unknown[][] = [];
  show = ((...a: unknown[]) => void this.calls.push(['show', ...a])) as FaceLike['show'];
  update = ((...a: unknown[]) => void this.calls.push(['update', ...a])) as FaceLike['update'];
  react = ((...a: unknown[]) => void this.calls.push(['react', ...a])) as FaceLike['react'];
  attention = () => void this.calls.push(['attention']);
  setConnected = (c: boolean) => void this.calls.push(['setConnected', c]);
  mode: FaceLike['mode'] = 'neutral';
}

class FakeScreens implements ScreensLike {
  current: Screen = 'face';
  apps: AppLike[] = [];
  views: ViewLike[] = [];
  progress: (number | null)[] = [];
  setModules(apps: AppLike[]) {
    this.apps = apps;
  }
  showView(view: ViewLike, progress?: number | null) {
    this.views.push(view);
    this.progress.push(progress ?? null);
    this.current = 'view';
  }
  close() {
    this.current = 'face';
  }
  statuses: string[] = [];
  setStatus(state: string) {
    if (this.statuses.at(-1) !== state) this.statuses.push(state);
  }
  badge: [number, boolean] = [0, false];
  setInbox(count: number, urgent: boolean) {
    this.badge = [count, urgent];
  }
  pulses = 0;
  pulseBadge() {
    this.pulses += 1;
  }
  lists: string[][] = [];
  showInbox(items: InboxItem[]) {
    this.lists.push(items.map(i => i.id));
    this.current = 'inbox';
  }
  app = -1;
  appOnScreen() {
    return this.current === 'app' ? this.app : -1;
  }
  reopened: number[] = [];
  reopenApp(i: number) {
    this.reopened.push(i);
    this.current = 'app';
  }
}

let n = 0;
const cmd = <T extends MessageType>(type: T, body: MessageInput<T>) =>
  RobotCommand.parse({ ...MESSAGES[type].parse(body), type, id: `m${++n}` });
const view = { root: 't', elements: { t: { type: 'title', props: { text: 'BTC' } } } };
const item = (id: string, kind: 'show' | 'ask' = 'show', over: Partial<InboxItem> = {}): InboxItem => ({
  id, kind, title: kind === 'ask' ? '¿Aprobar?' : 'Build listo', source: 'claude-code:s1', at: '2026-12-10T20:00:00.000Z', priority: false, ...over,
});
const mailbox = (...items: InboxItem[]) => RobotCommand.parse({ type: 'inbox', id: `i${++n}`, items });
const now = new Date().toISOString();
const modules = RobotCommand.parse({ type: 'modules', id: 'mods', modules: [{ id: 'btc', name: 'Bitcoin', view, createdAt: now, updatedAt: now }] });

let face: FakeFace;
let screens: FakeScreens;
let sent: RobotEvent[];
let robot: VirtualRobot;

beforeEach(() => {
  vi.useFakeTimers();
  face = new FakeFace();
  screens = new FakeScreens();
  sent = [];
  robot = new VirtualRobot(face, e => sent.push(e), 1540, screens);
});
afterEach(() => {
  robot.destroy();
  vi.useRealTimers();
});

describe('VirtualRobot screens (experimental)', () => {
  it('passes the saved modules to the dial without touching the screen', () => {
    robot.handle(modules);
    expect(screens.apps.map(a => a.id)).toEqual(['btc']);
    expect(face.calls).toEqual([]);
    expect(robot.showing).toBeNull();
    expect(robot.resting).toBe(true);
  });

  it('applies modules even while an answer reaction holds the screen', () => {
    robot.handle(mailbox(item('q1', 'ask')));
    robot.tap();
    robot.openItem('q1');
    robot.answer(true);
    expect(robot.resting).toBe(false);
    robot.handle(modules);
    expect(screens.apps).toHaveLength(1);
  });

  it('shows a view until the next message; it does not time out', () => {
    robot.handle(cmd('view', { view }));
    expect(screens.views).toEqual([view]);
    expect(robot.showing?.type).toBe('view');
    expect(robot.resting).toBe(false);
    vi.advanceTimersByTime(600_000);
    expect(screens.current).toBe('view');
    robot.handle(cmd('ring', { value: 0.5 }));
    expect(screens.current).toBe('face');
    expect(face.calls.at(-1)).toEqual(['show', 'ring', { value: 0.5 }]);
  });

  it("shows the view's mood: the agent's, or one read from its deltas", () => {
    robot.handle(cmd('view', { view, mood: 'playful' }));
    expect(face.calls.at(-1)).toEqual(['show', 'playful']);
    const up = { root: 'd', elements: { d: { type: 'delta', props: { value: 2.4 } } } };
    robot.handle(cmd('view', { view: up }));
    expect(face.calls.at(-1)).toEqual(['show', 'happy']);
    const down = { root: 'd', elements: { d: { type: 'delta', props: { value: -1 } } } };
    robot.handle(cmd('view', { view: down }));
    expect(face.calls.at(-1)).toEqual(['show', 'worried']);
    robot.handle(cmd('view', { view }));
    expect(face.calls.at(-1)).toEqual(['show', 'neutral']);
  });

  it('goes back to the neutral face when a view is cleared', () => {
    robot.handle(cmd('view', { view, mood: 'happy' }));
    robot.handle(cmd('clear', {}));
    expect(screens.current).toBe('face');
    expect(face.calls.at(-1)).toEqual(['show', 'neutral']);
    expect(robot.resting).toBe(true);
  });

  it('opens the view at once while the small eyes take its mood (no beat to wait for)', () => {
    robot.handle(cmd('view', { view, mood: 'playful' }));
    expect(face.calls.at(-1)).toEqual(['show', 'playful']);
    expect(screens.views).toHaveLength(1);
    expect(screens.progress.at(-1)).toBeNull();
  });

  it('passes the progress arc with the view', () => {
    robot.handle(cmd('view', { view, progress: 0.4 }));
    expect(screens.progress.at(-1)).toBe(0.4);
  });

  it('forgets a view the user dismissed, back to the neutral face', () => {
    robot.handle(cmd('view', { view, mood: 'playful' }));
    robot.dismissView();
    expect(robot.showing).toBeNull();
    expect(robot.resting).toBe(true);
    expect(face.calls.at(-1)).toEqual(['show', 'neutral']);
  });

  it('leaves the dial or an app when a message arrives', () => {
    screens.current = 'dial';
    robot.handle(cmd('face', { emotion: 'happy' }));
    expect(screens.current).toBe('face');
    screens.current = 'app';
    robot.handle(cmd('ring', { value: 0.2 }));
    expect(screens.current).toBe('face');
  });

  it('goes back to the face when the hub link drops', () => {
    robot.handle(cmd('view', { view }));
    robot.setConnected(false);
    expect(screens.current).toBe('face');
  });
});

describe('VirtualRobot status (experimental)', () => {
  const status = (state: 'thinking' | 'listening' | 'answering' | 'alert' | 'idle') =>
    RobotCommand.parse({ type: 'status', id: `s${++n}`, state });

  it('draws the status on the head, hides it behind a component and brings it back', () => {
    robot.handle(status('thinking'));
    expect(screens.statuses.at(-1)).toBe('thinking');
    robot.handle(cmd('ring', { value: 0.5 }));
    expect(screens.statuses.at(-1)).toBe('idle');
    robot.handle(cmd('clear', {}));
    expect(screens.statuses.at(-1)).toBe('thinking');
    robot.handle(cmd('view', { view }));
    expect(screens.statuses.at(-1)).toBe('thinking'); // a view leaves the head in sight
  });

  it('does a moment of happy eyes on answering, only with the head in sight', () => {
    robot.handle(status('thinking'));
    robot.handle(status('answering'));
    expect(face.calls.at(-1)).toEqual(['react', 'happy', 'neutral']);
    expect(screens.statuses.at(-1)).toBe('idle');
    robot.handle(cmd('ring', { value: 0.5 }));
    const before = face.calls.length;
    robot.handle(status('answering'));
    expect(face.calls.length).toBe(before);
  });

  it('marks an alert as seen with a tap', () => {
    robot.handle(status('alert'));
    robot.tap();
    expect(sent).toEqual([{ type: 'seen' }]);
    expect(screens.statuses.at(-1)).toBe('idle');
    robot.tap();
    expect(sent).toHaveLength(1);
  });

  it('shows no status while offline', () => {
    robot.handle(status('listening'));
    robot.setConnected(false);
    expect(screens.statuses.at(-1)).toBe('idle');
  });
});

describe('VirtualRobot mailbox', () => {
  const reacts = () => face.calls.filter(c => c[0] === 'attention');

  it('never puts a card on screen by itself: a badge, and its own attention move when it arrives', () => {
    robot.handle(mailbox(item('c1')));
    expect(screens.badge).toEqual([1, false]);
    expect(robot.showing).toBeNull();
    expect(screens.current).toBe('face');
    expect(reacts()).toHaveLength(1);
    expect(screens.pulses).toBe(1);
    // It never changes the emotion to call.
    expect(face.calls.filter(c => c[0] === 'react')).toEqual([]);
    robot.handle(mailbox(item('c1'))); // nothing new: no call
    expect(reacts()).toHaveLength(1);
  });

  it('opens the mailbox with a tap, a card from it, and drops the card once read', () => {
    robot.handle(mailbox(item('c1'), item('c2')));
    robot.tap();
    expect(screens.lists).toEqual([['c1', 'c2']]);
    expect(robot.reading).toBe(true);
    robot.openItem('c1');
    expect(face.calls.at(-1)).toEqual(['show', 'card', { title: 'Build listo' }]);
    robot.tap();
    expect(sent).toEqual([{ type: 'dismiss', id: 'c1' }]);
    expect(screens.lists.at(-1)).toEqual(['c2']); // back to the rest of the mailbox
    robot.openItem('c2');
    robot.tap();
    expect(robot.reading).toBe(false);
    expect(screens.current).toBe('face');
    expect(face.calls.at(-1)).toEqual(['show', 'neutral']);
  });

  it('answers a question from the mailbox and lets the reaction play before what waited', () => {
    robot.handle(mailbox(item('q1', 'ask', { label: 'CLAUDE CODE', detail: 'npm test' })));
    robot.tap();
    robot.openItem('q1');
    expect(face.calls.at(-1)).toEqual(['show', 'ask', { title: '¿Aprobar?', label: 'CLAUDE CODE', detail: 'npm test' }]);
    robot.handle(cmd('ring', { value: 0.6 })); // waits: the mailbox is open
    robot.answer(true);
    expect(sent).toEqual([{ type: 'answer', id: 'q1', approved: true }]);
    robot.answer(false);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(1539);
    expect(face.calls.some(c => c[1] === 'ring')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(face.calls.slice(-2)).toEqual([['show', 'neutral'], ['show', 'ring', { value: 0.6 }]]);
  });

  it('brings back the view that was on screen when the mailbox closes', () => {
    robot.handle(cmd('view', { view, mood: 'playful' }));
    robot.handle(mailbox(item('c1')));
    robot.headTap();
    expect(screens.current).toBe('inbox');
    robot.closeInbox();
    expect(screens.views).toEqual([view, view]);
    expect(face.calls.at(-1)).toEqual(['show', 'playful']);
    expect(robot.showing?.type).toBe('view');
  });

  it('brings back the app that was open', () => {
    robot.handle(mailbox(item('c1')));
    screens.current = 'app';
    screens.app = 2;
    robot.headTap();
    robot.closeInbox();
    expect(screens.reopened).toEqual([2]);
  });

  it('closes a question answered elsewhere without reacting', () => {
    robot.handle(mailbox(item('q1', 'ask'), item('c1')));
    robot.tap();
    robot.openItem('q1');
    const before = reacts().length;
    robot.handle(mailbox(item('c1')));
    expect(robot.showing).toBeNull();
    expect(screens.lists.at(-1)).toEqual(['c1']);
    expect(reacts()).toHaveLength(before);
  });

  it('keeps calling while a question waits; for cards it slows down but never stops', () => {
    robot.handle(mailbox(item('c1')));
    face.calls = [];
    vi.advanceTimersByTime(20_000);
    expect(reacts()).toHaveLength(1);
    vi.advanceTimersByTime(40_000);
    expect(reacts()).toHaveLength(2);
    vi.advanceTimersByTime(60_000 * 3);
    expect(reacts()).toHaveLength(5);
    robot.handle(mailbox(item('q1', 'ask'), item('c1')));
    face.calls = [];
    vi.advanceTimersByTime(12_000 * 5);
    expect(reacts()).toHaveLength(5);
    expect(screens.badge).toEqual([2, true]);
  });

  it('does not call for attention behind a component or while reading', () => {
    robot.handle(cmd('focus', { seconds: 600 }));
    robot.handle(mailbox(item('q1', 'ask')));
    vi.advanceTimersByTime(60_000);
    expect(reacts()).toEqual([]);
  });

  it('marks a source "always first"', () => {
    robot.handle(mailbox(item('c1', 'show', { source: 'deploy-bot' })));
    robot.togglePriority('c1');
    expect(sent).toEqual([{ type: 'priority', source: 'deploy-bot', on: true }]);
  });

  it('empties the badge while offline', () => {
    robot.handle(mailbox(item('c1')));
    robot.setConnected(false);
    expect(screens.badge).toEqual([0, false]);
  });
});
