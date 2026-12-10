#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// EXPERIMENTAL demo: plays an agent talking to Fredo's MCP server over stdio.
// It composes a bitcoin price view (fixing an invalid first try), shows it,
// saves it as a module and saves three more, so the dial has four apps.
//
//   npm run virtual      # hub + virtual robot (other terminal)
//   npm run demo:apps    # FREDO_URL overrides the hub URL

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';

const server = fileURLToPath(new URL('../src/main.ts', import.meta.url));
const env = { ...process.env, ...(process.env.FREDO_URL ? { FREDO_URL: process.env.FREDO_URL } : {}) } as Record<string, string>;
const client = new Client({ name: 'fredo-demo', version: '0.1.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ['--experimental-strip-types', '--no-warnings', server], env }));

const say = (s: string) => console.log(`\n▸ ${s}`);
const call = async (name: string, args: Record<string, unknown>) => {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[]).map(c => c.text).join('\n');
  console.log(text.replace(/^/gm, '  '));
  return { ok: !res.isError, text };
};
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

const bitcoin = (icon: string) => ({
  root: 'main',
  elements: {
    main: { type: 'center', children: ['coin', 'name', 'price', 'change', 'chart'] },
    coin: { type: 'icon', props: { name: icon, tone: 'info' } },
    name: { type: 'label', props: { text: 'Bitcoin' } },
    price: { type: 'number', props: { value: 97250.4, prefix: '$', decimals: 0 } },
    change: { type: 'delta', props: { value: 2.4 } },
    chart: { type: 'sparkline', props: { points: [94100, 95200, 94800, 96100, 95800, 97250] } },
  },
});

say('Reading the catalog (fredo://catalog)…');
const catalog = await client.readResource({ uri: 'fredo://catalog' });
console.log(`  ${(catalog.contents[0] as { text: string }).text.split('\n').length} lines`);

say('fredo_view: "an app with the bitcoin price" (first try, with a wrong icon name)');
const first = await call('fredo_view', { view: bitcoin('bitcoin-sign') });
if (first.ok) throw new Error('expected the first view to be rejected');

say('fredo_view: fixed with the suggested icon');
const fixed = await call('fredo_view', { view: bitcoin('bitcoin') });
if (!fixed.ok) process.exit(1);
await pause(2500);

say('fredo_save_module: Bitcoin');
await call('fredo_save_module', { name: 'Bitcoin', icon: 'bitcoin', view: bitcoin('bitcoin') });

say('fredo_save_module: three more apps');
await call('fredo_save_module', {
  name: 'Clima', icon: 'cloud-rain',
  view: {
    root: 'm',
    elements: {
      m: { type: 'center', children: ['i', 'n', 't', 'g'] },
      i: { type: 'icon', props: { name: 'cloud-rain', size: 'lg', tone: 'info' } },
      n: { type: 'number', props: { value: 17, unit: '°C' } },
      t: { type: 'text', props: { text: 'Lluvia por la tarde, 80 % de probabilidad' } },
      g: { type: 'tag', props: { text: 'Hoy', tone: 'info' } },
    },
  },
});
await call('fredo_save_module', {
  name: 'Agenda', icon: 'calendar',
  view: {
    root: 'm',
    elements: {
      m: { type: 'stack', children: ['l', 'li'] },
      l: { type: 'label', props: { text: 'Hoy' } },
      li: { type: 'list', children: ['a', 'b', 'c'] },
      a: { type: 'text', props: { text: '10:00 Daily' } },
      b: { type: 'text', props: { text: '12:30 Almuerzo con el equipo de producto' } },
      c: { type: 'text', props: { text: '16:00 Revisión de diseño' } },
    },
  },
});
await call('fredo_save_module', {
  name: 'Deploys', monogram: 'DP',
  view: {
    root: 'r',
    elements: {
      r: { type: 'ring', props: { hub: true }, children: ['c', 'a', 'b', 'd', 'e'] },
      c: { type: 'center', children: ['n', 'x'] },
      n: { type: 'number', props: { value: 3, size: 'md' } },
      x: { type: 'label', props: { text: 'en curso' } },
      a: { type: 'tag', props: { text: 'web', tone: 'good' } },
      b: { type: 'tag', props: { text: 'api', tone: 'good' } },
      d: { type: 'tag', props: { text: 'jobs', tone: 'bad' } },
      e: { type: 'tag', props: { text: 'docs' } },
    },
  },
});

await call('fredo_clear', {});
say('Done. On the virtual robot: swipe up from the face (or press ↑) for the dial; drag around to turn it, tap an app to open it; hold or swipe down to go back.');
await client.close();
