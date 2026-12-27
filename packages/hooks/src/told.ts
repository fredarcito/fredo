#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Claude Code (and Codex, with --codex) hook for PostToolUse, PostToolUseFailure and Stop:
// hands the agent what the person has just told it by talking to Fredo. After a step it goes
// along with its result; at the end of the turn, it makes the agent go on with it.
// The settings only run it while something waits (claude.ts). Prints nothing otherwise.

import { heard } from './busy-send.ts';
import { sourceFor, type ToolCallInput } from './permission.ts';
import { hearsNow, toldOutput } from './told-text.ts';

let text = '';
for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
try {
  const input = JSON.parse(text) as ToolCallInput & { hook_event_name?: string; agent_id?: string };
  const codex = process.argv.includes('--codex');
  if (hearsNow(input, codex)) {
    const { texts } = await heard({ source: sourceFor(input, codex) });
    if (texts.length) process.stdout.write(`${JSON.stringify(toldOutput(input.hook_event_name!, texts))}\n`);
  }
} catch {
  // No hub: nothing was said.
}
