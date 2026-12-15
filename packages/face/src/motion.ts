import moves from '../spec/moves.json' with { type: 'json' };

// [elapsed ms, x, y, tilt degrees, vertical stretch percent]. The board
// evaluates the same smoothstep segments, without storing per-frame samples.
const poses = new Map(Object.entries(moves).map(([name, keys]) => {
  const duration = keys.at(-1)![0]!;
  const frames = keys.map(([ms, x, y, tilt, stretch]) => ({
    offset: ms! / duration,
    easing: 'cubic-bezier(0.333333,0,0.666667,1)',
    transform: `translate(${x}px,${y}px) rotate(${tilt}deg)`,
    stretch: `scale(${1 - stretch! / 135},${1 + stretch! / 100})`,
  }));
  return [name, {
    duration,
    move: frames.map(({offset, easing, transform}) => ({offset, easing, transform})),
    deform: frames.map(({offset, easing, stretch}) => ({offset, easing, transform: stretch})),
  }];
}));

export class Motion {
  private active: Animation[] = [];
  private name = '';

  private readonly layer: HTMLElement;
  private readonly head: SVGElement;

  constructor(layer: HTMLElement, head: SVGElement) {
    this.layer = layer;
    this.head = head;
  }

  play(name: string): void {
    if (this.name === name) return;
    this.name = name;
    if (!this.layer.animate || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this.stop();
      return;
    }
    const pose = poses.get(name);
    // Read only on interruption. A new command starts from the visible pose.
    const targets = [this.layer, this.head];
    const current = targets.map((el, i) => this.active[i]?.playState === 'running'
      ? getComputedStyle(el).transform : 'none');
    this.stop();
    if (!pose && current.every(t => t === 'none')) return;
    this.active = targets.map((el, i) => {
      const track = i === 0 ? pose?.move : pose?.deform;
      const frames: Keyframe[] = track ? [...track] : [{}, { transform: 'none' }];
      if (current[i] !== 'none') frames[0] = { offset: 0, transform: current[i]!, easing: 'ease-out' };
      return el.animate(frames, { duration: pose?.duration ?? 290 });
    });
  }

  stop(): void {
    for (const animation of this.active) {
      animation.finished.catch(error => {
        if (error.name !== 'AbortError') throw error;
      });
      animation.cancel();
    }
    this.active = [];
  }
}
