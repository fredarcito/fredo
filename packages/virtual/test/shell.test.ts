// @vitest-environment happy-dom
import { demoApps } from '../src/demo-apps.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../src/ui/shell.ts';
import { TOKENS } from '../src/ui/tokens.ts';

const view = { root: 't', elements: { t: { type: 'title', props: { text: 'Hola' } } } };
const apps = ['uno', 'dos', 'tres'].map(id => ({ id, name: id, view }));
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

let shell: Shell;
let dismissed = 0;

beforeEach(() => {
  document.body.innerHTML = '<div id="face"></div>';
  dismissed = 0;
  shell = new Shell({ faceHost: document.getElementById('face')!, size: 404, onDismissView: () => dismissed++ });
  shell.setModules(apps);
});
afterEach(() => shell.destroy());

// Coordinates in canvas px (size 404 → 1:1; happy-dom has no layout, so the stage sits at 0,0).
const fire = (type: string, x: number, y: number, target: EventTarget = shell.stage) =>
  target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, bubbles: true, button: 0 }));

describe('Shell gestures (experimental)', () => {
  it('opens the dial with a swipe that ends outside the circle, and keeps working after it', async () => {
    fire('pointerdown', 202, 300);
    fire('pointermove', 202, 200);
    fire('pointerup', 202, -40, document.body); // released outside the stage
    expect(shell.current).toBe('dial');

    expect(shell.openApp(1)).toBe(true);
    expect(shell.current).toBe('app');

    fire('pointerdown', 202, 202);
    await wait(TOKENS.motion.longPressMs + 50);
    expect(shell.current).toBe('face');
    fire('pointerup', 202, 202);
  });

  it('a lost release does not block the next long press', async () => {
    shell.openDial();
    shell.openApp(0);
    fire('pointerdown', 202, 202);
    fire('pointermove', 260, 202); // moved: not a long press; the release never arrives
    fire('pointerdown', 202, 202);
    await wait(TOKENS.motion.longPressMs + 50);
    expect(shell.current).toBe('face');
  });

  it('a long press on an agent view goes back to the face and tells the robot; Escape too', async () => {
    shell.showView(view);
    fire('pointerdown', 202, 202);
    await wait(TOKENS.motion.longPressMs + 50);
    expect(shell.current).toBe('face');
    expect(dismissed).toBe(1);

    shell.showView(view);
    shell.stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(shell.current).toBe('face');
    expect(dismissed).toBe(2);
  });

  it('a short tap does not leave an app', async () => {
    shell.openDial();
    shell.openApp(0);
    fire('pointerdown', 202, 202);
    await wait(100);
    fire('pointerup', 202, 202);
    await wait(TOKENS.motion.longPressMs);
    expect(shell.current).toBe('app');
  });

  it('a swipe down goes back from an app or an agent view, not from the dial', () => {
    shell.openDial();
    fire('pointerdown', 202, 120);
    fire('pointermove', 202, 200);
    fire('pointerup', 202, 260);
    expect(shell.current).toBe('dial');

    shell.openApp(0);
    fire('pointerdown', 202, 120);
    fire('pointermove', 202, 200);
    fire('pointerup', 210, 260, document.body);
    expect(shell.current).toBe('face');

    shell.showView(view);
    fire('pointerdown', 202, 120);
    fire('pointermove', 202, 200);
    fire('pointerup', 202, 260);
    expect(shell.current).toBe('face');
    expect(dismissed).toBe(1);
  });

  it('a sideways or short drag does not leave an app', () => {
    shell.openDial();
    shell.openApp(0);
    fire('pointerdown', 120, 202);
    fire('pointermove', 200, 220);
    fire('pointerup', 280, 240);
    fire('pointerdown', 202, 202);
    fire('pointerup', 202, 230);
    expect(shell.current).toBe('app');
  });

  it('keeps Fredo small above an app, in the mood of the app, looking at it', () => {
    const calls: unknown[][] = [];
    const face = { show: (m: string) => void calls.push(['show', m]), gaze: (...a: unknown[]) => void calls.push(['gaze', ...a]) };
    shell.destroy();
    document.body.innerHTML = '<div id="face"></div>';
    const host = document.getElementById('face')!;
    shell = new Shell({ faceHost: host, size: 404, face });
    shell.setModules([{ id: 'up', name: 'Up', mood: 'starry', view }]);
    shell.openDial();
    shell.openApp(0);
    expect(calls).toEqual([['gaze', (202 - 27) / 280, 0], ['show', 'starry'], ['gaze', 0, TOKENS.view.gazeY]]);
    expect(host.style.transform).toContain('rotate(90deg)');
    expect(host.style.transform).toContain('rotate(-90deg)');
    expect(host.style.opacity).toBe('1');
    shell.close();
    expect(calls.slice(3)).toEqual([['gaze', null], ['show', 'neutral']]);
    expect(host.style.transform).toBe('none');
  });
});

