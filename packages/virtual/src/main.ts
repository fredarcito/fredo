// Virtual robot page: the face at the board's size, connected to the hub.
// Query params: ?hub=ws://127.0.0.1:7777/ws  ?lang=es|en

import { Face } from '@fredo/face';
import { PROTOCOL_VERSION, RobotCommand } from '@fredo/protocol';
import ReconnectingWebSocket from 'partysocket/ws';
import { VirtualRobot } from './robot.ts';

const params = new URLSearchParams(location.search);
const hubUrl = params.get('hub') ?? 'ws://127.0.0.1:7777/ws';
const host = document.getElementById('face')!;

let robot: VirtualRobot | null = null;
const face = new Face(host, {
  size: 466,
  locale: params.get('lang') ?? navigator.language,
  onAnswer: approved => robot?.answer(approved),
  onExpand: open => robot?.expanded(open),
});

const socket = new ReconnectingWebSocket(hubUrl);
const reactionMs = face.spec.motion.squash.ms + face.spec.motion.react.holdMs;
robot = new VirtualRobot(face, event => socket.send(JSON.stringify(event)), reactionMs);

// Offline until the hub answers.
face.setConnected(false);

socket.addEventListener('open', () => {
  socket.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, robot: { kind: 'virtual', name: 'browser' } }));
  robot?.setConnected(true);
});
socket.addEventListener('close', () => robot?.setConnected(false));
socket.addEventListener('message', event => {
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

host.addEventListener('click', () => robot?.tap());

Object.assign(window, { face, robot, socket });
