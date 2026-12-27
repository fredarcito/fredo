// What is left of the person's Claude and Codex plans, as a view: the 5-hour
// window and the week. Each program is asked with the person's own sign-in; it
// answers from its account, so nothing is spent and no setting changes. Claude
// Code sends `/usage` with a structured report, which its docs call experimental;
// Codex answers `account/rateLimits/read` in its app-server.

import { BARE, codexAsks, query } from './programs.ts';
import type { BuiltView } from './weather.ts';

/** What is left of a window, 0 to 100, and when it is whole again. */
interface Window { left: number; until: number | undefined }
export interface Plan { hours?: Window; week?: Window }
/** Null: not installed, or not signed in to a plan. It throws when it could not tell. */
type Ask = () => Promise<Plan | null>;

const left = (used: number) => Math.min(100, Math.max(0, Math.round(100 - used)));

export const askClaude: Ask = () => query('claude', ['-p', '/usage', ...BARE], [], line => {
  if (line.type === 'result') return null;
  if (!line.usage_report) return undefined;
  const limits: { kind: string; percent: number; resets_at: string | null }[] | undefined = line.usage_report.rate_limits?.limits;
  if (!limits) throw Error('Claude Code could not read the plan');
  const of = (kind: string): Window | undefined => {
    const limit = limits.find(l => l.kind === kind);
    return limit && { left: left(limit.percent), until: limit.resets_at ? Date.parse(limit.resets_at) : undefined };
  };
  return plan(of('session'), of('weekly_all'));
});

export const askCodex: Ask = () => query('codex', ['app-server'], codexAsks('account/rateLimits/read'), line => {
  if (line.id !== 2) return undefined;
  if (line.error) return null;
  const { primary, secondary } = line.result.rateLimits;
  const of = (minutes: number): Window | undefined => {
    const window = [primary, secondary].find(w => w?.windowDurationMins === minutes);
    return window && { left: left(window.usedPercent), until: window.resetsAt ? window.resetsAt * 1000 : undefined };
  };
  return plan(of(300), of(10_080));
});

const plan = (hours: Window | undefined, week: Window | undefined): Plan | null =>
  hours || week ? { ...(hours && { hours }), ...(week && { week }) } : null;

const DAY = 24 * 60 * 60_000;
/** "23:40" within a day, else "lun 28". Nothing while the window is whole. */
function back({ left, until }: Window, now: number): string {
  if (left === 100 || !until) return ' ';
  return until - now < DAY
    ? new Date(until).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    : new Date(until).toLocaleDateString('es', { weekday: 'short', day: 'numeric' }).replace(',', '');
}

/** A column per agent: a ring with what is left of each window, and when it comes back. */
export function usageView(agents: { name: string; plan: Plan | undefined }[], now = Date.now()): BuiltView {
  const elements: BuiltView['elements'] = {};
  const add = (key: string, type: string, props: Record<string, unknown>, children: string[] = []) => {
    elements[key] = { type, props, children };
    return key;
  };
  const line = (key: string, cells: string[]) => add(key, 'stack', { direction: 'row', gap: 'sm' }, cells);
  // Green like a charged battery: it is what is left, not what was spent.
  const ring = (key: string, name: string, window: Window | undefined) => {
    if (!window) return add(key, 'label', { text: ' ' });
    const value = window.until && window.until <= now ? 100 : window.left; // it came back since the last answer
    const until = back({ ...window, left: value }, now).trim();
    return add(key, 'progressRing', { value, label: until ? `${name} · ${until}` : name, tone: value <= 20 ? 'bad' : 'good' });
  };
  if (!agents.length) {
    add('root', 'center', {}, [
      add('title', 'title', { text: 'Cuota' }),
      add('text', 'text', { text: 'Inicia sesión en Claude Code o en Codex en tu computadora.', lines: 3 }),
    ]);
    return { root: 'root', elements };
  }
  // The table is one child: the round screen gives each child of the root a width of its own.
  add('root', 'center', { align: 'center' }, [add('table', 'stack', { gap: 'sm', align: 'center' }, [
    add('title', 'title', { text: 'Te queda' }),
    line('head', agents.map(({ name }, i) => add(`n${i}`, 'label', { text: name }))),
    line('hours', agents.map(({ plan }, i) => plan ? ring(`d${i}`, '5 h', plan.hours) : add(`d${i}`, 'label', { text: 'Sin datos' }))),
    line('week', agents.map(({ plan }, i) => ring(`w${i}`, '7 d', plan?.week))),
  ])]);
  return { root: 'root', elements };
}

/** How long the last answer still counts while a program does not give another. */
const KEEP_MS = 60 * 60_000;

export class Usage {
  private readonly last = new Map<string, { plan: Plan; at: number }>();
  private readonly ask: Record<string, Ask>;

  constructor(ask: Record<string, Ask> = { Claude: askClaude, Codex: askCodex }) {
    this.ask = ask;
  }

  async view(): Promise<BuiltView> {
    const agents = await Promise.all(Object.entries(this.ask).map(async ([name, ask]) => {
      try {
        const plan = await ask();
        if (!plan) return [];
        this.last.set(name, { plan, at: Date.now() });
        return [{ name, plan }];
      } catch {
        const last = this.last.get(name);
        return [{ name, plan: last && Date.now() - last.at < KEEP_MS ? last.plan : undefined }];
      }
    }));
    return usageView(agents.flat());
  }
}
