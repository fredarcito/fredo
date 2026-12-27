// Routines and follow-ups by voice, without the voice: your agent gets each sentence as if you had
// said it to Fredo, and then the follow-up's time comes at once. On a hub and a folder of its own.
// It only looks at something public: nothing is sent, and your own routines are not touched.
//   npm run demo:routines            with Claude Code (FREDO_AGENT=codex|hermes for another)
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assistant } from '../src/assistant.ts';
import { startHub } from '../src/index.ts';
import { Routines } from '../src/routines.ts';
import { connectFakeRobot } from '../src/testing.ts';

const home = await mkdtemp(join(tmpdir(), 'fredo-routines-'));
const hub = await startHub({ port: 0 });
const robot = await connectFakeRobot(hub);
const routines = new Routines(hub.inbox, { file: join(home, 'routines.json'), settleMs: 0 });
const app = assistant(home, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, routines);
await app.change({ selected: process.env.FREDO_AGENT ?? 'claude' });
try {
  for (const question of [
    'Todos los días a las ocho de la mañana dime una noticia de tecnología',
    'Avísame cuando salga la versión 40 de Node',
    'Qué rutinas tengo',
  ]) {
    const card = await app.answer(question, true);
    const texts = Object.values(card.view.elements).flatMap(({ props }) => ['title', 'subtitle', 'text', 'time'].map(k => (props as Record<string, unknown>)[k])).filter(Boolean);
    console.log(`\n— ${question}\n  Pantalla: ${texts.join(' | ')}`);
  }
  // Both at once, as when their time comes.
  const before = routines.list();
  for (const { id, name } of before) {
    console.log(`\nPasa el tiempo y Fredo hace solo: ${name}`);
    routines.hurry(id);
  }
  const over = () => before.every(({ id, log, looks }) => { const now = routines.list().find(one => one.id === id); return !now || now.failed || now.log.length > log.length || now.looks > looks; });
  for (let i = 0; i < 900 && !over(); i++) await new Promise(r => setTimeout(r, 100));
  for (const card of hub.inbox.list()) console.log(`  Llegó al robot: ${card.source}: ${card.title}. ${card.kind === 'show' ? card.subtitle : ''}`);
  for (const { kind, name, log, next } of routines.list()) if (kind === 'follow') console.log(`  ${name}: vuelve a mirar ${new Date(next).toLocaleString('es')}. Diario:\n${log.map(line => `    - ${line.text}`).join('\n')}`);
} finally {
  routines.close();
  await robot.close();
  await hub.close();
  await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.exit(0);
