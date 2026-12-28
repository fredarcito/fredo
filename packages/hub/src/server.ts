// HTTP API for callers and WebSocket for robots, on top of the Dispatcher.
// Listens on 127.0.0.1 only: it has no authentication. Paired boards come in
// through the local network's own server (lan.ts).

import { serveStatic } from '@hono/node-server/serve-static';
import { serve, type ServerType } from '@hono/node-server';
import { createNodeWebSocket } from '@hono/node-ws';
import {
  MESSAGES, ModuleInput, PROTOCOL_VERSION, RobotEvent, StepMessage, ToldMessage, type ErrorResult, type InboxItem, type RobotCommand, type StatusState,
} from '@fredo/protocol';
import { Hono, type Context } from 'hono';
import type { WSEvents } from 'hono/ws';
import type { Allow } from './codex.ts';
import { type Answers, type Card, type Others, type Phone, assistant } from './assistant.ts';
import { Talk, textOf, type Listener } from './talk.ts';
import { titleAt, titleOf } from './transcript.ts';
import { paced, type Speech, type Tone, Voice, type VoiceOptions } from './voice.ts';
import { Dispatcher, NoRobotError, type DeliverType, type RobotLink } from './dispatcher.ts';
import { ConflictError, Inbox } from './inbox.ts';
import { cleanCode, Lan, LocalNetworkError, type LanOptions } from './lan.ts';
import { buildView, LiveModules, pendingView, type BuildView } from './live.ts';
import { Meetings, type MeetingsOptions, transcribe } from './meetings.ts';
import { MemoryModuleStore, type ModuleStore } from './modules.ts';
import { Hands, type HandsOptions } from './hands.ts';
import { Leaves } from './leave.ts';
import { keyCheck, person } from './person.ts';
import { keepNotes } from './battery.ts';
import { Backup, type Carrier } from './backup.ts';
import { Memory, type MemoryOptions } from './memory.ts';
import { Notes, notesApp } from './notes.ts';
import { Routines } from './routines.ts';
import { Scribe, type ScribeOptions } from './scribe.ts';
import { Relay, type RelayOptions } from './relay.ts';
import { Networks } from './networks.ts';
import { type Board, Updates, type UpdatesOptions, zone } from './updates.ts';
import { Tells } from './tells.ts';
import { StatusBoard, type Task, type Work } from './status.ts';
import { Watch, type WatchOptions } from './watch.ts';

export const DEFAULT_PORT = 7777;
export const DEFAULT_HOST = '127.0.0.1';

const DELIVER_TYPES: DeliverType[] = ['ring', 'list', 'record', 'focus', 'face', 'clear', 'view'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
/**
 * A question can wait for hours. While it does, the hub sends a space every so
 * often (JSON allows leading whitespace): clients such as Node's fetch give up
 * on a response that sends nothing for 5 minutes.
 */
export const ASK_HEARTBEAT_MS = 30_000;

export interface HubOptions {
  /** Vite production assets mounted only under /robot/. */
  robotDir?: string;
  port?: number;
  host?: string;
  /** Where saved modules live (EXPERIMENTAL). Default: in memory. */
  modules?: ModuleStore;
  /** How long thinking or listening lasts without news (EXPERIMENTAL). Default DEFAULTS.statusTimeoutMs. */
  statusTimeoutMs?: number;
  /** Where the mailbox's cards and "always first" marks are kept. Default: in memory. */
  inboxFile?: string;
  /**
   * Live modules (EXPERIMENTAL): rebuild the view of every module with a source
   * at start and every 15 minutes (true: from Open-Meteo). Default: off.
   */
  live?: boolean | BuildView;
  /** Lets paired boards connect from the local network. Default: off. */
  lan?: LanOptions;
  /** Lets paired boards connect from any network, if the person wants (relay.ts). Needs `lan` and `appKey`. Default: off. */
  relay?: RelayOptions;
  /** With a key, only who has it answers for the person, over HTTP (person.ts) or as a robot here. */
  appKey?: string;
  /** Calls the person when an agent waits too long (watch.ts). */
  watch?: WatchOptions;
  /** Answers what the person says or types, with the agents of this computer (true). Only on 127.0.0.1. Default: off. */
  assistant?: boolean | ((changed: () => void) => Answers);
  /** What Fredo remembers of the person (memory.ts). Default: nothing. */
  memory?: MemoryOptions;
  /** What the boards have of it and of the notes (backup.ts). Default: in memory. */
  backupFile?: string;
  /** Where notes and reminders are kept (notes.ts). Default: in memory. */
  notesFile?: string;
  /** Where the routines and follow-ups are kept (routines.ts). Default: in memory. */
  routinesFile?: string;
  /** Where the person's yes to what Codex does on this Mac is kept (leave.ts). Default: in memory. */
  leaveFile?: string;
  /** A mark for the agents' hooks while something waits for them (tells.ts). Default: none. */
  toldFile?: string;
  /** What drives this computer when the person asks (EXPERIMENTAL, hands.ts). Default: nothing. */
  hands?: HandsOptions;
  /** Where the board's notes of its battery go (battery.ts). Default: nowhere. */
  batteryFile?: string;
  /** Where the meetings that a board records go (EXPERIMENTAL). Default: it keeps them. */
  meetings?: MeetingsOptions;
  /** New versions of the board's program (updates.ts). Default: none. */
  updates?: UpdatesOptions;
  /** What turns them into text, if the person downloaded it. Default: only Apple's. */
  scribe?: ScribeOptions;
  /** Reads the answers aloud, if the person wants (voice.ts). Default: off. */
  voice?: VoiceOptions;
  /** What turns the person's voice into text (talk.ts). Default: the Mac app's program. */
  listen?: () => Listener;
}

export interface RobotInfo {
  kind: 'virtual' | 'device';
  name?: string;
  connectedAt: string;
}

export interface Hub {
  readonly url: string;
  readonly port: number;
  readonly dispatcher: Dispatcher;
  readonly modules: ModuleStore;
  readonly status: StatusBoard;
  readonly inbox: Inbox;
  readonly tells: Tells;
  readonly lan: Lan | undefined;
  readonly watch: Watch;
  close(): Promise<void>;
}

/** Browsers send an Origin; only local pages may connect (blocks other websites). */
export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    return LOCAL_HOSTS.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}

