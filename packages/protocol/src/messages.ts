// Fredo's message contract. Every caller (HTTP API, SDK, MCP, hooks) sends these
// messages to the hub, and the hub forwards them to the robots (virtual or board).
// Behavior rules live in CLAUDE.md, "Comportamiento del contrato".

import { EMOTIONS } from '@fredo/face/types';
import { ViewShape, isIconName, validateView } from '@fredo/ui';
import { z } from 'zod';

export const PROTOCOL_VERSION = 1;

export const DEFAULTS = {
  /** How long a `show` card stays before going back to neutral. */
  showDurationMs: 8000,
  /** How long an `ask` waits for an answer before resolving with `approved: null`. */
  askTimeoutMs: 120_000,
  /** A thinking or listening status that nobody updates turns itself off after this (EXPERIMENTAL). */
  statusTimeoutMs: 600_000,
} as const;

const text = z.string().min(1);
const source = z
  .string()
  .min(1)
  .max(64)
  .optional()
  .describe('Who sends the message (e.g. "claude-code"). Queued messages of the same type and source keep only the last one.');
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
    .default(DEFAULTS.showDurationMs)
    .describe('ms before going back to neutral; null keeps it until the next message. A tap closes it.'),
});

export const AskMessage = z.object({
  source,
  id: z.string().min(1).max(128).optional().describe('Caller-chosen id, so the caller can `cancel` it. The hub assigns one if omitted.'),
  label: z.string().optional(),
  title: text,
  detail: z.string().optional(),
  timeoutMs: z
    .number()
    .int()
    .positive()
    .default(DEFAULTS.askTimeoutMs)
    .describe('ms from reception until the ask resolves with approved: null, reason: "timeout".'),
});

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

export const ModuleInput = z
  .object({
    id: moduleId.optional().describe('Default: made from the name ("Bitcoin price" → "bitcoin-price").'),
    name: z.string().min(1).max(24).describe('Shown under the app in the dial.'),
    icon: z
      .string()
      .refine(isIconName, 'Unknown icon; use a Lucide name in kebab-case (lucide.dev/icons).')
      .optional()
      .describe('Lucide icon name for the dial, e.g. "bitcoin".'),
    monogram: z.string().min(1).max(2).optional().describe('One or two letters, used when there is no icon.'),
    mood,
    view: ViewSpec,
  })
  .describe('EXPERIMENTAL. A saved view: an app in the dial.');
export type ModuleInput = z.output<typeof ModuleInput>;
/** What a caller sends to save a module. */
export type ModuleInputBody = z.input<typeof ModuleInput>;

export const Module = ModuleInput.extend({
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

export const StatusMessage = z
  .object({
    source,
    state: z
      .enum(STATUS_STATES)
      .describe(
        'thinking: an arc turns on the rim of Fredo\'s head. listening: bars move on both sides. answering: happy closed eyes for a moment, then rest. alert: a dot that pulses until someone taps the head. idle: this source is done.',
      ),
  })
  .describe(
    'EXPERIMENTAL. What the agent is doing, drawn on Fredo\'s head without covering the screen. The hub combines every source (alert > listening > thinking); thinking and listening turn off by themselves after 10 minutes without news.',
  );

export const CancelMessage = z.object({
  source,
  id: text.describe('Id of the ask to withdraw (pending or queued).'),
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

export const RobotCommand = z.discriminatedUnion('type', [
  ShowMessage.extend({ type: z.literal('show'), ...envelope }),
  AskMessage.extend({ type: z.literal('ask'), ...envelope }),
  RingMessage.extend({ type: z.literal('ring'), ...envelope }),
  ListMessage.extend({ type: z.literal('list'), ...envelope }),
  RecordMessage.extend({ type: z.literal('record'), ...envelope }),
  FocusMessage.extend({ type: z.literal('focus'), ...envelope }),
  FaceMessage.extend({ type: z.literal('face'), ...envelope }),
  ClearMessage.extend({ type: z.literal('clear'), ...envelope }),
  CancelMessage.extend({ type: z.literal('cancel'), ...envelope }),
  ViewMessage.extend({ type: z.literal('view'), ...envelope }),
  z
    .object({ type: z.literal('status'), ...envelope, state: z.enum(STATUS_STATES) })
    .describe('EXPERIMENTAL. The combined status of every agent, sent on connect and whenever it changes. Not a screen message.'),
  z
    .object({ type: z.literal('modules'), ...envelope, modules: z.array(Module) })
    .describe('EXPERIMENTAL. Every saved module, sent on connect and whenever they change. Not a screen message.'),
]);
export type RobotCommand = z.output<typeof RobotCommand>;
export type RobotCommandOf<T extends MessageType> = Extract<RobotCommand, { type: T }>;
/** Commands that change the screen (everything but the `modules` and `status` syncs). */
export type ScreenCommand = Exclude<RobotCommand, { type: 'modules' | 'status' }>;

// ── Robot → hub ───────────────────────────────────────────────────────────────

export const HelloEvent = z.object({
  type: z.literal('hello'),
  protocol: z.number().int(),
  robot: z.object({
    kind: z.enum(['virtual', 'device']),
    name: z.string().optional(),
  }),
});

export const AnswerEvent = z.object({
  type: z.literal('answer'),
  id: text,
  approved: z.boolean(),
});

/** EXPERIMENTAL. The person tapped Fredo's head while it showed an alert. */
export const SeenEvent = z.object({ type: z.literal('seen') });

export const RobotEvent = z.discriminatedUnion('type', [HelloEvent, AnswerEvent, SeenEvent]);
export type RobotEvent = z.output<typeof RobotEvent>;

// ── Hub → caller (HTTP responses) ─────────────────────────────────────────────

export const AskResult = z.object({
  id: text,
  approved: z.boolean().nullable().describe('null = no decision. Never treat it as approved or denied.'),
  reason: z.enum(['timeout', 'cancelled', 'superseded']).optional(),
});
export type AskResult = z.output<typeof AskResult>;

export const Delivery = z.object({
  id: text,
  status: z.enum(['shown', 'queued']).describe('queued: an ask is pending; shown once it is answered.'),
});
export type Delivery = z.output<typeof Delivery>;

export const CancelResult = z.object({ id: text, cancelled: z.literal(true) });
export type CancelResult = z.output<typeof CancelResult>;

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
