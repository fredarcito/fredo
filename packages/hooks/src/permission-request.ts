#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Claude Code PermissionRequest hook: asks on Fredo and prints allow or deny.
// Prints nothing (so Claude Code asks in the terminal as usual) on timeout, no
// answer, hub down, no robot or any error. Never approves or denies by itself.
//
// Env: FREDO_URL (hub), FREDO_LANG (en|es; default from LANG),
//      FREDO_ASK_TIMEOUT_MS (default 120000, the contract default).

import { createFredo } from '@fredo/sdk';
import { decisionFor, describePermission, localeFrom, sourceFor, type PermissionRequestInput } from './permission.ts';

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  const input = JSON.parse(await readStdin()) as PermissionRequestInput;
  if (input.hook_event_name !== 'PermissionRequest' || typeof input.tool_name !== 'string') return;

  // Claude Code kills the hook if the user answers in the terminal: hanging up withdraws the ask.
  const controller = new AbortController();
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      controller.abort();
      process.exit(0);
    });
  }

  const fredo = createFredo({ ...(process.env.FREDO_URL && { url: process.env.FREDO_URL }), source: sourceFor(input) });
  const timeout = Number(process.env.FREDO_ASK_TIMEOUT_MS);
  const ask = describePermission(input, localeFrom(process.env.FREDO_LANG ?? process.env.LANG));
  const result = await fredo.ask(
    { ...ask, ...(Number.isInteger(timeout) && timeout > 0 && { timeoutMs: timeout }) },
    { signal: controller.signal },
  );
  const output = decisionFor(result);
  if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
}

main().catch((err: unknown) => {
  // No decision: Claude Code falls back to its own prompt.
  process.stderr.write(`fredo: no decision (${err instanceof Error ? err.message : String(err)})\n`);
  process.exitCode = 0;
});