describe('small head', () => {
  it('is small above a view and in the dial (with a see-through screen and a thicker rim), and full size on the face', async () => {
    const { Shell } = await import('../src/ui/shell.ts');
    const host = document.createElement('div');
    document.body.append(host);
    const shell = new Shell({ faceHost: host, size: 466 });
    expect(host.classList.contains('fredo-eyes-only')).toBe(false);
    shell.showView({ root: 'a', elements: { a: { type: 'title', props: { text: 'Hola' }, children: [] } } });
    expect(host.classList.contains('fredo-eyes-only')).toBe(true);
    expect(document.getElementById('fredo-eyes-only')?.textContent).toContain('[data-fredo-pod]');
    const rules = document.getElementById('fredo-eyes-only')?.textContent ?? '';
    expect(rules).toContain('.fredo-eyes-only [data-part="head"] path');
    expect(rules).not.toContain('[data-part="head"] { opacity: 0');
    shell.close();
    expect(host.classList.contains('fredo-eyes-only')).toBe(false);
    shell.setModules([{ id: 'a', name: 'A', view: { root: 'a', elements: { a: { type: 'title', props: { text: 'A' }, children: [] } } } }]);
    shell.openDial();
    expect(host.classList.contains('fredo-eyes-only')).toBe(true);
    shell.destroy();
  });
});

describe('progress arc on the small head', () => {
  it('draws the progress arc around the small eyes, and clears it on the way back', async () => {
    const { Shell } = await import('../src/ui/shell.ts');
    const host = document.createElement('div');
    document.body.append(host);
    const shell = new Shell({ faceHost: host, size: 466 });
    const pod = host.querySelector<SVGElement>('[data-fredo-pod]')!;
    const arc = pod.querySelector('path')!;
    expect(pod).toBeTruthy();
    // Its visibility comes from the stylesheet (an inline opacity would win over it).
    expect(pod.style.opacity).toBe('');
    shell.showView({ root: 'a', elements: { a: { type: 'title', props: { text: 'Bajando' }, children: [] } } }, 0.25);
    expect(arc.getAttribute('stroke-dasharray')).toBe('25.00 100');
    expect(arc.style.opacity).toBe('1');
    shell.showView({ root: 'a', elements: { a: { type: 'title', props: { text: 'Listo' }, children: [] } } });
    expect(arc.style.opacity).toBe('0');
    shell.showView({ root: 'a', elements: { a: { type: 'title', props: { text: 'Más' }, children: [] } } }, 2);
    expect(arc.getAttribute('stroke-dasharray')).toBe('100.00 100');
    shell.close();
    expect(arc.style.opacity).toBe('0');
    shell.destroy();
  });
});

