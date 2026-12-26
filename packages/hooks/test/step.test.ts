import { expect, it } from 'vitest';
import { describeStep } from '../src/step.ts';

it('says what a tool does in a few words, and never the command nor the address', () => {
  const es = (tool: string, input = {}) => describeStep(tool, input, 'es');
  expect(es('Bash', { command: 'cd x && npm test -w hub' })).toBe('Corriendo las pruebas');
  expect(es('Bash', { command: 'npm run build' })).toBe('Compilando');
  expect(es('Bash', { command: 'curl -H "Authorization: abc" https://x' })).toBe('Usando la terminal');
  expect(es('Edit', { file_path: '/a/b/ui.cpp' })).toBe('Editando ui.cpp');
  expect(es('Read')).toBe('Leyendo archivos');
  expect(es('WebFetch', { url: 'https://x/?token=abc' })).toBe('Leyendo una página');
  expect(es('mcp__claude_ai_Linear__ListIssues')).toBe('Consultando Linear');
  expect(es('AskUserQuestion')).toBeUndefined();
  expect(describeStep('Read', { file_path: `/${'x'.repeat(90)}` }, 'en')).toHaveLength(60);
});
