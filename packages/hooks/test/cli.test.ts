import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startHub, type Hub } from '@fredo/hub';
import { connectFakeRobot, waitFor, type FakeRobot } from '@fredo/hub/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { askIdFor } from '../src/index.ts';

const HOOK = fileURLToPath(new URL('../src/permission-request.ts', import.meta.url));
const WITHDRAW = fileURLToPath(new URL('../src/withdraw.ts', import.meta.url));

// The example input from the Claude Code hooks reference.
const INPUT = {
  session_id: 'sess-1',
  transcript_path: '/tmp/t.jsonl',
  cwd: '/repo',
  permission_mode: 'default',
  hook_event_name: 'PermissionRequest',
  tool_name: 'Bash',
  tool_input: { command: 'rm -rf node_modules', description: 'Remove deps' },
  permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'rm -rf node_modules' }], behavior: 'allow', destination: 'localSettings' }],
};

let hub: Hub;
let robot: FakeRobot | undefined;
let stateDir: string;

beforeEach(async () => {
  hub = await startHub({ port: 0 });
  stateDir = mkdtempSync(join(tmpdir(), 'fredo-hooks-test-'));
});
afterEach(async () => {
  await robot?.close();
  robot = undefined;
  await hub.close();
  rmSync(stateDir, { recursive: true, force: true });
});

function run(script: string, env: Record<string, string>, input: unknown, ...args: string[]) {
  const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', script, ...args], {
    env: { ...process.env, FREDO_URL: hub.url, FREDO_LANG: 'es', FREDO_STATE_DIR: stateDir, ...env },
  });
  let stdout = '';
  child.stdout.on('data', d => (stdout += d));
  child.stdin.end(JSON.stringify(input));
  const done = new Promise<{ code: number | null; stdout: string }>(r => child.on('close', code => r({ code, stdout })));
  return { child, done };
}

const runHook = (env: Record<string, string> = {}, input: unknown = INPUT) => run(HOOK, env, input);
const runWithdraw = (input: unknown) => run(WITHDRAW, {}, input).done;

/** What Claude Code sends after running a tool the user approved in the terminal. */
const postToolUse = (over: Record<string, unknown> = {}) => ({
  session_id: INPUT.session_id, cwd: INPUT.cwd, hook_event_name: 'PostToolUse',
  tool_name: INPUT.tool_name, tool_input: INPUT.tool_input, tool_response: { stdout: '' }, tool_use_id: 'toolu_1', ...over,
});

/** The question at the top of the mailbox (waits for one). */
const nextAsk = async () => (await robot!.waitInbox(items => items.some(i => i.kind === 'ask'))).find(i => i.kind === 'ask')!;

/** Wait until the question left the mailbox (after having been there). */
const gone = (id: string) =>
  waitFor(() => {
    const from = robot!.inboxes.findIndex(list => list.some(i => i.id === id));
    return from >= 0 && robot!.inboxes.slice(from).some(list => !list.some(i => i.id === id));
  });