describe('reading while a view is open', () => {
  afterEach(() => vi.useRealTimers());

  it('reacts to the current app only and respects explicit moods', () => {
    vi.useFakeTimers();
    shell.destroy();
    document.body.innerHTML = '<div id="face"></div>';
    const react = vi.fn();
    shell = new Shell({ faceHost: document.getElementById('face')!, size: 404,
      face: { show: vi.fn(), gaze: vi.fn(), react } });
    shell.setModules([...demoApps.slice(0, 2), { ...apps[0]!, icon: 'music', mood: 'starry' }]);
    shell.openDial();
    shell.openApp(0);
    shell.pageApp(1);
    vi.advanceTimersByTime(700);
    expect(react.mock.calls).toEqual([['curious', 'neutral']]);
    shell.pageApp(1);
    vi.advanceTimersByTime(700);
    shell.pageApp(1);
    shell.close();
    vi.advanceTimersByTime(700);
    expect(react).toHaveBeenCalledTimes(1);
  });

  it('glances across the content, does the idle mischief, and stops on close', () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="f"></div>';
    const gazes: (number | null)[] = [];
    const reacts: string[] = [];
    const face = {
      mode: 'neutral',
      show: () => {},
      gaze: (x: number | null) => { gazes.push(x); },
      react: (m: string) => { reacts.push(m); },
    };
    const shell = new Shell({ faceHost: document.getElementById('f')!, size: 404, face });
    shell.showView({ root: 'a', elements: { a: { type: 'title', props: { text: 'Hola' } } } });
    vi.advanceTimersByTime(8000);
    const xs = new Set(gazes.filter((x): x is number => x !== null).map(x => Math.sign(x)));
    expect(xs).toEqual(new Set([0, -1, 1])); // center, left, right
    vi.advanceTimersByTime(8000);
    expect(reacts).toEqual(['playful']); // every 15 s
    shell.close();
    const n = gazes.length;
    vi.advanceTimersByTime(30000);
    expect(gazes.length).toBe(n);
    expect(reacts.length).toBe(1);
    shell.destroy();
  });
});

describe('paging between apps', () => {
  const lit = () => {
    const arc = document.querySelector<SVGPathElement>('[data-fredo-page]');
    return { n: Number(arc?.dataset.count ?? 0), on: Number(arc?.dataset.index ?? -1) };
  };
  const openFirst = () => {
    shell.openDial();
    shell.openApp(0);
  };

  it('swipes left to the next app and right to the previous one, wrapping around, with a position arc', () => {
    openFirst();
    expect(lit()).toEqual({ n: 3, on: 0 });
    fire('pointerdown', 260, 200);
    fire('pointermove', 180, 205);
    fire('pointerup', 180, 205);
    expect(shell.current).toBe('app');
    expect(lit().on).toBe(1);
    fire('pointerdown', 140, 200);
    fire('pointermove', 220, 195);
    fire('pointerup', 220, 195);
    expect(lit().on).toBe(0);
    expect(shell.pageApp(-1)).toBe(true);
    expect(lit().on).toBe(2); // wraps to the last
  });

  it('moves the same arc through all 20 positions and wraps to the beginning', () => {
    shell.setModules(demoApps);
    openFirst();
    const marker = document.querySelector<SVGPathElement>('[data-fredo-page]')!;
    const positions = new Set<string>();
    for (let i = 0; i < 20; i++) {
      expect(lit()).toEqual({ n: 20, on: i });
      positions.add(marker.style.strokeDashoffset);
      shell.pageApp(1);
    }
    expect(positions.size).toBe(20);
    expect(lit().on).toBe(0);
  });

  it('follows the arrow keys in an app, and the grid keeps the last app selected', () => {
    openFirst();
    shell.stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(lit().on).toBe(1);
    shell.close();
    expect(shell.selected?.id).toBe('dos');
  });

  it('does not page from a view an agent sent, nor with a single app', () => {
    shell.showView(view);
    expect(shell.pageApp(1)).toBe(false);
    shell.close();
    shell.setModules([apps[0]!]);
    openFirst();
    expect(shell.pageApp(1)).toBe(false);
    expect(lit().n).toBe(0);
  });
});

