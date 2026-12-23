#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Claude Code hook for PreToolUse of Bash: tells the hub that a command starts.
// Its end comes from withdraw.ts. One that does not end gets a card on Fredo.
// Always silent and exit 0: it never affects Claude Code.

import { sendBusy } from './busy-send.ts';
import { sourceFor, type ToolCallInput } from './permission.ts';

let text = '';
for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
try {
  const input = JSON.parse(text) as ToolCallInput & { tool_use_id?: string };
  if (input.tool_use_id) await sendBusy({ source: sourceFor(input, false), id: input.tool_use_id, on: true });
} catch {
  // No hub: nothing to tell.
}
