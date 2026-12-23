// What the person does from the computer instead of from a robot: answer a
// question, read a card, mark a source "always first". Anything on this computer
// can reach the HTTP API, agents too, and they must not approve their own
// requests: these need a key that only the desktop app and its hub have.

import { createHash, timingSafeEqual } from 'node:crypto';
import { RobotEvent } from '@fredo/protocol';
import { Hono } from 'hono';
import type { Inbox } from './inbox.ts';

const digest = (text: string) => createHash('sha256').update(text).digest();

/** Tells whether an Authorization header carries the key. */
export function keyCheck(key: string): (header: string | undefined) => boolean {
  const expected = digest(`Bearer ${key}`);
  return header => timingSafeEqual(digest(header ?? ''), expected);
}

/** The same messages a robot sends, as POST /answer, /dismiss and /priority. */
export function person(inbox: Inbox, key: string): Hono {
  const app = new Hono();
  const allowed = keyCheck(key);
  for (const type of ['answer', 'dismiss', 'priority'] as const) {
    app.post(`/${type}`, async c => {
      if (!allowed(c.req.header('authorization'))) return c.json({ error: 'forbidden' }, 403);
      const body = await c.req.json().catch(() => undefined) as object | undefined;
      const parsed = RobotEvent.safeParse({ ...body, type });
      if (!parsed.success) return c.json({ error: 'invalid', issues: parsed.error.issues }, 400);
      const msg = parsed.data;
      if (msg.type === 'priority') inbox.setPriority(msg.source, msg.on);
      else if (msg.type === 'dismiss' && !inbox.dismiss(msg.id)) return c.json({ error: 'not_found' }, 404);
      else if (msg.type === 'answer' && !inbox.answer(msg.id, msg.approved, msg.choice)) {
        // Still there: it has options, and none of them was chosen.
        return inbox.list().some(i => i.kind === 'ask' && i.id === msg.id)
          ? c.json({ error: 'invalid' }, 400)
          : c.json({ error: 'not_found' }, 404);
      }
      return c.json({ ok: true });
    });
  }
  return app;
}
