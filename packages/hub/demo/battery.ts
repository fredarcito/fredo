// How long the board's battery lasts, from its own notes: npm run battery
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { drain, readNotes } from '../src/battery.ts';
import { fredoHome } from '../src/modules.ts';

const file = process.argv[2] ?? join(fredoHome(), 'battery.jsonl');
const notes = existsSync(file) ? readNotes(file) : [];
const { lit, dark, litHours, darkHours, asleep } = drain(notes);
const last = notes.at(-1);
if (last) console.log(`Ahora: ${last.level} %${last.plugged ? ', con cable' : ''} ${last.millivolts ? `, ${(last.millivolts / 1000).toFixed(2)} V` : ''} (${new Date(last.at).toLocaleString('es')})`);
const say = (what: string, rate: number | undefined, hours: number) => console.log(rate !== undefined && rate > 0
  ? `${what}: gasta ${rate.toFixed(1)} % por hora, dura unas ${(100 / rate).toFixed(rate > 10 ? 1 : 0)} horas (medido en ${hours.toFixed(1)} h sin cable)`
  : `${what}: todavía no hay suficiente uso sin cable para saberlo`);
say('Pantalla encendida', lit, litHours);
say('Pantalla apagada', dark, darkHours);
if (asleep !== undefined) console.log(`Con la pantalla apagada, el chip durmió el ${Math.round(asleep * 100)} % del tiempo`);
