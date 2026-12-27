// Notes and reminders by voice, without the voice: your agent gets each sentence as if you had
// said it to Fredo. On a hub and a folder of its own: your notes and mailbox are not touched.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assistant } from '../src/assistant.ts';
import { startHub } from '../src/index.ts';
import { Notes } from '../src/notes.ts';
import { connectFakeRobot } from '../src/testing.ts';

const home = await mkdtemp(join(tmpdir(), 'fredo-notes-'));
const hub = await startHub({ port: 0 });
const robot = await connectFakeRobot(hub);
const notes = new Notes(hub.inbox, { file: join(home, 'notes.json') });
const app = assistant(home, undefined, undefined, undefined, undefined, notes);
await app.change({ selected: process.env.FREDO_AGENT ?? 'claude' });
const said = process.argv.slice(2);
try {
  for (const question of said.length ? said : [
    'Anota que la clave del portón es verde',
    'Recuérdame mañana a las tres de la tarde llamar a Ana',
    'Recuérdame comprar pan',
    'Qué notas tengo',
    'Borra la nota del portón',
    'Recuérdame en 10 segundos sacar la pizza',
  ]) {
    const card = await app.answer(question, true);
    const texts = Object.values(card.view.elements).flatMap(({ props }) => ['title', 'subtitle', 'text'].map(k => (props as Record<string, unknown>)[k])).filter(Boolean);
    console.log(`\n— ${question}\n  Pantalla: ${texts.join(' | ')}\n  Voz: ${card.say?.text ?? '—'}`);
  }
  console.log('\nGuardado:', notes.list().map(n => `${n.text}${n.due ? ` (${new Date(n.due).toLocaleString('es')})` : ''}`));
  if (!said.length) {
    const items = await new Promise<typeof robot.inbox>((resolve, reject) => {
      const late = setTimeout(() => reject(new Error('the reminder did not come')), 30_000);
      const look = setInterval(() => {
        if (!robot.inbox.length) return;
        clearInterval(look);
        clearTimeout(late);
        resolve(robot.inbox);
      }, 100);
    });
    console.log(`\nLlegó al robot: ${items[0]!.source}: ${items[0]!.title} [${items[0]!.options?.join('] [')}]`);
  }
} finally {
  notes.close();
  await robot.close();
  await hub.close();
  await rm(home, { recursive: true, force: true });
}
process.exit(0);
