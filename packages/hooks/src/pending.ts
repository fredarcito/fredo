// Asks the PermissionRequest hook has open, one empty file per ask id under
// <tmp>/fredo-claude-code/<session>/. The withdraw hook reads them when the
// session moves on (Stop, UserPromptSubmit), because Claude Code does not stop
// the PermissionRequest hook when the user answers in the terminal.

import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 128) || 'unknown';

function dirFor(sessionId: string | undefined, root = process.env.FREDO_STATE_DIR ?? tmpdir()): string {
  return join(root, 'fredo-claude-code', safe(sessionId ?? 'unknown'));
}

export function addPending(sessionId: string | undefined, id: string): void {
  const dir = dirFor(sessionId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, safe(id)), '');
}

export function removePending(sessionId: string | undefined, id: string): void {
  rmSync(join(dirFor(sessionId), safe(id)), { force: true });
}

export function listPending(sessionId: string | undefined): string[] {
  try {
    return readdirSync(dirFor(sessionId));
  } catch {
    return [];
  }
}
