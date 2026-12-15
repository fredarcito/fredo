// Run after building the native simulator. All messages stay in an in-memory test hub.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startHub } from '../../packages/hub/src/server.ts';

const hub = await startHub({ port: 0 });
assert.notEqual(hub.port, 7777);
const here = fileURLToPath(new URL('.', import.meta.url));
const client = new Client({ name: 'native-test', version: '1' });
const child = spawn(here+'build/fredo', ['--test-hub'], {
  stdio: ['pipe','pipe','inherit'], env: { ...process.env, FREDO_PORT: String(hub.port) },
});
const guard = setTimeout(() => child.kill(), 30000);
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
const sent = new Set();
async function tool(name, args = {}) {
  sent.add('fredo_'+name);
  const result = await client.callTool({ name: 'fredo_'+name, arguments: args });
  assert(!result.isError, JSON.stringify(result.content));
  return result.structuredContent;
}
async function input(command='step 34') {
  child.stdin.write(command+'\n');
  const { value } = await lines.next();
  assert(value, 'native simulator stopped');
  return value;
}
async function expect(re) {
  let s;
  for (let i=0;i<80;i++) {
    s=await input();
    if (re.test(s)) return;
    await sleep(25);
  }
  assert.match(s,re);
}
async function shot(n) {
  await input('step 600');
  await input('shot '+n);
}
const view = {root:'t', elements:{t:{type:'title',props:{text:'Mi estación'}}}};
try {
  await client.connect(new StdioClientTransport({
    command:process.execPath, args:['--experimental-strip-types','--no-warnings',here+'../../packages/mcp/src/main.ts'],
    env:{...process.env,FREDO_URL:hub.url},
  }));
  await expect(/^0 0 0 0 - idle/);
  await tool('view',{view,mood:'curious',progress:.6});
  await expect(/ 1 view idle curious/);
  await tool('save_module',{name:'Estación',id:'station',icon:'cloud-rain',view});
  await tool('show',{title:'Todo listo',subtitle:'Compilación OK'});
  await expect(/^1 1 0 1 view/);
  await shot(1);
  await input('tap 232 29');
  await expect(/^1 1 1 1/);
  await shot(2);
  await input('tap 155 358');
  await sleep(80);
  const inbox = async () => (await (await fetch(hub.url+'/inbox')).json()).items;
  assert.equal((await inbox())[0].priority,true);
  await input('step 600');
  await input('tap 310 358');
  await expect(/^0 1 0 1 view/);
  await tool('clear');
  await expect(/^0 1 0 0 -/);
  await input('menu');
  await shot(3);
  await input('tap 122 90');
  await expect(/ 1 module /);
  await shot(4);
  await tool('save_module',{name:'Estación',id:'station',monogram:'MX',view});
  await input('back');
  await input('back');
  for (const yes of [false,true]) {
    const ask = tool('ask',{title:'¿Continuar?',detail:'Prueba local',timeoutMs:5000});
    await expect(/^1 1 0 0/);
    await input('tap 230 230');
    await expect(/^1 1 1 1/);
    await shot(5);
    await input('tap 233 293');
    assert.equal((await inbox()).length,1);
    await input(yes?'tap 310 293':'tap 155 293');
    assert.equal((await ask).approved,yes);
    await expect(/^0 1 0 0/);
  }
  const expired = tool('ask',{title:'Prueba',timeoutMs:600});
  await expect(/^1 1 0 0/);
  await input('mail');
  assert.equal((await expired).approved,null);
  await expect(/^0 1 0 0/);
  await tool('ring',{value:.71,label:'Objetivo'});
  await expect(/ 1 ring /);
  await shot(6);
  await tool('list',{title:'Agenda',items:['Café','Equipo','Viaje','Casa'].map((label,i)=>({label,time:'1'+i+':00',dim:!i}))});
  await expect(/ 1 list /);
  await shot(7);
  await input('next');
  await shot(8);
  await tool('record',{action:'start'});
  await expect(/ 1 record /);
  await input('step 1200');
  await shot(9);
  await tool('record',{action:'stop'});
  await expect(/ 0 - /);
  await tool('focus',{seconds:60,label:'Enfoque'});
  await expect(/ 1 focus /);
  await input('step 1200');
  await shot(10);
  await tool('face',{emotion:'happy',ms:500,back:'curious'});
  await expect(/idle happy/);
  await input('step 550');
  await expect(/idle curious/);
  for (const state of ['thinking','listening','alert']) {
    await tool('status',{state});
    await expect(new RegExp(' '+state+' '));
  }
  await input('tap 230 230');
  await expect(/ idle /);
  await tool('status',{state:'answering'});
  await expect(/ idle happy/);
  await tool('status',{state:'idle'});
  // Calling for attention: Fredo's own move, the emotion stays; cards remind at 20 s.
  const mood = async () => (await input()).split(' ')[6];
  const before = await mood();
  await tool('show',{title:'Recordatorio',subtitle:'Prueba de atención'});
  await expect(/^1 .* attend$/);
  const after = await mood();
  assert(after===before || after==='neutral', `attention changed the emotion: ${before} → ${after}`);
  await input('step 2000');
  await expect(/ -$/);
  await input('step 18500');
  await expect(/ attend$/);
  // A card replaced while it is being read keeps the mailbox open; "Ver más" opens the
  // whole text in a panel, a tap closes it, and back then closes the mailbox.
  await input('mail');
  await expect(/^1 \d+ 1 1/);
  await tool('show',{title:'Recordatorio',subtitle:'Una versión nueva y bastante más larga de este aviso, que no entra en una línea'});
  await input('step 600');
  await expect(/^1 \d+ 1 1/);
  await input('tap 233 258');
  await input('step 400');
  await input('back');
  await expect(/^1 \d+ 1 1/);
  await input('back');
  await expect(/^1 \d+ 0/);
  assert.deepEqual(sent,new Set((await client.listTools()).tools.map(t=>t.name)));
  console.log('PASS',sent.size,'MCP tools, mailbox priority, dismiss, both answers, expiration, saved app, attention reminders and a card replaced while read');
} finally {
  clearTimeout(guard);
  child.stdin.end();
  await client.close();
  await hub.close();
}
