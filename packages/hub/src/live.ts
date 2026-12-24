// Live modules (EXPERIMENTAL): a module with a `source` gets its view rebuilt by
// the hub at start and every 15 minutes, so the robot keeps receiving plain views.
// A failed refresh keeps the last good view.

import { isDeepStrictEqual } from 'node:util';
import type { Module, ModuleSource } from '@fredo/protocol';
import type { ModuleStore } from './modules.ts';
import { priceView } from './price.ts';
import { Usage } from './usage.ts';
import { weatherView, type BuiltView } from './weather.ts';

export const LIVE_EVERY_MS = 15 * 60 * 1000;
/** Asking the agents for their usage starts their programs: while they work, not more often than this. */
const USAGE_EVERY_MS = 5 * 60 * 1000;

export type BuildView = (source: ModuleSource) => Promise<BuiltView>;
const usage = new Usage();
export const buildView: BuildView = source =>
  ('usage' in source ? usage.view() : 'price' in source ? priceView(source.price.pair) : weatherView(source.weather));

/** Shown until the first refresh of a module saved with only a source. */
export const pendingView = (name: string): BuiltView => ({
  root: 'root',
  elements: {
    root: { type: 'center', props: {}, children: ['n0', 'n1'] },
    n0: { type: 'title', props: { text: name }, children: [] },
    n1: { type: 'text', props: { text: 'Actualizando…' }, children: [] },
  },
});

export class LiveModules {
  private timer: NodeJS.Timeout | undefined;
  private queue: Promise<void> = Promise.resolve();
  private usageAt = -Infinity;

  private readonly store: ModuleStore;
  /** Called after any view changed: the hub sends the dial again. */
  private readonly changed: () => void;
  private readonly build: BuildView;
  private readonly everyMs: number;

  // No parameter properties: Node runs this file with type stripping only.
  constructor(store: ModuleStore, changed: () => void, build: BuildView = buildView, everyMs = LIVE_EVERY_MS) {
    this.store = store;
    this.changed = changed;
    this.build = build;
    this.everyMs = everyMs;
  }

  start(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), this.everyMs);
    this.timer.unref();
  }

  close(): void {
    clearInterval(this.timer);
  }

  /** An agent finished a turn: less is left of its plan. */
  worked(): void {
    if (Date.now() - this.usageAt >= USAGE_EVERY_MS) void this.refresh((_, source) => 'usage' in source);
  }

  /** Rebuild every live module, or only some. Calls run one after another. */
  refresh(only: (id: string, source: ModuleSource) => boolean = () => true): Promise<void> {
    const run = async () => {
      let any = false;
      for (const m of await this.store.list()) {
        if (!m.source || !only(m.id, m.source)) continue;
        if ('usage' in m.source) this.usageAt = Date.now();
        try {
          const view = await this.build(m.source);
          if (isDeepStrictEqual(view, m.view)) continue;
          await this.store.save(inputOf(m, view));
          any = true;
        } catch {
          /* offline or the service failed: keep the last good view */
        }
      }
      if (any) this.changed();
    };
    this.queue = this.queue.then(run, run);
    return this.queue;
  }
}

function inputOf({ createdAt: _c, updatedAt: _u, ...m }: Module, view: BuiltView) {
  return { ...m, view: view as Module['view'] };
}
