import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LiveModules } from '../src/live.ts';
import { FileModuleStore } from '../src/modules.ts';
import { priceView } from '../src/price.ts';
import { startHub, type Hub } from '../src/server.ts';
import { connectFakeRobot, waitFor, type FakeRobot } from '../src/testing.ts';
import { weatherView } from '../src/weather.ts';

const card = (text: string) => ({
  root: 'root',
  elements: { root: { type: 'center', props: {}, children: ['n0'] }, n0: { type: 'title', props: { text }, children: [] } },
});
const titleOf = (view: { elements: Record<string, { props?: Record<string, unknown> | undefined }> }) => view.elements.n0?.props?.text;

let dir: string;
let hub: Hub | undefined;
let robot: FakeRobot | undefined;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'fredo-live-')); });
afterEach(async () => {
  await robot?.close();
  await hub?.close();
  robot = hub = undefined;
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

it('fills a module saved with only a source and sends the robot its live view', async () => {
  let temperature = 21;
  hub = await startHub({ port: 0, modules: new FileModuleStore(dir), live: async () => card(`${temperature++}°`) });
  robot = await connectFakeRobot(hub);
  const res = await fetch(`${hub.url}/modules`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Clima', icon: 'cloud-sun', source: { weather: {} } }),
  });
  expect(res.status).toBe(201);
  expect(titleOf((await res.json()).view)).toBe('Clima'); // "Actualizando…" until the first refresh
  await waitFor(() => robot!.modules.some(list => list.some(m => titleOf(m.view) === '22°' || titleOf(m.view) === '21°')));
  const [saved] = await hub.modules.list();
  expect(saved!.source).toEqual({ weather: {} });
});

it('refreshes live modules, keeps the last good view when offline and leaves fixed ones alone', async () => {
  const store = new FileModuleStore(dir);
  await store.save({ name: 'Clima', source: { weather: { city: 'Montevideo', country: 'UY' } }, view: card('old') });
  await store.save({ name: 'Bitcoin', view: card('fixed') });
  let online = true;
  const build = vi.fn(async () => { if (!online) throw Error('offline'); return card('18°'); });
  const changed = vi.fn();
  const live = new LiveModules(store, changed, build);
  await live.refresh();
  expect(build).toHaveBeenCalledWith({ weather: { city: 'Montevideo', country: 'UY' } });
  expect(changed).toHaveBeenCalledTimes(1);
  online = false;
  await live.refresh();
  expect(changed).toHaveBeenCalledTimes(1);
  const views = Object.fromEntries((await store.list()).map(m => [m.name, titleOf(m.view)]));
  expect(views).toEqual({ Clima: '18°', Bitcoin: 'fixed' });
});

it('builds the price of a pair: now, the last 24 hours and the line between', async () => {
  const hours = Array.from({ length: 300 }, (_, i) => [1e9 - i * 3600, 0, 0, 0, i === 0 ? 50_500 : i === 24 ? 50_000 : 40_000 + i, 1]);
  const fetch = vi.fn(async () => Response.json(hours));
  vi.stubGlobal('fetch', fetch);
  const props = Object.values((await priceView('BTC-USD')).elements).map(e => e.props);
  expect(String((fetch.mock.calls[0] as unknown[])[0])).toContain('/products/BTC-USD/candles');
  expect(props).toContainEqual({ value: 50_500, decimals: 0, prefix: '$' });
  expect(props).toContainEqual({ value: expect.closeTo(1, 5) });
  const { points } = props.find(p => p?.points) as { points: number[] };
  expect([points.length, points[0], points.at(-1)]).toEqual([25, 50_000, 50_500]);
  expect(Object.values((await priceView('DOGE-EUR')).elements).map(e => e.props)).toContainEqual({ value: 50_500, decimals: 0, unit: 'EUR' });
  fetch.mockResolvedValueOnce(new Response('', { status: 404 }));
  await expect(priceView('NOPE-USD')).rejects.toThrow('404');
});

it('builds the weather view for the place of the IP address', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ success: true, city: 'González', latitude: -34.5, longitude: -56.4 }))
    .mockResolvedValueOnce(Response.json({
      current: { temperature_2m: 29, relative_humidity_2m: 36, weather_code: 0, is_day: 1, time: '2026-12-17T14:00' },
      daily: { temperature_2m_max: [29], temperature_2m_min: [14] },
    }));
  vi.stubGlobal('fetch', fetch);
  const view = await weatherView({});
  expect(String(fetch.mock.calls[0]![0])).toBe('https://ipwho.is/');
  expect(String(fetch.mock.calls[1]![0])).toContain('latitude=-34.5');
  const props = Object.values(view.elements).map(e => e.props);
  expect(props).toContainEqual({ text: 'González' });
  expect(props).toContainEqual({ value: 29, unit: '°C', sky: 'sun' });
  expect(props).toContainEqual({ text: 'Máx. 29° · Mín. 14° · 36 %' });
});