const fail = (c: Context, status: 400 | 403 | 404 | 409 | 415 | 503, body: ErrorResult) =>
  c.json(body, status);

async function readJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

export function createApp(
  dispatcher: Dispatcher,
  modules: ModuleStore = new MemoryModuleStore(),
  status: StatusBoard = new StatusBoard(() => {}),
  inbox: Inbox = new Inbox(items => dispatcher.sync(inboxCommand(items))),
  robotDir?: string,
  newAssistant?: (changed: () => void) => Answers,
  liveBuild?: BuildView,
  appKey?: string,
  listen?: () => Listener,
  speaker?: Voice,
  /** Where a board finds this computer from another network (relay.ts). Undefined: nowhere to tell. */
  away?: () => string | null | undefined,
  notes?: Notes,
  meetings?: Meetings,
  memory?: Memory,
  backup?: Backup,
  updates?: Updates,
  networks?: Networks,
  tells?: Tells,
  batteryFile?: string,
  routines?: Routines,
  hands?: Hands,
) {
  const app = new Hono();
  const live = liveBuild &&
    new LiveModules(modules, () => void sendModules(), liveBuild);
  const { injectWebSocket, upgradeWebSocket } = createNodeWebSocket({ app });
  const robots = new Map<RobotLink, RobotInfo>();
  /** The ones that ring by themselves. */
  const boards = new Set<RobotLink>();
  /** The robots that answer for the person: only they get what is in the notes. */
  const own = new Set<RobotLink>();
  if (notes) notes.changed = () => {
    for (const board of boards) board.send(remindersCommand(notes));
    void sendModules(own);
  };
  if (routines) routines.changed = () => void sendModules(own);
  const sockets = new Set<{ close(code?: number, reason?: string): void }>();

  // JSON only: forces a CORS preflight, so other websites cannot post to the hub.
  app.use('*', async (c, next) => {
    if (c.req.method === 'POST' && !c.req.header('content-type')?.includes('application/json')) {
      return fail(c, 415, { error: 'unsupported_media_type' });
    }
    await next();
  });

  // ── Who answers (EXPERIMENTAL) ──────────────────────────────────────────────
  let assistantsSeq = 0;
  const assistantsCommand = async (from: Answers): Promise<RobotCommand> => {
    const shown = await from.shown();
    return { type: 'assistants', id: `assistants-${Date.now().toString(36)}-${++assistantsSeq}`, ...shown };
  };
  const agent: Answers | undefined = newAssistant?.(() => void assistantsCommand(agent!).then(cmd => dispatcher.sync(cmd)));
  if (agent) app.route('/assistant', agent);
  if (agent && hands) {
    hands.changed = () => void assistantsCommand(agent).then(cmd => dispatcher.sync(cmd));
    void hands.look();
  }
  if (agent && meetings) meetings.summarize = agent.task;
  if (agent && memory) memory.think = prompt => agent.task(prompt, true);
  if (robotDir) {
    app.get('/robot', c => c.redirect('/robot/'));
    app.get('/robot/*', serveStatic({
      root: robotDir,
      rewriteRequestPath: path => path.slice('/robot'.length),
    }));
  }

  app.get('/health', c => c.json({ ok: true, protocol: PROTOCOL_VERSION, robots: dispatcher.robotCount }));
  app.get('/robots', c => c.json({ robots: [...robots.values()] }));

  for (const type of DELIVER_TYPES) {
    app.post(`/${type}`, async c => {
      const parsed = MESSAGES[type].safeParse(await readJson(c));
      if (!parsed.success) return fail(c, 400, { error: 'invalid', issues: parsed.error.issues });
      try {
        return c.json(dispatcher.deliver(type, parsed.data as never), 202);
      } catch (err) {
        if (err instanceof NoRobotError) return fail(c, 503, { error: 'no_robot' });
        throw err;
      }
    });
  }

  // ── Mailbox: cards and questions wait there ────────────────────────────────
  // A card needs no robot: it waits until one connects.
  app.post('/show', async c => {
    const parsed = MESSAGES.show.safeParse(await readJson(c));
    if (!parsed.success) return fail(c, 400, { error: 'invalid', issues: parsed.error.issues });
    const item = inbox.addCard(parsed.data);
    return c.json({ id: item.id, status: 'inbox' as const }, 202);
  });

  app.get('/inbox', c => c.json({ items: inbox.list() }));

  app.post('/ask', async c => {
    const parsed = MESSAGES.ask.safeParse(await readJson(c));
    if (!parsed.success) return fail(c, 400, { error: 'invalid', issues: parsed.error.issues });
    let pending;
    try {
      // With no robot, nobody could answer: the caller decides another way.
      dispatcher.requireRobot();
      pending = inbox.ask(parsed.data);
    } catch (err) {
      if (err instanceof NoRobotError) return fail(c, 503, { error: 'no_robot' });
      if (err instanceof ConflictError) return fail(c, 409, { error: 'conflict' });
      throw err;
    }
    const { id, result } = pending;
    // A caller that hangs up withdraws its question.
    c.req.raw.signal.addEventListener('abort', () => inbox.cancel(id), { once: true });
    const enc = new TextEncoder();
    let beat: ReturnType<typeof setInterval> | undefined;
    let open = true;
    const body = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(enc.encode(' ')); // headers go out now
        beat = setInterval(() => open && ctrl.enqueue(enc.encode(' ')), ASK_HEARTBEAT_MS);
        void result.then(r => {
          clearInterval(beat);
          if (!open) return; // the caller already hung up
          open = false;
          ctrl.enqueue(enc.encode(JSON.stringify(r)));
          ctrl.close();
        });
      },
      cancel() {
        open = false;
        clearInterval(beat);
        inbox.cancel(id);
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
  });

  // ── Modules (EXPERIMENTAL) ──────────────────────────────────────────────────
  let modulesSeq = 0;
  const modulesCommand = async (to: RobotLink): Promise<RobotCommand> => ({
    type: 'modules',
    id: `modules-${Date.now().toString(36)}-${++modulesSeq}`,
    modules: [...(notes && own.has(to) ? [notesApp(notes.list())] : []), ...(routines && own.has(to) ? [routines.app()] : []), ...await modules.list()],
  });
  const sendModules = async (to: Iterable<RobotLink> = robots.keys()): Promise<void> => {
    for (const link of [...to]) {
      const cmd = await modulesCommand(link);
      if (robots.has(link)) link.send(cmd);
    }
  };

  app.get('/modules', async c => c.json({ modules: await modules.list() }));

  app.post('/modules', async c => {
    const parsed = ModuleInput.safeParse(await readJson(c));
    if (!parsed.success) return fail(c, 400, { error: 'invalid', issues: parsed.error.issues });
    const { view, ...input } = parsed.data;
    const module = await modules.save({ ...input, view: view ?? pendingView(input.name) });
    await sendModules();
    // A live module gets its real view right away, then every 15 minutes.
    if (module.source) void live?.refresh(id => id === module.id);
    return c.json(module, 201);
  });

  app.delete('/modules/:id', async c => {
    const id = c.req.param('id');
    if (!(await modules.remove(id))) return fail(c, 404, { error: 'not_found' });
    await sendModules();
    return c.json({ id, deleted: true as const });
  });

  // ── Status (EXPERIMENTAL) ───────────────────────────────────────────────────
  // Accepted with no robot too: hooks report status whether or not Fredo is on.
  app.post('/status', async c => {
    const parsed = MESSAGES.status.safeParse(await readJson(c));
    if (!parsed.success) return fail(c, 400, { error: 'invalid', issues: parsed.error.issues });
    const source = parsed.data.source ?? '', state = status.set(source, parsed.data.state, parsed.data);
    // The name that the program gave its conversation; to a new one, a moment later.
    if (parsed.data.state === 'thinking') for (const ms of [0, 20_000]) setTimeout(() => void titleAt(source).then(title => title && status.title(source, title)).catch(() => {}), ms).unref();
    if (parsed.data.state === 'answering') live?.worked();
    if (parsed.data.state === 'answering' || parsed.data.state === 'idle') tells?.over(parsed.data.source ?? '');
    return c.json({ state }, 202);
  });
  app.post('/step', async c => {
    const parsed = StepMessage.safeParse(await readJson(c));
    if (!parsed.success) return fail(c, 400, { error: 'invalid', issues: parsed.error.issues });
    status.step(parsed.data.source, parsed.data.doing);
    return c.json({ state: status.state }, 202);
  });
  app.post('/told', async c => {
    const parsed = ToldMessage.safeParse(await readJson(c));
    if (!parsed.success) return fail(c, 400, { error: 'invalid', issues: parsed.error.issues });
    const { source, peek } = parsed.data;
    const texts = peek ? [] : tells?.take(source) ?? [];
    return c.json({ texts, goesOn: tells?.goesOn(source) ?? false });
  });
  app.get('/status', c => c.json({ state: status.state }));

  app.post('/cancel', async c => {
    const parsed = MESSAGES.cancel.safeParse(await readJson(c));
    if (!parsed.success) return fail(c, 400, { error: 'invalid', issues: parsed.error.issues });
    if (!inbox.cancel(parsed.data.id)) return fail(c, 404, { error: 'not_found' });
    return c.json({ id: parsed.data.id, cancelled: true as const });
  });

  app.use('/ws', async (c, next) => {
    if (!isAllowedOrigin(c.req.header('origin'))) return fail(c, 403, { error: 'forbidden_origin' });
    await next();
  });

  /**
   * What the person says to a robot, and where the answer goes. A paired board keeps its own
   * while it is away (no network, or turned off), so what they asked goes on and waits for it.
   */
  interface Mouth { talk: Talk; to?: RobotLink | undefined; raw?: { send(data: Uint8Array<ArrayBuffer>): void } | undefined; missed?: Card | undefined }
  const mouths = new Map<string, Mouth>();
  /** The ones whose robot is connected, paired or not. */
  const here = new Set<Mouth>();
  const newMouth = (agent: Answers): Mouth => {
    const voice = `talk:${++voices}`;
    const mouth: Mouth = { talk: new Talk({
      answer: (said, along) => agent.answer(said.slice(0, 1000), true, along),
      show: card => { if (mouth.to) mouth.to.send(answerCommand(card)); else mouth.missed = card; },
      name: voice,
      status: state => status.set(voice, state),
      task: (id, now, said) => {
        // Cancelled: they know.
        if (!now && !said) status.finish(id);
        if (!now) status.set(id, 'idle', said ? { said: said.slice(0, 1500) } : {});
        else if (now.who) status.set(id, 'thinking', { who: now.who.slice(0, 60), own: true, ...(now.model && { model: now.model.slice(0, 60) }), ...(now.asked && { title: titleOf(now.asked), asked: now.asked.slice(0, 160) }) });
        else status.step(id, now.doing?.slice(0, 60), now.where?.slice(0, 60));
      },
      later: (card, asked) => {
        inbox.addCard({ source: 'Fredo', title: asked.slice(0, 60), subtitle: textOf(card).slice(0, 1999) });
      },
      working: now => mouth.to?.send({
        type: 'working', id: `${voice}-${++answerSeq}`, on: !!now,
        ...(now?.heard && { heard: now.heard.slice(0, 120) }), ...(now?.doing && { doing: now.doing.slice(0, 60) }), ...(now?.where && { where: now.where.slice(0, 60) }),
        ...(now?.ms !== undefined && { ms: now.ms }),
      }),
      say: async (speech, signal, tone) => {
        const { to, raw } = mouth;
        if (!(tone ? speaker?.ready : speaker?.on) || !speaker || !to || !raw || robots.get(to)?.kind !== 'device') return;
        const tell = (state: 'start' | 'end') => { if (mouth.to === to) to.send({ type: 'voice', id: `${voice}-${++answerSeq}`, state }); };
        tell('start');
        try {
          const out = paced(packet => { if (mouth.to === to) raw.send(packet as Uint8Array<ArrayBuffer>); }, signal);
          await speaker.speak(speech, out.push, signal, tone);
          await out.done();
        } finally {
          tell('end');
        }
      },
      warm: () => { if (mouth.to && robots.get(mouth.to)?.kind === 'device') speaker?.warm(); agent.ready(); },
      ...(listen && { listen }),
    }) };
    return mouth;
  };

  /**
   * One robot's conversation, here or on the local network (lan.ts). One that
   * cannot answer shows everything, but what the person does or says on it is ignored.
   */
  const robotSocket = (answers = true, who?: string): WSEvents => {
    let link: RobotLink | null = null;
    let mouth: Mouth | undefined;
    let carrier: Carrier | undefined;
    let board: Board | undefined;
    return {
      onOpen(_event, ws) {
        sockets.add(ws);
      },
      onMessage(event, ws) {
        if (typeof event.data !== 'string') {
          if (link) mouth?.talk.hear(new Uint8Array(event.data as ArrayBuffer));
          return;
        }
        let data: unknown;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }
        const parsed = RobotEvent.safeParse(data);
        if (!parsed.success) return;
        const msg = parsed.data;
        if (msg.type === 'hello') {
          if (link) return;
          const self: RobotLink = { send: (cmd: RobotCommand) => ws.send(JSON.stringify(cmd)) };
          link = self;
          robots.set(self, {
            kind: msg.robot.kind,
            ...(msg.robot.name !== undefined && { name: msg.robot.name }),
            connectedAt: new Date().toISOString(),
          });
          dispatcher.addRobot(self);
          if (agent && answers) {
            mouth = (who !== undefined && mouths.get(who)) || newMouth(agent);
            if (who !== undefined) mouths.set(who, mouth);
            mouth.to = self;
            here.add(mouth);
            mouth.raw = ws as unknown as Mouth['raw'];
          }
          if (agent && notes && answers) own.add(self);
          void modulesCommand(self).then(cmd => {
            if (link === self) self.send(cmd);
          });
          if (agent && answers) void assistantsCommand(agent).then(cmd => {
            if (link === self) self.send(cmd);
          });
          self.send(statusCommand(status.state, status.task, status.shows));
          // Before the mailbox: it says which of its questions are reminders.
          if (notes && answers && msg.robot.kind === 'device') {
            boards.add(self);
            self.send(remindersCommand(notes));
            backup?.join(carrier = self);
          }
          self.send(inboxCommand(inbox.list()));
          if (answers && msg.robot.kind === 'device') {
            const here = zone();
            if (here) self.send({ type: 'clock', id: `clock-${Date.now().toString(36)}`, zone: here });
            const { version, build } = msg.robot;
            board = {
              send: cmd => self.send(cmd), who: who ?? '', busy: () => !!mouth?.talk.busy,
              ...(version !== undefined && build !== undefined && { has: { version, build } }),
            };
            updates?.join(board);
            networks?.join(board);
          }
          const url = msg.robot.kind === 'device' ? away?.() : undefined;
          if (url !== undefined) self.send(relayCommand(url));
          mouth?.talk.again();
          if (mouth?.missed) self.send(answerCommand(mouth.missed));
          if (mouth) mouth.missed = undefined;
        } else if (link && msg.type === 'seen') {
          status.seen();
        } else if (link && !answers) {
          link.send(inboxCommand(inbox.list())); // it may have taken the item off its screen
        } else if (link && msg.type === 'answer') {
          inbox.answer(msg.id, msg.approved, msg.choice);
        } else if (link && msg.type === 'reminder') {
          try {
            notes?.settle(msg.id, msg.due, msg.missed);
          } catch (err) {
            console.error('notes:', (err as Error).message); // the board says it again
          }
        } else if (link && (msg.type === 'recording' || msg.type === 'piece')) {
          try {
            const told = msg.type === 'recording' ? meetings?.offer(msg) : meetings?.piece(msg);
            if (told) link.send({ ...told, id: `recording-${Date.now().toString(36)}` });
          } catch (err) {
            console.error('meetings:', (err as Error).message); // a full disk: the board keeps it and tries later
          }
        } else if (carrier && msg.type === 'backup') {
          try {
            backup?.told(carrier, msg);
          } catch (err) {
            console.error('backup:', (err as Error).message); // when it connects again
          }
        } else if (board && msg.type === 'update') {
          updates?.told(board, msg);
        } else if (board && msg.type === 'network') {
          networks?.told(msg);
        } else if (link && msg.type === 'restarted') {
          console.error(`the board started again: ${msg.why} after ${msg.after} s${msg.at.length ? `, at ${msg.at.join(' ')}` : ''}`);
          inbox.addCard({
            source: 'Fredo', title: 'Me reinicié solo',
            subtitle: { stuck: 'Me había trabado.', crash: 'Tuve una falla.', power: 'Me faltó energía un momento.' }[msg.why]
              + (msg.recording ? ' Estaba grabando: guardé hasta unos segundos antes.' : ' Ya estoy funcionando de nuevo.'),
          });
        } else if (link && msg.type === 'battery') {
          try {
            if (batteryFile) keepNotes(batteryFile, msg.notes);
          } catch (err) {
            console.error('battery:', (err as Error).message);
          }
        } else if (link && msg.type === 'forget') {
          try {
            notes?.forget(msg.id);
          } catch (err) {
            console.error('notes:', (err as Error).message);
            void sendModules([link]); // it is still there
          }
        } else if (link && own.has(link) && msg.type === 'routine') {
          let done = false;
          try {
            done = !!routines?.act(msg.act, msg.id);
          } catch (err) {
            console.error('routines:', (err as Error).message);
          }
          if (!done) void sendModules([link]); // it is as it was
        } else if (link && msg.type === 'dismiss') {
          inbox.dismiss(msg.id);
        } else if (link && msg.type === 'priority') {
          inbox.setPriority(msg.source, msg.on);
        } else if (link && msg.type === 'talk') {
          if (msg.state === 'end') void mouth?.talk.end(msg.task, msg.to, msg.effort);
          else if (msg.state === 'hush') mouth?.talk.hush();
          else if (msg.state === 'stop') mouth?.talk.stop(msg.task);
          else if (msg.state === 'done') msg.task && status.finish(msg.task);
          else mouth?.talk.cancel();
        } else if (link && msg.type === 'assistant') {
          void agent?.change({ selected: msg.id });
        } else if (link && msg.type === 'hand') {
          hands?.choose(msg.id);
        }
      },
      onClose(_event, ws) {
        sockets.delete(ws);
        // Not if it is already back, on another connection.
        if (mouth && mouth.to === link) {
          mouth.to = mouth.raw = undefined;
          here.delete(mouth);
          mouth.talk.cancel();
          mouth.talk.hush();
          if (who === undefined) mouth.talk.stop();
          else if (!mouth.talk.busy && !mouth.missed) mouths.delete(who);
        }
        if (!link) return;
        dispatcher.removeRobot(link);
        robots.delete(link);
        boards.delete(link);
        if (carrier) backup?.leave(carrier);
        if (board) updates?.leave(board);
        if (board) networks?.leave(board);
        board = undefined;
        own.delete(link);
        link = null;
      },
    };
  };
  // With a key, any program here could pass for a robot and approve its own
  // request: only one that has the key answers. Boards prove theirs in lan.ts.
  const holdsKey = appKey ? keyCheck(appKey) : () => true;
  app.get('/ws', upgradeWebSocket(c => robotSocket(holdsKey(c.req.header('authorization')))));

  /** Close every robot socket (on shutdown, so the server can stop). */
  const closeSockets = () => {
    for (const ws of sockets) ws.close(1001, 'hub shutting down');
    sockets.clear();
    for (const { talk } of mouths.values()) talk.stop();
  };

  /** On the board they have with them; whether there is one, and free. */
  const sample = (speech: Speech, tone: Tone) =>
    [...here].some(m => m.to && robots.get(m.to)?.kind === 'device' && m.talk.sample(speech, tone));
  return { app, injectWebSocket, closeSockets, live, robotSocket, sample };
}

