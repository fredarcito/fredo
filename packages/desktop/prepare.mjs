// What the app carries inside: the official Node, pinned, and the same hub
// that npm gets (packages/cli/dist); on a Mac, also the pet, what makes the calls, what
// turns the person's voice into text (listen/) and Fredo's own voice (voice/). Tauri takes them from src-tauri/build. The pet stays out of Contents/MacOS: there, macOS would
// take it for the app itself.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const NODE = 'v24.24.0';
// From https://nodejs.org/dist/<version>/SHASUMS256.txt
const TARGETS = {
  'darwin-arm64': ['aarch64-apple-darwin', 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14'],
  'darwin-x64': ['x86_64-apple-darwin', '584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272'],
};

// Calls the person's phone (packages/hub/src/call.ts). GPL: the app runs it as
// a separate program and carries its license and where its source is.
const PJSIP = '2.18';
const PJSIP_URL = `https://github.com/pjsip/pjproject/archive/refs/tags/${PJSIP}.tar.gz`;
const PJSIP_SHA256 = '3b5e875d6023e608b3230901cc50b08582d8483a647d0c11578ac29f39101634';
// Only what a call that plays a file needs: no microphone, video or outside libraries.
const PJSIP_WITHOUT = ['sound', 'video', 'ssl', 'darwin-ssl', 'pjsua2', 'upnp', 'sdl', 'ffmpeg', 'vpx', 'openh264', 'libyuv', 'libwebrtc',
  'opus', 'opencore-amr', 'silk', 'bcg729', 'lyra', 'libuuid'].map(name => `--disable-${name}`);

// Runs the model of Fredo's voice. MIT. For now, only on Apple's own processors.
const ORT = '1.31.1';
const ORT_SHA256 = {
  'onnxruntime-node': 'd7a3de2b1bba92614abc74af909cc0ba4f4dd5347735418794edeb58cfef2d22',
  'onnxruntime-common': '967acac0c2a22122461e526aeda07305da7289d94f276920d8a6919483f07bfc',
};

const root = fileURLToPath(new URL('../../', import.meta.url));
const build = fileURLToPath(new URL('src-tauri/build/', import.meta.url));
const platform = `${process.platform}-${process.arch}`;
if (!TARGETS[platform]) throw new Error(`The desktop app has no Node for ${platform} yet`);
const [triple, sha256] = TARGETS[platform];

const name = `node-${NODE}-${platform}`;
await mkdir(build, { recursive: true });
/** Downloads a file once, and only takes the one we know. */
async function download(url, file, sha256) {
  const path = join(build, file);
  if (!existsSync(path)) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not download ${url}: ${res.status}`);
    await writeFile(`${path}.tmp`, Buffer.from(await res.arrayBuffer()));
    await rename(`${path}.tmp`, path);
  }
  const actual = createHash('sha256').update(await readFile(path)).digest('hex');
  if (actual === sha256) return path;
  await rm(path);
  throw new Error(`Wrong checksum for ${file}: ${actual}`);
}
const archive = await download(`https://nodejs.org/dist/${NODE}/${name}.tar.gz`, `${name}.tar.gz`, sha256);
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
  await mkdir(join(build, 'listen'), { recursive: true });
  // It takes macOS 26 to listen; on an older one it says so.
  execFileSync('swiftc', ['-O', '-swift-version', '5', '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-macos13.5`,
    join(root, 'packages/desktop/listen/main.swift'), '-o', join(build, 'listen/fredo-listen')], { stdio: 'inherit' });
  await buildVoice();
  await buildCaller();
}

async function buildVoice() {
  const out = join(build, 'voice');
  await rm(out, { recursive: true, force: true });
  await mkdir(out);
  if (process.arch !== 'arm64') return;
  const native = 'bin/napi-v6/darwin/arm64';
  for (const [name, files] of [
    ['onnxruntime-node', ['package.json', 'dist', `${native}/onnxruntime_binding.node`, `${native}/libonnxruntime.1.dylib`]],
    ['onnxruntime-common', ['package.json', 'dist/cjs']],
  ]) {
    const tar = await download(`https://registry.npmjs.org/${name}/-/${name}-${ORT}.tgz`, `${name}-${ORT}.tgz`, ORT_SHA256[name]);
    const to = join(out, 'node_modules', name);
    await mkdir(to, { recursive: true });
    execFileSync('tar', ['-xzf', tar, '-C', to, '--strip-components', '1', '--exclude', '*.map', ...files.map(file => `package/${file}`)]);
  }
  await cp(join(root, 'packages/desktop/voice/main.mjs'), join(out, 'main.mjs'));
  execFileSync('swiftc', ['-O', '-swift-version', '5', '-target', 'arm64-apple-macos13.5',
    join(root, 'packages/desktop/voice/pack.swift'), '-o', join(out, 'fredo-pack')], { stdio: 'inherit' });
}

async function buildCaller() {
  const out = join(build, 'call');
  const made = `${PJSIP_URL}\n./configure CFLAGS="-O2 -DNDEBUG" ${PJSIP_WITHOUT.join(' ')}\nMACOSX_DEPLOYMENT_TARGET=13.5\n`;
  const note = join(out, 'SOURCE.txt');
  if (existsSync(join(out, 'pjsua')) && (await readFile(note, 'utf8').catch(() => '')).endsWith(made)) return;
  const tar = await download(PJSIP_URL, `pjproject-${PJSIP}.tar.gz`, PJSIP_SHA256);
  // Its makefiles do not take a path with spaces.
  const work = await mkdtemp(join(tmpdir(), 'fredo-pjsip-'));
  try {
    const cwd = join(work, `pjproject-${PJSIP}`);
    const env = { ...process.env, MACOSX_DEPLOYMENT_TARGET: '13.5' };
    const run = (command, ...args) => {
      const { status, stdout, stderr } = spawnSync(command, args, { cwd, env, encoding: 'utf8', maxBuffer: 1 << 28 });
      if (status !== 0) throw new Error(`${command} ${args.join(' ')} failed:\n${`${stdout}${stderr}`.slice(-3000)}`);
    };
    execFileSync('tar', ['-xzf', tar, '-C', work]);
    run('./configure', 'CFLAGS=-O2 -DNDEBUG', ...PJSIP_WITHOUT);
    await writeFile(join(cwd, 'pjlib/include/pj/config_site.h'), '');
    const jobs = `-j${availableParallelism()}`;
    run('make', jobs, 'dep');
    run('make', jobs, 'lib');
    run('make', '-C', 'pjsip-apps/build', 'pjsua');
    const bin = (await readdir(join(cwd, 'pjsip-apps/bin'))).find(f => f.startsWith('pjsua-'));
    await rm(out, { recursive: true, force: true });
    await mkdir(out);
    await cp(join(cwd, 'pjsip-apps/bin', bin), join(out, 'pjsua'));
    await cp(join(cwd, 'COPYING'), join(out, 'COPYING'));
    await writeFile(note, `pjsua, from PJSIP ${PJSIP}, unmodified. License: GPL 2 or later (COPYING).\nIts source, and how it was built:\n${made}`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
