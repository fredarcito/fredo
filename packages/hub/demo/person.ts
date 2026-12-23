// What the desktop app can do in the person's name, and an agent cannot.
// On a hub of its own: your mailbox and your paired robot are not touched.
import { randomBytes } from 'node:crypto';
import { startHub } from '../src/index.ts';
import { connectFakeRobot } from '../src/testing.ts';

const key = randomBytes(32).toString('hex');
const hub = await startHub({ port: 0, appKey: key });
const robot = await connectFakeRobot(hub);
const post = (path: string, body: unknown, auth?: string) => fetch(hub.url + path, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(auth && { authorization: `Bearer ${auth}` }) },
  body: JSON.stringify(body),
});
const waiting = () => hub.inbox.list().map(i => i.title).join(', ') || 'vacío';

const asked = post('/ask', { id: 'deploy', source: 'Claude Code', title: '¿Publico la versión?' });
await post('/show', { source: 'CI', title: 'Tests en verde' });
await robot.waitInbox(items => items.length === 2);
console.log(`Buzón: ${waiting()}`);
console.log(`Un agente intenta aprobarse solo: ${(await post('/answer', { id: 'deploy', approved: true })).status} (403 = rechazado)`);
console.log(`La persona aprueba desde la app: ${(await post('/answer', { id: 'deploy', approved: true }, key)).status}`);
console.log(`El agente recibe: ${(await (await asked).text()).trim()}`);
const card = hub.inbox.list()[0]!;
console.log(`La persona lee la tarjeta: ${(await post('/dismiss', { id: card.id }, key)).status}`);
console.log(`Buzón: ${waiting()}`);
await robot.close();
await hub.close();
