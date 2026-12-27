// Opens a page, a video or a song on the web for the person, in their usual browser. The
// agent only says which address: what is told afterwards is what the computer really did.
import { execFile } from 'node:child_process';

export type Opened = 'opened' | 'missing' | 'failed';
export type OpenPage = (url: string) => Promise<Opened>;

/** An address of the web, and nothing else: no files, apps nor passwords in it. */
export function webAddress(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2000) return undefined;
  try {
    const url = new URL(value.trim());
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

export const openPage: OpenPage = url => new Promise(resolve => {
  if (process.platform !== 'darwin') return resolve('missing');
  execFile('/usr/bin/open', [url], { timeout: 10_000 }, err => {
    if (err) console.error('open:', err.message);
    resolve(err ? 'failed' : 'opened');
  });
});
