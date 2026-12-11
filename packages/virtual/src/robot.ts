// The virtual robot's behavior: turns hub commands into Face calls, runs the
// robot-side timers (recording clock, focus countdown), keeps the mailbox and
// sends answers back. Same rules as the board: CLAUDE.md, "Comportamiento del contrato".
//
// The mailbox: cards and questions never take the screen by themselves. They
// wait in the hub's mailbox; the robot shows how many on the head and calls for
// attention like a puppy. A tap on the head opens the mailbox; an item opens on
// the face (a card, or a question with its buttons); when the mailbox closes,
// whatever was on screen before (a view, an app) comes back.

import { defaultSpec, isEmotion, type Emotion, type Face } from '@fredo/face';
import type { InboxItem, RobotCommand, RobotCommandOf, RobotEvent, StatusState } from '@fredo/protocol';
import type { AppLike, Screen } from './ui/shell.ts';
import type { ViewLike } from './ui/render.ts';
import { viewMood } from './ui/mood.ts';
import { TOKENS } from './ui/tokens.ts';

/** The part of Face the robot drives (a fake in tests). */
export type FaceLike = Pick<Face, 'show' | 'update' | 'react' | 'attention' | 'setConnected' | 'mode'>;

/** The screens around the face (EXPERIMENTAL): dial, views and the mailbox. A fake in tests. */
export interface ScreensLike {
  readonly current: Screen;
  setModules(apps: AppLike[]): void;
  /** progress (0..1) draws an arc around the small eyes; null removes it. */
  showView(view: ViewLike, progress?: number | null): void;
  /** Back to the face. */
  close(): void;
  /** The assistant's status on the head (EXPERIMENTAL); idle draws nothing. */
  setStatus?(state: 'thinking' | 'listening' | 'alert' | 'idle'): void;
  /** The mailbox badge on the head: how many items, and whether a question waits. */
  setInbox?(count: number, urgent: boolean): void;
  /** The badge's pulse, part of calling for attention. */
  pulseBadge?(): void;
  /** The mailbox as a list. */
  showInbox?(items: InboxItem[]): void;
  /** The app open now (its index in the dial), or -1. */
  appOnScreen?(): number;
  /** Open an app again (after the mailbox). */
  reopenApp?(index: number): void;
}

const TICK_MS = 1000;
const I = TOKENS.inbox;

type ViewCommand = RobotCommandOf<'view'>;
/** What is on screen: a hub command, or an item opened from the mailbox. */
type Showing = { type: RobotCommand['type'] | 'show' | 'ask'; id: string };

export class VirtualRobot {
  private readonly face: FaceLike;
  private readonly send: (event: RobotEvent) => void;
  private current: Showing | null = null;
  private ticker: ReturnType<typeof setInterval> | undefined;
  private readonly reactionMs: number;
  private hold: ReturnType<typeof setTimeout> | undefined;
  private held: RobotCommand[] = [];
  private readonly screens: ScreensLike | undefined;
  /** The combined status from the hub (EXPERIMENTAL). */
  private status: Exclude<StatusState, 'answering'> = 'idle';
  private connected = true;
  /** The mailbox, in the hub's order. */
  private inbox: InboxItem[] = [];
  private known = new Set<string>();
  /** The mailbox, or an item opened from it, is on screen. */
  private browsing = false;
  /** What comes back when the mailbox closes. */
  private under: { view: ViewCommand } | { app: number } | null = null;
  /** The view on screen, to bring it back after the mailbox. */
  private view: ViewCommand | null = null;
  private reminder: ReturnType<typeof setTimeout> | undefined;
  private reminded = 0;

  /**
   * @param reactionMs How long the answer reaction lasts (squash + react hold
   *   from face.json). Commands that arrive meanwhile wait, so the reaction is seen.
   * @param screens The dial, views and mailbox around the face (EXPERIMENTAL).
   */
  constructor(face: FaceLike, send: (event: RobotEvent) => void, reactionMs = 0, screens?: ScreensLike) {
    this.face = face;
    this.send = send;
    this.reactionMs = reactionMs;
    this.screens = screens;
  }

