// EXPERIMENTAL. One request, the whole way: who answers decides, and Fredo's hands do it on THIS Mac.
// It moves the mouse, and what is on the screen goes to the chosen model.
//   FREDO_HANDS=/path/to/buadive npm run demo:hands -- "pon Grasa en la app Música"
//   npm run demo:hands -- --models        only says what can drive the Mac, and who would
// Its questions are answered here: s (yes) or anything else (no). Ctrl+C cancels.
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { assistant } from '../src/assistant.ts';
import { Hands } from '../src/hands.ts';
import { Inbox } from '../src/inbox.ts';
import { fredoHome } from '../src/modules.ts';

// The person's own hooks must not take this to their Fredo.
process.env.FREDO_URL = 'http://127.0.0.1:9';
const words = process.argv.slice(2), only = words[0] === '--models', ask = words.join(' ');
const terminal = createInterface({ input: process.stdin, output: process.stdout });
const seen = new Set<string>();
const inbox: Inbox = new Inbox(items => {
  for (const item of items) {
    if (item.kind !== 'ask' || seen.has(item.id)) continue;
    seen.add(item.id);
    void terminal.question(`\n${item.title}\n${item.detail ?? ''}\n[s/N] `).then(said => inbox.answer(item.id, /^s/i.test(said.trim())));
  }
});
const hands = new Hands(inbox, { program: process.env.FREDO_HANDS ?? join(fredoHome(), 'hands', 'buadive') });
const home = await mkdtemp(join(tmpdir(), 'fredo-hands-demo-')), stop = new AbortController();
terminal.on('SIGINT', () => stop.abort());
try {
  if (!hands.here) throw Error('No encontré BUADive. Indica dónde está con FREDO_HANDS=/ruta/a/buadive');
  await hands.look();
  const mine = hands.chosen();
  if (only) for (const one of hands.list()) console.log(`${one.id === mine?.id ? '●' : '○'} ${one.name} · ${one.who}`);
  else if (!ask) throw Error('Escribe qué quieres que haga');
  else {
    await copyFile(join(fredoHome(), 'agent.json'), join(home, 'agent.json')).catch(() => {});
    const answers = assistant(home, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, async () => false, undefined, undefined, undefined, undefined, undefined, hands);
    const since = Date.now(), at = () => `${((Date.now() - since) / 1000).toFixed(1)} s`;
    const card = await answers.answer(ask, true, { signal: stop.signal, step: (what, where) => console.log(`  ${at()}  ${what}${where ? ` (${where})` : ''}`) });
    console.log(`\n${card.say?.text ?? 'Sin respuesta'}\n${at()}, con ${mine?.name}`);
  }
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  hands.end();
  terminal.close();
  await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  process.exit();
}
