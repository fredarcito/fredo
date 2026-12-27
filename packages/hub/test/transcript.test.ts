import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { lately, titleAt, titleOf } from '../src/transcript.ts';

it('reads what was said to an agent and what it said, never its commands', async () => {
  const home = await mkdtemp(join(tmpdir(), 'fredo-transcript-'));
  const claude = join(home, '.claude/projects/-x'), codex = join(home, '.codex/sessions/2026/12/26');
  await mkdir(claude, { recursive: true });
  await mkdir(codex, { recursive: true });
  const lines = (all: object[]) => all.map(line => JSON.stringify(line)).join('\n');
  await writeFile(join(claude, 'aaaaaaaa-1.jsonl'), lines([
    { type: 'user', message: { role: 'user', content: 'cambia el color' } },
    { type: 'assistant', isSidechain: true, message: { role: 'assistant', content: [{ type: 'text', text: 'helper' }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Voy a editarlo.' }, { type: 'tool_use', input: { command: 'KEY=secreta' } }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'secreta' }] } },
  ]));
  await writeFile(join(codex, 'rollout-2026-12-26-bbbbbbbb-2.jsonl'), lines([{ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Listo.' }] } }]));
  expect(await lately('claude-code:aaaaaaaa-1', home)).toBe('They: cambia el color\nIt: Voy a editarlo.');
  expect(await lately('codex:bbbbbbbb-2', home)).toBe('It: Listo.');
  expect(await lately('claude-code:../../x', home)).toBe('');
  await rm(home, { recursive: true });
});

it('knows what a conversation is called', async () => {
  const home = await mkdtemp(join(tmpdir(), 'fredo-title-')), claude = join(home, '.claude', 'projects', 'p'), codex = join(home, '.codex');
  await mkdir(claude, { recursive: true });
  await mkdir(codex);
  const lines = (...all: object[]) => all.map(one => JSON.stringify(one)).join('\n');
  await writeFile(join(claude, 'aaaaaaaa-1.jsonl'), lines({ type: 'ai-title', aiTitle: 'Menú' }, { type: 'ai-title', aiTitle: 'Arreglar el Wi-Fi' }));
  await writeFile(join(claude, 'bbbbbbbb-1.jsonl'), lines({ type: 'custom-title', customTitle: 'La mía' }, { type: 'ai-title', aiTitle: 'Otra' }));
  await writeFile(join(codex, 'session_index.jsonl'), lines({ id: 'cccccccc-1', thread_name: 'Portada' }, { id: 'dddddddd-1', thread_name: 'Otra' }));
  expect(await Promise.all(['claude-code:aaaaaaaa-1', 'claude-code:bbbbbbbb-1', 'codex:cccccccc-1', 'codex:x', 'hermes:1'].map(one => titleAt(one, home))))
    .toEqual(['Arreglar el Wi-Fi', 'La mía', 'Portada', undefined, undefined]);
  await rm(home, { recursive: true });
});

it('names a task by what they asked', () => {
  expect(['con Claude Opus, revisa mi proyecto.', 'Pídele a Codex que revise mi proyecto', 'Fredo, quiero que revises mi proyecto', '¿Qué hora es?'].map(titleOf))
    .toEqual(['Revisa mi proyecto', 'Revise mi proyecto', 'Quiero que revises mi proyecto', '¿Qué hora es?']);
});
