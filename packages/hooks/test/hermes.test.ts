// The Hermes plugin against a real hub, with a stand-in for Hermes' queue
// (its `approval.gate`), whose real names and arguments it uses.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startHub, type Hub } from '@fredo/hub';
import { connectFakeRobot, type FakeRobot } from '@fredo/hub/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const PLUGIN = fileURLToPath(new URL('../hermes/__init__.py', import.meta.url));
const GATE = `
import threading
waiting, done, observers = {"r1": {"request_id": "r1", "command": "rm -rf build"}}, threading.Event(), []
def list_gateway_approvals(session_key): return list(waiting.values())
def observe_gateway_settle(session_key, request_id, observer): observers.append(observer); return request_id in waiting
def resolve_gateway_approval(session_key, choice, resolve_all=False, reason=None, request_id=None):
    waiting.pop(request_id); print("resolved", choice, reason, flush=True)
    for o in observers: o("resolved")
    done.set(); return 1
`;
const MAIN = `
import importlib.util, sys, time
from approval import gate
spec = importlib.util.spec_from_file_location("fredo_plugin", sys.argv[1]); plugin = importlib.util.module_from_spec(spec); spec.loader.exec_module(plugin)
class Ctx:
    hooks = {}
    def register_hook(self, name, fn): self.hooks[name] = fn
    def session_cwd(self): return "/x/web/"
    def in_delegated_child(self): return False
ctx = Ctx(); plugin.register(ctx); fire = lambda name, **k: ctx.hooks[name](**k)
def approval(): fire("pre_approval_request", command="rm -rf build", description="recursive delete", session_key="s1", surface="gateway")
`;

let hub: Hub;
let robot: FakeRobot | undefined;
let dir: string;
beforeEach(async () => {
  hub = await startHub({ port: 0 });
  dir = mkdtempSync(join(tmpdir(), 'fredo-hermes-'));
  mkdirSync(join(dir, 'approval'));
  writeFileSync(join(dir, 'approval/__init__.py'), '');
  writeFileSync(join(dir, 'approval/gate.py'), GATE);
});
afterEach(async () => {
  await robot?.close();
  robot = undefined;
  await hub.close();
  rmSync(dir, { recursive: true, force: true });
});

function hermes(script: string): Promise<string> {
  writeFileSync(join(dir, 'main.py'), MAIN + script);
  const child = spawn('python3', [join(dir, 'main.py'), PLUGIN], {
    env: { ...process.env, FREDO_URL: hub.url, FREDO_LANG: 'es', FREDO_NOTIFY_MIN_MS: '0', PYTHONDONTWRITEBYTECODE: '1' },
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  return new Promise(resolve => child.on('exit', () => resolve(out)));
}
const inbox = async () => ((await (await fetch(`${hub.url}/inbox`)).json()) as { items: Record<string, unknown>[] }).items;
const asked = async () => {
  for (let i = 0; i < 100; i++) {
    const [item] = await inbox();
    if (item) return item;
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('nothing on Fredo');
};

describe.skipIf(spawnSync('python3', ['--version']).status !== 0)('the Hermes plugin', () => {
  it.each([[true, 'resolved once None'], [false, 'resolved deny Denied on Fredo.']])('takes the answer from Fredo: %s', async (approved, out) => {
    robot = await connectFakeRobot(hub);
    const run = hermes('approval(); gate.done.wait(8)');
    const item = await asked();
    expect(item).toMatchObject({ kind: 'ask', source: 'hermes:s1', label: 'Hermes', title: '¿Ejecutar?', detail: 'rm -rf build\nrecursive delete' });
    robot.answer(item.id as string, approved);
    expect((await run).trim()).toBe(out);
  });

  it('withdraws the question when it is answered in Hermes, also right away', async () => {
    robot = await connectFakeRobot(hub);
    expect((await hermes('approval(); gate.resolve_gateway_approval("s1", "always", request_id="r1"); time.sleep(1.5)')).trim()).toBe('resolved always None');
    expect(await inbox()).toEqual([]);
  });

  it('decides nothing with no robot', async () => {
    expect(await hermes('approval(); time.sleep(1); print(list(gate.waiting))')).toBe("['r1']\n");
  });

  it('leaves a card when a turn ends, and stops thinking when it is interrupted', async () => {
    robot = await connectFakeRobot(hub);
    await hermes(`
fire("pre_llm_call", session_id="a"); fire("post_llm_call", session_id="a", assistant_response="## Listo\\n- **34** tests"); fire("on_session_end", session_id="a")
fire("pre_llm_call", session_id="b"); fire("on_session_end", session_id="b"); time.sleep(1)`);
    expect(await inbox()).toMatchObject([{ kind: 'show', title: 'Hermes terminó', subtitle: 'web · Listo 34 tests', source: 'hermes:a' }]);
    expect(((await (await fetch(`${hub.url}/status`)).json()) as { state: string }).state).toBe('idle');
  });
});
