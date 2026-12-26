// What Claude Code or Codex is doing, in a few words for Fredo's screen. Never the command,
// the address nor what is being searched: they may carry a password.

import { basename } from 'node:path';
import type { Locale } from './permission.ts';

const TEXTS = {
  en: { test: 'Running the tests', build: 'Building', run: 'Using the terminal', edit: 'Editing', files: 'files', read: 'Reading', look: 'Searching the files', web: 'Searching the web', page: 'Reading a page', help: 'Asking for help', ask: 'Checking' },
  es: { test: 'Corriendo las pruebas', build: 'Compilando', run: 'Usando la terminal', edit: 'Editando', files: 'archivos', read: 'Leyendo', look: 'Buscando en los archivos', web: 'Buscando en internet', page: 'Leyendo una página', help: 'Pidiendo ayuda', ask: 'Consultando' },
} as const;

export function describeStep(tool: string, input: Record<string, unknown> | undefined, locale: Locale): string | undefined {
  const t = TEXTS[locale];
  const text = (key: string) => (typeof input?.[key] === 'string' ? (input[key] as string) : '');
  const file = () => basename(text('file_path') || text('notebook_path')) || t.files;
  const say = (): string | undefined => {
    switch (tool) {
      case 'Bash': {
        const command = text('command');
        if (/(^|[\s:;&|])(test|tests|vitest|jest|pytest|ctest)\b/.test(command)) return t.test;
        return /(^|[\s:;&|])(build|make|cmake|tsc|xcodebuild)\b/.test(command) ? t.build : t.run;
      }
      case 'Read': return `${t.read} ${file()}`;
      case 'Edit': case 'MultiEdit': case 'Write': case 'NotebookEdit': return `${t.edit} ${file()}`;
      case 'apply_patch': return `${t.edit} ${t.files}`;
      case 'Grep': case 'Glob': return t.look;
      case 'WebSearch': return t.web;
      case 'WebFetch': return t.page;
      case 'Agent': case 'Task': return t.help;
    }
    const server = /^mcp__(.+?)__/.exec(tool)?.[1];
    if (!server) return undefined;
    const name = server.replace(/^claude_ai_/, '').replace(/^plugin_.+_(?=[^_]+$)/, '').replace(/[_-]+/g, ' ').trim();
    return `${t.ask} ${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  };
  return say()?.slice(0, 60).trim();
}
