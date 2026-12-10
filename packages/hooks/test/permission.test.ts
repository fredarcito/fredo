import { describe, expect, it } from 'vitest';
import { decisionFor, describePermission, localeFrom, sourceFor, truncate, type PermissionRequestInput } from '../src/index.ts';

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

  it('cuts the detail at 60 characters, on one line', () => {
    const long = `git commit -m "${'a'.repeat(80)}"`;
    const { detail } = describePermission(req('Bash', { command: long }), 'en');
    expect(detail).toHaveLength(60);
    expect(detail!.endsWith('…')).toBe(true);
    expect(truncate('echo a\n  && echo b')).toBe('echo a && echo b');
    expect(truncate('x'.repeat(60))).toBe('x'.repeat(60));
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
