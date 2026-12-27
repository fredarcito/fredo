// Replay hook inputs locally. Never run the displayed commands or pass decisions to an agent.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const url = process.env.FREDO_URL ?? 'http://127.0.0.1:7777';
if (!(await (await fetch(url + '/health')).json()).robots) throw new Error('Abre Fredo primero.');

function emit(agent, event, fields = {}) {
  const file = event === 'PermissionRequest' ? 'permission-request' : 'notify';
  const script = fileURLToPath(new URL('../src/' + file + '.ts', import.meta.url));
  const args = agent === 'Codex' ? ['--codex'] : [];
  const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', script, ...args], {
    env: { ...process.env, FREDO_LANG: 'es', FREDO_NOTIFY_MIN_MS: '0', FREDO_ASK_TIMEOUT_MS: '60000' },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  child.stdin.end(JSON.stringify({ hook_event_name: event, session_id: 'fredo-demo', cwd: '/demo', ...fields }));
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) return reject(new Error(agent + ' ' + event));
      if (event === 'PermissionRequest') console.log(agent, output || 'sin decisión');
      resolve();
    });
  });
}

console.log('Demo local. Puedes aprobar o rechazar. No se ejecuta ningún comando.');
const agents = ['Claude Code', 'Codex'];
await Promise.all(agents.map(agent => emit(agent, 'UserPromptSubmit')));
await Promise.all(agents.map(agent => emit(agent, 'Stop', { last_assistant_message: 'Prueba de avisos de ' + agent })));
await Promise.all(agents.map(agent => emit(agent, 'PermissionRequest', {
  tool_name: 'Bash', tool_input: { command: 'echo "Demo de ' + agent + '"' },
})));
