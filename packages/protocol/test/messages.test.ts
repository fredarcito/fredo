import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AskResult, DEFAULTS, MESSAGES, MESSAGE_TYPES, RobotCommand, RobotEvent, jsonSchemaText,
  type MessageInput, type MessageType,
} from '../src/index.ts';

const EXAMPLES: { [T in MessageType]: MessageInput<T> } = {
  show: { title: 'Build listo', subtitle: 'main · hace 2 min' },
  ask: { label: 'CLAUDE CODE', title: '¿Aprobar?', detail: 'npm run deploy', source: 'claude-code' },
  ring: { value: 0.68, label: 'tokens de hoy' },
  list: { title: 'Hoy', items: [{ time: '10:00', label: 'Daily' }, { time: '12:30', label: 'Almuerzo', dim: true }] },
  record: { action: 'start' },
  focus: { seconds: 1500, label: 'Deep work' },
  face: { emotion: 'happy', back: 'neutral', ms: 1400 },
  clear: {},
  cancel: { id: 'ask-1' },
};

describe('messages', () => {
  it.each(MESSAGE_TYPES)('%s example validates', type => {
    expect(MESSAGES[type].safeParse(EXAMPLES[type]).success).toBe(true);
  });

  it('applies the contract defaults', () => {
    expect(MESSAGES.show.parse({ title: 'x' }).duration).toBe(DEFAULTS.showDurationMs);
    expect(MESSAGES.show.parse({ title: 'x', duration: null }).duration).toBeNull();
    expect(MESSAGES.ask.parse({ title: 'x' }).timeoutMs).toBe(DEFAULTS.askTimeoutMs);
    expect(DEFAULTS).toEqual({ showDurationMs: 8000, askTimeoutMs: 120_000 });
  });

  it('rejects invalid bodies', () => {
    expect(MESSAGES.show.safeParse({}).success).toBe(false);
    expect(MESSAGES.ring.safeParse({ value: 1.5 }).success).toBe(false);
    expect(MESSAGES.list.safeParse({ title: 'x', items: [] }).success).toBe(false);
    expect(MESSAGES.face.safeParse({ emotion: 'bored' }).success).toBe(false);
    expect(MESSAGES.ask.safeParse({ title: 'x', timeoutMs: 0 }).success).toBe(false);
    expect(MESSAGES.cancel.safeParse({}).success).toBe(false);
  });

  it('wraps every message as a robot command', () => {
    for (const type of MESSAGE_TYPES) {
      const cmd = RobotCommand.parse({ ...MESSAGES[type].parse(EXAMPLES[type]), type, id: 'm1' });
      expect(cmd.type).toBe(type);
    }
  });

  it('parses robot events', () => {
    expect(RobotEvent.parse({ type: 'answer', id: 'a', approved: true }).type).toBe('answer');
    expect(RobotEvent.parse({ type: 'hello', protocol: 1, robot: { kind: 'virtual' } }).type).toBe('hello');
    expect(RobotEvent.safeParse({ type: 'answer', id: 'a', approved: null }).success).toBe(false);
  });

  it('allows a null decision only with no approval', () => {
    expect(AskResult.parse({ id: 'a', approved: null, reason: 'timeout' }).approved).toBeNull();
  });
});

describe('json schema', () => {
  it('schema/protocol.json is up to date (npm run schema)', () => {
    const file = readFileSync(new URL('../schema/protocol.json', import.meta.url), 'utf8');
    expect(file).toBe(jsonSchemaText());
  });
});
