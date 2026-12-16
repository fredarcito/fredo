// Use the same views as the LVGL gallery, without saving anything to the dial.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { readFile, readdir } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const gallery = new URL('../../../firmware/native/gallery/', import.meta.url);
const server = fileURLToPath(new URL('../src/main.ts', import.meta.url));
const filter = process.argv[2];
const client = new Client({ name: 'Fredo gallery', version: '1' });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: ['--experimental-strip-types', '--no-warnings', server],
  env: process.env as Record<string, string>,
}));
try {
  if (filter === '--question') {
    const question = process.argv.slice(3).join(' ').trim();
    if (!question) throw Error('Supply a question');
    const url = 'http://127.0.0.1:' + (process.env.FREDO_PORT || '7777') + '/assistant/question';
    const res = await fetch(url, {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({question}),
      signal:AbortSignal.timeout(305000),
    });
    if (!res.ok) throw Error('Assistant HTTP ' + res.status);
    const {view} = await res.json();
    const result = await client.callTool({name:'fredo_view', arguments:{view}});
    if (result.isError) throw Error(JSON.stringify(result.content));
    console.log(Object.values(view.elements as Record<string,{type:string}>).map(el => el.type).join(', '));
  } else await galleryDemo();
} finally {
  await client.close();
}

async function galleryDemo() {
  let shown = 0;
  for (const file of (await readdir(gallery)).sort()) {
    if (!file.endsWith('.json')) continue;
    const view = JSON.parse(await readFile(new URL(file, gallery), 'utf8'));
    const types = Object.values(view.elements as Record<string, { type: string }>).map(el => el.type);
    if (filter && !types.includes(filter)) continue;
    if (shown++) await pause(3500);
    const result = await client.callTool({name: 'fredo_view', arguments: {view}});
    if (result.isError) throw Error(JSON.stringify(result.content));
    console.log(file, types.join(', '));
  }
  if (!shown) throw Error('No matching gallery view for ' + filter);
}
