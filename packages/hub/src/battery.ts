// EXPERIMENTAL. How long the board's battery lasts, from what it noted while they used it
// (firmware/board/main/diary.cpp). Only on this computer, in ~/.fredo/battery.jsonl.

import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { BatteryEvent } from '@fredo/protocol';

export interface Note { at: string; level: number; plugged: boolean; span: number; lit: number; slept?: number; millivolts?: number }
/** What it loses in an hour, in percent, with the screen on and off, and out of how many hours without the cable. `asleep`: with the screen off, the part of the time that the processor slept, from 0 to 1. */
export interface Drain { lit?: number; dark?: number; litHours: number; darkHours: number; asleep?: number }

const MOST_BYTES = 1_000_000, KEPT = 5000;

export function keepNotes(file: string, notes: BatteryEvent['notes'], now = Date.now()): void {
  mkdirSync(dirname(file), { recursive: true });
  const lines = notes.map(({ ago, ...rest }) => JSON.stringify({ at: new Date(now - ago * 1000).toISOString(), ...rest }) + '\n');
  appendFileSync(file, lines.join(''), { mode: 0o600 });
  if (statSync(file).size <= MOST_BYTES) return;
  writeFileSync(`${file}.tmp`, readFileSync(file, 'utf8').split('\n').slice(-KEPT - 1).join('\n'), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
}

export const readNotes = (file: string): Note[] => readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as Note);

export function drain(notes: Note[]): Drain {
  // Asleep, he still wakes for a question now and then: a tenth of the time counts as off.
  const off = { lost: 0, on: 0, dark: 0 }, on = { lost: 0, on: 0, dark: 0 }, naps = { slept: 0, dark: 0 };
  notes.forEach((note, i) => {
    const before = notes[i - 1];
    if (!before || before.plugged || !note.span) return;
    const sum = note.lit < note.span / 10 ? off : on;
    if (sum === off && note.slept !== undefined) naps.slept += note.slept, naps.dark += note.span - note.lit;
    sum.lost += before.level - note.level;
    sum.on += note.lit / 3600;
    sum.dark += (note.span - note.lit) / 3600;
  });
  const dark = off.on + off.dark > 0 ? off.lost / (off.on + off.dark) : undefined;
  const lit = on.on > 0 ? (on.lost - (dark ?? 0) * on.dark) / on.on : undefined;
  return { ...(lit !== undefined && { lit }), ...(dark !== undefined && { dark }), ...(naps.dark > 0 && { asleep: Math.min(1, naps.slept / naps.dark) }), litHours: on.on, darkHours: off.on + off.dark + on.dark };
}
