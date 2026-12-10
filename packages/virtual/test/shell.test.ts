// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
});
