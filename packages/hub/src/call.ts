// Calls the person's Linphone and says a sentence. `pjsua` (the
// desktop app has its own; else Homebrew's pjproject) makes the call and Fredo's own
// voice speaks, or macOS' `say` if the person did not get the voices. Linphone takes it with
// no account of our own; its app asks for encrypted audio (SRTP), and ICE finds
// a way to a phone that is on another network.

import { execFile, spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { Voice } from './voice.ts';

const run = promisify(execFile);
const pjsua = () => process.env.FREDO_PJSUA ?? 'pjsua';
const RING_MS = 60_000;
/** Long enough to find a way again if the phone goes from Wi-Fi to mobile data meanwhile. */
const TALK_S = 40;
/** `rang`: nobody took it, or they declined. `unreached`: it failed, for example while the phone changes network. */
export type Outcome = 'answered' | 'rang' | 'unreached';

/** `ana`, `ana@sip.example.org` or the same with `sip:`, as an address; null if it is none. */
export function sipAddress(text: string): string | null {
  const found = /^(?:sip:)?([a-z0-9][\w.+-]*)(?:@([a-z0-9][a-z0-9.-]*))?$/i.exec(text.trim());
  return found && `sip:${found[1]}@${found[2] ?? 'sip.linphone.org'}`;
}

export function canCall(): boolean {
  const runs = (path: string) => {
    try {
      accessSync(path, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  return [pjsua(), 'say'].every(name => (isAbsolute(name) ? runs(name) : dirs.some(dir => runs(join(dir, name)))));
}

/** What the phone shows as the caller, and can keep as a contact. Without it, our IP. */
const FROM = '"Fredo" <sip:fredo@usefredo.com>';

/** Busy, or a no: SIP's codes. */
const DECLINED = new Set(['486', '600', '603']);

/** Resolves when the call is over. Aborting hangs up. */
export async function call(to: string, text: string, signal: AbortSignal, voice?: Voice): Promise<Outcome> {
  const dir = await mkdtemp(join(tmpdir(), 'fredo-call-'));
  try {
    const [wav, log] = [join(dir, 'voice.wav'), join(dir, 'log')];
    const own = voice?.ready && await voice.save({ text, lang: 'es' }, wav).then(() => true, err => {
      console.error('voice:', (err as Error).message);
      return false;
    });
    if (!own) {
      const voices = (await run('say', ['-v', '?'])).stdout;
      const name = /^(\S+)\s+es_/m.exec(voices)?.[1];
      await run('say', [...(name ? ['-v', name] : []), '-o', wav, '--data-format=LEI16@16000', text]);
    }
    const child = spawn(pjsua(), [
      `--id=${FROM}`,
      '--null-audio', `--play-file=${wav}`, '--auto-play', '--auto-loop', '--no-vad', `--duration=${TALK_S}`,
      '--use-srtp=2', '--srtp-secure=0', '--use-ice', '--stun-srv=stun.linphone.org', '--rtcp-mux',
      '--local-port=0', '--max-calls=1', '--log-level=4', '--app-log-level=1', `--log-file=${log}`,
      `${to};transport=tcp`,
    ], { stdio: ['pipe', 'ignore', 'ignore'] });
    let over = false;
    const gone = new Promise<void>(resolve => {
      child.once('exit', () => { over = true; resolve(); });
      child.once('error', () => { over = true; resolve(); });
    });
    child.stdin.on('error', () => {});
    const said = async (what: string) => (await readFile(log, 'utf8').catch(() => '')).includes(what);
    let answered = false;
    for (const start = Date.now(); !over && !signal.aborted && !(await said('is DISCONNECTED'));) {
      answered ||= await said('state changed to CONFIRMED');
      if (!answered && Date.now() - start > RING_MS) break;
      await sleep(500);
    }
    answered ||= await said('state changed to CONFIRMED');
    // Why it ended, when it was not us who hung up.
    const code = /is DISCONNECTED \[reason=(\d+)/.exec(await readFile(log, 'utf8').catch(() => ''))?.[1];
    const outcome = answered ? 'answered' : (code ? DECLINED.has(code) : await said('180 Ringing')) ? 'rang' : 'unreached';
    console.log(`Fredo's call: ${outcome}${code ? `, ended with ${code}` : ''}`);
    // Hang up, then quit: killed at once, the phone would keep ringing.
    child.stdin.write('h\n');
    await sleep(over ? 0 : 1000);
    child.stdin.end('q\n');
    await Promise.race([gone, sleep(5000)]);
    if (!over) child.kill('SIGKILL');
    return outcome;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
