import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { hearsNow, toldOutput } from '../src/told-text.ts';

let server: Server, url: string, waiting: string[], asked: object[];
beforeEach(async () => {
  waiting = ['usa azul'];
  asked = [];
  server = createServer(async (req, res) => {
    let body = '';
    for await (const piece of req) body += piece;
    asked.push({ path: req.url, ...JSON.parse(body) });
    const { peek } = JSON.parse(body);
    res.end(JSON.stringify({ goesOn: waiting.length > 0, texts: peek ? [] : waiting.splice(0) }));
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterEach(() => { server.close(); });

const run = (script: string, input: object, ...args: string[]) => new Promise<string>(resolve => {
  const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', fileURLToPath(new URL(`../src/${script}.ts`, import.meta.url)), ...args], { env: { ...process.env, FREDO_URL: url, CLAUDE_CODE_ENTRYPOINT: 'cli' } });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.on('close', () => resolve(out));
  child.stdin.end(JSON.stringify(input));
});

it('hands the agent what the person said after a step, once', async () => {
  const input = { session_id: 's', hook_event_name: 'PostToolUse', tool_name: 'Bash' };
  const out = JSON.parse(await run('told', input));
  expect(out.hookSpecificOutput).toMatchObject({ hookEventName: 'PostToolUse', additionalContext: expect.stringContaining('"usa azul"') });
  expect(out.systemMessage).toBe('Desde Fredo: usa azul');
  expect(asked[0]).toEqual({ path: '/told', source: 'claude-code:s' });
  expect(await run('told', input)).toBe('');
});

it('makes it go on at the end of its turn, which is not told as the end', async () => {
  const input = { session_id: 's', hook_event_name: 'Stop', last_assistant_message: 'Listo.' };
  await run('notify', input, '--codex');
  expect(asked).toEqual([{ path: '/told', source: 'codex:s', peek: true }]);
  expect(JSON.parse(await run('told', input, '--codex'))).toMatchObject({ decision: 'block', reason: expect.stringContaining('usa azul') });
});

it('leaves its helpers and the answers of `claude -p` alone', () => {
  expect(hearsNow({ hook_event_name: 'PostToolUse', agent_id: 'x' }, false, 'cli')).toBe(false);
  expect(hearsNow({ hook_event_name: 'Stop' }, false, 'sdk-cli')).toBe(false);
  expect(hearsNow({ hook_event_name: 'PostToolUse' }, false, 'sdk-cli')).toBe(true);
  expect(toldOutput('Stop', ['a'])).toHaveProperty('decision');
});
