// Live modules (EXPERIMENTAL): a module with a `source` gets its view rebuilt by
// the hub at start and every 15 minutes, so the robot keeps receiving plain views.
// A failed refresh keeps the last good view.

import type { Module, ModuleSource } from '@fredo/protocol';
import type { ModuleStore } from './modules.ts';
import { weatherView, type WeatherView } from './weather.ts';

export const LIVE_EVERY_MS = 15 * 60 * 1000;

export type BuildView = (source: ModuleSource) => Promise<WeatherView>;
export const buildView: BuildView = source => weatherView(source.weather);

/** Shown until the first refresh of a module saved with only a source. */
export const pendingView = (name: string): WeatherView => ({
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

  /** Rebuild every live module, or only `id`. Calls run one after another. */
  refresh(id?: string): Promise<void> {
    const run = async () => {
      let any = false;
      for (const m of await this.store.list()) {
        if (!m.source || (id && m.id !== id)) continue;
        try {
          const view = await this.build(m.source);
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

function inputOf({ createdAt: _c, updatedAt: _u, ...m }: Module, view: WeatherView) {
  return { ...m, view: view as Module['view'] };
}