describe('status marks on the head (experimental)', () => {
  it('shows one mark at a time and none when idle', () => {
    document.body.innerHTML = '<div id="f"></div>';
    const s = new Shell({ faceHost: document.getElementById('f')!, size: 466 });
    const layer = document.querySelector<SVGSVGElement>('[data-fredo-status]')!;
    expect(layer.querySelectorAll('[data-state]')).toHaveLength(3);
    s.setStatus('thinking');
    expect(layer.dataset.show).toBe('thinking');
    expect(s.status).toBe('thinking');
    s.setStatus('idle');
    expect(layer.dataset.show).toBeUndefined();
    expect(layer.querySelectorAll('[data-state="listening"] rect')).toHaveLength(6);
    s.destroy();
  });
});

describe('mailbox (screen)', () => {
  const item = (id: string, kind: 'show' | 'ask' = 'show', over: Record<string, unknown> = {}) => ({
    id, kind, title: `Aviso ${id}`, source: 'claude-code:s1', at: new Date(Date.now() - 5 * 60_000).toISOString(), priority: false, ...over,
  });
  const events: string[] = [];
  let box: Shell;

  beforeEach(() => {
    events.length = 0;
    shell.destroy();
    document.body.innerHTML = '<div id="face"></div>';
    box = new Shell({
      faceHost: document.getElementById('face')!,
      size: 404,
      locale: 'es',
      onOpenItem: id => events.push(`open ${id}`),
      onTogglePriority: id => events.push(`first ${id}`),
      onCloseInbox: () => events.push('close'),
      onHeadTap: () => events.push('head'),
    });
    shell = box;
  });
  const rows = () => [...document.querySelectorAll('[data-fredo-type="row"]')] as HTMLElement[];

  it('lists a page of items with the source and how long ago, and pages sideways', () => {
    box.showInbox([item('a', 'ask'), item('b'), item('c', 'show', { priority: true }), item('d')]);
    expect(box.current).toBe('inbox');
    expect(rows().map(r => r.textContent)).toEqual([
      'Aviso aclaude-code · hace 5 min', 'Aviso bclaude-code · hace 5 min', 'Aviso cclaude-code · hace 5 min',
    ]);
    expect(rows()[0]!.querySelector('[data-fredo-unread]')).not.toBeNull(); // a question waits
    expect(document.querySelectorAll('[data-fredo-dots] > div')).toHaveLength(2);
    box.stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(rows().at(-1)!.textContent).toContain('Aviso d');
  });

  it('opens an item with a tap, marks its source with a long press, and closes with a swipe down', async () => {
    box.showInbox([item('a'), item('b')]);
    const second = rows()[1]!;
    fire('pointerdown', 202, 250, second);
    fire('pointerup', 202, 250, second);
    expect(events).toEqual(['open b']);
    fire('pointerdown', 202, 250, rows()[0]!);
    await wait(TOKENS.motion.longPressMs + 50);
    expect(events).toEqual(['open b', 'first a']);
    fire('pointerdown', 202, 150);
    fire('pointermove', 202, 220);
    fire('pointerup', 202, 260);
    expect(events.at(-1)).toBe('close');
  });

  it('opens from the small head above a view, and from the keyboard', () => {
    box.showView(view);
    fire('pointerdown', 202, 60);
    fire('pointerup', 202, 60);
    expect(events).toEqual(['head']);
    box.stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }));
    expect(events).toEqual(['head', 'head']);
  });

  it('shows the count on the head, blinking while a question waits', () => {
    const badge = document.querySelector('[data-fredo-badge]') as SVGGElement;
    expect(badge.dataset.on).toBeUndefined();
    box.setInbox(3, true);
    expect(badge.dataset.on).toBe('');
    expect(badge.dataset.urgent).toBe('');
    expect(badge.textContent).toBe('3');
    box.setInbox(0, false);
    expect(badge.dataset.on).toBeUndefined();
  });

  it('opens an app again after the mailbox', () => {
    box.setModules(apps);
    box.showInbox([item('a')]);
    expect(box.reopenApp(1)).toBe(true);
    expect(box.current).toBe('app');
    expect(box.appOnScreen()).toBe(1);
  });
});