let voices = 0;
let answerSeq = 0;
const answerCommand = (card: Card): RobotCommand => ({
  type: 'view',
  id: `answer-${Date.now().toString(36)}-${++answerSeq}`,
  view: card.view,
  ...(card.fallback && { fallback: card.fallback.view }),
  ...(card.map && { map: card.map }),
});

let inboxSeq = 0;
const inboxCommand = (items: InboxItem[]): RobotCommand => ({
  type: 'inbox',
  id: `inbox-${Date.now().toString(36)}-${++inboxSeq}`,
  items,
});

const relayCommand = (url: string | null): RobotCommand => ({ type: 'relay', id: `relay-${Date.now().toString(36)}`, url });

let remindersSeq = 0;
const remindersCommand = (notes: Notes): RobotCommand => ({
  type: 'reminders',
  id: `reminders-${Date.now().toString(36)}-${++remindersSeq}`,
  items: notes.next(),
});

let statusSeq = 0;
const statusCommand = (state: StatusState, task?: Task, works: Work[] = []): RobotCommand => ({
  type: 'status',
  id: `status-${Date.now().toString(36)}-${++statusSeq}`,
  state,
  ...task,
  ...(works.length > 0 && { tasks: works.slice(0, 8).map(({ source, ...work }) => ({ id: source, ...work })) }),
});

