// Fredo's message contract. Every caller (HTTP API, SDK, MCP, hooks) sends these
// messages to the hub, and the hub forwards them to the robots (virtual or board).
// Behavior rules live in CLAUDE.md, "Comportamiento del contrato".

import { EMOTIONS } from '@fredo/face/types';
import { ViewShape, isIconName, validateView } from '@fredo/ui';
import { z } from 'zod';

export const PROTOCOL_VERSION = 1;

/**
 * EXPERIMENTAL. What the person says to a robot, as they say it, goes to the hub in binary
 * messages: each one is an Opus packet, mono, with this many milliseconds. A `talk` event
 * ends it. Fredo's own voice comes back the same way, between two `voice` commands.
 */
export const TALK_PACKET_MS = 60;

export const DEFAULTS = {
  /** A thinking or listening status that nobody updates turns itself off after this (EXPERIMENTAL). */
  statusTimeoutMs: 600_000,
  /** The mailbox keeps at most this many cards (questions do not count; they wait until answered). */
  inboxMax: 50,
  /** A card older than this leaves the mailbox by itself. */
  inboxMaxAgeMs: 86_400_000,
} as const;

const text = z.string().min(1);
/** How much a model thinks before it answers: the levels that Claude Code, Codex and Hermes share. */
export const Effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
export type Effort = z.output<typeof Effort>;
const source = z
  .string()
  .min(1)
  .max(64)
  .optional()
  .describe('Who sends the message (e.g. "claude-code"). In the mailbox, a card with the same source and title replaces the older one; the person can mark a source as "always first".');
const emotion = z.enum(EMOTIONS);

// ── Messages (what callers send) ──────────────────────────────────────────────

export const ShowMessage = z.object({
  source,
  title: text,
  subtitle: z.string().optional(),
  duration: z
    .number()
    .int()
    .positive()
    .nullable()
    .optional()
    .describe('Ignored since the mailbox: a card waits there until the person opens it, and a tap closes it. Kept so older callers still validate.'),
}).describe('A card. It goes to the mailbox: it never covers the screen; Fredo calls for attention and the person opens it when they want.');

export const AskMessage = z.object({
  source,
  id: z.string().min(1).max(128).optional().describe('Caller-chosen id, so the caller can `cancel` it. The hub assigns one if omitted.'),
  label: z.string().optional(),
  title: text,
  detail: z.string().optional(),
  options: z
    .array(z.string().min(1).max(60))
    .min(2)
    .max(4)
    .optional()
    .describe('Optional. 2–4 choices shown as buttons instead of approve/deny. The answer has approved: true and choice: the tapped one.'),
  timeoutMs: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Optional. ms from reception until the ask resolves with approved: null, reason: "timeout". Default: no limit, it waits in the mailbox until answered or cancelled.'),
}).describe('A question, such as an approval or a permission. It opens on the robot by itself and waits at the top of the mailbox until the person answers or the caller cancels it.');

export const RingMessage = z.object({
  source,
  value: z.number().min(0).max(1),
  label: z.string().optional(),
});

export const ListItem = z.object({
  time: z.string(),
  label: text,
  dim: z.boolean().optional(),
});

export const ListMessage = z.object({
  source,
  title: text,
  items: z.array(ListItem).min(1),
});

export const RecordMessage = z.object({
  source,
  action: z.enum(['start', 'stop']).describe('start shows the recording screen with a running clock; stop goes back to neutral.'),
});

export const FocusMessage = z.object({
  source,
  seconds: z.number().int().nonnegative().describe('Countdown length; the robot counts down by itself.'),
  label: z.string().optional(),
});

export const FaceMessage = z.object({
  source,
  emotion,
  back: emotion.optional().describe('If set, react: show `emotion` for `ms`, then go back to this emotion.'),
  ms: z.number().int().positive().optional(),
});

export const ClearMessage = z.object({ source });

// ── Views and modules (EXPERIMENTAL) ─────────────────────────────────────────
// A view is composed from @fredo/ui's catalog. The data is fixed in the view.

/** A view checked against the catalog; each problem is reported at its path. */
export const ViewSpec = ViewShape.superRefine((input, ctx) => {
  const result = validateView(input);
  if (result.ok) return;
  for (const issue of result.issues) ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
});

const mood = emotion
  .optional()
  .describe("Fredo's mood for the view: the small eyes above it show it while the view is already on screen (e.g. playful for a joke). Default: from the view (a delta up → happy, down → worried; else neutral).");

