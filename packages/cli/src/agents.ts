// `fredo agents`: what the desktop app's Agentes section shows and does.
// It answers in JSON.

import { homedir } from 'node:os';
import { join } from 'node:path';
import { detectAgent } from '@fredo/hub';
import { hasHooks, hookCommands, readSettings } from './claude.ts';
import { codexFile, configureCodex, setup, uninstall } from './commands.ts';
import { connectHermes, disconnectHermes, hermesState, repairHermes } from './hermes.ts';
import { connectOpenclaw, disconnectOpenclaw, openclawState, repairOpenclaw } from './openclaw.ts';
import { codexReady } from './onboard.ts';

const HOOKED = ['claude', 'codex'] as const;
const NAMES = [...HOOKED, 'hermes', 'openclaw'] as const;
export type AgentName = (typeof NAMES)[number];
export interface AgentState {
  installed: boolean;
  /** Fredo's hooks are in its settings. */
  connected: boolean;
  /** Something is left to the person: trust the hooks (Codex, in /hooks) or restart it (Hermes). */
  review: boolean;
}

const quiet = () => {};
const defaults = {
  files: { claude: join(homedir(), '.claude', 'settings.json'), codex: codexFile() },
  detect: detectAgent,
  codexReady,
  hermesState,
  repairHermes,
  openclawState,
  repairOpenclaw,
  connect: { claude: (root: string) => setup({ root, log: quiet }), codex: (root: string) => configureCodex(root, true, undefined, quiet), hermes: connectHermes, openclaw: connectOpenclaw },
  disconnect: { claude: (root: string) => uninstall({ root, log: quiet }), codex: (root: string) => configureCodex(root, false, undefined, quiet), hermes: disconnectHermes, openclaw: disconnectOpenclaw },
};

async function state(agent: AgentName, actions: typeof defaults): Promise<AgentState> {
  if (agent === 'hermes') return actions.hermesState();
  if (agent === 'openclaw') return actions.openclawState();
  const [found, settings] = await Promise.all([actions.detect(agent), readSettings(actions.files[agent])]);
  const installed = found !== 'missing';
  const connected = hasHooks(settings);
  return { installed, connected, review: agent === 'codex' && installed && connected && !(await actions.codexReady()) };
}

/**
 * No arguments: how each agent is. `connect` or `disconnect` and an agent:
 * changes it first. `repair`: the app moved, so its hooks point nowhere.
 */
export async function agents(root: string, args: string[], actions = defaults, node = process.execPath): Promise<Record<AgentName, AgentState>> {
  const [verb, name] = args;
  if (verb === 'connect' || verb === 'disconnect') {
    const agent = NAMES.find(a => a === name);
    if (!agent) throw new Error(`Agente desconocido: ${name}`);
    await actions[verb][agent](root);
  } else if (verb === 'repair') {
    for (const agent of HOOKED) {
      const ours = hookCommands(await readSettings(actions.files[agent])).filter(c => /[\\/]fredo-hub(\.exe)?" /.test(c));
      // Only what an app connected: hooks of a terminal's Fredo are not ours to move. One
      // from before a hook that this version adds gets it too.
      if (ours.length && !(ours.every(c => c.includes(`"${node}" `)) && ours.some(c => /[\\/]told\./.test(c)))) await actions.connect[agent](root);
    }
    // One that fails does not stop the other.
    const failed = (await Promise.allSettled([actions.repairHermes(root), actions.repairOpenclaw(root)])).find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
  } else if (verb) throw new Error(`Uso: fredo agents [connect|disconnect <agente>]`);
  const [claude, codex, hermes, openclaw] = await Promise.all(NAMES.map(a => state(a, actions)));
  return { claude: claude!, codex: codex!, hermes: hermes!, openclaw: openclaw! };
}
