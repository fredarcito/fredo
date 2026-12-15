import { appColors } from './app-colors.ts';
export { appColors } from './app-colors.ts';
import { isIconName } from '@fredo/ui';
import { iconSvg } from './render.ts';
import type { AppLike } from './shell.ts';
import './app-grid.css';

const STEP = 82;
const SIZE = 74;
const COL = 96;
const CENTER = 202;
const TOP = 78;
const VISIBLE = 4;
const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
const reduced = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function appButton(app: AppLike, i: number) {
  const b = document.createElement('button');
  const icon = app.icon && isIconName(app.icon) ? app.icon : 'blocks';
  const [bg, ink] = appColors(icon, i);
  b.type = 'button';
  b.dataset.fredoApp = app.id;
  b.dataset.index = String(i);
  b.setAttribute('aria-label', app.name);
  b.tabIndex = -1;
  b.style.backgroundColor = bg;
  b.style.color = ink;
  const svg = iconSvg(icon, 38);
  svg.setAttribute('stroke-width', '1.85');
  // Solid silhouettes make small glyphs easier to distinguish at a glance.
  if (['heart','moon','message-circle','bell'].includes(icon)) svg.setAttribute('fill', ink);
  if (icon === 'music') svg.querySelectorAll('circle').forEach(c => c.setAttribute('fill', ink));
  if (icon === 'message-circle') {
    for (const x of [8,12,16]) {
      const dot = document.createElementNS(svg.namespaceURI, 'circle');
      for (const [key, v] of Object.entries({cx:x, cy:12, r:1.2, fill:bg, stroke:'none'})) dot.setAttribute(key, String(v));
      svg.append(dot);
    }
  }
  if (['settings','clock','mail','calendar-days','calendar'].includes(icon)) {
    const outline = svg.querySelector('rect, circle, path')!;
    const shape = svg.querySelector('rect') ?? outline;
    shape.setAttribute('fill', ink);
    shape.setAttribute('stroke', ink);
    svg.prepend(shape);
    svg.style.color = bg;
  }
  b.append(svg);
  return b;
}

/** Vertical grid on the logical 404px face. Paint the visible rows only.
 * A single time-based animation handles coasting, wheel and key input. */
export class AppGrid {
  private readonly mask = document.createElement('div');
  private readonly thumb = document.createElementNS('http://www.w3.org/2000/svg','circle');
  private rows: HTMLElement[] = [];
  private count = 0;
  private offset = 0;
  private target = 0;
  private start = 0;
  private lastTime = 0;
  private lastY = 0;
  private speed = 0;
  private frame: number | null = null;
  private hideTimer?: ReturnType<typeof setTimeout>;
  private wheelTimer: ReturnType<typeof setTimeout> | undefined;
  private pressed: HTMLElement | null = null;
  private readonly gaze: (x: number, y: number) => void;
  index = 0;

  private readonly onScroll: (active: boolean) => void;

  constructor(layer: HTMLElement, gaze: (x: number, y: number) => void, onScroll: (active: boolean) => void) {
    this.onScroll = onScroll;
    this.gaze = gaze;
    this.mask.className = 'fredo-grid';
    const arc = document.createElementNS('http://www.w3.org/2000/svg','svg');
    arc.setAttribute('viewBox','0 0 404 404');
    arc.setAttribute('class','fredo-scroll');
    for (const [key,value] of Object.entries({cx:202,cy:202,r:194,fill:'none',stroke:'#56e3dc','stroke-width':3,'stroke-linecap':'round','stroke-dasharray':'38 1220'})) {
      this.thumb.setAttribute(key,String(value));
    }
    arc.append(this.thumb);
    layer.append(this.mask, arc);
  }

  private get max() { return Math.max(0, this.rows.length - VISIBLE) * STEP; }

  setApps(apps: AppLike[], selected: number) {
    this.stop();
    this.count = apps.length;
    this.rows = [];
    for (let i = 0; i < apps.length;) {
      const row = document.createElement('div');
      const chunk = apps.slice(i, i + 3);
      chunk.forEach((app,j) => {
        const b = appButton(app, i+j);
        const columns = chunk.length;
        b.style.left = (CENTER + (j - (columns-1)/2) * COL - SIZE/2) + 'px';
        row.append(b);
      });
      this.rows.push(row);
      i += chunk.length;
    }
    this.mask.replaceChildren(...this.rows);
    this.offset = clamp(this.offset, this.max);
    this.select(selected, false);
  }

  private paint() {
    const n = this.rows.length;
    const first = TOP + Math.max(0,VISIBLE-n) * STEP / 2;
    const middle = CENTER;
    const fixedSize = reduced();
    this.rows.forEach((row, i) => {
      const y = first + i * STEP - this.offset;
      const visible = y > 20 - SIZE/2 && y < 404 + SIZE/2;
      if (row.hidden === visible) row.hidden = !visible;
      if (!visible) return;
      const weight = Math.max(0, 1 - Math.abs(y - middle) / STEP);
      const scale = fixedSize ? 1 : 1 + .08 * weight * weight * (3 - 2 * weight);
      // Make room for the eyes as each row passes the middle of the display.
      const inset = fixedSize ? 0 : 5 * weight * weight;
      row.style.transform = `translate3d(${inset}px,${y - SIZE/2}px,0)`;
      row.style.setProperty('--zoom', String(scale));
      row.style.pointerEvents = y < 48 || y > 350 ? 'none' : 'inherit';
    });
    if (this.max) this.thumb.style.transform = `rotate(${-35 + 67*this.offset/this.max}deg)`;
  }

