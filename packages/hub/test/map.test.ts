import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { RobotCommand } from '@fredo/protocol';
import { assistant } from '../src/assistant.ts';
import { decode } from '../src/answers.ts';
import { distance, draw, duration, mapOf } from '../src/map.ts';

let home: string;
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'fredo-map-')); });
afterEach(async () => { delete process.env.FREDO_MAP; await rm(home, { recursive: true, force: true }); });

const route = { name: 'MALI', address: 'Paseo Colón 125, Lima', image: '/9j/', seconds: 1434, meters: 9226, steps: [
  { text: 'Gira a la derecha por Calle Berlín', meters: 117.9 }, { text: 'Continúa por Avenida Paseo de la República', meters: 6267 }, { text: 'Has llegado a tu destino', meters: 0 }] };

it('writes times and distances as they are said', () => {
  expect([distance(118, 'es'), distance(9226, 'es'), distance(9226, 'en'), distance(3, 'es'), distance(125_400, 'es')]).toEqual(['120 m', '9,2 km', '9.2 km', '10 m', '125 km']);
  expect([duration(20), duration(1434), duration(3600), duration(5400)]).toEqual(['1 min', '24 min', '1 h', '1 h 30 min']);
});

it('turns a way into its map and its steps', () => {
  const { map, said } = mapOf(route, { from: 'a', to: 'b', by: 'car' }, 'es');
  expect(map).toMatchObject({ title: '24 min', subtitle: '9,2 km en auto · MALI' });
  expect(said).toBe('24 min, 9,2 km en auto.');
  expect(map.steps!.elements.s0!.props).toMatchObject({ title: 'Calle Berlín', subtitle: 'A la derecha', icon: 'corner-up-right', trailing: '120 m' });
  expect(map.steps!.elements.s1!.props.title).toBe('Av. Paseo de la República');
  expect(map.steps!.elements.s2!.props).toMatchObject({ title: 'Has llegado a tu destino', icon: 'map-pin' });
  expect(mapOf({ name: 'Calle 1', address: 'Calle 1, Lima', image: 'x' }, { place: 'p', name: 'Museo' }, 'es')).toMatchObject({ map: { title: 'Museo', subtitle: 'Calle 1, Lima' }, said: 'Museo, Calle 1, Lima' });
  expect(mapOf({ name: 'Parque', address: 'Lima', image: 'x' }, { place: 'p' }, 'es').map).toEqual({ image: 'x', title: 'Parque', subtitle: 'Lima' });
  RobotCommand.parse({ type: 'view', id: 'a', source: 'x', view: map.steps, map });
});

it('asks the Mac, and says why there is none', async () => {
  const program = process.env.FREDO_MAP = join(home, 'map');
  await writeFile(program, `#!/bin/sh\ncat > ${home}/asked\necho '${JSON.stringify(route)}'\n`);
  await chmod(program, 0o755);
  expect(await draw({ place: 'x' }, 'es')).toEqual(route);
  await writeFile(program, '#!/bin/sh\nexit 2\n');
  await expect(draw({ place: 'x' }, 'es')).rejects.toMatchObject({ why: 'place' });
  process.env.FREDO_MAP = join(home, 'none');
  await expect(draw({ place: 'x' }, 'es')).rejects.toMatchObject({ why: 'missing' });
});

it('answers with the map that the agent asked for', async () => {
  const map = (way: object) => decode(JSON.stringify({ lang: 'es', text: 'x', map: way }), 'es').map;
  expect(map({ from: 'a', to: 'b' })).toEqual({ from: 'a', to: 'b', by: 'car' });
  expect(map({ to: 'b' })).toEqual({ place: 'b' });
  expect(map({ from: 'a' })).toBeUndefined();
  const app = assistant(home, async agent => (agent === 'claude' ? 'ready' : 'missing'), async () => ({ text: JSON.stringify({ lang: 'es', text: 'Así llegas.', map: { from: 'a', to: 'b' } }) }),
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, async () => route);
  const card = await app.answer('¿cómo llego?', true);
  expect(card).toMatchObject({ map: { title: '24 min' }, say: { text: '24 min, 9,2 km en auto.' } });
  expect(JSON.stringify(card.view)).toContain('Gira a la derecha por Calle Berlín');
});
