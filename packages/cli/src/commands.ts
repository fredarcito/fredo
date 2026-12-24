// The fredo subcommands. Paths and Claude's CLI come in as options so tests
// can point them at a temporary folder.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addHooks, addMcp, codexHooks, hasHooks, hasMcp, readSettings, removeHooks, removeMcp, runClaude, updateSettings, type Run,
} from './claude.ts';

export interface Env {
  /** The Fredo checkout or install: the folder that holds packages/. */
  root: string;
  /** Claude Code's user settings file. */
  settings?: string;
  run?: Run;
  log?: (line: string) => void;
}

const userSettings = (env: Env) => env.settings ?? join(homedir(), '.claude', 'settings.json');
/** The repo's own hooks, kept for working on Fredo before the fredo command existed. */
const repoSettings = (env: Env) => join(env.root, '.claude', 'settings.local.json');

export const codexFile = () => join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'hooks.json');

export async function configureCodex(root: string, install: boolean, file = codexFile(), log = console.log): Promise<void> {
  await updateSettings(file, install ? s => addHooks(s, root, codexHooks) : removeHooks);
  log(install
    ? `Hooks de Fredo registrados en ${file}. Revisalos y autorizalos en /hooks de Codex.`
    : `Hooks de Fredo retirados de ${file}.`);
}

export async function setup(env: Env): Promise<void> {
  const log = env.log ?? console.log;
  await addMcp(env.root, env.run ?? runClaude);
  log('✓ MCP de Fredo registrado para todos tus proyectos (claude mcp, scope user)');
  await updateSettings(userSettings(env), s => addHooks(s, env.root));
  log(`✓ Hooks de Fredo en ${userSettings(env)}: permisos, "terminé" y "te necesito"`);
  if (existsSync(repoSettings(env)) && (await updateSettings(repoSettings(env), removeHooks))) {
    log(`✓ Saqué los hooks de ${repoSettings(env)} para que no lleguen dos veces`);
  }
  log('Abrí una sesión nueva de Claude Code para que tome los cambios.');
}

export async function uninstall(env: Env): Promise<void> {
  const log = env.log ?? console.log;
  log((await removeMcp(env.run ?? runClaude)) ? '✓ MCP de Fredo quitado' : '· El MCP de Fredo no estaba registrado');
  log((await updateSettings(userSettings(env), removeHooks)) ? `✓ Hooks de Fredo quitados de ${userSettings(env)}` : '· No había hooks de Fredo');
}

export interface Report { hub: boolean; robots: number; url: string; hooks: boolean; mcp: boolean }

export async function status(env: Env & { url?: string }): Promise<Report> {
  const url = env.url ?? hubUrl();
  const health = await fetch(`${url}/health`).then(r => r.json() as Promise<{ robots: number }>).catch(() => null);
  const report: Report = {
    hub: !!health, robots: health?.robots ?? 0, url,
    hooks: hasHooks(await readSettings(userSettings(env))),
    mcp: await hasMcp(env.run ?? runClaude),
  };
  const log = env.log ?? console.log;
  const mark = (ok: boolean) => (ok ? '✓' : '✗');
  log(`${mark(report.hub)} Hub ${report.hub ? `corriendo en ${url}` : `apagado (iniciá con: fredo)`}`);
  if (report.hub) log(`${mark(report.robots > 0)} ${report.robots > 0 ? `${report.robots} robot(s) conectado(s)` : 'Ningún robot conectado'}`);
  log(`${mark(report.mcp)} MCP en Claude Code${report.mcp ? '' : ' (configurá con: fredo setup)'}`);
  log(`${mark(report.hooks)} Hooks en Claude Code${report.hooks ? '' : ' (configurá con: fredo setup)'}`);
  if (!env.settings) {
    const registered = hasHooks(await readSettings(codexFile()));
    log(`${mark(registered)} Hooks de Codex ${registered ? 'registrados (verificá la confianza en /hooks)' : '(fredo setup --codex)'}`);
  }
  return report;
}

/** Lets the board that shows this code connect from the local network. */
export async function pair(code: string | undefined, log = console.log): Promise<boolean> {
  if (!code) {
    log('Uso: fredo pair <código>. Fredo lo muestra en Configuración → Conexión → Computadora.');
    return false;
  }
  log('Buscando a Fredo en tu red…');
  const res = await fetch(`${hubUrl()}/pair`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }),
  }).catch(() => null);
  if (res?.ok) log('✓ Fredo quedó emparejado. De ahora en más se conecta solo.');
  else if (!res) log('✗ El hub está apagado. Inicialo con: fredo');
  else if (res.status === 400) log('✗ El código tiene 10 letras y números. Fijate en la pantalla de Fredo.');
  else if (res.status === 408) log('✗ Fredo no apareció. Revisá el código y que los dos estén en la misma red Wi-Fi.');
  else if (res.status === 503) {
    log('✗ Esta computadora no deja que el hub use la red local.');
    log('  En Mac: Ajustes del Sistema → Privacidad y seguridad → Red local → activá la app de tu terminal. Después reiniciá fredo.');
  } else log('✗ El hub que está corriendo es de una versión anterior. Reinicialo.');
  return !!res?.ok;
}

