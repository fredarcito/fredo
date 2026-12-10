import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startHub, type Hub } from '@fredo/hub';
import { connectFakeRobot, waitFor, type FakeRobot } from '@fredo/hub/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const HOOK = fileURLToPath(new URL('../src/permission-request.ts', import.meta.url));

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

beforeEach(async () => {
  hub = await startHub({ port: 0 });
});
afterEach(async () => {
  await robot?.close();
  robot = undefined;
  await hub.close();
});

function runHook(env: Record<string, string> = {}, input: unknown = INPUT) {
  const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', HOOK], {
    env: { ...process.env, FREDO_URL: hub.url, FREDO_LANG: 'es', ...env },
  });
  let stdout = '';
  child.stdout.on('data', d => (stdout += d));
  child.stdin.end(JSON.stringify(input));
  const done = new Promise<{ code: number | null; stdout: string }>(r => child.on('close', code => r({ code, stdout })));
  return { child, done };
}

describe('fredo-permission (process)', () => {
  it('asks on Fredo and prints allow when approved', async () => {
    robot = await connectFakeRobot(hub);
    const { done } = runHook();
    const cmd = await robot.next();
    expect(cmd).toMatchObject({ type: 'ask', label: 'CLAUDE CODE', title: '¿Ejecutar?', detail: 'rm -rf node_modules', source: 'claude-code:sess-1', timeoutMs: 120_000 });
    robot.answer(cmd.id, true);
    const { code, stdout } = await done;
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
  });

  it('prints deny with a message when denied', async () => {
    robot = await connectFakeRobot(hub);
    const { done } = runHook({ FREDO_LANG: 'en' });
    const cmd = await robot.next();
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
    const cmd = await robot.next();
    child.kill('SIGTERM');
    expect((await done).stdout).toBe('');
    expect(await robot.next()).toEqual({ type: 'cancel', id: cmd.id });
    await waitFor(() => hub.dispatcher.pendingAsk === null);
  });
});
