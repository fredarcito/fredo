#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Claude Code hook for UserPromptSubmit, Stop and Notification: tells you on
// Fredo when Claude finishes a turn or needs you.
//   UserPromptSubmit: remembers when the turn started; Fredo's head shows "thinking".
//   Stop: a moment of happy eyes ("answering"), and a "Claude is done" card only
//     if the turn took MIN_TURN_MS or more.
//   Notification (elicitation_dialog, agent_needs_input): an alert on the head
//     and a "Claude has a question" card.
// The status on the head is EXPERIMENTAL.
// Always silent and exit 0: it never affects Claude Code.
// Env: FREDO_URL (hub), FREDO_LANG (en|es; default: the locale, else the system language),
//      FREDO_NOTIFY_MIN_MS (shortest turn that gets a card; default 30000).

import { homedir } from 'node:os';
import { basename } from 'node:path';
import { createFredo } from '@fredo/sdk';
import type { MessageInput } from '@fredo/protocol';
import { MIN_TURN_MS, describeNotification, describeStop, statusFor, type NotifyInput } from './notify-text.ts';
import { detectLocale, sourceFor } from './permission.ts';
import { heard, own } from './busy-send.ts';
import { asksBack } from './question.ts';
import { hearsNow } from './told-text.ts';
import { markTurnStart, takeTurnStart } from './turns.ts';

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function minTurnMs(): number {
  const v = Number(process.env.FREDO_NOTIFY_MIN_MS);
  return process.env.FREDO_NOTIFY_MIN_MS !== undefined && Number.isFinite(v) && v >= 0 ? v : MIN_TURN_MS;
}

function cardFor(input: NotifyInput, codex: boolean): MessageInput<'show'> | null {
  const locale = detectLocale();
  const session = codex ? sourceFor(input, true) : input.session_id;
  switch (input.hook_event_name) {
    case 'UserPromptSubmit':
      markTurnStart(session);
      return null;
    case 'Stop': {
      const started = takeTurnStart(session);
      if (started === null || Date.now() - started < minTurnMs()) return null;
      return describeStop(input, locale, codex);
    }
    case 'Notification':
      return describeNotification(input, locale);
    default:
      return null;
  }
}

async function main(): Promise<void> {
  if (own()) return;
  const input = JSON.parse(await readStdin()) as NotifyInput;
  const codex = process.argv.includes('--codex');
  if (!codex && await asksBack(input).catch(() => false)) return; // it goes on: ask-back.ts
  if (input.hook_event_name === 'Stop' && hearsNow(input, codex) && (await heard({ source: sourceFor(input, codex), peek: true }).catch(() => undefined))?.goesOn) return; // and here: told.ts
  const status = statusFor(input);
  const card = cardFor(input, codex);
  if (!status && !card) return;
  const fredo = createFredo({ ...(process.env.FREDO_URL && { url: process.env.FREDO_URL }) });
  const source = sourceFor(input, codex);
  // The status first (it works with no robot), then the card; one failing does not stop the other.
  // The person's own folder is not a project.
  const where = input.cwd && input.cwd !== homedir() ? basename(input.cwd).slice(0, 60).trim() : '';
  if (status) await fredo.status({ state: status, source, ...(status === 'thinking' && where && { where }) }).catch(() => undefined);
  if (card) await fredo.show({ ...card, source });
}

main().catch((err: unknown) => {
  process.stderr.write(`fredo: notify skipped (${err instanceof Error ? err.message : String(err)})\n`);
  process.exitCode = 0;
});