describe('fredo-permission (process)', () => {
  it('asks on Fredo and prints allow when approved', async () => {
    robot = await connectFakeRobot(hub);
    const { done } = runHook();
    const cmd = await nextAsk();
    expect(cmd).toMatchObject({ kind: 'ask', label: 'CLAUDE CODE', title: '¿Ejecutar?', detail: 'rm -rf node_modules', source: 'claude-code:sess-1' });
    robot.answer(cmd.id, true);
    const { code, stdout } = await done;
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  });

  it('prints deny with a message when denied', async () => {
    robot = await connectFakeRobot(hub);
    const { done } = runHook({ FREDO_LANG: 'en' });
    const cmd = await nextAsk();
    expect(cmd).toMatchObject({ title: 'Run?' });
    robot.answer(cmd.id, false);
    expect(JSON.parse((await done).stdout).hookSpecificOutput.decision).toEqual({ behavior: 'deny', message: 'Denied on Fredo.' });
  });

  it('prints nothing on timeout, without a robot, or with the hub down', async () => {
    robot = await connectFakeRobot(hub);
    expect(await runHook({ FREDO_ASK_TIMEOUT_MS: '50' }).done).toEqual({ code: 0, stdout: '' });
    await robot.close();
    robot = undefined;
    await waitFor(() => hub.dispatcher.robotCount === 0);
    expect(await runHook().done).toEqual({ code: 0, stdout: '' });
    expect(await runHook({ FREDO_URL: 'http://127.0.0.1:1' }).done).toEqual({ code: 0, stdout: '' });
  });

  it('ignores other events and bad input', async () => {
    expect(await runHook({}, { ...INPUT, hook_event_name: 'PreToolUse' }).done).toEqual({ code: 0, stdout: '' });
    expect(await runHook({}, 'not json').done).toEqual({ code: 0, stdout: '' });
  });

  it('withdraws the question when Claude Code kills the hook', async () => {
    robot = await connectFakeRobot(hub);
    const { child, done }: { child: ChildProcess; done: Promise<{ code: number | null; stdout: string }> } = runHook();
    const cmd = await nextAsk();
    child.kill('SIGTERM');
    expect((await done).stdout).toBe('');
    await gone(cmd.id);
  });

  it('uses an id derived from the session, tool and input', async () => {
    robot = await connectFakeRobot(hub);
    const { done } = runHook();
    const cmd = await nextAsk();
    expect(cmd.id).toBe(askIdFor(INPUT));
    robot.answer(cmd.id, true);
    await done;
  });
});

describe('fredo-withdraw (answered in the terminal)', () => {
  it('withdraws the question once the approved tool ran, and the hook exits with no decision', async () => {
    robot = await connectFakeRobot(hub);
    const { done } = runHook();
    const cmd = await nextAsk();
    expect(await runWithdraw(postToolUse())).toEqual({ code: 0, stdout: '' });
    await gone(cmd.id);
    expect(await done).toEqual({ code: 0, stdout: '' });
    expect(readdirSync(join(stateDir, 'fredo-claude-code', 'sess-1'))).toEqual([]);
  });

  it('also on PostToolUseFailure', async () => {
    robot = await connectFakeRobot(hub);
    const { done } = runHook();
    const cmd = await nextAsk();
    await runWithdraw(postToolUse({ hook_event_name: 'PostToolUseFailure', error: 'exit 1' }));
    await gone(cmd.id);
    expect((await done).stdout).toBe('');
  });

  it('asks a question with options on Fredo while the terminal does too: the first answer counts', async () => {
    robot = await connectFakeRobot(hub);
    const questions = [{ question: '¿Cuál?', header: 'Color', options: [{ label: 'Rojo' }, { label: 'Azul' }], multiSelect: false }];
    const input = { ...INPUT, tool_name: 'AskUserQuestion', tool_input: { questions } };
    const onFredo = runHook({}, input);
    const first = await nextAsk();
    robot.answer(first.id, true, 1);
    expect(JSON.parse((await onFredo.done).stdout).hookSpecificOutput).toEqual({
      hookEventName: 'PermissionRequest',
      decision: { behavior: 'allow', updatedInput: { questions, answers: { '¿Cuál?': 'Azul' } } },
    });
    // In the terminal: the tool's input comes back with the answers.
    const seen = robot.inboxes.length;
    const inTerminal = runHook({}, input);
    await waitFor(() => robot!.inboxes.slice(seen).some(list => list.some(i => i.id === first.id)));
    await runWithdraw(postToolUse({ tool_name: 'AskUserQuestion', tool_input: { questions, answers: { '¿Cuál?': 'Rojo' } } }));
    expect(await inTerminal.done).toEqual({ code: 0, stdout: '' });
  });

  it('leaves the question if another tool ran (parallel calls)', async () => {
    robot = await connectFakeRobot(hub);
    const { done } = runHook();
    const cmd = await nextAsk();
    await runWithdraw(postToolUse({ tool_name: 'Read', tool_input: { file_path: '/repo/a.ts' } }));
    await runWithdraw(postToolUse({ session_id: 'other-session' }));
    expect(hub.inbox.list().map(i => i.id)).toEqual([cmd.id]);
    robot.answer(cmd.id, true);
    expect(JSON.parse((await done).stdout).hookSpecificOutput.decision).toEqual({ behavior: 'allow' });
  });

  it('withdraws everything open in the session when the turn ends (denied in the terminal)', async () => {
    robot = await connectFakeRobot(hub);
    const { done } = runHook();
    const cmd = await nextAsk();
    await runWithdraw({ session_id: 'sess-1', hook_event_name: 'Stop', stop_hook_active: false });
    await gone(cmd.id);
    expect((await done).stdout).toBe('');
  });

  it('is silent with nothing open, other events, the hub down or bad input', async () => {
    expect(await runWithdraw(postToolUse())).toEqual({ code: 0, stdout: '' });
    expect(await runWithdraw({ session_id: 'sess-1', hook_event_name: 'Notification' })).toEqual({ code: 0, stdout: '' });
    expect(await run(WITHDRAW, { FREDO_URL: 'http://127.0.0.1:1' }, { session_id: 'sess-1', hook_event_name: 'Stop' }).done).toEqual({ code: 0, stdout: '' });
    expect(await runWithdraw('not json')).toEqual({ code: 0, stdout: '' });
  });

  it('replaces a stale question for the same request', async () => {
    robot = await connectFakeRobot(hub);
    const first = runHook();
    const cmd = await nextAsk();
    const second = runHook();
    await gone(cmd.id);
    expect((await first.done).stdout).toBe('');
    await waitFor(() => robot!.inbox.some(i => i.id === cmd.id));
    const again = await nextAsk();
    expect(again).toMatchObject({ kind: 'ask', id: cmd.id });
    robot.answer(again.id, false);
    expect(JSON.parse((await second.done).stdout).hookSpecificOutput.decision.behavior).toBe('deny');
  });
});