export async function unpair(log = console.log): Promise<void> {
  const res = await fetch(`${hubUrl()}/pair`, { method: 'DELETE' }).catch(() => null);
  log(res?.ok ? '✓ Olvidé a los Fredo emparejados.' : '✗ El hub está apagado. Inicialo con: fredo');
}

export function hubUrl(): string {
  return process.env.FREDO_URL ?? `http://${process.env.FREDO_HOST ?? '127.0.0.1'}:${process.env.FREDO_PORT ?? '7777'}`;
}

const up = (url: string) => fetch(url).then(r => r.ok, () => false);
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

/**
 * The macOS pet, if there is one: from npm (@usefredo/pet-darwin, an optional
 * dependency of usefredo) or, in a checkout, built by `npm run pack:pet` or `npm run pet`.
 */
export function findPet(root: string, platform = process.platform,
  resolve: (id: string) => string = id => import.meta.resolve(id)): string | undefined {
  if (platform !== 'darwin') return undefined;
  const candidates = [
    join(root, 'packages', 'pet-darwin', 'bin', 'fredo_pet'),
    join(root, 'firmware', 'native', 'build', 'fredo_pet'),
  ];
  try {
    candidates.unshift(join(dirname(fileURLToPath(resolve('@usefredo/pet-darwin/package.json'))), 'bin', 'fredo_pet'));
  } catch { /* not installed: not a Mac, or a checkout */ }
  return candidates.find(path => existsSync(path));
}

/** Opens the pet on its own: it outlives this command and reconnects to the hub. */
export function openPet(path: string): number | undefined {
  const pet = spawn(path, [], {
    stdio: 'ignore', detached: true,
    env: { ...process.env, FREDO_NODE: process.execPath, FREDO_CLI: realpathSync(process.argv[1]!) },
  });
  pet.on('error', () => console.error(`No pude abrir la mascota (${path}).`));
  pet.unref();
  return pet.pid;
}

/** Starts the hub (unless one is running) and, with no robot, the pet on a Mac or else the simulator. */
export async function start(env: Env & { simulator?: boolean; browser?: boolean }): Promise<void> {
  const log = env.log ?? console.log;
  const url = hubUrl();
  const robotDir = join(env.root, 'packages', 'virtual', 'dist');
  const simulator = new URL('/robot/', url).href;
  let close: (() => Promise<void>) | undefined;
  let pet: number | undefined;

  if (await up(`${url}/health`)) {
    log(`Ya hay un hub corriendo en ${url}.`);
  } else {
    const { FileModuleStore, fredoHome, startHub, DEFAULT_HOST, DEFAULT_PORT } = await import('@fredo/hub');
    // A fresh npm link checkout may not have run the production build yet.
    // The npm tarball already contains the assets and never runs Vite.
    if (!existsSync(join(robotDir, 'index.html')) && existsSync(join(env.root, 'packages', 'virtual', 'vite.config.ts'))) {
      execFileSync('npm', ['run', 'build', '-w', '@fredo/virtual'], {
        cwd: env.root, stdio: 'inherit', shell: process.platform === 'win32',
      });
    }
    const hub = await startHub({
      robotDir,
      port: Number(process.env.FREDO_PORT ?? DEFAULT_PORT),
      host: process.env.FREDO_HOST ?? DEFAULT_HOST,
      modules: new FileModuleStore(),
      inboxFile: join(fredoHome(), 'inbox.json'),
      live: true,
      assistant: true,
      lan: { file: join(fredoHome(), 'robots.json') },
    });
    close = () => hub.close();
    log(`Hub de Fredo en ${hub.url}`);
  }

  if (env.simulator !== false) {
    await wait(1500); // a board or an open simulator tab reconnects in this time
    const health = await fetch(`${url}/health`).then(r => r.json() as Promise<{ robots: number }>).catch(() => ({ robots: 0 }));
    const petPath = env.browser ? undefined : findPet(env.root);
    if (health.robots > 0) {
      log('Robot conectado.');
    } else if (petPath) {
      log('Sin robot: abro la mascota.');
      pet = openPet(petPath);
    } else if (await up(simulator)) {
      log(`Sin robot: abro el simulador (${simulator}).`);
      openBrowser(simulator);
    } else {
      log(`El hub no sirve ${simulator}. Reinicialo con este CLI.`);
    }
  }

  if (!close) return;
  log('Ctrl+C para apagar.');
  const stop = async () => {
    // The pet this command opened goes with its hub.
    if (pet) try { process.kill(pet); } catch { /* already closed */ }
    await close?.();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
  // Closing the terminal window: same as Ctrl+C.
  process.on('SIGHUP', () => void stop());
}

function openBrowser(url: string): void {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  const browser = spawn(cmd, args, { stdio: 'ignore', detached: true });
  browser.on('error', () => console.error(`Abrí el simulador en ${url}`));
  browser.unref();
}
