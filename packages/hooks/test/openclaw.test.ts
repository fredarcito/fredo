// The OpenClaw plugin against a real hub, with a stand-in for OpenClaw's Gateway client.
import { startHub, type Hub } from '@fredo/hub';
import { connectFakeRobot, type FakeRobot } from '@fredo/hub/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const gateway = vi.hoisted(() => ({ params: {} as any, waiting: [] as any[], calls: [] as any[] }));
vi.mock('openclaw/plugin-sdk/gateway-runtime', () => ({
  createOperatorApprovalsGatewayClient: async (params: any) => {
    gateway.params = params;
    return {
      start: () => params.onHelloOk(),
      stop: () => {},
      request: async (method: string, body: any) => {
        if (method === 'approval.resolve') return gateway.calls.push(body);
        return method === 'exec.approval.list' ? gateway.waiting : [];
      },
    };
  },
}));

let hub: Hub;
let robot: FakeRobot;
let service: { start(ctx: object): Promise<void>; stop(): void };
const hooks: Record<string, (event: object, ctx: object) => void> = {};
const approval = (id: string, more = {}) => ({ id, expiresAtMs: Date.now() + 60_000, request: { command: 'rm -rf build', sessionKey: 'agent:main:main', allowedDecisions: ['allow-once', 'deny'], ...more } });
const inbox = async () => ((await (await fetch(`${hub.url}/inbox`)).json()) as { items: any[] }).items;
const items = (n: number) => vi.waitFor(async () => { const all = await inbox(); expect(all).toHaveLength(n); return all; }, 3000);

beforeEach(async () => {
  hub = await startHub({ port: 0 });
  robot = await connectFakeRobot(hub);
  Object.assign(gateway, { waiting: [], calls: [] });
  vi.stubEnv('FREDO_URL', hub.url);
  vi.stubEnv('FREDO_LANG', 'es');
  // @ts-expect-error plain JavaScript: OpenClaw runs it as it is
  const { default: plugin } = await import('../openclaw/index.js');
  plugin.register({ logger: { warn() {} }, registerService: (s: typeof service) => { service = s; }, on: (name: string, fn: () => void) => { hooks[name] = fn; } });
});
afterEach(async () => {
  service.stop();
  await robot.close();
  await hub.close();
  vi.unstubAllEnvs();
});

it.each([[true, 'allow-once'], [false, 'deny']])('takes the answer from Fredo: %s', async (approved, decision) => {
  await service.start({ config: {} });
  gateway.params.onEvent({ event: 'exec.approval.requested', payload: approval('a1') });
  const [item] = await items(1);
  expect(item).toMatchObject({ kind: 'ask', source: 'openclaw:agent:main:main', label: 'OpenClaw', title: '¿Ejecutar?', detail: 'rm -rf build' });
  robot.answer(item.id, approved);
  await vi.waitFor(() => expect(gateway.calls).toEqual([{ id: 'a1', kind: 'exec', decision }]));
});

it('takes the question off Fredo when it is answered in OpenClaw, and decides nothing', async () => {
  await service.start({ config: {} });
  gateway.params.onEvent({ event: 'plugin.approval.requested', payload: approval('p1', { title: 'Deploy', description: 'To production' }) });
  expect((await items(1))[0]).toMatchObject({ title: 'Deploy', detail: 'To production' });
  gateway.params.onEvent({ event: 'plugin.approval.resolved', payload: { id: 'p1', decision: 'deny' } });
  await items(0);
  expect(gateway.calls).toEqual([]);
});

it('catches up after a cut: asks what waits, once, and drops what was answered', async () => {
  gateway.waiting = [approval('a1')];
  await service.start({ config: {} });
  await items(1);
  gateway.params.onHelloOk();
  await new Promise(r => setTimeout(r, 100));
  await items(1);
  gateway.waiting = [];
  gateway.params.onHelloOk();
  await items(0);
});

it('leaves alone an approval that expired or that Fredo could not answer', async () => {
  gateway.waiting = [{ ...approval('old'), expiresAtMs: Date.now() - 1 }, approval('odd', { allowedDecisions: ['deny'] })];
  await service.start({ config: {} });
  await new Promise(r => setTimeout(r, 150));
  expect(await inbox()).toEqual([]);
});

it('leaves a card only for a long turn of the person', async () => {
  const end = (durationMs: number, ctx: object, success = true) => hooks.agent_end!({ success, durationMs, messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: [{ type: 'text', text: '## Listo\n- **todo** bien' }] }] }, ctx);
  end(1000, { sessionKey: 'agent:main:short' });
  end(60_000, { sessionKey: 'agent:main:subagent:1' });
  end(60_000, { sessionKey: 'agent:main:main', trigger: 'heartbeat' });
  end(60_000, { sessionKey: 'agent:main:failed' }, false);
  end(60_000, { sessionKey: 'agent:main:main', workspaceDir: '/x/web' });
  expect((await items(1))[0]).toMatchObject({ kind: 'show', source: 'openclaw:agent:main:main', label: 'OpenClaw', title: 'OpenClaw terminó', subtitle: 'web · Listo todo bien' });
});
