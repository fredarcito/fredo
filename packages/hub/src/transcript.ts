// What an agent of the person has been doing, from the conversation that it keeps on this
// computer: only to answer them about it, when they open its task on Fredo and ask.

import { open, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const TAIL = 256 * 1024, MOST = 6000;

async function find(source: string, home: string): Promise<string | undefined> {
  const [agent, id] = [source.slice(0, source.indexOf(':')), source.slice(source.indexOf(':') + 1)];
  if (!/^[\w-]{8,64}$/.test(id)) return undefined;
  if (agent === 'claude-code') {
    const all = join(home, '.claude', 'projects');
    for (const project of await readdir(all).catch(() => [])) {
      const file = join(all, project, `${id}.jsonl`);
      if (await stat(file).catch(() => undefined)) return file;
    }
  } else if (agent === 'codex') {
    const all = join(home, '.codex', 'sessions');
    const name = (await readdir(all, { recursive: true }).catch(() => [])).find(path => path.endsWith(`${id}.jsonl`));
    return name && join(all, name);
  }
  return undefined;
}

const words = (content: unknown): string => typeof content === 'string' ? content
  : Array.isArray(content) ? content.map(part => (typeof part?.text === 'string' ? part.text : '')).filter(Boolean).join('\n') : '';

/** One line of Claude Code's file, or of Codex's: who said what. Commands and results are left out, as they may carry a password. */
function lineOf(entry: any): string | undefined {
  if (entry.isSidechain || entry.isMeta) return undefined;
  const message = entry.type === 'response_item' ? entry.payload : entry.message;
  const text = message && words(message.content).trim();
  if (!text || text.startsWith('<')) return undefined;
  const who = message.role === 'user' ? 'They' : message.role === 'assistant' ? 'It' : undefined;
  return who && `${who}: ${text.replace(/\s+/g, ' ').slice(0, 600)}`;
}

/** The last things said there, the newest last. Empty: it is not known. */
export async function lately(source: string, home = homedir()): Promise<string> {
  const path = await find(source, home);
  if (!path) return '';
  const file = await open(path);
  try {
    const { size } = await file.stat(), length = Math.min(size, TAIL);
    const { buffer } = await file.read(Buffer.alloc(length), 0, length, size - length);
    const all: string[] = [];
    let left = MOST;
    for (const line of buffer.toString('utf8').split('\n').reverse()) {
      let said: string | undefined;
      try { said = lineOf(JSON.parse(line)); } catch { continue; } // the first one is cut
      if (!said) continue;
      if ((left -= said.length) < 0) break;
      all.unshift(said);
    }
    return all.join('\n');
  } finally {
    await file.close();
  }
}

/** The last piece of a file. The first line may be cut. */
async function tail(path: string, most = TAIL): Promise<string[]> {
  const file = await open(path);
  try {
    const { size } = await file.stat(), length = Math.min(size, most);
    return (await file.read(Buffer.alloc(length), 0, length, size - length)).buffer.toString('utf8').split('\n');
  } finally {
    await file.close();
  }
}

/** What the program calls that conversation: the name that the person gave it, or its own. */
export async function titleAt(source: string, home = homedir()): Promise<string | undefined> {
  const agent = source.slice(0, source.indexOf(':')), id = source.slice(source.indexOf(':') + 1);
  const path = agent === 'codex' ? join(home, '.codex', 'session_index.jsonl') : agent === 'claude-code' ? await find(source, home) : undefined;
  let title: string | undefined, given: string | undefined;
  for (const line of path ? await tail(path).catch(() => []) : []) {
    if (!/title|thread_name/i.test(line)) continue;
    try {
      const entry = JSON.parse(line);
      if (agent === 'codex' && entry.id === id) title = entry.thread_name;
      if (agent === 'claude-code' && entry.type === 'ai-title') title = entry.aiTitle;
      if (agent === 'claude-code' && entry.type === 'custom-title') given = entry.customTitle;
    } catch { /* cut */ }
  }
  const best = given ?? title;
  return typeof best === 'string' && best.trim() ? best.replace(/\s+/g, ' ').trim().slice(0, 80) : undefined;
}

/** What they asked, as the name of the task: without whom they asked it of. */
export function titleOf(asked: string): string {
  const agent = '(?:claude(?: code)?|codex|chat ?gpt|hermes)(?: (?:opus|sonnet|haiku|fable|sol|luna|terra|astra))?';
  const short = asked.replace(/\s+/g, ' ').trim()
    .replace(/^(?:(?:bueno|ok|oye|hola|fredo|por favor)[, ]+)+/i, '')
    .replace(new RegExp(`^(?:(?:p[ií]dele|preg[uú]ntale|enc[aá]rgale) a ${agent} (?:que )?|(?:con|usa|usando) ${agent}[, ]+(?:y )?|${agent}, ?)`, 'i'), '')
    .replace(/^(?:me )?(?:puedes|podr[ií]as) /i, '').replace(/[.\s]+$/, '') || asked.trim();
  return (short[0]!.toUpperCase() + short.slice(1)).slice(0, 80);
}
