#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Claude Code PreToolUse hook for AskUserQuestion: asks each question on Fredo
// with its options and hands the choices to Claude. Prints nothing (so the
// terminal asks as usual) when Fredo cannot answer: multiple choice, no robot,
// hub down, a question withdrawn, or any error. It runs before the terminal
// shows the question, so while Fredo waits the terminal waits too; Esc in the
// terminal stops the call and withdraws the question from Fredo.
// Env: FREDO_URL (hub), FREDO_LANG (en|es; default: the locale, else the system language).

import { createFredo } from '@fredo/sdk';
import { addPending, removePending } from './pending.ts';
import { detectLocale, sourceFor, type ToolCallInput } from './permission.ts';
import { answersFor, questionAsks } from './question.ts';

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  const input = JSON.parse(await readStdin()) as ToolCallInput & { hook_event_name?: string };
  if (input.hook_event_name !== 'PreToolUse') return;
  const asks = questionAsks(input, detectLocale());
  if (!asks) return;

  const fredo = createFredo({ ...(process.env.FREDO_URL && { url: process.env.FREDO_URL }), source: sourceFor({ hook_event_name: '', tool_name: '', ...input } as Parameters<typeof sourceFor>[0]) });
  const controller = new AbortController();
  let open: string | undefined;
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      controller.abort();
      if (open) removePending(input.session_id, open);
      process.exit(0);
    });
  }
  const results = [];
  for (const ask of asks) {
    open = ask.id!;
    addPending(input.session_id, open);
    try {
      const result = await fredo.ask(ask, { signal: controller.signal });
      if (result.choice === undefined) return; // no choice: the terminal asks
      results.push(result);
    } finally {
      removePending(input.session_id, open);
    }
  }
  const output = answersFor(input, results);
  if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
}

main().catch((err: unknown) => {
  process.stderr.write(`fredo: no answer (${err instanceof Error ? err.message : String(err)})\n`);
  process.exitCode = 0;
});