export const ViewMessage = z
  .object({
    source,
    view: ViewSpec,
    mood,
    progress: z
      .number()
      .min(0)
      .max(1)
      .optional()
      .describe('Optional progress, 0..1: an arc along the rim of Fredo\'s small head above the view (e.g. a download or a countdown). Send the view again to move it.'),
  })
  .describe('EXPERIMENTAL. Show a view. It stays until the next message, a clear, or a long press on the robot.');

const moduleId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,47}$/, 'lowercase letters, digits and dashes, up to 48')
  .describe('Saving with an existing id replaces that module.');

/**
 * EXPERIMENTAL. Where a module's data comes from. The hub rebuilds its view at
 * start and every 15 minutes; the robot only ever receives views.
 */
export const ModuleSource = z
  .union([
    z.object({
      weather: z
        .object({
          city: z.string().min(1).max(60).optional().describe('Default: located by the hub\'s IP address.'),
          country: z
            .string()
            .regex(/^[A-Z]{2}$/, 'ISO 3166-1 alpha-2 code, e.g. "UY"')
            .optional()
            .describe('ISO country code that narrows the city, e.g. "UY".'),
        })
        .strict()
        .describe('Current weather from Open-Meteo: temperature, sky, high and low, humidity.'),
    }).strict(),
    z.object({
      usage: z
        .object({})
        .strict()
        .describe('What is left of this computer\'s Claude and Codex plans: the 5-hour window and the week. Suggested icon: "gauge".'),
    }).strict(),
    z.object({
      price: z
        .object({ pair: z.string().regex(/^[A-Z0-9]{2,10}-[A-Z]{3,5}$/, 'a pair of Coinbase, e.g. "BTC-USD"').describe('e.g. "BTC-USD", "ETH-EUR".') })
        .strict()
        .describe('What a currency costs now and how it moved in 24 hours, from Coinbase. Suggested icon: "bitcoin".'),
    }).strict(),
  ])
  .describe('EXPERIMENTAL. Live data: the hub rebuilds the view every 15 minutes.');
export type ModuleSource = z.output<typeof ModuleSource>;

const moduleFields = {
    id: moduleId.optional().describe('Default: made from the name ("Bitcoin price" → "bitcoin-price").'),
    name: z.string().min(1).max(24).describe('Shown under the app in the dial.'),
    icon: z
      .string()
      .refine(isIconName, 'Unknown icon; use a Lucide name in kebab-case (lucide.dev/icons).')
      .optional()
      .describe('Lucide icon name for the dial, e.g. "bitcoin".'),
    monogram: z.string().min(1).max(2).optional().describe('One or two letters, used when there is no icon.'),
    mood,
    source: ModuleSource.optional(),
};

export const ModuleInput = z
  .object({ ...moduleFields, view: ViewSpec.optional().describe('Required unless there is a source.') })
  .refine(m => m.view !== undefined || m.source !== undefined, { message: 'A module needs a view or a source.', path: ['view'] })
  .describe('EXPERIMENTAL. A saved view: an app in the dial.');
export type ModuleInput = z.output<typeof ModuleInput>;
/** What a caller sends to save a module. */
export type ModuleInputBody = z.input<typeof ModuleInput>;

