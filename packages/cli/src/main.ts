#!/usr/bin/env -S node --experimental-strip-types --no-warnings
// fredo: start the hub and connect Claude Code to Fredo.

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup, start, status, uninstall } from './commands.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const [cmd = 'start', ...rest] = process.argv.slice(2);

const HELP = `Uso: fredo [comando]

  fredo, fredo start   Levanta el hub. Sin robot conectado, abre el simulador.
                       --no-sim: solo el hub.
  fredo setup          Conecta Claude Code a Fredo en todos tus proyectos:
                       el MCP y los hooks (permisos, "terminé", "te necesito").
  fredo uninstall      Quita lo que agregó setup.
  fredo status         Hub, robot y Claude Code: qué está andando.
`;

try {
  switch (cmd) {
    case 'start': await start({ root, simulator: !rest.includes('--no-sim') }); break;
    case '--no-sim': await start({ root, simulator: false }); break;
    case 'setup': await setup({ root }); break;
    case 'uninstall': await uninstall({ root }); break;
    case 'status': await status({ root }); break;
    case 'help': case '--help': case '-h': console.log(HELP); break;
    default: console.error(`Comando desconocido: ${cmd}\n\n${HELP}`); process.exitCode = 1;
  }
} catch (err) {
  console.error(`fredo: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
