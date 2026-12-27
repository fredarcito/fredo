#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Claude Code hook for PostToolUse, PostToolUseFailure, Stop and UserPromptSubmit:
// withdraws from Fredo a permission question the user already answered in the
// terminal. Claude Code leaves the PermissionRequest hook running in that case,
// so the question would stay on screen until it timed out.
//   PostToolUse / PostToolUseFailure: the tool ran, so its permission was given.
//   Stop / UserPromptSubmit: the turn is over, so nothing of the session is pending.
// Always silent and exit 0: it never affects Claude Code.

import { createFredo } from '@fredo/sdk';
import { sendBusy, sendStep } from './busy-send.ts';
import { listPending, removePending } from './pending.ts';
import { askIdFor, sourceFor, type ToolCallInput } from './permission.ts';

interface HookInput extends ToolCallInput {
  hook_event_name?: string;
  tool_use_id?: string;
}

const TOOL_EVENTS = new Set(['PostToolUse', 'PostToolUseFailure']);
const SESSION_EVENTS = new Set(['Stop', 'UserPromptSubmit', 'SessionEnd']);

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  const input = JSON.parse(await readStdin()) as HookInput;
  const event = input.hook_event_name ?? '';
  // The end of what busy.ts told (a turn's end: of all its commands).
  if (SESSION_EVENTS.has(event) || (input.tool_name === 'Bash' && input.tool_use_id)) {
    const id = SESSION_EVENTS.has(event) ? undefined : input.tool_use_id;
    await sendBusy({ source: sourceFor(input, false), ...(id && { id }), on: false }).catch(() => undefined);
  }
  if (TOOL_EVENTS.has(event)) await sendStep({ source: sourceFor(input, false) }).catch(() => undefined);
  const open = listPending(input.session_id);
  let ids: string[];
  if (TOOL_EVENTS.has(event)) {
    const id = askIdFor(input);
    // A question's input comes back with its answers, so its id is another; a session has one at a time.
    ids = input.tool_name === 'AskUserQuestion' ? open.filter(o => /-\d+$/.test(o)) : open.includes(id) ? [id] : [];
  } else if (SESSION_EVENTS.has(event)) {
    ids = open;
  } else {
    return;
  }
  if (ids.length === 0) return; // nothing open: no request to the hub
  const fredo = createFredo({ ...(process.env.FREDO_URL && { url: process.env.FREDO_URL }) });
  await Promise.all(
    ids.map(async id => {
      await fredo.cancel(id).catch(() => undefined); // already answered or gone: fine
      removePending(input.session_id, id);
    }),
  );
}

main().catch((err: unknown) => {
  process.stderr.write(`fredo: withdraw skipped (${err instanceof Error ? err.message : String(err)})\n`);
  process.exitCode = 0;
});
