// Connects Claude Code to Fredo: the MCP server (through Claude's own CLI)
// and the hooks (merged into a settings.json, leaving everything else alone).

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

type Json = Record<string, unknown>;
interface Hook { type: 'command'; command: string; timeout?: number; async?: boolean }
interface Group { matcher?: string; hooks: Hook[] }
type Hooks = Record<string, Group[]>;

/** A hook command is Fredo's when it runs one of these files. */
const OURS = /packages[\\/]hooks[\\/]src[\\/](permission-request|ask-user-question|ask-back|told|busy|withdraw|notify)\.(?:ts|js)"?(?: --codex)?\s*$/;

// Installed builds mirror the checkout layout. Keep the TypeScript flags
// exclusively for development via npm link.
function entry(root: string, pkg: 'hooks' | 'mcp', file: string): string[] {
  const base = join(root, 'packages', pkg, 'src', file);
  return existsSync(base + '.js')
    ? [base + '.js']
    : ['--experimental-strip-types', '--no-warnings', base + '.ts'];
}

/** What runs our files: in the desktop app, its own Node, since there may be no other. */
const node = () => (process.env.FREDO_APP ? process.execPath : 'node');

function command(root: string, file: string): string {
  const args = entry(root, 'hooks', file);
  const path = args.pop()!;
  const quote = (p: string) => '"' + (process.platform === 'win32' ? p : p.replace(/["$`\\]/g, '\\$&')) + '"';
  return [process.env.FREDO_APP ? quote(node()) : node(), ...args, quote(path)].join(' ');
}

/** What the person says to an agent while it works (told.ts). Asked after every step, so without anything waiting it does not even start Node. */
function told(root: string): string {
  const run = command(root, 'told');
  return process.platform === 'win32' ? run : `[ ! -e "$HOME/.fredo/told" ] || ${run}`;
}

/** The tools worth telling on the screen while it works. Never every tool: a hook on AskUserQuestion can keep its dialog from showing. */
const STEP_TOOLS = 'Bash|Read|Edit|MultiEdit|Write|NotebookEdit|Grep|Glob|WebFetch|WebSearch|Agent|Task|mcp__.*';

/** Fredo's hooks, as Claude Code settings, pointing at the files under root. */
export function fredoHooks(root: string): Hooks {
  const withdraw: Hook = { type: 'command', command: command(root, 'withdraw'), async: true, timeout: 10 };
  const notify: Hook = { type: 'command', command: command(root, 'notify'), async: true, timeout: 10 };
  const hear: Hook = { type: 'command', command: told(root), timeout: 10 };
  return {
    PermissionRequest: [{ matcher: '*', hooks: [{ type: 'command', command: command(root, 'permission-request'), timeout: 86400 }] }],
    PreToolUse: [{ matcher: STEP_TOOLS, hooks: [{ type: 'command', command: command(root, 'busy'), async: true, timeout: 10 }] }],
    PostToolUse: [{ matcher: '*', hooks: [withdraw, hear] }],
    PostToolUseFailure: [{ matcher: '*', hooks: [withdraw, hear] }],
    Stop: [{ hooks: [withdraw, notify, { type: 'command', command: command(root, 'ask-back'), timeout: 10 }, hear] }],
    UserPromptSubmit: [{ hooks: [withdraw, notify] }],
    Notification: [{ matcher: 'elicitation_dialog|agent_needs_input', hooks: [notify] }],
  };
}

/** The settings without Fredo's hooks; groups and events left empty go too. */
export function removeHooks(settings: Json): Json {
  const hooks = settings.hooks as Hooks | undefined;
  if (!hooks || typeof hooks !== 'object') return settings;
  const kept: Hooks = {};
  for (const [event, groups] of Object.entries(hooks)) {
    const left = (Array.isArray(groups) ? groups : [])
      .map(g => ({ ...g, hooks: (g.hooks ?? []).filter(h => !OURS.test(h.command ?? '')) }))
      .filter((g, i) => g.hooks.length > 0 || (groups[i]?.hooks ?? []).length === 0);
    if (left.length) kept[event] = left;
  }
  const { hooks: _, ...rest } = settings;
  return Object.keys(kept).length ? { ...rest, hooks: kept } : rest;
}

/** The settings with Fredo's hooks, replacing any earlier copy of them. */
export function codexHooks(root: string): Hooks {
  const hook = (file: string, timeout: number): Hook => ({
    type: 'command', command: command(root, file) + ' --codex', timeout,
  });
  const hear: Hook = { type: 'command', command: `${told(root)} --codex`, timeout: 5 };
  // Codex waits for PermissionRequest before offering its own native prompt.
  // Run the short start/stop hooks in order, even for very short turns.
  return {
    PermissionRequest: [{ hooks: [hook('permission-request', 70)] }],
    UserPromptSubmit: [{ hooks: [hook('notify', 5)] }],
    PreToolUse: [{ hooks: [hook('busy', 5)] }],
    PostToolUse: [{ hooks: [hear] }],
    Stop: [{ hooks: [hook('notify', 5), hear] }],
  };
}

export function addHooks(settings: Json, root: string, build = fredoHooks): Json {
  const clean = removeHooks(settings);
  const hooks: Hooks = { ...((clean.hooks as Hooks | undefined) ?? {}) };
  for (const [event, groups] of Object.entries(build(root))) hooks[event] = [...(hooks[event] ?? []), ...groups];
  return { ...clean, hooks };
}

/** The commands of Fredo's hooks in these settings. */
export function hookCommands(settings: Json): string[] {
  const hooks = (settings.hooks ?? {}) as Hooks;
  return Object.values(hooks).flatMap(gs => (Array.isArray(gs) ? gs : []))
    .flatMap(g => (g.hooks ?? []).map(h => h.command ?? '')).filter(c => OURS.test(c));
}

/** Whether the settings already run Fredo's hooks. */
export const hasHooks = (settings: Json): boolean => hookCommands(settings).length > 0;

export async function readSettings(file: string): Promise<Json> {
  if (!existsSync(file)) return {};
  const text = await readFile(file, 'utf8');
  return text.trim() ? (JSON.parse(text) as Json) : {};
}

/** Writes through a temporary file, so a crash never leaves half a settings file. */
export async function writeSettings(file: string, settings: Json): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.fredo-tmp`;
  await writeFile(tmp, `${JSON.stringify(settings, null, 2)}\n`);
  await rename(tmp, file);
}

/** Changes a settings file; returns whether it changed. */
export async function updateSettings(file: string, change: (s: Json) => Json): Promise<boolean> {
  const before = await readSettings(file);
  const after = change(before);
  if (JSON.stringify(after) === JSON.stringify(before)) return false;
  await writeSettings(file, after);
  return true;
}

/** Runs Claude's CLI; resolves with its exit code and output. */
export type Run = (args: string[]) => Promise<{ code: number; out: string }>;

export const runClaude: Run = args =>
  new Promise(resolve => {
    // From the home folder, so a project's own .mcp.json does not count as set up.
    execFile('claude', args, { timeout: 60_000, cwd: homedir() }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
      resolve({ code, out: `${stdout}${stderr}` });
    });
  });

export function mcpArgs(root: string): string[] {
  return ['mcp', 'add', '--scope', 'user', 'fredo', '--', node(), ...entry(root, 'mcp', 'main')];
}

/** Registers Fredo's MCP server for every project, replacing an earlier one. */
export async function addMcp(root: string, run: Run = runClaude): Promise<void> {
  await run(['mcp', 'remove', '--scope', 'user', 'fredo']);
  const { code, out } = await run(mcpArgs(root));
  if (code !== 0) throw new Error(`claude mcp add failed: ${out.trim()}`);
}

export async function removeMcp(run: Run = runClaude): Promise<boolean> {
  return (await run(['mcp', 'remove', '--scope', 'user', 'fredo'])).code === 0;
}

export async function hasMcp(run: Run = runClaude): Promise<boolean> {
  return (await run(['mcp', 'get', 'fredo'])).code === 0;
}
