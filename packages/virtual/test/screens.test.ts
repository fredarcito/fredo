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
}

class FakeScreens implements ScreensLike {
  current: Screen = 'face';
  apps: AppLike[] = [];
  views: ViewLike[] = [];
  setModules(apps: AppLike[]) {
    this.apps = apps;
  }
  showView(view: ViewLike) {
    this.views.push(view);
    this.current = 'view';
  }
  close() {
    this.current = 'face';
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

  it('puts the face back to neutral behind a view that replaces a component', () => {
    robot.handle(cmd('ring', { value: 0.4 }));
    robot.handle(cmd('view', { view }));
    expect(face.calls.at(-1)).toEqual(['show', 'neutral']);
    face.calls = [];
    robot.handle(cmd('view', { view }));
    expect(face.calls).toEqual([]);
  });

  it('closes a view on clear without replaying the neutral face', () => {
    robot.handle(cmd('view', { view }));
    face.calls = [];
    robot.handle(cmd('clear', {}));
    expect(screens.current).toBe('face');
    expect(face.calls).toEqual([]);
    expect(robot.resting).toBe(true);
  });

  it('forgets a view the user dismissed with a long press', () => {
    robot.handle(cmd('view', { view }));
    robot.dismissView();
    expect(robot.showing).toBeNull();
    expect(robot.resting).toBe(true);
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
