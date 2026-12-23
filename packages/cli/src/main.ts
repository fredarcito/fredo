#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// fredo: start the hub and connect Claude Code to Fredo.

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agents } from './agents.ts';
import { onboard } from './onboard.ts';
import { configureCodex, findPet, openPet, pair, setup, start, status, uninstall, unpair } from './commands.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const [cmd = 'start', ...rest] = process.argv.slice(2);

const HELP = `Uso: fredo [comando]

  fredo, fredo start   Levanta el hub. Sin robot conectado, abre la mascota
                       (Mac) o el simulador en el navegador.
                       --sim: el simulador también en Mac. --no-sim: solo el hub.
  fredo pet            Abre la mascota de Mac.
  fredo pair <código>  Conecta el robot por Wi-Fi. El código lo muestra Fredo.
  fredo unpair         Olvida los robots emparejados.
  fredo setup          Conecta Claude Code a Fredo en todos tus proyectos:
                       el MCP y los hooks (permisos, "terminé", "te necesito").
  fredo setup --codex  Registra solo los hooks de Codex. Revisalos en /hooks.
  fredo uninstall      Desconecta Claude Code. Con --codex desconecta solo Codex.
  fredo status         Hub, robot y Claude Code: qué está andando.
`;

try {
  switch (cmd) {
    case 'start': await start({ root, simulator: !rest.includes('--no-sim'), browser: rest.includes('--sim') }); break;
    case '--no-sim': await start({ root, simulator: false }); break;
    case '--sim': await start({ root, browser: true }); break;
    case 'pet': {
      const pet = findPet(root);
      if (pet) openPet(pet);
      else { console.error('La mascota es solo para macOS y no está instalada.'); process.exitCode = 1; }
      break;
    }
    case 'pair': if (!(await pair(rest.join('')))) process.exitCode = 1; break;
    case 'unpair': await unpair(); break;
    case 'onboard': console.log(JSON.stringify(await onboard(root, rest))); break;
    // For the desktop app.
    case 'agents': console.log(JSON.stringify(await agents(root, rest))); break;
    case 'setup': await (rest.includes('--codex') ? configureCodex(root, true) : setup({ root })); break;
    case 'uninstall': await (rest.includes('--codex') ? configureCodex(root, false) : uninstall({ root })); break;
    case 'status': await status({ root }); break;
    case 'help': case '--help': case '-h': console.log(HELP); break;
    default: console.error(`Comando desconocido: ${cmd}\n\n${HELP}`); process.exitCode = 1;
  }
} catch (err) {
  console.error(`fredo: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
