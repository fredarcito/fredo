# @fredo/face

Fredo's face: a data spec (`spec/face.json`) and a TypeScript engine that renders it
with the DOM and CSS transitions. Ported 1:1 from `design/prototipo-cara.dc.html`.

```sh
npm run demo         # http://localhost:5173 — the prototype's controls, EN/ES
npm test             # vitest: spec shape, computeFace, Face behavior, parity with renderVals()
```

## Layers

| File | What |
| --- | --- |
| `spec/face.json` | Plain data (px on a 404×404 canvas, degrees, ms, hex, shape kinds). Also read by the firmware. |
| `src/compute.ts` | `computeFace(spec, state, props)`: pure port of `renderVals()`. Holds the rules that are not data. |
| `src/css.ts` | `visualToStyles(spec, visual)`: visual data → inline CSS (pure). |
| `src/dom.ts` | `DomRenderer`: builds the tree once, applies styles; 404 canvas scaled to the container. |
| `src/face.ts` | `Face`: `show`, `update`, `react`, `setStyle`, `setLocale`, `gaze`, idle mischief, `onAnswer`. |
| `src/i18n.ts` | `en` / `es` strings the face shows (REC, button labels). Content comes from props. |

## Usage

```ts
import { Face } from '@fredo/face';

const face = new Face(document.getElementById('robot')!, {
  locale: 'es',
  onAnswer: approved => console.log(approved),
});
face.show('ask', { label: 'Claude Code', title: '¿Aprobar?', detail: 'npm run deploy' });
face.show('focus', { remaining: 25 * 60, label: 'modo foco' });
face.update('focus', { remaining: 24 * 60 + 59 }); // no beat
face.react('happy', 'neutral');
face.setStyle({ eyes: 'white', shine: false });
```

Component props: card `{title, subtitle}`, ask `{label, title, detail}`, ring `{value, label}`,
list `{title, items[{time, label, dim?}]}`, rec `{elapsed}`, focus `{remaining, label}`.
Times accept a string (`"24:59"`) or seconds.

Fonts (Space Grotesk, Inter, JetBrains Mono) are not bundled: load them in the page.
