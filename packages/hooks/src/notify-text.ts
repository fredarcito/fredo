// Claude Code notifications on Fredo: what the card says when Claude finishes a
// turn (Stop) or needs you (Notification). Pure functions; the CLI is notify.ts.

import { basename } from 'node:path';
import type { MessageInput } from '@fredo/protocol';
import type { Locale } from './permission.ts';

/** What Claude Code sends on stdin to Stop, Notification and UserPromptSubmit (fields we use). */
export interface NotifyInput {
  hook_event_name?: string;
  session_id?: string;
  cwd?: string;
  /** Stop: true when Claude is already continuing because of a stop hook. */
  stop_hook_active?: boolean;
  /** Stop: Claude's final text of the turn. */
  last_assistant_message?: string;
  /** Notification */
  notification_type?: string;
  message?: string;
}

/** A turn shorter than this does not get a "Claude is done" card: you were likely watching. */
export const MIN_TURN_MS = 30_000;

/** Notification types that mean Claude is waiting on you. Permission prompts have their own hook. */
export const NOTIFY_TYPES = new Set(['elicitation_dialog', 'agent_needs_input']);

/** Longest text sent; the card shows 2 lines and "See more" the rest. */
const MAX_TEXT = 4000;

const TITLES = {
  en: { done: 'Claude is done', question: 'Claude has a question' },
  es: { done: 'Claude terminó', question: 'Claude te pregunta algo' },
} as const;

/** Markdown to one plain paragraph: drops heading, quote and list markers, bold and code ticks. */
export function plainText(md: string): string {
  const text = md
    .split('\n')
    .map(line => line.replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, '').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

function subtitle(cwd: string | undefined, text: string | undefined): string | undefined {
  const parts = [cwd && basename(cwd.replace(/\/+$/, '')), text && plainText(text)].filter(Boolean);
  return parts.length ? parts.join(' · ') : undefined;
}

/** The card for a finished turn. */
export function describeStop(input: NotifyInput, locale: Locale, codex = false): MessageInput<'show'> {
  const sub = subtitle(input.cwd, input.last_assistant_message);
  return { title: codex ? TITLES[locale].done.replace('Claude', 'Codex') : TITLES[locale].done, ...(sub && { subtitle: sub }) };
}

/** The card for a notification, or null if Fredo ignores that type. */
/**
 * EXPERIMENTAL. Fredo's head while Claude works: thinking from the prompt to the
 * end of the turn, a moment of happy eyes when it ends, an alert when it asks
 * you something. null: leave the status as it is.
 */
export function statusFor(input: NotifyInput): 'thinking' | 'answering' | 'alert' | null {
  switch (input.hook_event_name) {
    case 'UserPromptSubmit':
      return 'thinking';
    case 'Stop':
      return input.stop_hook_active ? null : 'answering';
    case 'Notification':
      return input.notification_type && NOTIFY_TYPES.has(input.notification_type) ? 'alert' : null;
    default:
      return null;
  }
}

export function describeNotification(input: NotifyInput, locale: Locale): MessageInput<'show'> | null {
  if (!input.notification_type || !NOTIFY_TYPES.has(input.notification_type)) return null;
  const sub = subtitle(input.cwd, input.message);
  return { title: TITLES[locale].question, ...(sub && { subtitle: sub }) };
}
