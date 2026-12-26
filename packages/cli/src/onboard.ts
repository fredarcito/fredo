// The native pet calls this locally. No network message can request setup.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { detectAgent, where } from '@fredo/hub';
import { configureCodex, setup } from './commands.ts';

type Hook = { eventName: string; command?: string; enabled: boolean; trustStatus: string };

export function trusted(hooks: Hook[]): boolean {
  return ['permissionRequest', 'userPromptSubmit', 'stop'].every(event =>
    hooks.some(h => h.eventName === event && h.enabled && h.trustStatus === 'trusted' &&
      h.command?.endsWith(' --codex') && h.command.includes('packages/hooks/src/')));
}

// Only inspect trust. Codex requires the user to grant it in /hooks.
export function codexReady(): Promise<boolean> {
  return new Promise(resolve => {
    const child = spawn(where('codex'), ['app-server'], { cwd: homedir(), stdio: ['pipe', 'pipe', 'ignore'] });
    const finish = (ready = false) => {
      clearTimeout(timer);
      child.kill();
      resolve(ready);
    };
    const timer = setTimeout(finish, 6000);
    child.once('error', () => finish());
    child.once('exit', () => finish());
    child.stdin.on('error', () => finish());
    const send = (method: string, params: object, id?: number) =>
      child.stdin.write(JSON.stringify({ method, params, id }) + '\n');
    createInterface({ input: child.stdout }).on('line', line => {
      try {
        const msg = JSON.parse(line);
        if (msg.error) return finish();
        if (msg.id === 1) {
          send('initialized', {});
          send('hooks/list', { cwds: [homedir()] }, 2);
        } else if (msg.id === 2) finish(trusted(msg.result.data[0].hooks));
      } catch { finish(); }
    });
    send('initialize', { clientInfo: { name: 'fredo', version: '1' }, capabilities: { experimentalApi: true } }, 1);
  });
}

const quiet = () => {};
const defaults = {
  detect: detectAgent,
  claude: (root: string) => setup({ root, log: quiet }),
  codex: (root: string) => configureCodex(root, true, undefined, quiet),
  codexReady,
};

export async function onboard(root: string, args: string[], actions = defaults) {
  const agents = ['claude', 'codex'] as const;
  const entries = await Promise.all(agents.map(async agent => {
    if (!args.length) return [agent, await actions.detect(agent)] as const;
    if (!args.includes('--' + agent)) return [agent, 'skipped'] as const;
    try {
      if (args.includes('--check')) {
        if (agent !== 'codex') return [agent, 'skipped'] as const;
      } else await actions[agent](root);
      if (agent === 'codex' && !await actions.codexReady()) return [agent, 'review'] as const;
      return [agent, 'configured'] as const;
    } catch {
      return [agent, 'failed'] as const;
    }
  }));
  return Object.fromEntries(entries);
}
