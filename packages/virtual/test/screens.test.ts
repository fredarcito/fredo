import { MESSAGES, RobotCommand, type MessageInput, type MessageType, type RobotEvent } from '@fredo/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VirtualRobot, type FaceLike, type ScreensLike } from '../src/robot.ts';
import type { AppLike, Screen } from '../src/ui/shell.ts';
import type { ViewLike } from '../src/ui/render.ts';

class FakeFace implements FaceLike {
  calls: unknown[][] = [];
  show = ((...a: unknown[]) => void this.calls.push(['show', ...a])) as FaceLike['show'];
  update = ((...a: unknown[]) => void this.calls.push(['update', ...a])) as FaceLike['update'];
  react = ((...a: unknown[]) => void this.calls.push(['react', ...a])) as FaceLike['react'];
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
}

let n = 0;
const cmd = <T extends MessageType>(type: T, body: MessageInput<T>) =>
  RobotCommand.parse({ ...MESSAGES[type].parse(body), type, id: `m${++n}` });
const view = { root: 't', elements: { t: { type: 'title', props: { text: 'BTC' } } } };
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
    robot.handle(cmd('ask', { title: '¿Ok?' }));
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
    robot.handle(cmd('show', { title: 'Build listo' }));
    expect(screens.current).toBe('face');
    expect(face.calls.at(-1)).toEqual(['show', 'card', { title: 'Build listo' }]);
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
    robot.handle(cmd('ask', { title: '¿Ok?' }));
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
    robot.handle(cmd('show', { title: 'Build listo' }));
    expect(screens.statuses.at(-1)).toBe('idle');
    robot.tap(); // closes the card
    expect(screens.statuses.at(-1)).toBe('thinking');
    robot.handle(cmd('view', { view }));
    expect(screens.statuses.at(-1)).toBe('thinking'); // a view leaves the head in sight
  });

  it('does a moment of happy eyes on answering, only with the head in sight', () => {
    robot.handle(status('thinking'));
    robot.handle(status('answering'));
    expect(face.calls.at(-1)).toEqual(['react', 'happy', 'neutral']);
    expect(screens.statuses.at(-1)).toBe('idle');
    robot.handle(cmd('ask', { title: '¿Aprobar?' }));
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
