import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { drain, keepNotes, readNotes, type Note } from '../src/battery.ts';
import { startHub } from '../src/index.ts';

const open: { close(): unknown }[] = [];
afterEach(async () => { for (const one of open.splice(0).reverse()) await one.close(); });
const file = () => join(mkdtempSync(join(tmpdir(), 'fredo-battery-')), 'battery.jsonl');
const note = (level: number, span: number, lit: number, plugged = false): Note => ({ at: '', level, span, lit, plugged });

it('keeps what the board notes, with its time', async () => {
  const batteryFile = file();
  const hub = await startHub({ port: 0, batteryFile });
  open.push(hub);
  const robot = new WebSocket(`${hub.url.replace('http', 'ws')}/ws`);
  open.push(robot);
  await new Promise(resolve => robot.addEventListener('open', resolve));
  robot.send(JSON.stringify({ type: 'hello', protocol: 1, robot: { kind: 'device' } }));
  const before = Date.now();
  robot.send(JSON.stringify({ type: 'battery', notes: [{ ago: 90, level: 80, plugged: false, span: 0, lit: 0 }, { ago: 0, level: 79, plugged: false, span: 90, lit: 30, slept: 55, millivolts: 3812 }] }));
  await expect.poll(() => { try { return readNotes(batteryFile).length; } catch { return 0; } }).toBe(2);
  const [first, second] = readNotes(batteryFile);
  expect(second).toMatchObject({ level: 79, span: 90, lit: 30, slept: 55, millivolts: 3812, plugged: false });
  expect(Math.abs(Date.parse(first!.at) - (before - 90_000))).toBeLessThan(2000);
});

it('tells what the screen drains apart from the rest', () => {
  // 25 % an hour with the screen on, 2 % with it off; the cable and a new start do not count.
  const all = [note(90, 0, 0), note(89, 144, 144), note(88, 1800, 0), note(87, 1800, 60), note(86, 1800, 72), note(86, 1, 1, true), note(95, 900, 0), note(94, 0, 0)];
  const { lit, dark, darkHours } = drain(all);
  expect(dark).toBeCloseTo(2);
  expect(lit).toBeCloseTo(25, 0);
  expect(darkHours).toBeGreaterThan(1);
  expect(drain(all).asleep).toBeUndefined(); // an older board does not count it
  const naps = [note(90, 0, 0), { ...note(89, 1000, 0), slept: 900 }, { ...note(88, 1000, 0), slept: 700 }, { ...note(85, 600, 600), slept: 0 }];
  expect(drain(naps).asleep).toBeCloseTo(.8);
  expect(drain([note(90, 0, 0)])).toEqual({ litHours: 0, darkHours: 0 });
});

it('does not grow for ever', () => {
  const batteryFile = file();
  writeFileSync(batteryFile, `${JSON.stringify(note(50, 60, 0))}\n`.repeat(20_000));
  keepNotes(batteryFile, [{ ago: 0, level: 49, plugged: false, span: 60, lit: 0 }]);
  const kept = readNotes(batteryFile);
  expect(kept).toHaveLength(5000);
  expect(kept.at(-1)!.level).toBe(49);
});
