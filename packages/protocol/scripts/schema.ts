import { writeFileSync } from 'node:fs';
import { jsonSchemaText } from '../src/json-schema.ts';

const out = new URL('../schema/protocol.json', import.meta.url);
writeFileSync(out, jsonSchemaText());
console.log(`wrote ${out.pathname}`);
