// PROVISORIO: visual values for views and the dial, borrowed from packages/face
// (face.json) until there is a design for them in design/. Not final; do not
// copy into the firmware. Sizes are px on the face's 404 canvas; the screen
// shows it at 466, so 1 canvas px ≈ 1.15 screen px.
//
// Principles: design/principios-ux.md (glanceable, legible from the desk, no
// waiting for animations). Reference look: design/referencia-apps-ojos.png.

import { defaultSpec } from '@fredo/face';

const spec = defaultSpec;
const font = (name: 'display' | 'body' | 'mono') => {
  const f = spec.typography.fonts[name];
  return `'${f.family}', ${f.fallback}`;
};

export const CANVAS = spec.canvas.size; // 404

/** Smallest text, in canvas px: 18 ≈ 20 px and 21 ≈ 24 px on the 466 screen
 *  (read from the desk, farther than a watch). */
const MIN_TEXT = { secondary: 18, body: 21 } as const;

export const TOKENS = {
  canvas: CANVAS,
  /** Nothing is drawn farther than this from the center (circular safe zone). */
  safeRadius: CANVAS / 2 - 26,
  background: '#000000', // pure black: the OLED pixels stay off
  font: { display: font('display'), body: font('body'), mono: font('mono') },
  color: {
    title: '#F4F5F7', // card title
    text: '#A9AEB8', // card subtitle
    label: '#8B909C', // list title
    // Black on OLED: surfaces are black, set apart only by the head's barely visible rim.
    surface: '#000000', // list rows, panels, monograms, dial apps
    rim: 'rgba(23, 35, 45, 0.6)', // #17232D at 60 %, like the head's rim
    divider: 'rgba(23, 35, 45, 0.6)',
    ink: '#67E8F9', // neon eye ink
  },
  tone: {
    neutral: '#C9CDD4',
    good: spec.palette.buttonYes, // #5BD39A
    bad: spec.palette.buttonNo, // #F2777C
    info: '#22D3EE', // vivid cyan (the eyes' middle tone)
  },
  /** Flat fills for buttons (no gradients or glows). */
  buttonFill: {
    neutral: '#3A3D45',
    good: spec.palette.buttonYes,
    bad: spec.palette.buttonNo,
    info: '#0E7490',
  },
  size: {
    minText: MIN_TEXT,
    /** No text thinner than this (thin type is hard to read on a small screen). */
    minWeight: 500,
    title: 30,
    text: MIN_TEXT.body,
    label: MIN_TEXT.secondary,
    number: { sm: 28, md: 44, lg: 64 },
    delta: MIN_TEXT.secondary,
    tag: MIN_TEXT.secondary,
    button: MIN_TEXT.secondary,
    icon: { sm: 24, md: 40, lg: 64 },
    monogram: { sm: 36, md: 56, lg: 80 },
    gap: { sm: 6, md: 12, lg: 20 },
    sparkline: { w: 180, h: 44, stroke: 3, fillOpacity: 0.28, dot: 4.5 },
    /** A list row: icon or monogram, title over subtitle, a value on the right. */
    row: { icon: 24, monogram: 36, gap: 12, padY: 10, padX: 14, unread: 8, width: 290 },
    /** A framed summary: caption and up to three bullets. */
    panel: { padY: 14, padX: 18, gap: 8, width: 280, radius: 18 },
    /** Icon-only buttons are circles. */
    iconButton: { d: 52, icon: 24 },
  },
  motion: {
    spring: `cubic-bezier(${spec.motion.easings.spring.join(',')})`,
    ease: 'cubic-bezier(0.25,0.1,0.25,1)',
    openMs: 520,
    closeMs: 420,
    snapMs: 260,
    longPressMs: 600,
    /** Swiping sideways to the next app slides the content this far. */
    pageSlidePx: 120,
  },
  view: {
    /** Fredo stays above a view with its head, only smaller: the face shrinks
     *  to this scale (head 296 × 236 → about 101 × 80)… */
    faceScale: 0.34,
    /** …with the head's center at this height, so it is all on screen. */
    podY: 62,
    /** Content stays below this line: under the small head (62 + 40 + 10). */
    contentTop: 112,
    /** The content's center moves down by this much to make room. */
    contentShift: 28,
    /** A ring leaves this much free on each side of the top (degrees), where
     *  Fredo's small head is: its items spread over the rest. */
    ringGapDeg: 62,
    /** The small face looks down at the content (gaze y, -1..1). */
    gazeY: 0.6,
    /** Page dots under an open app (one per app, the open one lit). */
    dots: { y: 368, d: 7, gap: 8, on: '#F4F5F7', off: '#3A3D45', max: 8 },
  },
  dial: {
    /** The face shrinks to this scale in the middle of the dial (same as above a view). */
    faceScale: 0.42,
    radius: 138,
    item: 60,
    iconSize: 28,
    topScale: 1.3,
    /** The name of the app on top, between the ring and Fredo's small head (which starts at 152). */
    nameY: 112,
    nameSize: MIN_TEXT.secondary,
  },
  /** The small head (above a view and in the dial's center). Flat: its rim
   *  and a progress arc along it, no glow. Widths are screen px. */
  pod: {
    rimPx: 1.5,
    arc: '#22D3EE', // vivid cyan
    arcPx: 3,
    arcMs: 300,
  },
  /** The assistant's status on the head (EXPERIMENTAL). Sizes in face units
   *  (the 404 canvas); timings from face.json. Drawn the same on the big head
   *  at rest and on the small one, where marks grow by `smallBoost`. */
  status: {
    color: '#22D3EE', // vivid cyan, like the progress arc
    fadeMs: 300,
    /** Thinking: a piece of the rim that goes around (face.json: gears' spin). */
    thinking: { dash: 18, px: 3, ms: spec.layers.gears.gears[0]!.animation.ms }, // 3000, linear
    /** Listening: bars on both sides of the head (face.json components.rec "wave":
     *  bar width 8 → 6, scaleY 0.35 ↔ 1 over baseMs 700 + stepMs 150 per bar, delayStepMs 80). */
    listening: { heights: [16, 30, 16], w: 5, gap: 4, offset: 4, baseMs: 700, stepMs: 150, delayStepMs: 80, low: 0.35 },
    /** Alert: a dot at the head's top right that blinks (face.json components.rec
     *  eyes "plain": recBlink, opacity 1 ↔ 0.35 every 1300 ms). */
    alert: { r: 9, inset: 30, ms: 1300, low: 0.35 },
    smallBoost: 1.8,
  },
  /** The mailbox. PROVISORIO: none of this is in design/ yet. */
  inbox: {
    /** The badge on the head where the alert dot goes: the count, black on cyan.
     *  It blinks like the alert (status.alert.ms) while a question waits. */
    badge: { r: 14, inset: 30, font: 18, ink: '#000000' },
    /** Rows per page (the catalog's limit for a list). */
    pageRows: 3,
    /** Fredo calls for attention like a puppy: a reaction from face.json's
     *  emotions (squash + react, its own timings) when something arrives, then a
     *  reminder now and then; cards calm down after `calmAfter` reminders,
     *  questions keep asking. Only while the head is in sight. */
    arrive: 'starry',
    remind: 'happy',
    askRemind: 'surprised',
    remindMs: 20_000,
    askRemindMs: 12_000,
    calmAfter: 3,
  },
} as const;