it('routes simultaneous Claude and Codex decisions independently, even for identical input', async () => {
  robot = await connectFakeRobot(hub);
  const claude = runHook();
  const codex = run(HOOK, {}, INPUT, '--codex');
  const items = await robot.waitInbox(list => list.length === 2);
  const first = items.find(i => i.source === 'claude-code:sess-1')!;
  const second = items.find(i => i.source === 'codex:sess-1')!;
  expect(second).toMatchObject({ kind: 'ask', label: 'CODEX', detail: 'rm -rf node_modules\n/repo' });
  expect(first.id).not.toBe(second.id);
  robot.answer(second.id, false);
  robot.answer(first.id, true);
  expect(JSON.parse((await codex.done).stdout).hookSpecificOutput.decision.behavior).toBe('deny');
  expect(JSON.parse((await claude.done).stdout).hookSpecificOutput.decision.behavior).toBe('allow');
});

it('leaves to Fredo what his own Codex asks', async () => {
  robot = await connectFakeRobot(hub);
  let asked = false;
  void robot.waitInbox(list => list.length > 0).then(() => { asked = true; }, () => {});
  expect(await run(HOOK, { FREDO_OWN: '1' }, INPUT, '--codex').done).toEqual({ code: 0, stdout: '' });
  expect(asked).toBe(false);
});

it('returns no Codex decision on timeout or when offline', async () => {
  const request = () => run(HOOK, { FREDO_ASK_TIMEOUT_MS: '60' }, INPUT, '--codex').done;
  expect(await request()).toEqual({ code: 0, stdout: '' });
  robot = await connectFakeRobot(hub);
  expect(await request()).toEqual({ code: 0, stdout: '' });
});