  /** Nothing from the hub on screen: the user may open the dial. */
  get resting(): boolean {
    return this.current === null && this.hold === undefined && !this.browsing;
  }

  /** What is on screen (type and id), or null when resting. */
  get showing(): Showing | null {
    return this.current;
  }

  /** The mailbox as the robot has it. */
  get mailbox(): readonly InboxItem[] {
    return this.inbox;
  }

  /** The mailbox (or an item from it) is open. */
  get reading(): boolean {
    return this.browsing;
  }

  /** The status mark shows on the head while nothing from the hub covers it. */
  get statusShown(): Exclude<StatusState, 'answering'> {
    return this.headInSight ? this.status : 'idle';
  }

  /** Online, and no component (card, question…) or answer reaction covers the head. */
  private get headInSight(): boolean {
    return this.connected && this.hold === undefined && (this.current === null || this.current.type === 'view');
  }

  handle(cmd: RobotCommand): void {
    this.handleCommand(cmd);
    this.syncStatus();
  }

  private handleCommand(cmd: RobotCommand): void {
    // The saved apps list changes nothing on screen by itself.
    if (cmd.type === 'modules') {
      this.screens?.setModules(cmd.modules);
      return;
    }
    if (cmd.type === 'inbox') return this.setInbox(cmd.items);
    // The status is drawn over the head, outside the screen.
    if (cmd.type === 'status') {
      if (cmd.state === 'answering') {
        this.status = 'idle';
        // A moment of happy eyes, only when the head is in sight (not behind a component).
        if (this.headInSight) this.wiggle('happy');
      } else {
        this.status = cmd.state;
      }
      return;
    }
    // While the person reads the mailbox, or an answer reaction plays, the
    // screen waits; what arrived shows afterwards, in order.
    if (this.hold !== undefined || this.browsing) {
      this.held.push(cmd);
      return;
    }
    const same = this.current?.type === cmd.type;
    this.stopTimers();
    this.current = { type: cmd.type, id: cmd.id };
    this.view = cmd.type === 'view' ? cmd : null;
    // A new message takes the screen: leave the dial, an app or a view.
    if (cmd.type !== 'view') this.screens?.close();

    switch (cmd.type) {
      case 'ring': {
        const props = { value: cmd.value, ...(cmd.label !== undefined && { label: cmd.label }) };
        if (same) this.face.update('ring', props);
        else this.face.show('ring', props);
        return;
      }
      case 'list': {
        const items = cmd.items.map(({ time, label, dim }) => ({ time, label, ...(dim !== undefined && { dim }) }));
        const props = { title: cmd.title, items };
        if (same) this.face.update('list', props);
        else this.face.show('list', props);
        return;
      }
      case 'record': {
        if (cmd.action === 'stop') return this.rest();
        let elapsed = 0;
        this.face.show('rec', { elapsed });
        this.ticker = setInterval(() => this.face.update('rec', { elapsed: ++elapsed }), TICK_MS);
        return;
      }
      case 'focus': {
        let remaining = cmd.seconds;
        const props = { remaining, ...(cmd.label !== undefined && { label: cmd.label }) };
        if (same) this.face.update('focus', props);
        else this.face.show('focus', props);
        this.ticker = setInterval(() => {
          remaining = Math.max(0, remaining - 1);
          this.face.update('focus', { remaining });
          if (remaining === 0) clearInterval(this.ticker);
        }, TICK_MS);
        return;
      }
      case 'face':
        if (cmd.back !== undefined) this.face.react(cmd.emotion, cmd.back, ...(cmd.ms !== undefined ? [cmd.ms] : []));
        else this.face.show(cmd.emotion);
        return;
      case 'clear':
        return this.rest();
      case 'view':
        // Glanceable first: the view opens at once and the small eyes above it
        // take the view's mood meanwhile (no beat to wait for).
        this.face.show(viewMood(cmd.view, cmd.mood));
        this.screens?.showView(cmd.view, cmd.progress ?? null);
        return;
    }
  }

