// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Face } from '../src/face.ts';
import type { Mode } from '../src/types.ts';

describe('Face', () => {
  let host: HTMLElement;
  let face: Face;
  let modes: Mode[];
  const answers: boolean[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    modes = [];
    answers.length = 0;
    face = new Face(host, { size: 466, locale: 'es-AR', onModeChange: m => modes.push(m), onAnswer: a => answers.push(a) });
  });
  afterEach(() => {
    face.destroy();
    vi.useRealTimers();
  });

  it('calls for attention without changing the emotion: hops, a look at the badge, blinks', () => {
    const animated: string[] = [];
    const proto = HTMLElement.prototype as unknown as { animate?: unknown };
    const original = proto.animate;
    proto.animate = function (this: HTMLElement) { animated.push(this.dataset.part ?? ''); return {} as Animation; };
    try {
      face.attention();
      // 2 hops + 1 tilt on the face, 2 blinks per lid.
      expect(animated.filter(p => p === 'face')).toHaveLength(3);
      expect(animated.filter(p => p === 'lidL')).toHaveLength(2);
      const gaze = () => (face as unknown as { state: { gaze: unknown } }).state.gaze;
      vi.advanceTimersByTime(480);
      expect(gaze()).toEqual([0.9, -0.9]);
      vi.advanceTimersByTime(520);
      expect(gaze()).toBeNull();
      expect(face.mode).toBe('neutral');
      expect(modes).toEqual([]);
    } finally {
      proto.animate = original;
    }
  });

  it('does not call for attention while offline', () => {
    face.setConnected(false);
    vi.advanceTimersByTime(2000);
    const gaze = () => (face as unknown as { state: { gaze: unknown } }).state.gaze;
    face.attention();
    vi.advanceTimersByTime(480);
    expect(gaze()).toBeNull();
  });

  it('plays the emotion beat before a component (squash 120 ms → beat 700 ms → component)', () => {
    face.show('card', { title: 'Build ready', subtitle: 'main' });
    vi.advanceTimersByTime(119);
    expect(face.mode).toBe('neutral');
    vi.advanceTimersByTime(1);
    expect(face.mode).toBe('happy');
    vi.advanceTimersByTime(700);
    expect(face.mode).toBe('card');
    expect(modes).toEqual(['happy', 'card']);
  });

  it('skips the beat when already in that emotion (list beat is neutral)', () => {
    face.show('list', { title: 'Today', items: [] });
    vi.advanceTimersByTime(120);
    expect(face.mode).toBe('list');
  });

  it('reacts and comes back', () => {
    face.react('surprised', 'neutral', 500);
    vi.advanceTimersByTime(120);
    expect(face.mode).toBe('surprised');
    vi.advanceTimersByTime(500);
    expect(face.mode).toBe('neutral');
  });

  it('returns from a gesture and yields immediately to a new command', () => {
    const active = () => host.querySelector<HTMLElement>('.fredo-face')?.dataset.gesture;
    face.gesture('kiss');
    vi.advanceTimersByTime(150);
    expect(active()).toBe('kiss');
    vi.advanceTimersByTime(3200);
    expect(active()).toBeUndefined();
    expect(face.mode).toBe('neutral');
    face.gesture('love');
    vi.advanceTimersByTime(150);
    expect(active()).toBe('love');
    face.show('worried');
    expect(active()).toBeUndefined();
    vi.advanceTimersByTime(2600);
    expect(face.mode).toBe('worried');
  });

  it('does mischief every 15 s while resting, not while followed by the pointer', () => {
    vi.advanceTimersByTime(15000 + 120);
    expect(face.mode).toBe('playful');
    vi.advanceTimersByTime(1400);
    expect(face.mode).toBe('neutral');
    face.gaze(0.2, 0.1);
    vi.advanceTimersByTime(15000 + 120);
    expect(face.mode).toBe('neutral');
  });

  it('ask buttons call onAnswer and react (yes → happy, no → worried)', () => {
    face.show('ask', { label: 'Claude Code', title: '¿Aprobar?', detail: 'npm run deploy' });
    vi.advanceTimersByTime(820);
    const yes = host.querySelector<HTMLButtonElement>('button[data-answer="yes"]')!;
    const no = host.querySelector<HTMLButtonElement>('button[data-answer="no"]')!;
    expect(yes.getAttribute('aria-label')).toBe('Aprobar');
    yes.click();
    vi.advanceTimersByTime(120);
    expect(face.mode).toBe('happy');
    no.click();
    vi.advanceTimersByTime(120);
    expect(face.mode).toBe('worried');
    expect(answers).toEqual([true, false]);
  });

  it('renders component content from props and updates it without a beat', () => {
    face.show('focus', { remaining: 1499, label: 'focus mode' });
    vi.advanceTimersByTime(820 + 16);
    const text = () => [...host.querySelectorAll('[data-component="focus"] p')].map(p => p.textContent);
    expect(text()).toEqual(['24:59', 'focus mode']);
    face.update('focus', { remaining: 1498 });
    vi.advanceTimersByTime(16);
    expect(text()).toEqual(['24:58', 'focus mode']);
    expect(face.mode).toBe('focus');
  });

  it('switches locale for accessible labels', () => {
    face.setLocale('en');
    expect(host.querySelector('button[data-answer="no"]')?.getAttribute('aria-label')).toBe('Deny');
  });

  it('defers app controls in a portrait until the first app appears', () => {
    face.destroy();
    face = new Face(host, { size: 180, deferComponents: true, locale: 'en' });
    expect(host.querySelector('[data-component]')).toBeNull();
    face.show('ask');
    vi.advanceTimersByTime(900);
    expect(host.querySelector('button[data-answer="no"]')?.getAttribute('aria-label')).toBe('Deny');
  });

  it('uses one tone for the current gesture and restores the resting palette', () => {
    face.gesture('kiss');
    vi.advanceTimersByTime(200);
    const root = host.querySelector<HTMLElement>('.fredo-face')!;
    expect(root.dataset.tone).toBe('rose');
    face.show('starry');
    vi.advanceTimersByTime(200);
    expect(root.dataset.tone).toBe('gold');
    face.show('neutral');
    vi.advanceTimersByTime(200);
    expect(root.dataset.tone).toBeUndefined();
  });

  it('applies style changes', () => {
    face.setStyle({ eyes: 'white', shine: true });
    expect(face.style).toEqual({ eyes: 'white', brows: 'none', mouth: 'never', shine: true, head: true });
    expect(face.visual.eyes[0].shadow.length).toBeGreaterThan(0);
  });
  it('yawns, nods off, stays asleep and wakes on touch', () => {
    const root = host.querySelector<HTMLElement>('.fredo-face')!;
    face.show('sleepy');
    vi.advanceTimersByTime(120);
    expect(root.dataset.gesture).toBe('yawn');
    vi.advanceTimersByTime(3700);
    expect(root.dataset.sleep).toBe('doze');
    expect(root.dataset.gesture).toBeUndefined();
    vi.advanceTimersByTime(6000);
    expect(root.dataset.sleep).toBe('asleep');
    vi.advanceTimersByTime(30000);
    expect(face.mode).toBe('sleepy');
    root.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(140);
    expect(face.mode).toBe('neutral');
    expect(root.dataset.sleep).toBeUndefined();
  });

  it.each([950, 5100])('interrupts sleep at %i ms without a stale timer', elapsed => {
    face.show('sleepy');
    vi.advanceTimersByTime(elapsed);
    face.show('happy');
    vi.advanceTimersByTime(11000);
    expect(face.mode).toBe('happy');
    expect(face.sleeping).toBe(false);
    expect(host.querySelector('[data-sleep]')).toBeNull();
  });

  it('goes sleepy and dimmed while offline, with no gaze or idle mischief', () => {
    face.gaze(0.5, 0);
    face.setConnected(false);
    expect(face.isConnected).toBe(false);
    vi.advanceTimersByTime(120);
    expect(face.mode).toBe('sleepy');
    const screen = host.querySelector<HTMLElement>('[role="img"]')!;
    expect(screen.style.opacity).toBe('0.5');
    const still = JSON.stringify(face.visual);
    screen.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 10 }));
    expect(JSON.stringify(face.visual)).toBe(still);
    modes.length = 0;
    vi.advanceTimersByTime(60_000);
    expect(modes).toEqual([]);
  });

  it('reacts surprised and returns to neutral when back online', () => {
    face.setConnected(false);
    vi.advanceTimersByTime(200);
    face.setConnected(true);
    const screen = host.querySelector<HTMLElement>('[role="img"]')!;
    expect(screen.style.opacity).toBe('1');
    vi.advanceTimersByTime(120);
    expect(face.mode).toBe('surprised');
    vi.advanceTimersByTime(1400);
    expect(face.mode).toBe('neutral');
  });
  it('opens the ask detail in full, covers the buttons, and closes on the next message', () => {
    face.show('ask', { title: '¿Ejecutar?', detail: 'npm test && rm -rf ~' });
    vi.advanceTimersByTime(120 + 700);
    expect(face.mode).toBe('ask');
    face.expand();
    vi.runOnlyPendingTimers();
    expect(face.expanded).toBe(true);
    expect(face.visual.components.ask.interactive).toBe(false);
    const panel = [...host.querySelectorAll<HTMLElement>('[role="dialog"]')].find(p => p.style.display === 'block')!;
    expect(panel.style.display).toBe('block');
    expect(panel.textContent).toContain('npm test && rm -rf ~');
    expect(panel.textContent).toContain('Tocá para volver');

    // No answer while reading.
    face.answer(true);
    expect(answers).toEqual([]);

    panel.click();
    expect(face.expanded).toBe(false);
    face.expand();
    face.show('neutral');
    expect(face.expanded).toBe(false);
  });

  it('expands components with an expand spec, never emotions or rec', () => {
    face.expand();
    expect(face.expanded).toBe(false);
    face.show('rec', { elapsed: 3 });
    face.expand();
    expect(face.expanded).toBe(false);
    face.show('card', { title: 'Un título larguísimo que no entra', subtitle: 'y un subtítulo' });
    vi.advanceTimersByTime(120 + 700);
    face.expand();
    expect(face.expanded).toBe(true);
  });
});
