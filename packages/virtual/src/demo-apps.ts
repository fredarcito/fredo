import './demo-apps.css';
import type { AppLike } from './ui/shell.ts';

// Local snapshots only. The preview never connects to the hub.
import { samples } from './samples.ts';

export const demoApps: AppLike[] = samples.map(([icon, name, title, detail]) => ({
  id: 'demo-' + icon, name, icon,
  decorate: root => decorateSample(root, icon, title),
  view: {
    root: 'main',
    elements: {
      main: { type: 'center', children: ['heading', 'title', 'detail'] },
      heading: { type: 'stack', props: { direction: 'row', gap: 'sm' }, children: ['icon', 'name'] },
      icon: { type: 'icon', props: { name: icon, size: 'sm', tone: 'info' } },
      name: { type: 'label', props: { text: name } },
      title: { type: 'title', props: { text: title } },
      detail: { type: 'text', props: { text: detail } },
    },
  },
}));

function decorateSample(root: HTMLElement, icon: string, title: string) {
  const body = root.querySelector<HTMLElement>('[data-fredo-type="center"]')!;
  body.classList.add('sample-app');
  const value = body.querySelector<HTMLElement>('[data-fredo-type="title"]')!;
  value.style.fontSize = (title.length <= 5 ? 62 : title.length <= 9 ? 46 : title.length <= 14 ? 34 : 28) + 'px';
  value.style.whiteSpace = 'normal';
  const art = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  art.setAttribute('viewBox', '0 0 200 44');
  art.setAttribute('aria-hidden', 'true');
  art.dataset.fredoFit = '';
  function path(d: string, width = 3, opacity = 1) {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    line.setAttribute('d', d);
    line.setAttribute('stroke-width', String(width));
    line.setAttribute('opacity', String(opacity));
    art.append(line);
    return line;
  }
  switch (icon) {
    case 'music':
    case 'mic':
      [4, 9, 6, 12, 19, 10, 5, 10, 16, 7, 13, 9, 5, 12, 17, 10, 6, 9, 14, 8, 4, 7, 3].forEach((h, i) => {
        path(`M${12 + i * 8} ${22-h} v${2*h}`, 4, icon === 'music' && i > 13 ? .26 : 1);
      });
      break;
    case 'heart':
      path('M8 24 H50 L58 18 L65 24 H78 L85 32 L95 4 L105 39 L113 24 H129 Q139 10 149 24 H192');
      break;
    case 'clock':
    case 'timer':
    case 'bell':
    case 'compass':
      for (let i = -10; i <= 10; i++) {
        const height = i % 5 === 0 ? 15 : 7;
        path(`M${100+i*9} 34 v-${height}`, 2.5, 1 - Math.abs(i) * .075);
      }
      path('M96 7 L100 11 L104 7', 3);
      break;
    case 'sun':
    case 'moon':
      path('M10 34 H190', 2, .35);
      path('M39 34 Q100 -22 161 34', 2.5);
      path(icon === 'sun' ? 'M148 23 h.1' : 'M100 6 h.1', 11);
      break;
    case 'list-checks':
    case 'headphones':
    case 'settings':
      for (let i = 0; i < 5; i++) {
        path(`M${14+i*36} 22 h28`, 5, i < (icon === 'settings' ? 3 : 4) ? 1 : .22);
      }
      break;
    case 'cloud-rain':
      for (let i = 0; i < 13; i++) {
        path(`M${32+i*12} ${8+(i*7)%16} l-4 10`, 3, .4 + (i%4)*.18);
      }
      break;
    default:
      return;
  }
  body.append(art);
}
