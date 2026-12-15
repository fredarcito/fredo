// Mirror the workspace entry paths so the linked and installed CLI resolve the
// same root. Only the generated directory is a publishable npm package.
import { build } from 'esbuild';
import { chmod, cp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const outdir = join(root, 'packages/cli/dist');
await rm(outdir, { recursive: true, force: true });

const entries = ['cli/src/main', 'hub/src/main', 'mcp/src/main',
  'hooks/src/permission-request', 'hooks/src/withdraw', 'hooks/src/notify'];
await build({
  absWorkingDir: root,
  entryPoints: entries.map(path => 'packages/' + path + '.ts'),
  outbase: root,
  outdir,
  bundle: true,
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
  platform: 'node',
  target: 'node22.6',
  format: 'esm',
  // ws and other CommonJS dependencies require Node builtins at runtime.
  banner: { js: "import { createRequire as makeRequire } from 'node:module'; const require = makeRequire(import.meta.url);" },
  legalComments: 'eof',
});
for (const entry of entries) {
  const path = join(outdir, 'packages', entry + '.js');
  const js = await readFile(path, 'utf8');
  await writeFile(path, js.replace(/^#!.*\n/, '#!/usr/bin/env node\n'));
  await chmod(path, 0o755);
}

await cp(join(root, 'packages/virtual/dist'), join(outdir, 'packages/virtual/dist'), { recursive: true });