  // ── Mailbox ─────────────────────────────────────────────────────────────────

  private setInbox(items: InboxItem[]): void {
    const arrived = items.some(i => !this.known.has(i.id));
    this.known = new Set(items.map(i => i.id));
    this.inbox = items;
    if (this.browsing) {
      const open = this.current;
      if (open && (open.type === 'show' || open.type === 'ask')) {
        // Answered on another robot, withdrawn by its sender, or gone: close it without reacting.
        if (!items.some(i => i.id === open.id)) {
          this.current = null;
          this.afterItem();
        }
      } else if (this.hold === undefined) {
        if (items.length > 0) this.screens?.showInbox?.(items);
        else this.closeInbox();
      }
    } else if (arrived) {
      this.reminded = 0;
      this.attend();
    }
    this.restartReminders();
  }

  /** Open the mailbox (a tap on the head). False if it is empty or something else holds the screen. */
  openInbox(): boolean {
    if (!this.connected || this.browsing || this.hold !== undefined || this.inbox.length === 0 || !this.screens?.showInbox) return false;
    if (this.current !== null && this.current.type !== 'view') return false;
    const app = this.current === null ? (this.screens.appOnScreen?.() ?? -1) : -1;
    this.under = this.view && this.current?.type === 'view' ? { view: this.view } : app >= 0 ? { app } : null;
    this.browsing = true;
    this.current = null;
    this.stopReminders();
    this.screens.showInbox(this.inbox);
    this.syncStatus();
    return true;
  }

  /** The person tapped an item in the mailbox: it opens on the face. */
  openItem(id: string): void {
    const item = this.inbox.find(i => i.id === id);
    if (!this.browsing || this.current !== null || this.hold !== undefined || !item) return;
    this.screens?.close();
    this.current = { type: item.kind, id: item.id };
    if (item.kind === 'show') {
      this.face.show('card', { title: item.title, ...(item.subtitle !== undefined && { subtitle: item.subtitle }) });
    } else {
      this.face.show('ask', {
        title: item.title,
        ...(item.label !== undefined && { label: item.label }),
        ...(item.detail !== undefined && { detail: item.detail }),
      });
    }
    this.syncStatus();
  }

  /** Mark (or unmark) the item's source "always first". */
  togglePriority(id: string): void {
    const item = this.inbox.find(i => i.id === id);
    if (!item) return;
    this.send({ type: 'priority', source: item.source ?? '', on: !item.priority });
  }

  /** The person left the mailbox: what was on screen before comes back. */
  closeInbox(): void {
    if (!this.browsing) return;
    this.browsing = false;
    this.current = null;
    const under = this.under;
    this.under = null;
    if (under && 'view' in under) {
      this.current = { type: 'view', id: under.view.id };
      this.view = under.view;
      this.face.show(viewMood(under.view.view, under.view.mood));
      this.screens?.showView(under.view.view, under.view.progress ?? null);
    } else if (under && this.screens?.reopenApp) {
      this.screens.reopenApp(under.app);
    } else {
      this.screens?.close();
      this.face.show('neutral');
    }
    for (const cmd of this.held.splice(0)) this.handleCommand(cmd);
    this.restartReminders();
    this.syncStatus();
  }

  /** After a card is read or a question answered: the rest of the mailbox, or out. */
  private afterItem(): void {
    if (this.inbox.length > 0) {
      this.face.show('neutral');
      this.screens?.showInbox?.(this.inbox);
    } else {
      this.closeInbox();
    }
    this.syncStatus();
  }

  private drop(id: string): void {
    this.inbox = this.inbox.filter(i => i.id !== id);
  }

  // ── Puppy: calls for attention while something waits ───────────────────────

  /** A reaction from face.json that returns to the current emotion. */
  private wiggle(mode: string): void {
    if (!isEmotion(defaultSpec, mode as Emotion)) return;
    const now = this.face.mode;
    const back: Emotion = isEmotion(defaultSpec, now) ? now : 'neutral';
    if (back === mode) return;
    this.face.react(mode as Emotion, back);
  }

