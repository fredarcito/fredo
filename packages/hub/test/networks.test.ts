import type { RobotCommand } from '@fredo/protocol';
import { expect, it } from 'vitest';
import { Networks } from '../src/networks.ts';
import type { Board } from '../src/updates.ts';

function setup(answers = true) {
  const networks = new Networks(30), sent: RobotCommand[] = [];
  const board: Board = {
    who: 'fredo-1', busy: () => false,
    send: cmd => { sent.push(cmd); if (answers) queueMicrotask(() => networks.told({ type: 'network', id: cmd.id })); },
  };
  const app = networks.routes('k'.repeat(32));
  const add = (body: unknown, key = 'k'.repeat(32)) =>
    app.request('/network/add', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { networks, board, sent, add };
}

it('tells the board and answers when it has it', async () => {
  const { networks, board, sent, add } = setup();
  networks.join(board);
  expect((await add({ name: 'iPhone de Ana', password: 'una clave' })).status).toBe(200);
  expect(sent).toMatchObject([{ type: 'network', name: 'iPhone de Ana', password: 'una clave' }]);
});

it("writes an iPhone's apostrophe as the phone does, and no other network's", async () => {
  const { networks, board, sent, add } = setup();
  networks.join(board);
  await add({ name: "Ana's iPhone", password: '12345678' });
  await add({ name: "Joe's Cafe", password: '' });
  expect(sent).toMatchObject([{ name: 'Ana’s iPhone' }, { name: "Joe's Cafe", password: '' }]);
});

it('says so if there is no board, or it does not answer', async () => {
  const { networks, board, add } = setup(false);
  expect((await add({ name: 'Casa', password: '12345678' })).status).toBe(409);
  networks.join(board);
  expect((await add({ name: 'Casa', password: '12345678' })).status).toBe(504);
  networks.leave(board);
  expect((await add({ name: 'Casa', password: '12345678' })).status).toBe(409);
});

it('only takes what Wi-Fi allows, and only from the person', async () => {
  const { networks, board, sent, add } = setup();
  networks.join(board);
  for (const bad of [{ name: '', password: '' }, { name: 'ñ'.repeat(17), password: '' }, { name: 'Casa', password: 'corta' }, { name: 'Casa', password: 'x'.repeat(64) }, null])
    expect((await add(bad)).status).toBe(400);
  expect((await add({ name: 'Casa', password: '12345678' }, 'x'.repeat(32))).status).toBe(403);
  expect(sent).toEqual([]);
});
