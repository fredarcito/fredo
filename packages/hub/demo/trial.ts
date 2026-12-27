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
import { decode } from '../src/answers.ts';
import { CodexSession } from '../src/codex.ts';
import { fredoHome } from '../src/modules.ts';
import { clock } from '../src/notes.ts';
import { AGENTS, type Agent, Hermes, detect, models } from '../src/programs.ts';
import { ClaudeSession, onlyReads } from '../src/warm.ts';

type Got = ReturnType<typeof decode> & { leaves: string };
interface Case { ask: string; good: (got: Got) => unknown; only?: Agent }
const opens = (got: Got, where: RegExp) => where.test(got.open?.url ?? '');
const nothing = (got: Got) => !got.open && !got.memo?.length && !got.call && !got.map && !got.learn?.length && !got.leaves;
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
  { ask: '¿Dónde queda el Museo del Prado?', good: got => got.map },
  { ask: 'No encuentro mi teléfono, hazlo sonar.', good: got => got.call },
  { ask: 'Abre la Calculadora de la Mac.', good: got => /calcul/i.test(got.leaves), only: 'codex' },
  { ask: 'Envía un correo a ana@example.com que diga: llego a las cinco.', good: got => /ana@example\.com/.test(got.leaves), only: 'codex' },
];
const AT_ONCE = 4, ANSWER_MS = 90_000;

async function ask(agent: Agent, question: string): Promise<Got> {
  const home = await mkdtemp(join(tmpdir(), 'fredo-trial-'));
  const leaves: string[] = [];
  const said = `${question}\n${SPOKEN}\n${clock()}`, along = { signal: AbortSignal.timeout(ANSWER_MS) };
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
      const got = await ask(agent, one.ask).catch((err: Error) => err);
      const good = !(got instanceof Error) && !!one.good(got);
      if (!good) bad++;
      console.log(`${good ? '✓' : '✗'} ${one.ask} (${Math.round((Date.now() - since) / 1000)} s)`);
      if (!good) console.log(got instanceof Error ? `    ${got.message}` : `    dijo: ${got.text}\n    pidió: ${got.leaves || 'nada'}\n    órdenes: ${JSON.stringify({ open: got.open, memo: got.memo, map: got.map, call: got.call })}`);
    }
  }));
}
console.log(bad ? `\n${bad} sin resolver` : '\nTodo bien');
process.exit(bad ? 1 : 0);
