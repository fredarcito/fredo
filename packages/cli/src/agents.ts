// `fredo agents`: what the desktop app's Agentes section shows and does.
// It answers in JSON.

import { homedir } from 'node:os';
import { join } from 'node:path';
import { detectAgent } from '@fredo/hub';
import { hasHooks, hookCommands, readSettings } from './claude.ts';
import { codexFile, configureCodex, setup, uninstall } from './commands.ts';
import { codexReady } from './onboard.ts';

const NAMES = ['claude', 'codex'] as const;
export type AgentName = (typeof NAMES)[number];
export interface AgentState {
  installed: boolean;
  /** Fredo's hooks are in its settings. */
  connected: boolean;
  /** Codex runs a hook only after the person trusts it, in /hooks. */
  review: boolean;
}

const quiet = () => {};
const defaults = {
  files: { claude: join(homedir(), '.claude', 'settings.json'), codex: codexFile() },
  detect: detectAgent,
  codexReady,
  connect: { claude: (root: string) => setup({ root, log: quiet }), codex: (root: string) => configureCodex(root, true, undefined, quiet) },
  disconnect: { claude: (root: string) => uninstall({ root, log: quiet }), codex: (root: string) => configureCodex(root, false, undefined, quiet) },
};

async function state(agent: AgentName, actions: typeof defaults): Promise<AgentState> {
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
    for (const agent of NAMES) {
      const ours = hookCommands(await readSettings(actions.files[agent])).filter(c => /[\\/]fredo-hub(\.exe)?" /.test(c));
      // Only what an app connected: hooks of a terminal's Fredo are not ours to move.
      if (ours.length && !ours.every(c => c.startsWith(`"${node}" `))) await actions.connect[agent](root);
    }
  } else if (verb) throw new Error(`Uso: fredo agents [connect|disconnect <agente>]`);
  const [claude, codex] = await Promise.all(NAMES.map(a => state(a, actions)));
  return { claude: claude!, codex: codex! };
}
