// Mirror the workspace entry paths so the linked and installed CLI resolve the
// same root. Only the generated directory is a publishable npm package.
import { build } from 'esbuild';
import { chmod, cp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const outdir = join(root, 'packages/cli/dist');
// Preserve tarballs from previous pack runs when rebuilding the demo.
for (const name of ['packages', 'chunks']) {
  await rm(join(outdir, name), { recursive: true, force: true });
}

const entries = ['cli/src/main', 'hub/src/main', 'mcp/src/main',
  'hooks/src/permission-request', 'hooks/src/ask-user-question', 'hooks/src/ask-back', 'hooks/src/told', 'hooks/src/busy', 'hooks/src/withdraw', 'hooks/src/notify'];
const { metafile } = await build({
  metafile: true,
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

// Hermes runs it from its own folder: Python, as it is.
await cp(join(root, 'packages/hooks/hermes'), join(outdir, 'packages/hooks/hermes'), { recursive: true, filter: path => !path.includes('__pycache__') });
// And OpenClaw, from its own: JavaScript, as it is.
await cp(join(root, 'packages/hooks/openclaw'), join(outdir, 'packages/hooks/openclaw'), { recursive: true });
await cp(join(root, 'packages/virtual/dist'), join(outdir, 'packages/virtual/dist'), { recursive: true });

const { version, description } = JSON.parse(await readFile(join(root, 'packages/cli/package.json'), 'utf8'));
const bin = './packages/cli/src/main.js';
const manifest = {
  name: 'usefredo', version, description, license: 'MIT', type: 'module',
  homepage: 'https://usefredo.com',
  repository: { type: 'git', url: 'git+https://github.com/fredarcito/fredo.git' },
  engines: { node: '>=22.6' },
  bin: { usefredo: bin, fredo: bin },
  // The macOS pet; npm skips it elsewhere. A range, so a newer pet reaches
  // everyone without republishing usefredo.
  optionalDependencies: { '@usefredo/pet-darwin': '^' + version },
  files: ['packages', 'chunks', 'LICENSE', 'THIRD_PARTY_NOTICES.md'],
};
await writeFile(join(outdir, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
await cp(join(root, 'LICENSE'), join(outdir, 'LICENSE'));
await cp(join(root, 'packages/cli/README.md'), join(outdir, 'README.md'));

// Bundled dependencies no longer carry their own node_modules license files.
let notices = await readFile(join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8');
const packages = new Set();
for (const input of Object.keys(metafile.inputs)) {
  const path = input.match(/^(.*\bnode_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
  if (path) packages.add(path);
}
for (const path of [...packages].sort()) {
  const dir = join(root, path);
  const license = (await readdir(dir)).find(f => /^licen[sc]e(\.(txt|md))?$/i.test(f));
  if (!license) throw new Error('Missing bundled license for ' + path);
  notices += '\n## ' + path.split('node_modules/').at(-1) + '\n\n' + await readFile(join(dir, license), 'utf8') + '\n';
}
await writeFile(join(outdir, 'THIRD_PARTY_NOTICES.md'), notices);
