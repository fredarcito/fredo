import { readdir, readFile } from 'node:fs/promises';
import { startHub, type Hub } from '@fredo/hub';
import { connectFakeRobot, waitFor, type FakeRobot } from '@fredo/hub/testing';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MCP_ASK_TIMEOUT_MS, createFredoMcpServer } from '../src/index.ts';

let hub: Hub;
let client: Client;
let robot: FakeRobot | undefined;

beforeEach(async () => {
  hub = await startHub({ port: 0 });
  const server = createFredoMcpServer({ url: hub.url });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: 'claude-code', version: 'test' });
  await client.connect(clientSide);
});
afterEach(async () => {
  await client.close();
  await robot?.close();
  robot = undefined;
  await hub.close();
});

const connect = async () => (robot = await connectFakeRobot(hub));
const textOf = (r: Awaited<ReturnType<Client['callTool']>>) => (r.content as { text: string }[])[0]!.text;

describe('@fredo/mcp', () => {
  it('lists one tool per contract message, plus the experimental view and module tools', async () => {
    const { tools } = await client.listTools();
    expect(tools.map(t => t.name).sort()).toEqual(
      [
        'fredo_ask', 'fredo_clear', 'fredo_face', 'fredo_focus', 'fredo_list', 'fredo_record', 'fredo_ring', 'fredo_show',
        'fredo_view', 'fredo_save_module', 'fredo_status',
      ].sort(),
    );
    const ask = tools.find(t => t.name === 'fredo_ask')!;
    expect(ask.inputSchema.properties).not.toHaveProperty('source');
    expect(ask.inputSchema.properties).not.toHaveProperty('id');
  });

  it('shows a card with the MCP client as source', async () => {
    const r = await connect();
    const res = await client.callTool({ name: 'fredo_show', arguments: { title: 'Build listo' } });
    expect(textOf(res)).toMatch(/^In Fredo's mailbox/);
    expect((await r.waitInbox(items => items.length === 1))[0]).toMatchObject({ kind: 'show', title: 'Build listo', source: 'claude-code' });
  });

  it('fredo_ask blocks until the answer and returns it structured, waiting 110 s by default', async () => {
    const r = await connect();
    const pending = client.callTool({ name: 'fredo_ask', arguments: { title: '¿Aprobar?', detail: 'npm run deploy' } });
    const [item] = await r.waitInbox(items => items.length === 1);
    expect(item).toMatchObject({ kind: 'ask', title: '¿Aprobar?' });
    expect(MCP_ASK_TIMEOUT_MS).toBe(110_000);
    r.answer(item!.id, true);
    const res = await pending;
    expect(res.structuredContent).toEqual({ id: item!.id, approved: true });
    expect(textOf(res)).toBe('The user approved on Fredo.');
  });

  it('reports no decision on timeout', async () => {
    await connect();
    const res = await client.callTool({ name: 'fredo_ask', arguments: { title: 'x', timeoutMs: 30 } });
    expect(res.structuredContent).toMatchObject({ approved: null, reason: 'timeout' });
    expect(textOf(res)).toBe('The user gave no decision (timeout) on Fredo.');
  });

  it('withdraws the question when the client cancels the call', async () => {
    const r = await connect();
    const controller = new AbortController();
    const pending = client.callTool({ name: 'fredo_ask', arguments: { title: 'x' } }, undefined, { signal: controller.signal });
    await r.waitInbox(items => items.length === 1);
    controller.abort();
    await expect(pending).rejects.toThrow();
    await r.waitInbox(items => items.length === 0);
  });

  it('returns a tool error when no robot is connected or the hub is down', async () => {
    const res = await client.callTool({ name: 'fredo_ring', arguments: { value: 0.5 } });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toBe('No robot is connected to the Fredo hub.');
    await hub.close();
    const down = await client.callTool({ name: 'fredo_clear', arguments: {} });
    expect(textOf(down)).toBe('The Fredo hub is not running or not reachable.');
    hub = await startHub({ port: 0 });
  });
});

describe('@fredo/mcp views and modules (experimental)', () => {
  const view = { root: 'm', elements: { m: { type: 'center', children: ['t'] }, t: { type: 'title', props: { text: 'Bitcoin' } } } };

  it('publishes the catalog as resources and in fredo_view', async () => {
    const { resources } = await client.listResources();
    expect(resources.map(r => r.uri).sort()).toEqual(['fredo://catalog', 'fredo://catalog/schema.json']);
    const catalog = await client.readResource({ uri: 'fredo://catalog' });
    expect((catalog.contents[0] as { text: string }).text).toContain('- sparkline {');
    const schema = await client.readResource({ uri: 'fredo://catalog/schema.json' });
    expect(JSON.parse((schema.contents[0] as { text: string }).text)).toHaveProperty('properties.elements');
    const tool = (await client.listTools()).tools.find(t => t.name === 'fredo_view')!;
    expect(tool.description).toContain('EXAMPLE');
  });

  it('delivers the native gallery through the published catalog without dropping props', async () => {
    const r = await connect();
    const gallery = new URL('../../../firmware/native/gallery/', import.meta.url);
    const tool = (await client.listTools()).tools.find(t => t.name === 'fredo_view')!;
    for (const file of await readdir(gallery)) {
      if (!file.endsWith('.json')) continue;
      const example = JSON.parse(await readFile(new URL(file, gallery), 'utf8'));
      for (const el of Object.values(example.elements as Record<string, {type: string}>))
        expect(tool.description).toContain('- ' + el.type + ' {');
      const result = await client.callTool({name: 'fredo_view', arguments: {view: example}});
      expect(textOf(result), file).toMatch(/^Shown on Fredo/);
      expect(await r.next(), file).toMatchObject({type: 'view', view: example});
    }
  });

  it('shows a valid view', async () => {
    const r = await connect();
    const res = await client.callTool({ name: 'fredo_view', arguments: { view, mood: 'playful' } });
    expect(textOf(res)).toMatch(/^Shown on Fredo/);
    expect(await r.next()).toMatchObject({ type: 'view', source: 'claude-code', view, mood: 'playful' });
  });

  it('returns what to fix when the view is invalid', async () => {
    await connect();
    const res = await client.callTool({
      name: 'fredo_view',
      arguments: { view: { root: 'm', elements: { m: { type: 'stack', children: ['i'] }, i: { type: 'icon', props: { name: 'rain' } } } } },
    });
    expect(res.isError).toBe(true);
    expect(textOf(res)).toContain('The view is invalid. Fix these and call again');
    expect(textOf(res)).toContain('- view.elements.i.props.name: Unknown icon "rain"');
    expect(textOf(res)).toContain('"cloud-rain"');
  });

  it('saves a module and reports invalid ones', async () => {
    const r = await connect();
    const res = await client.callTool({ name: 'fredo_save_module', arguments: { name: 'Precio BTC', icon: 'bitcoin', view } });
    expect(res.structuredContent).toEqual({ id: 'precio-btc', name: 'Precio BTC' });
    expect(textOf(res)).toContain('Saved "Precio BTC"');
    await waitFor(() => r.modules.length === 2);
    expect(r.modules[1]!.map(m => m.id)).toEqual(['precio-btc']);
    const bad = await client.callTool({ name: 'fredo_save_module', arguments: { name: 'X', icon: 'nope', view } });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain('The module is invalid');
    expect(textOf(bad)).toContain('- icon: Unknown icon');
  });

  it('sets the status with the client as source, even with no robot (experimental)', async () => {
    const r = await client.callTool({ name: 'fredo_status', arguments: { state: 'thinking' } });
    expect(r.isError).toBeFalsy();
    expect(textOf(r)).toBe("Fredo's status is now thinking.");
    const bot = await connect();
    await waitFor(() => bot.statuses.length > 0);
    expect(bot.statuses).toEqual(['thinking']);
    await client.callTool({ name: 'fredo_status', arguments: { state: 'answering' } });
    await waitFor(() => bot.statuses.length > 1);
    expect(bot.statuses.at(-1)).toBe('answering');
  });
});
