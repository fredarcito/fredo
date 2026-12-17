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
import { createFredo, FredoError } from '@fredo/sdk';
import { addPending, removePending } from './pending.ts';
import { askIdFor, decisionFor, describePermission, describeQuestion, detectLocale, sourceFor, type PermissionRequestInput } from './permission.ts';

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  const input = JSON.parse(await readStdin()) as PermissionRequestInput;
  if (input.hook_event_name !== 'PermissionRequest' || typeof input.tool_name !== 'string') return;
  const codex = process.argv.includes('--codex');
  const locale = detectLocale();

  // A question with options: Fredo shows it, the terminal takes the answer.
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
    result = await fredo.ask(message, { signal: controller.signal }).catch(async (err: unknown) => {
      // Same request still open from an earlier, abandoned hook: it is stale, replace it.
      if (codex || !(err instanceof FredoError && err.code === 'conflict')) throw err;
      await fredo.cancel(id).catch(() => undefined);
      return fredo.ask(message, { signal: controller.signal });
    });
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
