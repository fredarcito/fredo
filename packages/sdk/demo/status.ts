#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// EXPERIMENTAL demo: the assistant's status on Fredo's head. Goes through
// thinking, listening, alert and answering on the resting face, then again
// above a view (the small head).
//
//   npm run virtual       # hub + virtual robot (other terminal)
//   npm run demo:status   # FREDO_URL overrides the hub URL

import { createFredo } from '../src/index.ts';

const fredo = createFredo({ source: 'demo-status', ...(process.env.FREDO_URL && { url: process.env.FREDO_URL }) });
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
const say = (s: string) => console.log(`▸ ${s}`);

async function tour(where: string): Promise<void> {
  for (const [state, text] of [
    ['thinking', 'thinking: an arc goes around the rim'],
    ['listening', 'listening: bars on both sides'],
    ['alert', 'alert: a dot at the top right (tap the head to clear it)'],
    ['answering', 'answering: a moment of happy eyes, then rest'],
  ] as const) {
    say(`${where} · ${text}`);
    await fredo.status(state);
    await pause(state === 'answering' ? 2500 : 4000);
  }
}

await fredo.clear();
await tour('resting face');

await fredo.view({
  view: {
    root: 'm',
    elements: {
      m: { type: 'center', children: ['i', 't', 's'] },
      i: { type: 'icon', props: { name: 'git-pull-request', tone: 'info' } },
      t: { type: 'title', props: { text: 'Refactor del hub' } },
      s: { type: 'text', props: { text: 'Claude está trabajando' } },
    },
  },
});
await pause(1500);
await tour('above a view');

await fredo.status('idle');
await fredo.clear();
say('Done.');
