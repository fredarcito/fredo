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
  let shown = 0;
  for (const file of (await readdir(gallery)).sort()) {
    if (!/^(01|0[3-9]|1[0-4])-.*\.json$/.test(file)) continue;
    const view = JSON.parse(await readFile(new URL(file, gallery), 'utf8'));
    const types = Object.values(view.elements as Record<string, { type: string }>).map(el => el.type);
    if (filter && !types.includes(filter)) continue;
    if (shown++) await pause(3500);
    const result = await client.callTool({name: 'fredo_view', arguments: {view}});
    if (result.isError) throw Error(JSON.stringify(result.content));
    console.log(file, types.join(', '));
  }
  if (!shown) throw Error('No matching gallery view for ' + filter);
} finally {
  await client.close();
}
