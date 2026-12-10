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
  it('lists one tool per contract message', async () => {
    const { tools } = await client.listTools();
    expect(tools.map(t => t.name).sort()).toEqual(
      ['fredo_ask', 'fredo_clear', 'fredo_face', 'fredo_focus', 'fredo_list', 'fredo_record', 'fredo_ring', 'fredo_show'].sort(),
    );
    const ask = tools.find(t => t.name === 'fredo_ask')!;
    expect(ask.inputSchema.properties).not.toHaveProperty('source');
    expect(ask.inputSchema.properties).not.toHaveProperty('id');
  });

  it('shows a card with the MCP client as source', async () => {
    const r = await connect();
    const res = await client.callTool({ name: 'fredo_show', arguments: { title: 'Build listo' } });
    expect(textOf(res)).toMatch(/^Shown on Fredo/);
    expect(await r.next()).toMatchObject({ type: 'show', title: 'Build listo', source: 'claude-code', duration: 8000 });
  });

  it('fredo_ask blocks until the answer and returns it structured, waiting 110 s by default', async () => {
    const r = await connect();
    const pending = client.callTool({ name: 'fredo_ask', arguments: { title: '¿Aprobar?', detail: 'npm run deploy' } });
    const cmd = await r.next();
    expect(cmd).toMatchObject({ type: 'ask', timeoutMs: MCP_ASK_TIMEOUT_MS });
    expect(MCP_ASK_TIMEOUT_MS).toBe(110_000);
    r.answer(cmd.id, true);
    const res = await pending;
    expect(res.structuredContent).toEqual({ id: cmd.id, approved: true });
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
    await r.next();
    controller.abort();
    await expect(pending).rejects.toThrow();
    await waitFor(() => hub.dispatcher.pendingAsk === null);
    expect(await r.next()).toMatchObject({ type: 'cancel' });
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
