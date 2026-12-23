// What the app carries inside: the official Node, pinned, and the same hub
// that npm gets (packages/cli/dist); on a Mac, also the pet. Tauri takes them
// from src-tauri/build. The pet stays out of Contents/MacOS: there, macOS would
// take it for the app itself.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const NODE = 'v24.24.0';
// From https://nodejs.org/dist/<version>/SHASUMS256.txt
const TARGETS = {
  'darwin-arm64': ['aarch64-apple-darwin', 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14'],
  'darwin-x64': ['x86_64-apple-darwin', '584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272'],
};

const root = fileURLToPath(new URL('../../', import.meta.url));
const build = fileURLToPath(new URL('src-tauri/build/', import.meta.url));
const platform = `${process.platform}-${process.arch}`;
if (!TARGETS[platform]) throw new Error(`The desktop app has no Node for ${platform} yet`);
const [triple, sha256] = TARGETS[platform];

const name = `node-${NODE}-${platform}`;
const archive = join(build, `${name}.tar.gz`);
await mkdir(build, { recursive: true });
if (!existsSync(archive)) {
  const res = await fetch(`https://nodejs.org/dist/${NODE}/${name}.tar.gz`);
  if (!res.ok) throw new Error(`Could not download Node: ${res.status}`);
  await writeFile(`${archive}.tmp`, Buffer.from(await res.arrayBuffer()));
  await rename(`${archive}.tmp`, archive);
}
const actual = createHash('sha256').update(await readFile(archive)).digest('hex');
if (actual !== sha256) {
  await rm(archive);
  throw new Error(`Wrong checksum for ${name}: ${actual}`);
}
execFileSync('tar', ['-xzf', archive, '-C', build, `${name}/bin/node`, `${name}/LICENSE`]);
await cp(join(build, name, 'bin/node'), join(build, `fredo-hub-${triple}`));
await chmod(join(build, `fredo-hub-${triple}`), 0o755);

execFileSync('npm', ['run', 'build:usefredo'], { cwd: root, stdio: 'inherit' });
const hub = join(build, 'hub');
await rm(hub, { recursive: true, force: true });
await mkdir(hub);
for (const path of ['packages', 'chunks', 'package.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) {
  await cp(join(root, 'packages/cli/dist', path), join(hub, path), { recursive: true });
}
await cp(join(build, name, 'LICENSE'), join(hub, 'NODE_LICENSE'));

if (process.platform === 'darwin') {
  execFileSync('sh', [join(root, 'firmware/native/run.sh'), '--pack-pet'], { stdio: 'inherit' });
  await mkdir(join(build, 'pet'), { recursive: true });
  await cp(join(root, 'packages/pet-darwin/bin/fredo_pet'), join(build, 'pet/fredo_pet'));
}
