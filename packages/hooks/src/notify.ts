#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Claude Code hook for UserPromptSubmit, Stop and Notification: tells you on
// Fredo when Claude finishes a turn or needs you.
//   UserPromptSubmit: remembers when the turn started.
//   Stop: a "Claude is done" card, only if the turn took MIN_TURN_MS or more.
//   Notification (elicitation_dialog, agent_needs_input): a "Claude has a question" card.
// Always silent and exit 0: it never affects Claude Code.
// Env: FREDO_URL (hub), FREDO_LANG (en|es; default from LANG),
//      FREDO_NOTIFY_MIN_MS (shortest turn that gets a card; default 30000).

import { createFredo } from '@fredo/sdk';
import type { MessageInput } from '@fredo/protocol';
import { MIN_TURN_MS, describeNotification, describeStop, type NotifyInput } from './notify-text.ts';
import { localeFrom, sourceFor } from './permission.ts';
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

function cardFor(input: NotifyInput): MessageInput<'show'> | null {
  const locale = localeFrom(process.env.FREDO_LANG ?? process.env.LANG);
  switch (input.hook_event_name) {
    case 'UserPromptSubmit':
      markTurnStart(input.session_id);
      return null;
    case 'Stop': {
      if (input.stop_hook_active) return null; // Claude keeps going
      const started = takeTurnStart(input.session_id);
      if (started === null || Date.now() - started < minTurnMs()) return null;
      return describeStop(input, locale);
    }
    case 'Notification':
      return describeNotification(input, locale);
    default:
      return null;
  }
}

async function main(): Promise<void> {
  const input = JSON.parse(await readStdin()) as NotifyInput;
  const card = cardFor(input);
  if (!card) return;
  const fredo = createFredo({ ...(process.env.FREDO_URL && { url: process.env.FREDO_URL }) });
  await fredo.show({ ...card, source: sourceFor({ hook_event_name: '', tool_name: '', ...input }) });
}

main().catch((err: unknown) => {
  process.stderr.write(`fredo: notify skipped (${err instanceof Error ? err.message : String(err)})\n`);
  process.exitCode = 0;
});
