import raw from '../spec/face.json' with { type: 'json' };
import type { FaceSpec } from './types.ts';

/** The bundled face spec. JSON imports widen literal types, so it is cast here;
 *  test/spec.test.ts checks the shape at runtime. */
export const defaultSpec = raw as unknown as FaceSpec;
