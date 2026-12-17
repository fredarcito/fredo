// Claude Code PermissionRequest hook: what Fredo shows for a permission request,
// and the hook output for each answer. Pure functions; the CLI is in
// permission-request.ts. Rules: CLAUDE.md, "Comportamiento del contrato".

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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

/** A locale variable that names no language (C, POSIX, C.UTF-8). */
const neutral = (tag: string | undefined) => !tag || /^(c|posix)(\.|$)/i.test(tag);

/**
 * The person's language: FREDO_LANG, else the first of LC_ALL, LC_MESSAGES and
 * LANG that names a language, else the system's (macOS: the first preferred
 * language, which terminals often leave out of LANG), else English.
 */
export function detectLocale(env: Record<string, string | undefined> = process.env,
  system: () => string | undefined = systemLanguage): Locale {
  if (env.FREDO_LANG) return localeFrom(env.FREDO_LANG);
  const tag = [env.LC_ALL, env.LC_MESSAGES, env.LANG].find(t => !neutral(t));
  return localeFrom(tag ?? system());
}

function systemLanguage(): string | undefined {
  if (process.platform !== 'darwin') return undefined;
  try {
    const out = execFileSync('defaults', ['read', '-g', 'AppleLanguages'], { encoding: 'utf8', timeout: 1000 });
    return /"?([A-Za-z]{2,3}[-_A-Za-z0-9]*)"?/.exec(out.replace(/[()\s,]/g, ' '))?.[1];
  } catch {
    return undefined;
  }
}

/** mcp__server__tool → tool */
const shortTool = (name: string) => (name.startsWith('mcp__') ? name.split('__').slice(2).join('__') || name : name);

function relative(path: string, cwd: string | undefined): string {
  if (cwd && path.startsWith(`${cwd.replace(/\/+$/, '')}/`)) return path.slice(cwd.replace(/\/+$/, '').length + 1);
  return path;
}

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** The ask Fredo shows for a permission request. */
export function describePermission(input: PermissionRequestInput, locale: Locale, codex = false): MessageInput<'ask'> {
  const t = TITLES[locale];
  const ti = input.tool_input ?? {};
  let title: string;
  let detail: string | undefined;
  if (input.tool_name === 'Bash') {
    title = t.run;
    detail = str(ti.command);
  } else if (codex && input.tool_name === 'apply_patch') {
    title = t.edit;
    detail = str(ti.command);
  } else if (codex) {
    title = t.use(input.tool_name);
    detail = JSON.stringify(ti);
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
  // Full text: the face fits it on screen (title 1 line, detail 2 lines with "…").
  if (codex && input.cwd) detail = [detail, input.cwd].filter(Boolean).join('\n');
  return { label: codex ? 'CODEX' : LABEL, title, ...(detail && { detail }) };
}

const ASKS = { en: 'Claude asks you', es: 'Claude te pregunta' } as const;

/**
 * AskUserQuestion is a question with options, not a permission: approve or
 * reject cannot answer it. Fredo shows the question and the numbered options as
 * a card (the whole text behind "Ver más"), and the person picks in the terminal.
 */
export function describeQuestion(input: PermissionRequestInput, locale: Locale): MessageInput<'show'> | null {
  if (input.tool_name !== 'AskUserQuestion') return null;
  const questions = Array.isArray(input.tool_input?.questions) ? input.tool_input.questions : [];
  const parts = questions.flatMap(q => {
    if (!q || typeof q !== 'object') return [];
    const { question, options } = q as { question?: unknown; options?: unknown };
    const lines = typeof question === 'string' ? [question] : [];
    if (Array.isArray(options))
      options.forEach((o, i) => {
        const { label, description } = (o ?? {}) as { label?: unknown; description?: unknown };
        if (typeof label === 'string')
          lines.push(`${i + 1}. ${label}${typeof description === 'string' && description ? ` — ${description}` : ''}`);
      });
    return lines.length ? [lines.join('\n')] : [];
  });
  return { title: ASKS[locale], ...(parts.length && { subtitle: parts.join('\n\n') }) };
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
export function sourceFor(input: { session_id?: string }, codex = false): string {
  return `${codex ? 'codex' : 'claude-code'}:${input.session_id ?? 'unknown'}`.slice(0, 64);
}

/** JSON with sorted keys, so the same input always gives the same text. */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map(k => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** The fields of any Claude Code hook input that identify a tool call. */
export interface ToolCallInput {
  session_id?: string;
  tool_name?: string;
  tool_input?: unknown;
}

/**
 * Ask id for a permission request: the same session, tool and input always give
 * the same id. PermissionRequest has no tool_use_id, so this is how a later
 * PostToolUse finds the ask to withdraw it.
 */
export function askIdFor(input: ToolCallInput): string {
  const key = [input.session_id ?? '', input.tool_name ?? '', stableJson(input.tool_input ?? {})].join('\0');
  return `cc-${createHash('sha256').update(key).digest('hex').slice(0, 32)}`;
}
