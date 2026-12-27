import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startHub, type Hub } from '@fredo/hub';
import { connectFakeRobot, type FakeRobot } from '@fredo/hub/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { describeNotification, describeStop, endsAsking, plainText, statusFor } from '../src/index.ts';

const NOTIFY = fileURLToPath(new URL('../src/notify.ts', import.meta.url));

const base = { session_id: 'sess-1', transcript_path: '/tmp/t.jsonl', cwd: '/Users/me/fredo' };
const prompt = { ...base, hook_event_name: 'UserPromptSubmit', prompt: 'refactor the hub' };
const stop = (over: Record<string, unknown> = {}) => ({
  ...base, hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: 'Listo.\n\n- Moví el **cliente** a `sdk`.', ...over,
});
const notification = (type: string) => ({ ...base, hook_event_name: 'Notification', notification_type: type, message: '¿Qué base de datos uso?' });

describe('notification texts', () => {
  it('turns markdown into one plain paragraph', () => {
    expect(plainText('# Done\n\n- Moved **x** to `y`\n1. Ran tests\n> ok')).toBe('Done Moved x to y Ran tests ok');
    expect(plainText('a'.repeat(5000))).toHaveLength(4000);
  });

  it('describes a finished turn with the project and Claude’s answer', () => {
    expect(describeStop(stop(), 'es')).toEqual({ title: 'Claude terminó', subtitle: 'fredo · Listo. Moví el cliente a sdk.' });
    expect(describeStop({ cwd: '/x/app/', last_assistant_message: '' }, 'en')).toEqual({ title: 'Claude is done', subtitle: 'app' });
    expect(describeStop({}, 'en')).toEqual({ title: 'Claude is done' });
  });

  it('describes questions and ignores other notification types', () => {
    expect(describeNotification(notification('elicitation_dialog'), 'es')).toEqual({ title: 'Claude te pregunta algo', subtitle: 'fredo · ¿Qué base de datos uso?' });
    expect(describeNotification(notification('agent_needs_input'), 'en')?.title).toBe('Claude has a question');
    for (const type of ['permission_prompt', 'idle_prompt', 'auth_success', 'agent_completed']) {
      expect(describeNotification(notification(type), 'es')).toBeNull();
    }
  });
});

let hub: Hub;
let robot: FakeRobot | undefined;
let stateDir: string;

beforeEach(async () => {
  hub = await startHub({ port: 0 });
  stateDir = mkdtempSync(join(tmpdir(), 'fredo-notify-test-'));
});
afterEach(async () => {
  await robot?.close();
  robot = undefined;
  await hub.close();
  rmSync(stateDir, { recursive: true, force: true });
});

function notify(input: unknown, env: Record<string, string> = {}, raw = false, ...args: string[]) {
  const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', NOTIFY, ...args], {
    env: { ...process.env, FREDO_URL: hub.url, FREDO_LANG: 'es', FREDO_STATE_DIR: stateDir, FREDO_NOTIFY_MIN_MS: '0', ...env },
  });
  let stdout = '';
  child.stdout.on('data', d => (stdout += d));
  child.stdin.end(raw ? String(input) : JSON.stringify(input));
  return new Promise<{ code: number | null; stdout: string }>(r => child.on('close', code => r({ code, stdout })));
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

describe('status on the head (experimental)', () => {
  it('thinks from the prompt, answers at the end of the turn and alerts on a question', () => {
    expect(statusFor(prompt)).toBe('thinking');
    expect(statusFor(stop())).toBe('answering');
    expect(statusFor(stop({ stop_hook_active: true }))).toBe('answering');
    expect(statusFor(notification('elicitation_dialog'))).toBe('alert');
    expect(statusFor(notification('permission_prompt'))).toBeNull();
    expect(statusFor({ hook_event_name: 'PreToolUse' })).toBeNull();
  });
});

