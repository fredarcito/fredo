#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// EXPERIMENTAL demo: plays an agent talking to Fredo's MCP server over stdio.
// It composes a bitcoin price view (fixing an invalid first try), shows it,
// saves it as a module and saves five more, one per kind of app: Clima, Agenda
// (rows), Mensajes (rows with unread dots), Resumen (panel) and Música (icon
// buttons), so the dial has six apps.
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
    chart: { type: 'sparkline', props: { points: [94100, 95200, 94800, 96100, 95800, 97250], fill: true, dot: true } },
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

say('fredo_save_module: five more apps, one per kind');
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
      m: { type: 'stack', props: { gap: 'sm' }, children: ['l', 'li'] },
      l: { type: 'label', props: { text: 'Hoy' } },
      li: { type: 'list', children: ['a', 'b', 'c'] },
      a: { type: 'row', props: { title: 'Daily', subtitle: 'Meet · 15 min', icon: 'video', trailing: '10:00' } },
      b: { type: 'row', props: { title: 'Almuerzo con producto', subtitle: 'Cocina', icon: 'utensils', trailing: '12:30' } },
      c: { type: 'row', props: { title: 'Revisión de diseño', subtitle: 'Sala 2', icon: 'pen-tool', trailing: '16:00' } },
    },
  },
});
await call('fredo_save_module', {
  name: 'Mensajes', icon: 'message-circle', mood: 'curious',
  view: {
    root: 'm',
    elements: {
      m: { type: 'stack', props: { gap: 'sm' }, children: ['l', 'li'] },
      l: { type: 'label', props: { text: '2 sin leer' } },
      li: { type: 'list', children: ['a', 'b', 'c'] },
      a: { type: 'row', props: { title: 'Ana', subtitle: '¿Revisás mi PR?', monogram: 'AN', trailing: '9:41', unread: true } },
      b: { type: 'row', props: { title: 'Equipo web', subtitle: 'Deploy listo', monogram: 'EW', trailing: '9:12', unread: true } },
      c: { type: 'row', props: { title: 'Leo', subtitle: 'Gracias!', monogram: 'LE', trailing: 'ayer' } },
    },
  },
});
await call('fredo_save_module', {
  name: 'Resumen', icon: 'sparkles',
  view: {
    root: 'p',
    elements: {
      p: { type: 'panel', props: { title: 'Resumen', icon: 'sparkles', items: ['3 PRs para revisar', 'Deploy de web en verde', 'Daily en 20 minutos'] } },
    },
  },
});
await call('fredo_save_module', {
  name: 'Música', icon: 'music', mood: 'content',
  view: {
    root: 'm',
    elements: {
      m: { type: 'center', children: ['i', 't', 's', 'b'] },
      i: { type: 'icon', props: { name: 'headphones', tone: 'info' } },
      t: { type: 'title', props: { text: 'Lo-fi para programar' } },
      s: { type: 'text', props: { text: 'Playlist · 42 min' } },
      b: { type: 'buttons', props: { items: [{ icon: 'skip-back' }, { icon: 'play', tone: 'info' }, { icon: 'skip-forward' }] } },
    },
  },
});

await call('fredo_clear', {});
say('Done. On the virtual robot: swipe up from the face (or press ↑) for the dial; drag around to turn it, tap an app to open it; swipe sideways (or ← →) for the next app; hold or swipe down to go back.');
await client.close();
