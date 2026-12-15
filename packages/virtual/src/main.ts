// Virtual robot page: the face at the board's size, connected to the hub.
// Query params: ?hub=ws://127.0.0.1:7777/ws  ?lang=es|en
// EXPERIMENTAL: swipe up from the resting face for the dial of saved apps
// Hold, or swipe down from an app, to go back to the face.
// (keys: ↑ opens it, arrows move through the grid, Enter opens an app, Esc goes back).
// The mailbox: a tap on the head opens it (key: i).

import { Face } from '@fredo/face';
import { PROTOCOL_VERSION, RobotCommand } from '@fredo/protocol';
import ReconnectingWebSocket from 'partysocket/ws';
import { VirtualRobot } from './robot.ts';
import { Shell } from './ui/shell.ts';

const params = new URLSearchParams(location.search);
const hubUrl = params.get('hub') ?? 'ws://127.0.0.1:7777/ws';
const host = document.getElementById('face')!;

const SIZE = 466;
const locale = params.get('lang') ?? navigator.language;

let robot: VirtualRobot | null = null;
const face = new Face(host, {
  size: SIZE,
  locale,
  onAnswer: approved => robot?.answer(approved),
});

const demo = params.get('apps') === '20';
const socket = demo ? null : new ReconnectingWebSocket(hubUrl);
const reactionMs = face.spec.motion.squash.ms + face.spec.motion.react.holdMs;
const shell = new Shell({
  faceHost: host,
  size: SIZE,
  locale,
  face,
  returnToGrid: demo,
  canOpenDial: () => demo || (robot?.resting ?? false),
  onDismissView: () => robot?.dismissView(),
  onHeadTap: () => robot?.headTap(),
  onOpenItem: id => robot?.openItem(id),
  onTogglePriority: id => robot?.togglePriority(id),
  onCloseInbox: () => robot?.closeInbox(),
});
robot = new VirtualRobot(face, event => socket?.send(JSON.stringify(event)), reactionMs, shell);
shell.stage.focus();

// Offline until the hub answers.
if (demo) {
  void import('./demo-apps.ts').then(({ demoApps }) => {
    shell.setModules(demoApps);
    if (params.get('perf') === '1') {
      void import('./benchmark.ts').then(({ benchmark }) => benchmark(shell, demoApps.length));
    } else shell.openDial();
  });
} else face.setConnected(false);

socket?.addEventListener('open', () => {
  socket?.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, robot: { kind: 'virtual', name: 'browser' } }));
  robot?.setConnected(true);
});
socket?.addEventListener('close', () => robot?.setConnected(false));
socket?.addEventListener('message', event => {
  let data: unknown;
  try {
    data = JSON.parse(String(event.data));
  } catch {
    return;
  }
  const parsed = RobotCommand.safeParse(data);
  if (parsed.success) robot?.handle(parsed.data);
  else console.warn('[fredo] ignored message', data);
});

// The first tap wakes Fredo. Only the following tap should open the inbox.
let waking = false;
host.addEventListener('pointerdown', () => { waking = face.sleeping; }, true);
host.addEventListener('click', () => {
  if (!waking) robot?.tap();
  waking = false;
});

Object.assign(window, { face, robot, socket, shell });
