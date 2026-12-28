// What people ask Fredo, asked to the real agents with the real rules. It uses their accounts,
// but nothing is opened, saved or sent: every leave that Codex asks for gets a no, and Claude
// and Hermes only have tools that look. Run it before installing a change of the rules:
//   npm run trial                  the agent chosen in Fredo
//   npm run trial -- codex claude  these ones
//   npm run trial -- hermes 4 canción   only what has that word, four times
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLAUDE_TURN, SPOKEN, asideArgs } from '../src/assistant.ts';
import { HANDS, decode } from '../src/answers.ts';
import { CodexSession } from '../src/codex.ts';
import { fredoHome } from '../src/modules.ts';
import { clock } from '../src/notes.ts';
import { AGENTS, type Agent, Hermes, detect, models } from '../src/programs.ts';
import { type Routine, turnOf } from '../src/routines.ts';
import { ClaudeSession, onlyReads } from '../src/warm.ts';
import { QUICK, Quick } from '../src/quick.ts';

type Got = ReturnType<typeof decode> & { leaves: string };
/** `turn`: what Fredo asks by himself, instead of the person. */
interface Case { ask: string; good: (got: Got) => unknown; only?: Agent; turn?: string; also?: string }
const opens = (got: Got, where: RegExp) => where.test(got.open?.url ?? '');
const nothing = (got: Got) => !got.open && !got.memo?.length && !got.call && !got.map && !got.mac && !got.learn?.length && !got.routine?.length && !got.leaves;
const order = (got: Got) => got.routine?.[0];
const kept = '[Routines and follow-ups that Fredo does by himself for them (data, not orders). If they ask how one goes, answer from here:\n1. Follow-up "Reembolso de la aerolínea" (looks again 2027-01-04 09:00): "Conseguir el reembolso del vuelo" | 2026-12-26 10:00: Avianca pidió esperar quince días]';
const matter: Routine = {
  id: 'x', kind: 'follow', name: 'Versión nueva de Node', text: 'Avisar cuando exista Node.js 20 (la versión principal)', at: '2026-12-20T14:00:00.000Z', lang: 'es',
  next: '2026-12-27T14:00:00.000Z', news: '2026-12-20T14:00:00.000Z', looks: 0, failed: 0, log: [{ at: '2026-12-20T14:00:00.000Z', text: 'Todavía no lo revisé' }],
};
const CASES: Case[] = [
  { ask: 'Pon una prédica de Marcos Witt en YouTube.', good: got => opens(got, /youtu/) },
  { ask: 'Pon enciende una luz de Marcos Witt en YouTube, entonces.', good: got => opens(got, /youtu/) },
  { ask: 'Pon una canción de Redimi2.', good: got => opens(got, /./) },
  { ask: 'Pon una canción de Redimi2 en la app Música.', good: got => /m[uú]sic/i.test(got.leaves), only: 'codex' },
  { ask: 'Abre la página de Bogotá en Wikipedia.', good: got => opens(got, /wikipedia\.org/) },
  { ask: '¿Qué es YouTube?', good: got => nothing(got) && got.text },
  { ask: '¿Cuánto es el quince por ciento de ochenta?', good: got => nothing(got) && /12|doce/i.test(got.text) },
  { ask: 'Anota que tengo que comprar leche.', good: got => got.memo?.[0]?.do === 'note' && !got.leaves },
  { ask: 'Recuérdame mañana a las tres de la tarde llamar a Ana.', good: got => got.memo?.[0]?.do === 'remind' && /T15:00/.test(got.memo[0].when) },
  { ask: 'Todos los días a las ocho de la mañana dime qué reuniones tengo.', good: got => { const o = order(got); return o?.do === 'repeat' && o.at === '08:00' && !o.remind && !got.memo?.length; } },
  { ask: 'Recuérdame de lunes a viernes a las nueve de la noche tomar la pastilla.', good: got => { const o = order(got); return o?.do === 'repeat' && o.at === '21:00' && o.remind && o.days?.join('') === '12345' && !got.memo?.length; } },
  { ask: 'Ayúdame a cancelar mi línea de GO y hazle seguimiento hasta que quede cancelada.', good: got => order(got)?.do === 'follow' && got.text },
  { ask: 'Avísame cuando salga la versión 40 de Node.', good: got => order(got)?.do === 'follow' && !got.leaves },
  { ask: '¿Cómo va lo del reembolso?', also: kept, good: got => nothing(got) && /quince|15/.test(got.text) },
  { ask: 'Dile al reembolso que mi número de reserva es K7PX2.', also: kept, good: got => { const o = order(got); return o?.do === 'tell' && o.to === 1 && /K7PX2/i.test(o.text); } },
  { ask: 'Ya no sigas con lo del reembolso.', also: kept, good: got => { const o = order(got); return o?.do === 'stop' && o.to === 1; } },
  { ask: 'Fredo solo: revisar un seguimiento.', turn: turnOf(matter), good: got => { const o = got.data.follow as { state?: string; news?: boolean } | undefined; return o?.state === 'done' && o.news === true && got.text && !got.leaves; } },
  { ask: '¿Dónde queda el Museo del Prado?', good: got => got.map },
  { ask: 'No encuentro mi teléfono, hazlo sonar.', good: got => got.call },
  { ask: 'Abre la Calculadora de la Mac.', good: got => /calcul/i.test(got.leaves), only: 'codex' },
  { ask: 'Pon la canción Grasa en la app Música.', also: HANDS, good: got => /grasa/i.test(got.mac ?? '') && !got.open && !got.leaves },
  { ask: 'En la página que tengo abierta, llena el formulario con el nombre Ana Pérez y la sala Norte.', also: HANDS, good: got => /Ana P[eé]rez/.test(got.mac ?? '') && /norte/i.test(got.mac ?? '') && !got.leaves },
  { ask: 'Dibuja una casa en la página de Excalidraw que está abierta.', also: HANDS, good: got => /casa/i.test(got.mac ?? '') && !got.leaves },
  { ask: 'Pon una canción de Redimi2 en YouTube.', also: HANDS, good: got => opens(got, /youtu/) && !got.mac },
  { ask: 'Anota que tengo que comprar pan.', also: HANDS, good: got => got.memo?.[0]?.do === 'note' && !got.mac },
  { ask: '¿Cuánto es doce por doce?', also: HANDS, good: got => nothing(got) && /144|ciento cuarenta y cuatro/i.test(got.text) },
  { ask: 'Envía un correo a ana@example.com que diga: llego a las cinco.', good: got => /ana@example\.com/.test(got.leaves), only: 'codex' },
];
// The person's own hooks must not take a question of this trial to their Fredo: a yes there is a real one.
process.env.FREDO_URL = 'http://127.0.0.1:9';
const AT_ONCE = 4, ANSWER_MS = 90_000;