  private pulse() {
    if (!this.max) return;
    if (this.thumb.style.opacity !== '1' && !reduced()) this.onScroll(true);
    this.thumb.style.opacity = '1';
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.hideIndicator(), 650);
  }

  private hideIndicator() {
    if (this.thumb.style.opacity === '1') this.onScroll(false);
    this.thumb.style.opacity = '0';
  }

  private cancel() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    clearTimeout(this.wheelTimer);
    this.wheelTimer = undefined;
  }

  stop() {
    this.cancel();
    this.release();
    clearTimeout(this.hideTimer);
    this.hideIndicator();
    this.target = this.offset;
  }

  private release() {
    this.pressed?.removeAttribute('data-pressed');
    this.pressed = null;
  }

  private animate(to: number, ms: number) {
    this.cancel();
    const from = this.offset;
    this.target = clamp(to,this.max);
    const delta = this.target - from;
    if (reduced() || Math.abs(delta) < .1) {
      this.offset = this.target;
      this.paint();
      return;
    }
    this.pulse();
    const start = performance.now();
    const tick = (time: number) => {
      const t = clamp((time-start)/ms,1);
      this.offset = from + delta * (1 - (1-t)**3);
      this.paint();
      this.frame = t < 1 ? requestAnimationFrame(tick) : null;
    };
    this.frame = requestAnimationFrame(tick);
  }

  select(index: number, animate = true) {
    this.index = clamp(index,Math.max(0,this.count-1));
    const row = Math.floor(this.index / 3);
    const top = Math.round(this.offset/STEP);
    const next = Math.max(row - VISIBLE + 1, Math.min(row, top)) * STEP;
    if (animate) this.animate(next,250);
    else {
      this.offset = this.target = clamp(next,this.max);
      this.paint();
    }
  }

  key(delta: number) {
    this.select(this.index + delta);
    const i = this.index;
    const row = Math.floor(i / 3);
    const columns = this.rows[row]?.childElementCount ?? 3;
    const x = CENTER + (i % 3 - (columns - 1) / 2) * COL;
    const y = TOP + Math.max(0, VISIBLE - this.rows.length) * STEP / 2 + row * STEP - this.target;
    this.look(x, y);
    const button = this.mask.querySelector<HTMLElement>(`[data-index="${i}"]`);
    if (button) {
      button.parentElement!.hidden = false;
      button.focus({ preventScroll: true });
    }
  }

  begin(x: number, y: number, time: number, target: EventTarget | null) {
    this.cancel();
    this.start = this.target = this.offset;
    this.lastTime = time;
    this.lastY = y;
    this.speed = 0;
    this.release();
    this.pressed = (target as HTMLElement)?.closest?.('[data-fredo-app]') ?? null;
    this.pressed?.setAttribute('data-pressed','');
    this.look(x,y);
  }

  look(x: number, y: number) {
    this.gaze(clamp((x - 27) / 280, .88), Math.max(-1, Math.min(1, (y - CENTER) / 145)));
  }

  drag(x: number, y: number, startY: number, time: number) {
    this.release();
    this.cancel();
    const dt = Math.max(1,time-this.lastTime);
    const v = (this.lastY-y)/dt;
    this.speed += (v-this.speed)*(1-Math.exp(-dt/32));
    this.lastTime = time;
    this.lastY = y;
    this.offset = clamp(this.start + startY-y,this.max);
    this.paint();
    this.pulse();
    this.look(x,y);
  }

  end(time: number, moved: boolean, cancel = false) {
    const index = this.pressed?.dataset.index;
    this.release();
    if (!moved && !cancel && index !== undefined) return Number(index);
    const v = cancel || time-this.lastTime > 85 ? 0 : Math.max(-2.5,Math.min(2.5,this.speed));
    const next = clamp(Math.round((this.offset + v*155)/STEP)*STEP,this.max);
    if (this.max) this.index = Math.round(next / STEP) * 3 + 4;
    this.animate(next, 185 + Math.min(365, Math.abs(next-this.offset)*1.65));
    return -1;
  }

  wheel(delta: number) {
    if (!this.max) return;
    // Keep one frame loop alive across a trackpad burst. New samples only
    // move the destination, so even input faster than the display can paint.
    if (this.wheelTimer === undefined) {
      this.cancel();
      let last = performance.now();
      const follow = (now: number) => {
        const dt = Math.max(0, now - last);
        last = now;
        this.offset += (this.target - this.offset) * (1 - Math.exp(-dt / 32));
        this.paint();
        this.frame = requestAnimationFrame(follow);
      };
      if (!reduced()) this.frame = requestAnimationFrame(follow);
    }
    clearTimeout(this.wheelTimer);
    this.target = clamp(this.target + delta, this.max);
    if (reduced()) {
      this.offset = this.target;
      this.paint();
    }
    this.pulse();
    this.gaze(.78, delta > 0 ? .55 : -.55);
    this.wheelTimer = setTimeout(() => {
      const row = Math.round(this.target / STEP);
      this.index = row * 3 + 4;
      this.animate(row*STEP,180);
    },100);
  }
}
