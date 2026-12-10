// Fredo's message contract. Every caller (HTTP API, SDK, MCP, hooks) sends these
// messages to the hub, and the hub forwards them to the robots (virtual or board).
// Behavior rules live in CLAUDE.md, "Comportamiento del contrato".

import { EMOTIONS } from '@fredo/face/types';
import { z } from 'zod';

export const PROTOCOL_VERSION = 1;

export const DEFAULTS = {
  /** How long a `show` card stays before going back to neutral. */
  showDurationMs: 8000,
  /** How long an `ask` waits for an answer before resolving with `approved: null`. */
  askTimeoutMs: 120_000,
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
]);
export type RobotCommand = z.output<typeof RobotCommand>;
export type RobotCommandOf<T extends MessageType> = Extract<RobotCommand, { type: T }>;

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

export const RobotEvent = z.discriminatedUnion('type', [HelloEvent, AnswerEvent]);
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

export const ErrorResult = z.object({
  error: z.enum(['invalid', 'no_robot', 'not_found', 'conflict', 'unsupported_media_type', 'forbidden_origin']),
  issues: z.array(z.unknown()).optional(),
});
export type ErrorResult = z.output<typeof ErrorResult>;
