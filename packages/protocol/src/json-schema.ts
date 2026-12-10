// Builds schema/protocol.json from the zod schemas, for the firmware and any
// non-TypeScript client. Regenerate with `npm run schema -w @fredo/protocol`.

import { z } from 'zod';
import {
  AnswerEvent, AskResult, CancelResult, DeleteResult, Delivery, ErrorResult, HelloEvent, MESSAGES, MESSAGE_TYPES,
  Module, ModuleInput, ModuleList, PROTOCOL_VERSION, RobotCommand,
} from './messages.ts';

type Json = Record<string, unknown>;

function def(schema: z.ZodType, io: 'input' | 'output'): Json {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema, { io, target: 'draft-2020-12' }) as Json;
  return rest;
}

const pascal = (s: string) => s[0]!.toUpperCase() + s.slice(1);

export function buildJsonSchema(): Json {
  const $defs: Json = {};
  for (const type of MESSAGE_TYPES) $defs[`${pascal(type)}Message`] = def(MESSAGES[type], 'input');
  $defs.RobotCommand = def(RobotCommand, 'output');
  $defs.HelloEvent = def(HelloEvent, 'output');
  $defs.AnswerEvent = def(AnswerEvent, 'output');
  $defs.AskResult = def(AskResult, 'output');
  $defs.Delivery = def(Delivery, 'output');
  $defs.CancelResult = def(CancelResult, 'output');
  $defs.ErrorResult = def(ErrorResult, 'output');
  // EXPERIMENTAL: modules (POST /modules, GET /modules, DELETE /modules/:id).
  $defs.ModuleInput = def(ModuleInput, 'input');
  $defs.Module = def(Module, 'output');
  $defs.ModuleList = def(ModuleList, 'output');
  $defs.DeleteResult = def(DeleteResult, 'output');
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://usefredo.com/schema/protocol.json',
    title: 'Fredo message contract',
    description: `Protocol version ${PROTOCOL_VERSION}. *Message: bodies callers send to the hub (POST /<type>). RobotCommand: hub → robot over WebSocket. HelloEvent, AnswerEvent: robot → hub. *Result, Delivery: hub → caller.`,
    'x-protocol-version': PROTOCOL_VERSION,
    $defs,
  };
}

export const jsonSchemaText = (): string => `${JSON.stringify(buildJsonSchema(), null, 2)}\n`;