  /** Fredo's own attention move plus the badge's pulse; only with the head in sight. */
  private attend(): void {
    if (this.browsing || !this.headInSight) return;
    this.face.attention();
    this.screens?.pulseBadge?.();
  }

  /** The next reminder: a waiting question keeps its pace; cards slow down but never stop. */
  private restartReminders(): void {
    this.stopReminders();
    if (this.inbox.length === 0 || this.browsing) return;
    const urgent = this.inbox.some(i => i.kind === 'ask');
    const steps = I.remindMs;
    const ms = urgent ? I.askRemindMs : steps[Math.min(this.reminded, steps.length - 1)]!;
    this.reminder = setTimeout(() => {
      this.reminded += 1;
      this.attend();
      this.restartReminders();
    }, ms);
  }

  private stopReminders(): void {
    clearTimeout(this.reminder);
    this.reminder = undefined;
  }

  // ── Input ───────────────────────────────────────────────────────────────────

  /** The user long-pressed a view an agent sent: back to the resting face. */
  dismissView(): void {
    if (this.current?.type !== 'view') return;
    this.stopTimers();
    this.current = null;
    this.view = null;
    this.face.show('neutral');
    this.syncStatus();
  }

  /**
   * A tap on the face: closes a card from the mailbox (it leaves the mailbox),
   * marks an alert on the head as seen, and at rest opens the mailbox.
   */
  tap(): void {
    if (this.current?.type === 'show') {
      const id = this.current.id;
      this.send({ type: 'dismiss', id });
      this.drop(id);
      this.current = null;
      return this.afterItem();
    }
    this.markSeen();
    if (this.current === null && (this.screens?.current ?? 'face') === 'face') this.openInbox();
    this.syncStatus();
  }

  /** A tap on the small head above an app or a view: open the mailbox. */
  headTap(): void {
    this.markSeen();
    this.openInbox();
    this.syncStatus();
  }

  private markSeen(): void {
    if (this.statusShown !== 'alert') return;
    this.send({ type: 'seen' });
    this.status = 'idle';
  }

  /** The Face's ask buttons were pressed (the Face reacts by itself). */
  answer(approved: boolean): void {
    if (this.current?.type !== 'ask') return;
    const id = this.current.id;
    this.send({ type: 'answer', id, approved });
    this.drop(id);
    this.current = null;
    if (this.reactionMs > 0) {
      this.hold = setTimeout(() => {
        this.hold = undefined;
        this.afterItem();
      }, this.reactionMs);
      this.syncStatus();
      return;
    }
    this.afterItem();
  }

  /** Link to the hub lost or recovered. */
  setConnected(connected: boolean): void {
    this.releaseHold();
    this.stopTimers();
    this.stopReminders();
    this.current = null;
    this.view = null;
    this.browsing = false;
    this.under = null;
    this.screens?.close();
    this.face.setConnected(connected);
    // Asleep: no status, no mailbox. Back online, the hub sends both.
    this.connected = connected;
    this.status = 'idle';
    if (!connected) {
      this.inbox = [];
    }
    this.syncStatus();
  }

  destroy(): void {
    this.releaseHold();
    this.stopTimers();
    this.stopReminders();
  }

  private releaseHold(): void {
    clearTimeout(this.hold);
    this.hold = undefined;
    this.held = [];
  }

  /** Back to the resting face. */
  private rest(): void {
    this.stopTimers();
    this.current = null;
    this.view = null;
    this.screens?.close();
    this.face.show('neutral');
    this.syncStatus();
  }

  /** The status mark and the mailbox badge: drawn on the head, so only while it is in sight. */
  private syncStatus(): void {
    this.screens?.setStatus?.(this.statusShown);
    const shown = this.headInSight ? this.inbox : [];
    this.screens?.setInbox?.(shown.length, shown.some(i => i.kind === 'ask'));
  }

  private stopTimers(): void {
    clearInterval(this.ticker);
    this.ticker = undefined;
  }
}