describe('fredo-notify (process)', () => {
  it('sends the status: thinking on the prompt, answering when the turn ends', async () => {
    robot = await connectFakeRobot(hub);
    await notify(prompt);
    await sleep(50);
    expect(robot.statuses.at(-1)).toBe('thinking');
    await notify(stop(), { FREDO_NOTIFY_MIN_MS: '30000' }); // a short turn: no card, but the status ends
    await sleep(50);
    expect(robot.statuses.slice(-2)).toEqual(['thinking', 'answering']);
    expect(robot.received).toEqual([]);
    expect(robot.inbox).toEqual([]);
  });

  it('shows "Claude terminó" when a turn ends', async () => {
    robot = await connectFakeRobot(hub);
    await notify(prompt);
    expect(await notify(stop())).toEqual({ code: 0, stdout: '' });
    expect((await robot.waitInbox(items => items.length > 0))[0]).toMatchObject({
      kind: 'show', title: 'Claude terminó', subtitle: 'fredo · Listo. Moví el cliente a sdk.', source: 'claude-code:sess-1',
    });
  });

  it('skips short turns, unknown starts and stop-hook continuations', async () => {
    robot = await connectFakeRobot(hub);
    await notify(prompt);
    await notify(stop(), { FREDO_NOTIFY_MIN_MS: '30000' }); // the turn took ms, not 30 s
    await notify(stop()); // the start was used by the previous Stop
    await sleep(100);
    expect(robot.received).toEqual([]);
    expect(robot.inbox).toEqual([]);
  });

  it('shows "Claude te pregunta algo" when Claude asks you something', async () => {
    robot = await connectFakeRobot(hub);
    await notify(notification('elicitation_dialog'));
    expect((await robot.waitInbox(items => items.length > 0))[0]).toMatchObject({ kind: 'show', title: 'Claude te pregunta algo', subtitle: 'fredo · ¿Qué base de datos uso?' });
  });

  it('ignores permission prompts and the idle reminder', async () => {
    robot = await connectFakeRobot(hub);
    await notify(notification('permission_prompt'));
    await notify(notification('idle_prompt'));
    await sleep(100);
    expect(robot.received).toEqual([]);
    expect(robot.inbox).toEqual([]);
  });

  it('is silent and exits 0 without a robot, with the hub down or with bad input', async () => {
    await notify(prompt);
    expect(await notify(stop())).toEqual({ code: 0, stdout: '' }); // no robot
    expect(await notify('not json', {}, true)).toEqual({ code: 0, stdout: '' });
    const url = hub.url;
    await hub.close();
    expect(await notify(notification('elicitation_dialog'), { FREDO_URL: url })).toEqual({ code: 0, stdout: '' });
    hub = await startHub({ port: 0 }); // for afterEach
  });
});

it('keeps concurrent completion cards separate by agent', async () => {
  robot = await connectFakeRobot(hub);
  const both = (input: unknown) => Promise.all([notify(input), notify(input, {}, false, '--codex')]);
  await both(prompt);
  await both(stop());
  const cards = await robot.waitInbox(items => items.length === 2);
  expect(cards).toEqual(expect.arrayContaining([
    expect.objectContaining({ title: 'Claude terminó', source: 'claude-code:sess-1' }),
    expect.objectContaining({ title: 'Codex terminó', source: 'codex:sess-1' }),
  ]));
});

describe('a reply that ends with a question', () => {
  const asking = stop({ last_assistant_message: 'Quedó listo.\n\n**¿Lo instalo ahora?**' });
  const askBack = (input: unknown, env: Record<string, string> = {}) => new Promise<string>(resolve => {
    const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', fileURLToPath(new URL('../src/ask-back.ts', import.meta.url))],
      { env: { ...process.env, FREDO_URL: hub.url, CLAUDE_CODE_ENTRYPOINT: 'cli', ...env } });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.on('close', () => resolve(out));
    child.stdin.end(JSON.stringify(input));
  });

  it('is found in the last line only', () => {
    for (const text of ['¿Sigo?', 'Listo. ¿Sigo?\n', '**¿Sigo?**', '(¿Sigo?)']) expect(endsAsking(text)).toBe(true);
    for (const text of ['', '¿Por qué? Porque sí.', 'Listo.']) expect(endsAsking(text)).toBe(false);
  });

  it('goes back to Claude once, to ask it with buttons, and leaves no card', async () => {
    expect(await askBack(asking)).toBe(''); // no robot to answer on
    robot = await connectFakeRobot(hub);
    expect(JSON.parse(await askBack(asking))).toMatchObject({ decision: 'block', reason: expect.stringContaining('AskUserQuestion') });
    await notify(prompt);
    await notify(asking, { CLAUDE_CODE_ENTRYPOINT: 'cli' });
    await sleep(100);
    expect(robot.inbox).toEqual([]);
    // The second time it ends, and the card says so.
    expect(await askBack({ ...asking, stop_hook_active: true })).toBe('');
    await notify({ ...asking, stop_hook_active: true }, { CLAUDE_CODE_ENTRYPOINT: 'cli' });
    await robot.waitInbox(items => items.length === 1);
  });

  it('leaves alone other replies, and those of Fredo\u2019s own voice', async () => {
    robot = await connectFakeRobot(hub);
    expect(await askBack(stop())).toBe('');
    expect(await askBack(asking, { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' })).toBe('');
    expect(await askBack(asking, { FREDO_URL: 'http://127.0.0.1:1' })).toBe('');
  });
});
