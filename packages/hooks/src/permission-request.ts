#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Claude Code PermissionRequest hook: asks on Fredo and prints allow or deny.
// Prints nothing (so Claude Code asks in the terminal as usual) on timeout, no
// answer, hub down, no robot or any error. Never approves or denies by itself.
//
// The question waits at the top of Fredo's mailbox with no time limit (you may
// be away for a while): it leaves when you answer on Fredo or in the terminal,
// or when the turn or session ends. Claude Code's own hook timeout must be long
// for that (settings: "timeout" in seconds).
// Env: FREDO_URL (hub), FREDO_LANG (en|es; default: the locale, else the system language),
//      FREDO_ASK_TIMEOUT_MS (optional limit; default none).

import { randomUUID } from 'node:crypto';
import type { MessageInput } from '@fredo/protocol';
import { createFredo, FredoError } from '@fredo/sdk';
import { addPending, removePending } from './pending.ts';
import { answersFor, questionAsks } from './question.ts';
import { own } from './busy-send.ts';
import { askIdFor, decisionFor, describePermission, describeQuestion, detectLocale, sourceFor, type PermissionRequestInput } from './permission.ts';

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** Asks; the same request still open from an earlier, abandoned hook is stale: replaced. */
const askAnew = (fredo: ReturnType<typeof createFredo>, message: MessageInput<'ask'>, signal: AbortSignal) =>
  fredo.ask(message, { signal }).catch(async (err: unknown) => {
    if (!(err instanceof FredoError && err.code === 'conflict')) throw err;
    await fredo.cancel(message.id!).catch(() => undefined);
    return fredo.ask(message, { signal });
  });

/** Asks one by one; stops when one has no choice: answered in the terminal, or withdrawn. */
async function answerQuestion(input: PermissionRequestInput, asks: NonNullable<ReturnType<typeof questionAsks>>): Promise<void> {
  const fredo = createFredo({ ...(process.env.FREDO_URL && { url: process.env.FREDO_URL }), source: sourceFor(input) });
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
      const result = await askAnew(fredo, ask, controller.signal);
      if (result.choice === undefined) return;
      results.push(result);
    } finally {
      removePending(input.session_id, open);
    }
  }
  const output = answersFor(input, results);
  if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
}

async function main(): Promise<void> {
  const input = JSON.parse(await readStdin()) as PermissionRequestInput;
  if (input.hook_event_name !== 'PermissionRequest' || typeof input.tool_name !== 'string') return;
  const codex = process.argv.includes('--codex');
  // The Codex that Fredo runs asks him by itself (codex.ts in the hub): one question, not two.
  if (codex && own()) return;
  const locale = detectLocale();

  // Claude's question with options: Fredo and the terminal ask at the same time.
  const asks = !codex && questionAsks(input, locale);
  if (asks) return answerQuestion(input, asks);
  // One that Fredo cannot answer (several choices at once): only a card.
  const question = !codex && describeQuestion(input, locale);
  if (question) {
    const fredo = createFredo({ ...(process.env.FREDO_URL && { url: process.env.FREDO_URL }), source: sourceFor(input, codex) });
    await fredo.show(question);
    return;
  }

  // If the user answers in the terminal, Claude Code leaves this hook running:
  // the withdraw hook (withdraw.ts) cancels the ask by its id, and this process
  // then gets "no decision" and exits. A kill (e.g. the hook timeout) hangs up,
  // which withdraws the ask too.
  // Codex waits synchronously. Even identical concurrent commands need distinct decisions.
  const id = codex ? 'cx-' + randomUUID() : askIdFor(input);
  const controller = new AbortController();
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      controller.abort();
      if (!codex) removePending(input.session_id, id);
      process.exit(0);
    });
  }

  const fredo = createFredo({ ...(process.env.FREDO_URL && { url: process.env.FREDO_URL }), source: sourceFor(input, codex) });
  const requested = Number(process.env.FREDO_ASK_TIMEOUT_MS);
  const timeout = codex && !(Number.isInteger(requested) && requested > 0 && requested <= 60000) ? 60000 : requested;
  const ask = describePermission(input, locale, codex);
  const message = { ...ask, id, ...(Number.isInteger(timeout) && timeout > 0 && { timeoutMs: timeout }) };
  if (!codex) addPending(input.session_id, id);
  let result;
  try {
    result = await (codex ? fredo.ask(message, { signal: controller.signal }) : askAnew(fredo, message, controller.signal));
  } finally {
    if (!codex) removePending(input.session_id, id);
  }
  const output = decisionFor(result);
  if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
}

main().catch((err: unknown) => {
  // No decision: Claude Code falls back to its own prompt.
  process.stderr.write(`fredo: no decision (${err instanceof Error ? err.message : String(err)})\n`);
  process.exitCode = 0;
});
