// When each Claude Code turn started, one file per session under
// <tmp>/fredo-claude-code-turns/, holding the start time in ms. Written on
// UserPromptSubmit and read on Stop, to skip the "done" card for short turns.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 128) || 'unknown';

function fileFor(sessionId: string | undefined, root = process.env.FREDO_STATE_DIR ?? tmpdir()): string {
  return join(root, 'fredo-claude-code-turns', safe(sessionId ?? 'unknown'));
}

export function markTurnStart(sessionId: string | undefined, at = Date.now()): void {
  const file = fileFor(sessionId);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, String(at));
}

/** Start time of the current turn, or null if unknown. Clears it. */
export function takeTurnStart(sessionId: string | undefined): number | null {
  const file = fileFor(sessionId);
  try {
    const at = Number(readFileSync(file, 'utf8'));
    rmSync(file, { force: true });
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch {
    return null;
  }
}