describe('vertical app grid', () => {
  it('centers app content on opening and paging, preserving the header for agent views', () => {
    shell.openDial();
    shell.openApp(0);
    const content = () => shell.stage.querySelector<HTMLElement>('[data-fredo-view]:last-child [data-fredo-content]')!;
    expect(content().style.top).toBe('50%');
    expect(content().style.left).toBe('50%');
    shell.pageApp(1);
    expect(content().style.top).toBe('50%');
    shell.showView(view);
    expect(content().style.top).toContain(TOKENS.view.contentShift + 'px');
  });

  it('peeks from the rim, retreats during scroll and returns without disturbing an open app', () => {
    vi.useFakeTimers();
    try {
      shell.setModules(demoApps);
      shell.openDial();
      const face = document.getElementById('face')!;
      const resting = face.style.transform;
      expect(face.classList.contains('fredo-rim-eyes')).toBe(true);
      expect(shell.stage.querySelector('.fredo-living-rim path')).toBeTruthy();
      const scroll = () => shell.stage.dispatchEvent(new WheelEvent('wheel', { deltaY: 86 }));
      scroll();
      expect(face.style.transform).not.toBe(resting);
      vi.advanceTimersByTime(1000);
      expect(face.style.transform).toBe(resting);
      scroll();
      shell.openApp(4);
      vi.advanceTimersByTime(1000);
      expect(face.classList.contains('fredo-rim-eyes')).toBe(true);
      const rim = shell.stage.querySelector<HTMLElement>('.fredo-rim-layer')!;
      expect(rim.style.rotate).toBe('90deg');
      expect(rim.style.opacity).toBe('1');
      shell.pageApp(1);
      expect(rim.style.rotate).toBe('90deg');
      shell.close();
      shell.openDial();
      expect(rim.style.rotate).toBe('0deg');
      expect(face.style.transform).toBe(resting);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps all three top slots available and lets a tap on the left edge close the menu', () => {
    shell.setModules(demoApps);
    shell.openDial();
    const first = shell.stage.querySelector('[data-fredo-app]')!;
    expect(first.parentElement!.childElementCount).toBe(3);
    fire('pointerdown', 22, 202);
    fire('pointerup', 22, 202);
    expect(shell.current).toBe('face');
  });

  it('opens all twenty samples and keeps names accessible without visible captions', () => {
    shell.setModules(demoApps);
    const buttons = shell.stage.querySelectorAll<HTMLButtonElement>('[data-fredo-app]');
    expect(buttons).toHaveLength(20);
    buttons.forEach((b, i) => {
      shell.openDial();
      expect(b.textContent).toBe('');
      expect(b.getAttribute('aria-label')).toBe(demoApps[i]!.name);
      expect(b.querySelector('svg')).toBeTruthy();
      fire('pointerdown', 202, 200, b);
      fire('pointerup', 202, 200, b);
      expect(shell.current).toBe('app');
      expect(shell.selected?.id).toBe(demoApps[i]!.id);
      shell.close();
    });
  });

  it('cancels a tap when the list moves and snaps at both ends with the wheel', () => {
    vi.useFakeTimers();
    try {
      shell.setModules(demoApps);
      shell.openDial();
      const buttons = shell.stage.querySelectorAll<HTMLButtonElement>('[data-fredo-app]');
      fire('pointerdown', 202, 230, buttons[4]);
      fire('pointermove', 202, 100);
      fire('pointerup', 202, 100);
      expect(shell.current).toBe('dial');
      expect(shell.stage.querySelector('[data-pressed]')).toBeNull();
      for (const deltaY of [800, -800]) {
        shell.stage.dispatchEvent(new WheelEvent('wheel', { deltaY }));
        vi.advanceTimersByTime(600);
        expect(buttons[19]!.parentElement!.hidden).toBe(deltaY < 0);
        expect(buttons[0]!.parentElement!.hidden).toBe(deltaY > 0);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
