import { describe, expect, it } from 'vitest';
import { decisionFor, describePermission, localeFrom, sourceFor, type PermissionRequestInput } from '../src/index.ts';

const req = (tool_name: string, tool_input: Record<string, unknown>, cwd = '/repo'): PermissionRequestInput => ({
  hook_event_name: 'PermissionRequest',
  session_id: 'abc',
  cwd,
  tool_name,
  tool_input,
});

describe('describePermission', () => {
  it('shows commands, edits, URLs and other tools in Spanish and English', () => {
    expect(describePermission(req('Bash', { command: 'npm run deploy' }), 'es')).toEqual({ label: 'CLAUDE CODE', title: '¿Ejecutar?', detail: 'npm run deploy' });
    expect(describePermission(req('Bash', { command: 'npm run deploy' }), 'en')).toMatchObject({ title: 'Run?' });
    expect(describePermission(req('Edit', { file_path: '/repo/src/a.ts' }), 'es')).toMatchObject({ title: '¿Editar?', detail: 'src/a.ts' });
    expect(describePermission(req('Write', { file_path: '/etc/hosts' }), 'en')).toMatchObject({ title: 'Edit?', detail: '/etc/hosts' });
    expect(describePermission(req('NotebookEdit', { notebook_path: '/repo/n.ipynb' }), 'en')).toMatchObject({ detail: 'n.ipynb' });
    expect(describePermission(req('WebFetch', { url: 'https://usefredo.com', prompt: 'x' }), 'es')).toMatchObject({ title: '¿Abrir?', detail: 'https://usefredo.com' });
    expect(describePermission(req('mcp__github__create_issue', { title: 'Bug' }), 'es')).toMatchObject({ title: '¿Usar create_issue?', detail: 'Bug' });
    expect(describePermission(req('WebSearch', { query: 'lvgl' }), 'en')).toMatchObject({ title: 'Use WebSearch?', detail: 'lvgl' });
    expect(describePermission(req('Task', {}), 'en')).toEqual({ label: 'CLAUDE CODE', title: 'Use Task?' });
  });

  it('sends the full detail (the face fits it on screen)', () => {
    const long = `git commit -m "${'a'.repeat(80)}"`;
    expect(describePermission(req('Bash', { command: long }), 'en').detail).toBe(long);
  });
});

describe('decisionFor', () => {
  it('allows, denies, or stays silent on null', () => {
    expect(decisionFor({ approved: true })).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
    expect(decisionFor({ approved: false })).toEqual({
      hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: 'Denied on Fredo.' } },
    });
    expect(decisionFor({ approved: null })).toBeNull();
  });
});

describe('helpers', () => {
  it('picks the locale and one source per session', () => {
    expect(localeFrom('es_AR.UTF-8')).toBe('es');
    expect(localeFrom('en_US.UTF-8')).toBe('en');
    expect(localeFrom(undefined)).toBe('en');
    expect(sourceFor(req('Bash', {}))).toBe('claude-code:abc');
  });
});

it('shows AskUserQuestion as a card with its options, for the terminal to answer', async () => {
  const { describeQuestion } = await import('../src/permission.ts');
  const input = {
    hook_event_name: 'PermissionRequest', tool_name: 'AskUserQuestion',
    tool_input: { questions: [{ question: '¿Dónde están los comentarios?', header: 'Fuente',
      options: [{ label: 'GitHub', description: 'Un PR' }, { label: 'Linear' }] }] },
  };
  expect(describeQuestion(input, 'es')).toEqual({
    title: 'Claude te pregunta',
    subtitle: '¿Dónde están los comentarios?\n1. GitHub — Un PR\n2. Linear',
  });
  expect(describeQuestion({ ...input, tool_name: 'Bash' }, 'es')).toBeNull();
});

it('reads the language from FREDO_LANG, a real locale or the system, never from C', async () => {
  const { detectLocale } = await import('../src/permission.ts');
  const spanishMac = () => 'es-419';
  expect(detectLocale({ LANG: 'C.UTF-8' }, spanishMac)).toBe('es');
  expect(detectLocale({ LANG: 'C.UTF-8' }, () => 'en-US')).toBe('en');
  expect(detectLocale({ LANG: 'en_US.UTF-8' }, spanishMac)).toBe('en');
  expect(detectLocale({ FREDO_LANG: 'en', LANG: 'es_AR.UTF-8' }, spanishMac)).toBe('en');
  expect(detectLocale({}, () => undefined)).toBe('en');
});