export function startHub(opts: HubOptions = {}): Promise<Hub> {
  const dispatcher = new Dispatcher();
  const modules = opts.modules ?? new MemoryModuleStore();
  const status = new StatusBoard((state, task, works) => dispatcher.sync(statusCommand(state, task, works)), opts.statusTimeoutMs);
  const inbox = new Inbox(items => dispatcher.sync(inboxCommand(items)), {
    ...(opts.inboxFile !== undefined && { file: opts.inboxFile }),
  });
  const host = opts.host ?? DEFAULT_HOST;
  const liveBuild = opts.live === true ? buildView : opts.live || undefined;
  const notes = new Notes(inbox, { ...(opts.notesFile !== undefined && { file: opts.notesFile }) });
  const memory = opts.memory && new Memory(opts.memory);
  const routines = new Routines(inbox, { notes, ...(opts.routinesFile !== undefined && { file: opts.routinesFile }) });
  const voice = opts.voice && new Voice(opts.voice);
  const scribe = opts.scribe && new Scribe(opts.scribe);
  const write = async (raw: string, audio: string) => {
    if (scribe?.ready) {
      try { return await scribe.transcribe(audio); } catch (err) { console.error('scribe:', (err as Error).message.slice(-500)); }
    }
    return transcribe(raw);
  };
  const meetings = opts.meetings && new Meetings(inbox, { remind: memo => notes.apply(memo, 'es').did === 'saved', transcribe: write, ...opts.meetings });
  const watch = new Watch(inbox, { missed: () => notes.missed(), ...opts.watch, ...(voice && { voice }) });
  const phone: Phone = (text, lost) => watch.ring(text, () => void inbox.addCard({ source: 'Fredo', ...lost }));
  const leaves = new Leaves(inbox, opts.leaveFile);
  const hands = opts.hands && new Hands(inbox, opts.hands);
  // What they say to an agent that is working. It waits for the end of its step.
  const tells = new Tells({
    ...(opts.toldFile !== undefined && { file: opts.toldFile }),
    lost: (who, text) => void inbox.addCard({ source: 'Fredo', title: `No le llegó a ${who}`.slice(0, 60), subtitle: `Terminó antes de oírlo: «${text}»`.slice(0, 1900) }),
  });
  const others: Others = {
    working: () => status.working(),
    tell: (source, who, text) => { tells.add(source, who, text); return true; },
    over: source => tells.over(source),
    asking: source => inbox.list().some(item => item.kind === 'ask' && item.source === source),
  };
  const answering = opts.assistant === true ? (changed: () => void) => assistant(undefined, undefined, undefined, changed, undefined, notes, phone, memory, opts.appKey ? keyCheck(opts.appKey) : undefined, leaves.allow, others, undefined, undefined, undefined, routines, hands) : opts.assistant || undefined;
  const backup = memory && new Backup(memory, notes, {
    ...(opts.backupFile !== undefined && { file: opts.backupFile }),
    restored: () => void inbox.addCard({ source: 'Fredo', title: 'Recuperé tu memoria', subtitle: 'Traje lo que sabía de ti y tus notas.' }),
  });
  const updates = opts.updates && new Updates(inbox, opts.updates);
  const networks = opts.appKey ? new Networks() : undefined;
  if (updates) {
    const others = inbox.acted;
    inbox.acted = id => { if (!updates.acted(id)) others(id); };
  }
  let relay: Relay | undefined;
  const { app, injectWebSocket, closeSockets, live, robotSocket, sample } =
    createApp(dispatcher, modules, status, inbox, opts.robotDir, host === DEFAULT_HOST ? answering : undefined, liveBuild, opts.appKey, opts.listen, voice, () => relay?.look().available ? relay.url : undefined, notes, meetings, memory, backup, updates, networks, tells, opts.batteryFile, routines, hands);
  if (memory && backup) {
    const before = notes.changed;
    notes.changed = () => { before(); backup.touch(); };
    memory.changed = () => backup.touch();
    memory.copied = () => backup.at;
  }
  live?.start();
  if (opts.appKey) app.route('/', person(inbox, opts.appKey)).route('/', notes.routes(opts.appKey)).route('/', leaves.routes(opts.appKey)).route('/', routines.routes(opts.appKey));
  if (hands && opts.appKey) app.route('/', hands.routes(opts.appKey));
  if (memory && opts.appKey) app.route('/', memory.routes(opts.appKey));
  if (voice && opts.appKey) app.route('/', voice.routes(opts.appKey, sample));
  if (meetings && opts.appKey) app.route('/', meetings.routes(opts.appKey));
  if (scribe && opts.appKey) app.route('/', scribe.routes(opts.appKey));
  if (updates && opts.appKey) app.route('/', updates.routes(opts.appKey));
  if (networks && opts.appKey) app.route('/', networks.routes(opts.appKey));
  app.route('/', watch.routes(opts.appKey));
  const lan = opts.lan && new Lan(who => robotSocket(true, who), { ...opts.lan, changed: () => relay?.refresh() });
  if (lan && opts.relay && opts.appKey) {
    relay = new Relay({ keys: () => lan.keys(), port: () => lan.port }, opts.relay, () => dispatcher.sync(relayCommand(relay!.url)));
    app.route('/', relay.routes(opts.appKey));
    relay.refresh();
  }
  if (lan) {
    // Answers once the robot that shows the code is connected.
    app.post('/pair', async c => {
      const body = await readJson(c) as { code?: unknown } | undefined;
      const code = typeof body?.code === 'string' ? cleanCode(body.code) : '';
      if (code.length !== 10) return c.json({ error: 'invalid' }, 400);
      let id: string | null;
      try {
        id = await lan.pair(code);
      } catch (err) {
        if (err instanceof LocalNetworkError) return c.json({ error: 'local_network' }, 503);
        throw err;
      }
      return id ? c.json({ id }) : c.json({ error: 'timeout' }, 408);
    });
    app.get('/pair', async c => {
      const robots = lan.paired();
      // Only when it would explain a missing robot: the first try makes macOS ask.
      const missing = robots.length > 0 && !robots.some(r => r.connected);
      return c.json({ robots, blocked: missing && !(await lan.reachesNetwork()) });
    });
    app.delete('/pair', c => c.json({ forgotten: lan.forget() }));
    app.delete('/pair/:id', c => {
      const forgotten = lan.forget(c.req.param('id'));
      return forgotten ? c.json({ forgotten }) : c.json({ error: 'not_found' }, 404);
    });
    lan.start().catch(err => console.error(`Fredo no pudo abrir la red local: ${err.message}`));
  }
  return new Promise(resolve => {
    let server: ServerType;
    server = serve({ fetch: app.fetch, port: opts.port ?? DEFAULT_PORT, hostname: host }, info => {
      const url = `http://${host}:${info.port}`;
      resolve({
        url,
        port: info.port,
        dispatcher,
        modules,
        status,
        inbox,
        tells,
        lan,
        watch,
        close: () =>
          new Promise<void>(done => {
            watch.close();
            routines.close();
            notes.close();
            memory?.close();
            backup?.close();
            updates?.close();
            meetings?.close();
            scribe?.close();
            voice?.close();
            hands?.end();
            inbox.close();
            tells.close();
            status.close();
            live?.close();
            closeSockets();
            relay?.close();
            lan?.close();
            if ('closeAllConnections' in server) server.closeAllConnections();
            server.close(() => done());
          }),
      });
    });
    injectWebSocket(server);
  });
}