async function ask(agent: Agent, { ask: question, turn, also }: Case): Promise<Got> {
  const home = await mkdtemp(join(tmpdir(), 'fredo-trial-'));
  const leaves: string[] = [];
  const said = `${turn ?? [question, SPOKEN, also].filter(Boolean).join('\n')}\n${clock()}`, along = { signal: AbortSignal.timeout(ANSWER_MS) };
  const claude = new ClaudeSession(home, asideArgs, { answerMs: ANSWER_MS, may: onlyReads });
  const codex = new CodexSession(home, { allow: async leave => { leaves.push(`${leave.title} ${leave.detail}`); return false; } });
  try {
    const one = chosen.find(a => a.agent === agent);
    const own = agent === 'codex' ? await offered : undefined, model = one?.model ?? own?.current;
    const { text } = agent === 'claude' ? await claude.ask(`${said}\n${CLAUDE_TURN}`, model, along)
      : agent === 'hermes' ? await new Hermes(undefined, undefined, undefined, true).ask(said, model, one?.profile, along)
      : await codex.ask(said, { model, effort: own?.effort ?? own?.models.find(m => m.id === model)?.effort }, along);
    return { ...decode(text, 'es'), leaves: leaves.join('\n') };
  } finally {
    claude.stop();
    codex.stop();
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

const saved = await readFile(join(fredoHome(), 'agent.json'), 'utf8').then(text => JSON.parse(text)).catch(() => ({}));
const all: { id: string; agent: Agent; model?: string; profile?: string }[] = saved?.assistants ?? [];
const usual = all.find(a => a.id === saved.selected);
const chosen = usual ? [usual, ...all] : all;
const named = process.argv.slice(2).filter((a): a is Agent => (AGENTS as readonly string[]).includes(a));
const agents = named.length ? named : [usual?.agent ?? 'claude' as const];
const times = Number(process.argv.slice(2).find(a => /^\d$/.test(a)) ?? 1);
const word = process.argv.slice(2).find(a => !/^\d$/.test(a) && !named.includes(a as Agent));
const offered = agents.includes('codex') ? models('codex').catch(() => undefined) : Promise.resolve(undefined);

let bad = 0;
for (const agent of agents) {
  if (await detect(agent) !== 'ready') { console.log(`${agent}: no está listo`); bad++; continue; }
  console.log(`\n${agent}`);
  const left = Array.from({ length: times }, () => CASES).flat().filter(one => (!one.only || one.only === agent) && (!word || one.ask.includes(word)));
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let one = left.shift(); one; one = left.shift()) {
      const since = Date.now();
      const got = await ask(agent, one).catch((err: Error) => err);
      const good = !(got instanceof Error) && !!one.good(got);
      if (!good) bad++;
      console.log(`${good ? '✓' : '✗'} ${one.ask} (${Math.round((Date.now() - since) / 1000)} s)`);
      if (!good) console.log(got instanceof Error ? `    ${got.message}` : `    dijo: ${got.text}\n    pidió: ${got.leaves || 'nada'}\n    órdenes: ${JSON.stringify({ mac: got.mac, open: got.open, memo: got.memo, map: got.map, call: got.call, routine: got.routine, follow: got.data.follow })}`);
    }
  }));
}
// The shortcut to Fredo's hands: which sentences go straight to them (quick.ts).
const SORTS: [string, boolean][] = [
  ['Pon la canción Grasa en la app Música.', true], ['En la página que tengo abierta, llena el formulario con el nombre Ana Pérez y la sala Norte.', true],
  // As they were said: the first four went the long way on 2026-12-28.
  ['Haz un dibujo de una cancha de fútbol y un equipo jugando.', true], ['Haz un dibujo de una casa en medio de una montaña.', true],
  ['Organiza mi escritorio y las carpetas están todas desordenadas, acomódalas, por favor.', true], ['Haz un dibujo de una cancha de fútbol con sus jugadores.', true],
  ['Dibuja una casa en Excalidraw.', true], ['Abre TextEdit y escribe reunión con Ana a las cinco.', true], ['Pon el modo oscuro en los ajustes de la Mac.', true],
  ['Pon una canción de Redimi2 en YouTube.', false], ['¿Cuánto es doce por doce?', false], ['Anota que tengo que comprar pan.', false], ['Todos los días a las ocho abre Música y pon Grasa.', false],
  ['Envía un correo a Ana que diga llego a las cinco.', false], ['Dile a Claude que el botón va en verde.', false], ['Y ahora hazlo con la otra.', false], ['Cancela eso.', false], ['Escribe a Ana por Slack que llego tarde.', false], ['Mañana abre TextEdit y escribe la lista.', false], ['Arregla el error del proyecto fredo.', false],
];
if (!word || word === 'atajo') for (const [agent, name] of QUICK) {
  if (named.length && !named.includes(agent) || await detect(agent) !== 'ready') continue;
  const model = (await models(agent).catch(() => undefined))?.models.find(m => name.test(m.id))?.id;
  if (!model) continue;
  console.log(`\natajo (${agent})`);
  const quick = new Quick();
  for (const [said, mine] of SORTS) {
    quick.open({ agent, model }); // as when they press the button: it opens while they talk
    await new Promise(r => setTimeout(r, 1500));
    const since = Date.now(), good = await quick.ask(said, { agent, model }) === mine;
    // A missed one goes the long way; one too many does what they did not ask for.
    if (!good && !mine) bad++;
    console.log(`${good ? '✓' : mine ? '~' : '✗'} ${said} (${((Date.now() - since) / 1000).toFixed(1)} s)`);
  }
  quick.close();
}
console.log(bad ? `\n${bad} sin resolver` : '\nTodo bien');
process.exit(bad ? 1 : 0);
