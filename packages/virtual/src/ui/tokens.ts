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
  background: '#030304',
  font: { display: font('display'), body: font('body'), mono: font('mono') },
  color: {
    title: '#F4F5F7', // card title
    text: '#A9AEB8', // card subtitle
    label: '#8B909C', // list title
    surface: '#16181D', // list rows, panels
    divider: '#23262D',
    ink: '#A6F2FA', // neon eye ink
  },
  tone: {
    neutral: '#C9CDD4',
    good: spec.palette.buttonYes, // #5BD39A
    bad: spec.palette.buttonNo, // #F2777C
    info: '#7EE8F5', // neon shine
  },
  /** Flat fills for buttons (no gradients or glows). */
  buttonFill: {
    neutral: '#3A3D45',
    good: spec.palette.buttonYes,
    bad: spec.palette.buttonNo,
    info: '#2E8FA3',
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
    sparkline: { w: 180, h: 44, stroke: 3 },
  },
  motion: {
    spring: `cubic-bezier(${spec.motion.easings.spring.join(',')})`,
    ease: 'cubic-bezier(0.25,0.1,0.25,1)',
    openMs: 520,
    closeMs: 420,
    snapMs: 260,
    longPressMs: 600,
  },
  view: {
    /** Fredo stays above a view as a circle of eyes: the face shrinks to this
     *  scale, so the eyes fill most of the circle (design/referencia-apps-ojos.png)… */
    faceScale: 0.5,
    /** …and the circle, centered on the eyes at this height, so it is all on screen. */
    podY: 84,
    /** Content stays below this line: under the circle of eyes (84 + 64 + 10). */
    contentTop: 158,
    /** The content's center moves down by this much to make room. */
    contentShift: 52,
    /** A ring leaves this much free on each side of the top (degrees), where
     *  the circle of eyes is: its items spread over the rest. */
    ringGapDeg: 62,
    /** The small face looks down at the content (gaze y, -1..1). */
    gazeY: 0.6,
  },
  dial: {
    /** The face shrinks to this scale in the middle of the dial (same as above a view). */
    faceScale: 0.5,
    radius: 138,
    item: 60,
    iconSize: 28,
    topScale: 1.3,
    /** The name of the app on top, between the ring and the circle of eyes (which starts at 141). */
    nameY: 112,
    nameSize: MIN_TEXT.secondary,
  },
  /** The circle of eyes (small face above a view and in the dial's center).
   *  Flat: a thin border and a progress arc, no glow. Widths are screen px. */
  pod: {
    /** Radius of the circle around the eyes, canvas px on screen. */
    radius: 64,
    /** Where the eyes are centered in the face (neutral: y 136 + 98 / 2). */
    eyesY: spec.emotions.neutral.eyes[0].y + spec.emotions.neutral.eyes[0].h / 2,
    fill: '#081216', // dark, a hint of the eye color
    border: 'rgba(166, 242, 250, 0.32)', // neon eye ink, faded
    borderPx: 1.5,
    arc: '#7EE8F5', // neon shine
    arcPx: 3,
    arcMs: 300,
  },
} as const;
