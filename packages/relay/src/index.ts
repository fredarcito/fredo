// Joins a board that is away with its person's computer. Each pair has a room, whose name
// only those two can work out (from the key they share). What goes through is the same TLS
// connection they open at home, with that key: this server passes on bytes it cannot read,
// keeps nothing and writes nothing down.
//
// The computer waits at /hub/<room>, the board comes to /robot/<room>:
//   board → computer   {number of the visit}{bytes}, after a text "open <number>"
//   computer → board   {number of the visit}{bytes}; a text "close <number>" ends it
// Rooms sleep between messages (WebSocket hibernation), so what matters is in the sockets.

import { DurableObject } from 'cloudflare:workers';

interface Env { ROOMS: DurableObjectNamespace<Room> }
type Role = 'hub' | 'robot';
interface Seat { role: Role; visit: number; since: number }

/** What a TLS connection sends at once is a few times smaller. */
const MAX_BYTES = 256 * 1024;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    const path = /^\/(hub|robot)\/([0-9a-f]{64})$/.exec(pathname);
    if (!path) return new Response(pathname === '/' ? 'Fredo' : 'Not found', { status: pathname === '/' ? 200 : 404 });
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    return env.ROOMS.get(env.ROOMS.idFromName(path[2]!)).fetch(request);
  },
};

export class Room extends DurableObject<Env> {
  override async fetch(request: Request): Promise<Response> {
    const role = new URL(request.url).pathname.split('/')[1] as Role;
    const hub = this.seated('hub'), robot = this.seated('robot');
    // Nobody to answer: the board tries later.
    if (role === 'robot' && !hub) return new Response('The computer is not here', { status: 503 });
    const { 0: theirs, 1: ours } = new WebSocketPair();
    // One of each: the old one is a leftover of a lost network.
    const visit = role === 'robot' ? ((robot ? seat(robot).visit : last(hub)) + 1) % 256 : 0;
    this.ctx.acceptWebSocket(ours, [role]);
    ours.serializeAttachment({ role, visit, since: Date.now() } satisfies Seat);
    if (role === 'robot') {
      if (robot) end(robot, 'replaced');
      hub!.serializeAttachment({ ...seat(hub!), visit });
      hub!.send(`open ${visit}`);
    } else {
      if (hub) end(hub, 'replaced');
      if (robot) end(robot, 'the computer came back'); // its connection was with the old one
    }
    return new Response(null, { status: 101, webSocket: theirs });
  }

  override webSocketMessage(from: WebSocket, data: string | ArrayBuffer): void {
    const { role, visit } = seat(from);
    if (this.seated(role) !== from) return;
    if (typeof data === 'string') {
      const robot = this.seated('robot');
      if (role === 'hub' && robot && data === `close ${seat(robot).visit}`) end(robot, 'closed');
      return;
    }
    if (data.byteLength > MAX_BYTES) return end(from, 'too much');
    if (role === 'robot') {
      const framed = new Uint8Array(data.byteLength + 1);
      framed[0] = visit;
      framed.set(new Uint8Array(data), 1);
      this.seated('hub')?.send(framed);
    } else {
      const robot = this.seated('robot');
      if (robot && data.byteLength > 1 && new Uint8Array(data, 0, 1)[0] === seat(robot).visit) robot.send(data.slice(1));
    }
  }

  override webSocketClose(from: WebSocket): void { this.left(from); }
  override webSocketError(from: WebSocket): void { this.left(from); }

  private left(from: WebSocket): void {
    const { role, visit } = seat(from);
    const now = this.seated(role, from);
    end(from, 'bye');
    if (now) return; // someone else has its place already
    if (role === 'robot') this.seated('hub')?.send(`close ${visit}`);
    else {
      const robot = this.seated('robot');
      if (robot) end(robot, 'the computer left');
    }
  }

  /** Who has the place now: the newest one that is still connected. */
  private seated(role: Role, but?: WebSocket): WebSocket | undefined {
    return this.ctx.getWebSockets(role).filter(ws => ws !== but && ws.readyState === WebSocket.OPEN)
      .sort((a, b) => seat(b).since - seat(a).since)[0];
  }
}

const seat = (ws: WebSocket) => ws.deserializeAttachment() as Seat;
/** The computer's place remembers the last visit. */
const last = (hub: WebSocket | undefined) => (hub ? seat(hub).visit : 0);
function end(ws: WebSocket, why: string): void {
  try { ws.close(1000, why); } catch { /* gone */ }
}
