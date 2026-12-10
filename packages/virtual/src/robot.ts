// The virtual robot's behavior: turns hub commands into Face calls, runs the
// robot-side timers (show duration, recording clock, focus countdown) and sends
// answers back. Same rules as the board: CLAUDE.md, "Comportamiento del contrato".

import type { Face } from '@fredo/face';
import type { RobotCommand, RobotEvent } from '@fredo/protocol';
import type { AppLike, Screen } from './ui/shell.ts';
import type { ViewLike } from './ui/render.ts';
import { viewMood } from './ui/mood.ts';

/** The part of Face the robot drives (a fake in tests). */
export type FaceLike = Pick<Face, 'show' | 'update' | 'react' | 'setConnected'>;

/** The screens around the face (EXPERIMENTAL): dial and views. A fake in tests. */
export interface ScreensLike {
  readonly current: Screen;
  setModules(apps: AppLike[]): void;
  showView(view: ViewLike): void;
  /** Back to the face. */
  close(): void;
}

const TICK_MS = 1000;

export class VirtualRobot {
  private readonly face: FaceLike;
  private readonly send: (event: RobotEvent) => void;
  private current: { type: RobotCommand['type']; id: string } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Duration of the current `show` (null = fixed), restarted after reading its full text. */
  private showMs: number | null = null;
  private ticker: ReturnType<typeof setInterval> | undefined;
  private readonly reactionMs: number;
  private hold: ReturnType<typeof setTimeout> | undefined;
  private held: RobotCommand[] = [];
  private readonly screens: ScreensLike | undefined;
  private readonly beatMs: number;

  /**
   * @param reactionMs How long the answer reaction lasts (squash + react hold
   *   from face.json). Commands that arrive meanwhile wait, so the reaction is seen.
   * @param screens The dial and views around the face (EXPERIMENTAL).
   * @param beatMs How long the emotion beat before a view lasts (squash + beat
   *   hold from face.json), as before a component.
   */
  constructor(face: FaceLike, send: (event: RobotEvent) => void, reactionMs = 0, screens?: ScreensLike, beatMs = 0) {
    this.face = face;
    this.send = send;
    this.reactionMs = reactionMs;
    this.screens = screens;
    this.beatMs = beatMs;
  }

  /** Nothing from the hub on screen: the user may open the dial. */
  get resting(): boolean {
    return this.current === null && this.hold === undefined;
  }

  /** What is on screen (type and id of the last command), or null when resting. */
  get showing(): { type: RobotCommand['type']; id: string } | null {
    return this.current;
  }

  handle(cmd: RobotCommand): void {
    // The saved apps list changes nothing on screen by itself.
    if (cmd.type === 'modules') {
      this.screens?.setModules(cmd.modules);
      return;
    }
    if (this.hold !== undefined) {
      this.held.push(cmd);
      return;
    }
    if (cmd.type === 'cancel') {
      // The ask was answered elsewhere, timed out or withdrawn: close it without reacting.
      if (this.current?.type === 'ask' && this.current.id === cmd.id) this.rest();
      return;
    }
    const same = this.current?.type === cmd.type;
    this.stopTimers();
    this.current = { type: cmd.type, id: cmd.id };
    // A new message takes the screen: leave the dial, an app or a view.
    if (cmd.type !== 'view') this.screens?.close();

    switch (cmd.type) {
      case 'show':
        this.face.show('card', { title: cmd.title, ...(cmd.subtitle !== undefined && { subtitle: cmd.subtitle }) });
        this.showMs = cmd.duration;
        this.startShowTimer();
        return;
      case 'ask':
        this.face.show('ask', {
          title: cmd.title,
          ...(cmd.label !== undefined && { label: cmd.label }),
          ...(cmd.detail !== undefined && { detail: cmd.detail }),
        });
        return;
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
      case 'view': {
        // A beat of the view's mood first, at full size (as before a component);
        // then the view opens and the small face above it keeps the mood.
        this.face.show(viewMood(cmd.view, cmd.mood));
        const open = this.screens?.current;
        if (open === 'app' || open === 'view' || this.beatMs === 0) {
          this.screens?.showView(cmd.view);
          return;
        }
        this.screens?.close();
        this.timer = setTimeout(() => this.screens?.showView(cmd.view), this.beatMs);
        return;
      }
    }
  }

  /** The user long-pressed a view an agent sent: back to the resting face. */
  dismissView(): void {
    if (this.current?.type !== 'view') return;
    this.stopTimers();
    this.current = null;
    this.face.show('neutral');
  }

  /**
   * The Face's full-text panel opened or closed. A `show` card does not time
   * out while it is being read; its full duration starts again on close.
   */
  expanded(open: boolean): void {
    if (this.current?.type !== 'show') return;
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!open) this.startShowTimer();
  }

  /** A tap on the screen closes a `show` card. */
  tap(): void {
    if (this.current?.type === 'show') this.rest();
  }

  /** The Face's ask buttons were pressed (the Face reacts by itself). */
  answer(approved: boolean): void {
    if (this.current?.type !== 'ask') return;
    this.send({ type: 'answer', id: this.current.id, approved });
    this.current = null;
    if (this.reactionMs > 0) {
      this.hold = setTimeout(() => {
        this.hold = undefined;
        for (const cmd of this.held.splice(0)) this.handle(cmd);
      }, this.reactionMs);
    }
  }

  /** Link to the hub lost or recovered. */
  setConnected(connected: boolean): void {
    this.releaseHold();
    this.stopTimers();
    this.current = null;
    this.screens?.close();
    this.face.setConnected(connected);
  }

  destroy(): void {
    this.releaseHold();
    this.stopTimers();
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
    this.screens?.close();
    this.face.show('neutral');
  }

  private startShowTimer(): void {
    if (this.showMs !== null) this.timer = setTimeout(() => this.rest(), this.showMs);
  }

  private stopTimers(): void {
    clearTimeout(this.timer);
    clearInterval(this.ticker);
    this.timer = undefined;
    this.ticker = undefined;
  }
}
