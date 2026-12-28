// EXPERIMENTAL. Another Wi-Fi for the board, told from here while it is at home: the phone's own,
// above all. A phone cannot share its internet and be on the board's setup page at once, so that
// page is no way in for it. It goes over the encrypted link to the board, which keeps it with the
// ones it had; nothing of it stays in this computer.

import { randomUUID } from 'node:crypto';
import type { RobotEvent } from '@fredo/protocol';
import { Hono } from 'hono';
import { z } from 'zod';
import { keyCheck } from './person.ts';
import type { Board } from './updates.ts';

const bytes = (text: string) => Buffer.byteLength(text);
const control = /[\x00-\x1f\x7f]/;
/** What Wi-Fi itself allows. Without a password, an open network. */
export const Network = z.object({
  name: z.string().refine(name => bytes(name) > 0 && bytes(name) <= 32 && !control.test(name), 'name'),
  password: z.string().refine(key => key === '' || (bytes(key) >= 8 && bytes(key) <= 63 && !control.test(key)), 'password'),
});
export type Network = z.output<typeof Network>;

/** An iPhone writes its name with a curly apostrophe ("Ana’s iPhone"), which nobody types, and the board looks for that very name. */
const asShared = (name: string) => (/\b(iPhone|iPad)\b/i.test(name) ? name.replaceAll("'", '’') : name);

export class Networks {
  private readonly boards = new Set<Board>();
  private readonly waiting = new Map<string, () => void>();
  private readonly waitMs: number;

  constructor(waitMs = 6000) { this.waitMs = waitMs; }

  join(board: Board): void { this.boards.add(board); }
  leave(board: Board): void { this.boards.delete(board); }

  /** The board has it, safe. */
  told({ id }: Extract<RobotEvent, { type: 'network' }>): void { this.waiting.get(id)?.(); }

  /** `old`: it did not answer, so its program is from before this, or it just left. */
  async add({ name, password }: Network): Promise<'saved' | 'away' | 'old'> {
    const board = [...this.boards].at(-1);
    if (!board) return 'away';
    const id = `network-${randomUUID()}`;
    const saved = await new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), this.waitMs);
      this.waiting.set(id, () => { clearTimeout(timer); resolve(true); });
      board.send({ type: 'network', id, name: asShared(name), password });
    });
    this.waiting.delete(id);
    return saved ? 'saved' : 'old';
  }

  /** Only for the person (person.ts). */
  routes(key: string): Hono {
    const app = new Hono(), allowed = keyCheck(key);
    app.post('/network/add', async c => {
      if (!allowed(c.req.header('authorization'))) return c.json({ error: 'forbidden' }, 403);
      const body = Network.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return c.json({ error: 'invalid' }, 400);
      const how = await this.add(body.data);
      return how === 'saved' ? c.json({ saved: true }) : c.json({ error: how }, how === 'away' ? 409 : 504);
    });
    return app;
  }
}
