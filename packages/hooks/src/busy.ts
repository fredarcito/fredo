#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Claude Code (and Codex, with --codex) hook for PreToolUse: tells the hub what the agent
// does now, for Fredo's screen while it works (step.ts). Of Claude Code's commands, also
// that one starts; its end comes from withdraw.ts. One that does not end gets a card on Fredo.
// Always silent and exit 0: it never affects the agent.

import { sendBusy, sendStep } from './busy-send.ts';
import { detectLocale, sourceFor, type ToolCallInput } from './permission.ts';
import { describeStep } from './step.ts';

let text = '';
for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
try {
  const input = JSON.parse(text) as ToolCallInput & { tool_use_id?: string };
  const codex = process.argv.includes('--codex');
  const source = sourceFor(input, codex);
  const doing = describeStep(input.tool_name ?? '', input.tool_input as Record<string, unknown> | undefined, detectLocale());
  await Promise.allSettled([
    ...(doing ? [sendStep({ source, doing })] : []),
    ...(!codex && input.tool_name === 'Bash' && input.tool_use_id ? [sendBusy({ source, id: input.tool_use_id, on: true })] : []),
  ]);
} catch {
  // No hub: nothing to tell.
}