export const Module = z.object({
  ...moduleFields,
  view: ViewSpec,
  id: moduleId,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Module = z.output<typeof Module>;

/** "Precio de Bitcoin" → "precio-de-bitcoin". */
export const moduleIdFrom = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/, '') || 'module';

export const STATUS_STATES = ['thinking', 'listening', 'answering', 'alert', 'idle'] as const;
export type StatusState = (typeof STATUS_STATES)[number];

const short = (what: string) => z.string().trim().min(1).max(60).optional().describe(what);
/** Who thinks, and what about. */
const task = {
  who: short('Who is working, by name: "Claude Code". Without it, only the gears turn.'),
  where: short('Where: the project, for example.'),
  doing: short('What it does now, in a few words: "Running the tests". Never a command or anything secret.'),
};

export const StatusMessage = z
  .object({
    source,
    state: z
      .enum(STATUS_STATES)
      .describe(
        'thinking: an arc turns on the rim of Fredo\'s head. listening: bars move on both sides. answering: happy closed eyes for a moment, then rest. alert: a dot that pulses until someone taps the head. idle: this source is done.',
      ),
    ...task,
  })
  .describe(
    'EXPERIMENTAL. What the agent is doing, drawn on Fredo\'s head without covering the screen. The hub combines every source (alert > listening > thinking) and, while they think, tells under the head about the one with the latest news; thinking and listening turn off by themselves after 10 minutes without news.',
  );

/** For the agents' hooks: what a source that is already thinking does now; without `doing`, that ended. */
export const StepMessage = z.object({ source: z.string().min(1).max(64), doing: task.doing });

/** For the agents' hooks: what the person told that source by voice while it works. `peek`: leaves it there. */
export const ToldMessage = z.object({ source: z.string().min(1).max(64), peek: z.boolean().optional() });

export const CancelMessage = z.object({
  source,
  id: text.describe('Id of the ask to withdraw from the mailbox.'),
});

export const MESSAGES = {
  show: ShowMessage,
  ask: AskMessage,
  ring: RingMessage,
  list: ListMessage,
  record: RecordMessage,
  focus: FocusMessage,
  face: FaceMessage,
  clear: ClearMessage,
  cancel: CancelMessage,
  view: ViewMessage,
  status: StatusMessage,
} as const;

export type MessageType = keyof typeof MESSAGES;
export const MESSAGE_TYPES = Object.keys(MESSAGES) as MessageType[];
/** What a caller may send (defaults optional). */
export type MessageInput<T extends MessageType> = z.input<(typeof MESSAGES)[T]>;
/** A validated message (defaults applied). */
export type Message<T extends MessageType> = z.output<(typeof MESSAGES)[T]>;

// ── Hub → robot ───────────────────────────────────────────────────────────────

const envelope = {
  id: text.describe('Message id. For ask and cancel, the ask id.'),
};

// ── Mailbox ───────────────────────────────────────────────────────────────────
// Cards (show) and questions (ask) wait in the hub's mailbox; the robot gets the
// whole mailbox, in order, and opens an item when the person taps it.

export const InboxItem = z.object({
  id: text,
  kind: z.enum(['show', 'ask']),
  source: z.string().optional(),
  title: text,
  /** show */
  subtitle: z.string().optional(),
  /** show: a second button, with this label. Only the hub's own cards have it; a tap comes back as an `answer`. */
  action: z.string().optional(),
  /** ask */
  label: z.string().optional(),
  detail: z.string().optional(),
  options: z.array(z.string()).optional(),
  /** When it arrived (ISO). */
  at: z.string(),
  /** Its source is marked "always first". */
  priority: z.boolean(),
});
export type InboxItem = z.output<typeof InboxItem>;

/** Which copy it is. */
const backupTag = z.string().regex(/^[0-9a-f]{16}$/);
/** A recording's: when it began, and eight letters of its own. */
const recordingName = z.string().regex(/^\d{1,12}-[0-9a-f]{8}$/);

export const RobotCommand = z.discriminatedUnion('type', [
  RingMessage.extend({ type: z.literal('ring'), ...envelope }),
  ListMessage.extend({ type: z.literal('list'), ...envelope }),
  RecordMessage.extend({ type: z.literal('record'), ...envelope }),
  FocusMessage.extend({ type: z.literal('focus'), ...envelope }),
  FaceMessage.extend({ type: z.literal('face'), ...envelope }),
  ClearMessage.extend({ type: z.literal('clear'), ...envelope }),
  ViewMessage.extend({
    type: z.literal('view'),
    ...envelope,
    fallback: ViewMessage.shape.view.optional().describe('Shown instead if the view does not fit the screen.'),
    // From the hub alone: the view stays for whoever cannot show a picture.
    map: z.object({
      image: z.string().max(200_000).describe('A square JPEG of 466 pixels, in base64.'),
      title: text, subtitle: text.optional(), steps: ViewMessage.shape.view.optional(),
    }).optional(),
  }),
  z
    .object({
      type: z.literal('status'), ...envelope, state: z.enum(STATUS_STATES), ...task,
      ms: z.number().int().min(0).optional(), quiet: z.number().int().min(0).optional(), more: z.number().int().min(1).optional(),
      tasks: z.array(z.object({
        id: text, title: text.optional(), who: text, model: text.optional(), where: text.optional(), doing: text.optional(), asked: text.optional(), last: text.optional(),
        own: z.literal(true).optional(), done: z.literal(true).optional(), said: text.optional(), ms: z.number().int().min(0), quiet: z.number().int().min(0),
      })).max(8).optional(),
    })
    .describe('EXPERIMENTAL. The combined status of every agent, sent on connect and whenever it changes. While one thinks: `who`, `where` and what it is `doing`, `ms` since it began, `quiet` since its last news and how many `more` think. `tasks`: each of them, the oldest first, with its `title`, the `model` that they chose for it, what it was `asked` (only what they said to Fredo, `own`) and what it did just before; one that is `done` stays, `quiet` since then, with what it `said`, until they take it away. Not a screen message.'),
  z
    .object({ type: z.literal('modules'), ...envelope, modules: z.array(Module) })
    .describe('EXPERIMENTAL. Every saved module, sent on connect and whenever they change. Not a screen message.'),
  z
    .object({ type: z.literal('inbox'), ...envelope, items: z.array(InboxItem) })
    .describe('The mailbox, in order (questions first, then "always first" sources, then the newest), sent on connect and whenever it changes. Not a screen message.'),
  z
    .object({
      type: z.literal('assistants'), ...envelope,
      assistants: z.array(z.object({ id: text, name: text, model: text.optional() })),
      selected: text.nullable(),
      models: z.array(z.object({ id: text, who: text, name: text, current: z.literal(true).optional(), effort: Effort.optional(), efforts: z.array(Effort).optional() })).max(60).optional(),
      hands: z.array(z.object({ id: text, who: text, name: text })).max(24).optional(),
      hand: text.nullable().optional(),
    })
    .describe('EXPERIMENTAL. Who can answer what the person says, by the name they gave each one and the name of its model (if known yet), and who does now. `models`: every one that a new task can go to, with whose it is; `current`, the one that answers now; `effort`, how much it thinks if they do not say, when it is known; `efforts`, the ones it takes, if not all. `hands`: the models that can drive the computer when the person asks for something there, if it can be done, and `hand`, the one that does. Sent on connect and whenever it changes. Not a screen message.'),
  z
    .object({ type: z.literal('working'), ...envelope, on: z.boolean(), heard: text.optional(), doing: text.optional(), where: text.optional(), ms: z.number().int().min(0).optional() })
    .describe('EXPERIMENTAL. While the answer to what the person said is on its way: what was heard, then what the agent is doing, and in which project, if it tells; `ms` since they asked, to a robot that was away. Only to the robot they talked to, until one with `on` false. Not a screen message.'),
  z
    .object({ type: z.literal('relay'), ...envelope, url: z.string().nullable() })
    .describe('EXPERIMENTAL. Where the board finds this computer when it is away from home (packages/relay), or null if the person does not want that. Not a screen message.'),
  z
    .object({
      type: z.literal('reminders'), ...envelope,
      items: z.array(z.object({ id: text, source: text, title: text, options: z.array(text).length(2), due: z.number().int() })),
    })
    .describe('EXPERIMENTAL. The next reminders, so that the board rings by itself, also without the computer: `due` in seconds since 1970, `options` later and read, `id` the one of its question in the mailbox. Sent to boards on connect and whenever they change. Not a screen message.'),
  z
    .object({ type: z.literal('recording'), ...envelope, name: recordingName, have: z.number().int().min(0), kept: z.boolean().optional() })
    .describe('EXPERIMENTAL. About a meeting that the board recorded: how many bytes of it this computer has, so what to send next. `kept`: all of it, safe on its disk, and the board may delete its own. Not a screen message.'),
  z
    .object({ type: z.literal('backup'), ...envelope, give: z.literal(true).optional(), tag: backupTag.optional(), data: z.string().max(200_000).optional() })
    .describe('EXPERIMENTAL. About the copy of the memory and the notes that the board carries. With `tag` and `data`: keep this one instead. With `give`: send it. In any case the board says which one it has. Not a screen message.'),
  z
    .object({ type: z.literal('update'), ...envelope, bytes: z.number().int().positive().optional(), from: z.number().int().min(0).optional(), data: z.string().max(64 * 1024).optional() })
    .describe('EXPERIMENTAL. A new version of the board\'s own program. With `bytes`: the person wants it, and this is what it measures. With `from` and `data`: the piece the board asked for, in base64. Not a screen message.'),
  z
    .object({ type: z.literal('clock'), ...envelope, zone: z.string().max(60) })
    .describe('EXPERIMENTAL. The time zone of this computer in POSIX form ("<-05>5"), for the clock of a board. Sent as it connects. Not a screen message.'),
  z
    .object({ type: z.literal('network'), ...envelope, name: z.string().min(1).max(32), password: z.string().max(63) })
    .describe('EXPERIMENTAL. A Wi-Fi for the board to keep with the ones it knows, as the person wrote it; without a password, an open one. It joins it when it is in sight and says `network` once it has it. Not a screen message.'),
  z
    .object({ type: z.literal('voice'), ...envelope, state: z.enum(['start', 'end']) })
    .describe('EXPERIMENTAL. Fredo reads an answer aloud: its sound comes in binary messages between start and end, each one an Opus packet. Only to the robot someone talked to. Not a screen message.'),
]);
export type RobotCommand = z.output<typeof RobotCommand>;
export type RobotCommandOf<T extends MessageType> = Extract<RobotCommand, { type: T }>;
/** Commands that change the screen (everything but `voice`, `working`, `relay`, `reminders`, `recording`, `backup`, `update`, `clock`, `network` and the `modules`, `status`, `inbox` and `assistants` syncs). */
export type ScreenCommand = Exclude<RobotCommand, { type: 'modules' | 'status' | 'inbox' | 'assistants' | 'voice' | 'working' | 'relay' | 'reminders' | 'recording' | 'backup' | 'update' | 'clock' | 'network' }>;

// ── Robot → hub ───────────────────────────────────────────────────────────────

export const HelloEvent = z.object({
  type: z.literal('hello'),
  protocol: z.number().int(),
  robot: z.object({
    kind: z.enum(['virtual', 'device']),
    name: z.string().optional(),
    /** A board's program: its version, and which build of it. */
    version: z.string().max(32).optional(),
    build: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  }),
});

export const AnswerEvent = z.object({
  type: z.literal('answer'),
  id: text,
  approved: z.boolean(),
  /** A question with options: the index of the tapped one (approved is true). */
  choice: z.number().int().min(0).max(3).optional(),
});

/** EXPERIMENTAL. The person tapped Fredo's head while it showed an alert. */
export const SeenEvent = z.object({ type: z.literal('seen') });

/** The person read a card from the mailbox: it leaves the mailbox. */
export const DismissEvent = z.object({ type: z.literal('dismiss'), id: text });

/** The person marked (or unmarked) a source as "always first" in the mailbox. */
export const PriorityEvent = z.object({ type: z.literal('priority'), source: z.string(), on: z.boolean() });

/** EXPERIMENTAL. The person finished talking: the hub answers. Or it was only a tap, and forgets it. `hush`: they silenced Fredo's voice. `stop`: they do not want the answer any more. `done`: they take that task away from the robot. `task`: what they said, or stop, is only about that one (`tasks` of `status`). `to` and `effort`: which model does this new task, and how much it thinks; only for that one. */
export const TalkEvent = z.object({ type: z.literal('talk'), state: z.enum(['end', 'cancel', 'hush', 'stop', 'done']), task: z.string().min(1).max(64).optional(), to: z.string().min(1).max(200).optional(), effort: Effort.optional() });

/** EXPERIMENTAL. The person chose on the robot who answers what they say. */
export const AssistantEvent = z.object({ type: z.literal('assistant'), id: text });

/** EXPERIMENTAL. The person chose on the robot which model drives their computer. */
export const HandEvent = z.object({ type: z.literal('hand'), id: text });

/** EXPERIMENTAL. The person answered a reminder on a board, perhaps a while ago, without the computer: put off until `due` (seconds since 1970), or read (null). `missed`: nobody did, it rang long enough and comes back by itself. The board says it again until `reminders` agrees. */
export const ReminderEvent = z.object({ type: z.literal('reminder'), id: text, due: z.number().int().positive().max(8.64e12).nullable(), missed: z.boolean().optional() });

/** EXPERIMENTAL. The person deleted a note, or a reminder, in the notes app. */
export const ForgetEvent = z.object({ type: z.literal('forget'), id: text });

/** EXPERIMENTAL. What the person did to a routine or a follow-up in the robot's app, perhaps a while ago, without the computer. `now`: do it, or look at it, once more. */
export const RoutineEvent = z.object({ type: z.literal('routine'), act: z.enum(['pause', 'resume', 'forget', 'now']), id: text });

/** EXPERIMENTAL. The board has a meeting that it recorded: when it began (seconds since 1970, 0 without a clock), what it measures and how the battery went ("seconds percent cable" in each line). It offers it each time it connects, until the computer has it. */
export const RecordingEvent = z.object({
  type: z.literal('recording'), name: recordingName,
  at: z.number().int().min(0).max(8.64e12), bytes: z.number().int().positive().max(32 * 1024 * 1024), battery: z.string().max(20_000).optional(),
});

/** EXPERIMENTAL. A piece of it, in base64, in order. The sound is Opus packets of 60 ms, each after its length in two bytes. */
export const PieceEvent = z.object({ type: z.literal('piece'), name: recordingName, from: z.number().int().min(0), data: z.string().max(64 * 1024) });

/** EXPERIMENTAL. The board started again by itself: the screen or the program was `stuck`, it was a `crash`, or it ran out of `power` for a moment. `after`: seconds that it had been on. `recording`: it cut a recording. `at`: where the program was, for who fixes it. */
export const RestartedEvent = z.object({
  type: z.literal('restarted'), why: z.enum(['stuck', 'crash', 'power']), after: z.number().int().min(0), recording: z.boolean(),
  at: z.array(z.string().regex(/^[0-9a-f]{8}$/)).max(16),
});

const seconds = z.number().int().min(0);
/** EXPERIMENTAL. How the board's battery goes: a note each time its level changes, and every ten minutes without the cable, `ago` seconds ago. `span`: seconds since the note before, 0 if it had just started; `lit`: how many of them with the screen on; `slept`: with the processor asleep; `millivolts`: its voltage then. */
export const BatteryEvent = z.object({
  type: z.literal('battery'),
  notes: z.array(z.object({ ago: seconds, level: z.number().int().min(0).max(100), plugged: z.boolean(), span: seconds, lit: seconds, slept: seconds.optional(), millivolts: z.number().int().min(0).max(8191).optional() })).min(1).max(100),
});
export type BatteryEvent = z.output<typeof BatteryEvent>;

/** EXPERIMENTAL. The copy that the board carries: its tag, empty if it has none, and the copy itself if this computer asked for it. */
export const BackupEvent = z.object({ type: z.literal('backup'), tag: backupTag.or(z.literal('')), data: z.string().max(200_000).optional() });
export type BackupEvent = z.output<typeof BackupEvent>;

/** EXPERIMENTAL. The board takes a new version of its program: it wants the piece at `from`, it has it all and starts again (`done`), or it cannot (`no`), and why. With `room` it starts again to make some, and then it can. */
export const UpdateEvent = z.object({
  type: z.literal('update'), state: z.enum(['more', 'done', 'no']), from: z.number().int().min(0).optional(),
  why: z.enum(['battery', 'recording', 'playing', 'signature', 'room', 'failed']).optional(),
});

/** EXPERIMENTAL. The board keeps the Wi-Fi that `network` told it: the `id` of that message. */
export const NetworkEvent = z.object({ type: z.literal('network'), id: text });

export const RobotEvent = z.discriminatedUnion('type', [HelloEvent, AnswerEvent, SeenEvent, DismissEvent, PriorityEvent, TalkEvent, AssistantEvent, HandEvent, ReminderEvent, ForgetEvent, RoutineEvent, RecordingEvent, PieceEvent, RestartedEvent, BatteryEvent, BackupEvent, UpdateEvent, NetworkEvent]);
export type RobotEvent = z.output<typeof RobotEvent>;

// ── Hub → caller (HTTP responses) ─────────────────────────────────────────────

export const AskResult = z.object({
  id: text,
  approved: z.boolean().nullable().describe('null = no decision. Never treat it as approved or denied.'),
  choice: z.string().optional().describe('A question with options: the one the person tapped.'),
  reason: z.enum(['timeout', 'cancelled', 'superseded']).optional(),
});
export type AskResult = z.output<typeof AskResult>;

export const Delivery = z.object({
  id: text,
  status: z.enum(['shown', 'inbox']).describe('inbox: a card waiting in the mailbox. shown: on screen now.'),
});
export type Delivery = z.output<typeof Delivery>;

export const CancelResult = z.object({ id: text, cancelled: z.literal(true) });
export type CancelResult = z.output<typeof CancelResult>;

export const InboxList = z.object({ items: z.array(InboxItem) });
export type InboxList = z.output<typeof InboxList>;

export const ModuleList = z.object({ modules: z.array(Module) });
export type ModuleList = z.output<typeof ModuleList>;

export const DeleteResult = z.object({ id: text, deleted: z.literal(true) });
export type DeleteResult = z.output<typeof DeleteResult>;

export const StatusResult = z
  .object({ state: z.enum(STATUS_STATES).describe('The combined status (answering: the moment it is shown).') })
  .describe('EXPERIMENTAL.');
export type StatusResult = z.output<typeof StatusResult>;

export const ErrorResult = z.object({
  error: z.enum(['invalid', 'no_robot', 'not_found', 'conflict', 'unsupported_media_type', 'forbidden_origin']),
  issues: z.array(z.unknown()).optional(),
});
export type ErrorResult = z.output<typeof ErrorResult>;
