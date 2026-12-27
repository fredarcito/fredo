#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// Claude Code Stop hook: a reply that ends with a question only reaches Fredo as
// a "Claude is done" card, with nothing to tap. So Claude is told to ask it with
// AskUserQuestion, which shows in the terminal and on Fredo (permission-request.ts).
// Once per turn, and only with a robot there to answer on. Prints nothing otherwise.
// Env: FREDO_URL (hub), FREDO_LANG (en|es).

import { asksBack } from './question.ts';
import type { NotifyInput } from './notify-text.ts';

let text = '';
for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
try {
  if (await asksBack(JSON.parse(text) as NotifyInput)) {
    process.stdout.write(`${JSON.stringify({
      decision: 'block',
      reason: 'Your reply ends with a question, and the person cannot answer text from Fredo. If you need their decision to go on, ask it now with AskUserQuestion: a short question that stands on its own, with 2 to 4 short options. Do not repeat your reply. If it needs no decision, or cannot be put as options, end now with one short line.',
    })}\n`);
  }
} catch {
  // Never in Claude's way.
}
