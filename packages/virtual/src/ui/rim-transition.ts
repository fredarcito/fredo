import { defaultSpec, headPath } from '@fredo/face';

const head = defaultSpec.layers.head;
const center = defaultSpec.canvas.size / 2;
const samples = 120;
const half = samples / 2;
const ease = 'cubic-bezier(.38,0,.32,1)';

// Sample the two outlines once. Corresponding points run clockwise from
// the crown, so the cheek stays next to the eyes throughout the stretch.
function outlines(contour: SVGPathElement) {
  const start = headPath(head, samples, -Math.PI / 2).slice(1, -2).split(' L').map(pair => {
    const [x, y] = pair.split(' ').map(Number);
    return { x: x!, y: y! };
  });
  const edge = contour.cloneNode() as SVGPathElement;
  // Only the curved, visible side. The closing lines lie outside the screen.
  edge.setAttribute('d', contour.getAttribute('d')!.split(' H')[0]!);
  const length = edge.getTotalLength();
  const end = start.map((_, i) => {
    if (i <= half) return edge.getPointAtLength(length * i / half);
    const a = Math.PI * (i - half) / half;
    return { x: 48 - 77 * Math.sin(a), y: center + 134 * Math.cos(a) };
  });
  return (position: number, scale: number, blend: number, stretch: number) => {
    const tension = 4 * blend * (1 - blend);
    const body = start.map((point, i) => {
      const tip = end[i]!;
      // Pull the two ends into the bezel before the shoulders open out.
      // Keep enough width around the eyes as the body changes aspect ratio.
      const reach = Math.abs(tip.y - center) / 134;
      const flex = 10 * Math.cos((i - half / 2) * Math.PI / half) - 62 * reach ** 4;
      const x = position + (point.x - head.cx) * scale * (1 - blend) + (tip.x - 27) * blend + tension * flex;
      const y = center + (point.y - center) * scale * (1 - blend) + (tip.y - center) * blend;
      return { x, y: center + (y - center) * stretch };
    });
    // Round the joins while they travel across the visible part of the screen.
    // At rest both outlines remain exact.
    const points = body.map((point, i) => {
      let { x, y } = point;
      for (let j = -7; j <= 7; j++) {
        const neighbor = body[(i + j + samples) % samples]!;
        x += (neighbor.x - point.x) * tension / 15;
        y += (neighbor.y - point.y) * tension / 15;
      }
      return x.toFixed(2) + ' ' + y.toFixed(2);
    });
    return `path("M${points.join(' L')} Z")`;
  };
}

/** One reversible timeline for the eyes, skin and menu. */
export class RimTransition {
  private running: Animation[] = [];
  private bodyFrames?: Keyframe[];

  constructor(private face: HTMLElement, private rim: HTMLElement, private grid: HTMLElement, private k: number) {}

  play(opening: boolean) {
    const contour = this.rim.querySelector<SVGPathElement>('path');
    const skin = this.face.querySelector<SVGSVGElement>('[data-part="head"]');
    if (!skin || !contour?.getTotalLength || !globalThis.CSS?.supports('d', 'path("M0 0 L1 1")') ||
        globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (this.running.length) {
      for (const animation of this.running) animation.reverse();
      return;
    }

    const animate = (node: Element, frames: Keyframe[]) => {
      this.running.push(node.animate(frames, {
        duration: 660, direction: opening ? 'normal' : 'reverse', fill: 'both', easing: ease,
      }));
    };
    this.face.classList.add('fredo-morphing');
    this.rim.classList.add('fredo-morphing');
    this.grid.classList.add('fredo-morphing');
    // Lead with the eyes, compress against the edge, then gently settle.
    const poses = [
      { offset: 0, x: center, scale: 1, blend: 0, stretch: 1 },
      { offset: .25, x: 151, scale: .78, blend: 0, stretch: 1 },
      { offset: .55, x: 71, scale: .42, blend: .31, stretch: .88 },
      { offset: .78, x: 33, scale: .22, blend: .78, stretch: .98 },
      { offset: .91, x: 25, scale: .175, blend: 1, stretch: 1.04 },
      { offset: 1, x: 27, scale: .18, blend: 1, stretch: 1 },
    ];
    animate(this.face, poses.map(({ offset, x, scale, blend }) => ({
      offset, transform: `translate(${(x-center)*this.k}px, ${(center-head.cy)*scale*blend*this.k}px) scale(${scale})`,
    })));
    if (!this.bodyFrames) {
      const shape = outlines(contour);
      this.bodyFrames = poses.map(({ offset, x, scale, blend, stretch }) => ({
        offset, d: shape(x, scale, blend, stretch),
        fill: `rgb(${6+3*blend}, ${21+14*blend}, ${45+4*blend})`,
        stroke: `rgb(38, ${141-56*blend}, ${177-74*blend})`,
        strokeOpacity: Math.min(1, Math.max(0, (offset - .26) / .18)),
      }));
    }
    animate(contour, this.bodyFrames);
    animate(skin, [
      { opacity: 1, visibility: 'visible' },
      { offset: .12, opacity: 1, visibility: 'visible' },
      { offset: .3, opacity: 0, visibility: 'visible' },
      { opacity: 0, visibility: 'visible' },
    ]);
    animate(this.rim, [{ opacity: 0 }, { offset: .26, opacity: 1 }, { opacity: 1 }]);
    animate(contour.ownerSVGElement!, [
      { maskSize: '100% 220%' }, { offset: .48, maskSize: '100% 132%' }, { maskSize: '100% 100%' },
    ]);
    animate(this.grid, [
      { opacity: 0, translate: '22px 0' },
      { offset: .48, opacity: 0, translate: '22px 0' },
      { opacity: 1, translate: '0 0' },
    ]);
    this.running[0]!.onfinish = () => this.stop();
  }

  stop() {
    if (!this.running.length) return;
    this.running[0]!.onfinish = null;
    for (const animation of this.running) animation.cancel();
    this.running = [];
    for (const node of [this.face, this.rim, this.grid]) node.classList.remove('fredo-morphing');
  }
}
