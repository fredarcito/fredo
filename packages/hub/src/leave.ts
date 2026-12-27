// What Codex asks leave for when the person asked it for something by talking. All that it
// does on this Mac (its apps, its browser, commands, files) is one question, once: the yes is
// kept, and nothing of that kind is asked again until they take it back in the Mac app. What
// goes out through a service, such as an e-mail with Gmail, is seen whole and decided each time.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Allow } from './codex.ts';
import type { Inbox } from './inbox.ts';
import { keyCheck } from './person.ts';

const Kept = z.object({ on: z.boolean() });
export const MAC_TITLE = '¿Usar tu Mac siempre?';
const MAC = 'Codex va a manejar tus apps y el navegador, ejecutar comandos y cambiar archivos sin volver a preguntarte. Enviar algo con un servicio, como Gmail, sí te lo pregunta.\nSe quita en la app de la Mac: Agentes, Avisos y permisos.';

export class Leaves {
  private readonly inbox: Inbox;
  private readonly file: string | undefined;
  /** The person's yes to all that happens on this Mac. */
  private mac = false;
  /** The same question, open for other tasks: one yes is for all. */
  private readonly open = new Set<string>();

  /** `file`: where the yes is kept. Default: memory only. */
  constructor(inbox: Inbox, file?: string) {
    this.inbox = inbox;
    this.file = file;
    try { this.mac = Kept.parse(JSON.parse(readFileSync(file ?? '', 'utf8'))).on; } catch { /* not asked yet */ }
  }

  look() { return { on: this.mac }; }

  change(on: boolean): void {
    this.mac = on;
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, `${JSON.stringify({ on })}\n`, { mode: 0o600 });
    }
    if (on) for (const id of this.open) this.inbox.cancel(id);
  }

  readonly allow: Allow = async ({ title, detail, mac }, signal, asking) => {
    signal.throwIfAborted();
    if (mac && this.mac) return true;
    asking?.();
    const { id, result } = this.inbox.ask({
      source: 'codex:fredo', label: 'CODEX',
      ...(mac ? { title: MAC_TITLE, detail: `${MAC}\n\nAhora quiere: ${title.replace(/[¿?]/g, '').replace(/^./, first => first.toLowerCase())}\n${detail}`.trim().slice(0, 3900) } : { title, detail }),
    });
    if (mac) this.open.add(id);
    signal.addEventListener('abort', () => this.inbox.cancel(id), { once: true });
    const yes = (await result).approved === true;
    this.open.delete(id);
    if (yes && mac) this.change(true);
    return yes || (!!mac && this.mac && !signal.aborted);
  };

  /** For the Mac app. An agent must not give itself the yes. */
  routes(key: string): Hono {
    const app = new Hono(), allowed = keyCheck(key);
    app.use('/mac/*', async (c, next) => (allowed(c.req.header('authorization')) ? next() : c.json({ error: 'forbidden' }, 403)));
    app.get('/mac/settings', c => c.json(this.look()));
    app.post('/mac/settings', async c => {
      const parsed = Kept.safeParse(await c.req.json().catch(() => undefined));
      if (!parsed.success) return c.json({ error: 'invalid' }, 400);
      this.change(parsed.data.on);
      return c.json(this.look());
    });
    return app;
  }
}
