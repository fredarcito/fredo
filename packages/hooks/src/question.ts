// Claude Code's AskUserQuestion answered on Fredo: each question becomes an ask
// with its options, and the chosen labels go back to Claude as the tool's
// answers (PermissionRequest "allow" with updatedInput: the questions and `answers`,
// keyed by each question's text). That hook runs while the terminal shows the
// question too: the first answer counts. Pure functions; the CLI is permission-request.ts.

import type { NotifyInput } from './notify-text.ts';
import type { AskResult, MessageInput } from '@fredo/protocol';
import { LABEL, askIdFor, type Locale, type ToolCallInput } from './permission.ts';

interface Option { label: string; description?: string }
interface Question { question: string; header?: string; options: Option[]; multiSelect?: boolean }

export interface QuestionOutput {
  hookSpecificOutput: {
    hookEventName: 'PermissionRequest';
    decision: { behavior: 'allow'; updatedInput: Record<string, unknown> };
  };
}

const TITLE = { en: 'Claude asks you', es: 'Claude te pregunta' } as const;

function parse(input: ToolCallInput): Question[] | null {
  const raw = (input.tool_input as { questions?: unknown } | undefined)?.questions;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: Question[] = [];
  for (const q of raw) {
    const { question, header, options, multiSelect } = (q ?? {}) as Record<string, unknown>;
    if (typeof question !== 'string' || !Array.isArray(options)) return null;
    const opts = options.map(o => (o ?? {}) as Record<string, unknown>)
      .filter(o => typeof o.label === 'string' && o.label)
      .map(o => ({ label: o.label as string, ...(typeof o.description === 'string' && { description: o.description }) }));
    out.push({ question, ...(typeof header === 'string' && { header }), options: opts, multiSelect: multiSelect === true });
  }
  return out;
}

/**
 * The asks for an AskUserQuestion call, one per question, in order; null when
 * Fredo cannot answer it (multiple choice, or not 2–4 short options), so the
 * terminal asks as usual.
 */
export function questionAsks(input: ToolCallInput, locale: Locale): MessageInput<'ask'>[] | null {
  if (input.tool_name !== 'AskUserQuestion') return null;
  const questions = parse(input);
  if (!questions) return null;
  if (questions.some(q => q.multiSelect || q.options.length < 2 || q.options.length > 4 || q.options.some(o => o.label.length > 60)))
    return null;
  const base = askIdFor(input);
  return questions.map((q, i) => ({
    id: `${base}-${i}`,
    label: LABEL,
    title: q.header ?? TITLE[locale],
    detail: [q.question, ...q.options.map((o, j) => `${j + 1}. ${o.label}${o.description ? ` — ${o.description}` : ''}`)].join('\n'),
    options: q.options.map(o => o.label),
  }));
}

/** The hook output once every question has a choice; null if any has none. */
export function answersFor(input: ToolCallInput, results: AskResult[]): QuestionOutput | null {
  const questions = parse(input);
  if (!questions || results.length !== questions.length || results.some(r => r.choice === undefined)) return null;
  const answers = Object.fromEntries(questions.map((q, i) => [q.question, results[i]!.choice!]));
  return {
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: { behavior: 'allow', updatedInput: { ...(input.tool_input as Record<string, unknown>), answers } },
    },
  };
}

/** Whether a reply closes with a question: its last line, without its markdown. */
export const endsAsking = (reply: string): boolean => /\?[)»”"'*_`\s]*$/.test(reply);

/**
 * Whether Claude should ask its closing question again with buttons (ask-back.ts).
 * Not where nobody can be asked: `claude -p`, and Fredo's own voice (sdk-cli).
 */
export async function asksBack(input: NotifyInput, entry = process.env.CLAUDE_CODE_ENTRYPOINT): Promise<boolean> {
  if (input.hook_event_name !== 'Stop' || input.stop_hook_active || !entry || entry.startsWith('sdk') || !endsAsking(input.last_assistant_message ?? '')) return false;
  const res = await fetch(`${process.env.FREDO_URL ?? 'http://127.0.0.1:7777'}/health`, { signal: AbortSignal.timeout(1500) }).catch(() => undefined);
  return !!res?.ok && ((await res.json()) as { robots?: number }).robots! > 0;
}
