// Claude Code PermissionRequest hook: what Fredo shows for a permission request,
// and the hook output for each answer. Pure functions; the CLI is in
// permission-request.ts. Rules: CLAUDE.md, "Comportamiento del contrato".

import type { AskResult, MessageInput } from '@fredo/protocol';

/** What Claude Code sends on stdin (fields we use). */
export interface PermissionRequestInput {
  hook_event_name: string;
  session_id?: string;
  cwd?: string;
  tool_name: string;
  tool_input?: Record<string, unknown>;
}

export interface PermissionDecisionOutput {
  hookSpecificOutput: {
    hookEventName: 'PermissionRequest';
    decision: { behavior: 'allow' } | { behavior: 'deny'; message: string };
  };
}

export type Locale = 'en' | 'es';

/** Longest detail shown on the round screen (decided: 60 characters). */
export const DETAIL_MAX = 60;
export const LABEL = 'CLAUDE CODE';
export const DENY_MESSAGE = 'Denied on Fredo.';

const TITLES = {
  en: { run: 'Run?', edit: 'Edit?', open: 'Open?', use: (tool: string) => `Use ${tool}?` },
  es: { run: '¿Ejecutar?', edit: '¿Editar?', open: '¿Abrir?', use: (tool: string) => `¿Usar ${tool}?` },
} as const;

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/** es for Spanish locales (es, es_AR.UTF-8, es-MX…), en otherwise. */
export function localeFrom(tag: string | undefined): Locale {
  return tag?.toLowerCase().startsWith('es') ? 'es' : 'en';
}

/** One line, at most DETAIL_MAX characters, with "…" when cut. */
export function truncate(value: string, max = DETAIL_MAX): string {
  const line = value.replace(/\s+/g, ' ').trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
}

/** mcp__server__tool → tool */
const shortTool = (name: string) => (name.startsWith('mcp__') ? name.split('__').slice(2).join('__') || name : name);

function relative(path: string, cwd: string | undefined): string {
  if (cwd && path.startsWith(`${cwd.replace(/\/+$/, '')}/`)) return path.slice(cwd.replace(/\/+$/, '').length + 1);
  return path;
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** The ask Fredo shows for a permission request. */
export function describePermission(input: PermissionRequestInput, locale: Locale): MessageInput<'ask'> {
  const t = TITLES[locale];
  const ti = input.tool_input ?? {};
  let title: string;
  let detail: string | undefined;
  if (input.tool_name === 'Bash') {
    title = t.run;
    detail = str(ti.command);
  } else if (EDIT_TOOLS.has(input.tool_name)) {
    title = t.edit;
    const path = str(ti.file_path) ?? str(ti.notebook_path);
    detail = path && relative(path, input.cwd);
  } else if (input.tool_name === 'WebFetch') {
    title = t.open;
    detail = str(ti.url);
  } else {
    title = t.use(shortTool(input.tool_name));
    detail = Object.values(ti).map(str).find(v => v !== undefined && v.trim() !== '');
  }
  return { label: LABEL, title, ...(detail && { detail: truncate(detail) }) };
}

/** Hook output for an answer; null = print nothing, so Claude Code asks in the terminal. */
export function decisionFor(result: Pick<AskResult, 'approved'>): PermissionDecisionOutput | null {
  if (result.approved === null) return null;
  return {
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: result.approved ? { behavior: 'allow' } : { behavior: 'deny', message: DENY_MESSAGE },
    },
  };
}

/** `source` for the ask: one queue per Claude Code session. */
export function sourceFor(input: PermissionRequestInput): string {
  return `claude-code:${input.session_id ?? 'unknown'}`.slice(0, 64);
}
