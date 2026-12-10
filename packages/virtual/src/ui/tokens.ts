// PROVISORIO: visual values for views and the dial, borrowed from packages/face
// (face.json) until there is a design for them in design/. Not final; do not
// copy into the firmware. Sizes are px on the face's 404 canvas.

import { defaultSpec } from '@fredo/face';

const spec = defaultSpec;
const font = (name: 'display' | 'body' | 'mono') => {
  const f = spec.typography.fonts[name];
  return `'${f.family}', ${f.fallback}`;
};

export const CANVAS = spec.canvas.size; // 404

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
    title: 30,
    text: 17,
    label: 13,
    number: { sm: 28, md: 44, lg: 64 },
    delta: 18,
    tag: 12,
    button: 16,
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
    /** Elements rise into place like the face's components (face.json motion.rise). */
    rise: {
      offset: spec.motion.rise.offset, // 18
      opacityMs: spec.motion.rise.opacity.ms, // 280
      moveMs: spec.motion.rise.move.ms, // 560
      firstDelayMs: 300, // list title riseDelayMs
      staggerMs: 90, // list rows staggerMs
      maxDelayMs: 900,
    },
    /** Numbers count up and sparklines draw in. */
    countMs: 700,
    drawMs: 700,
  },
  view: {
    /** Fredo stays above a view: the face shrinks to this scale… */
    faceScale: 0.3,
    /** …with its eyes centered at this height (like the list component's eyes, y 34–70). */
    eyesY: 50,
    /** Where the eyes sit in the neutral face (center of the eye boxes, y 136 + 98 / 2). */
    neutralEyesY: 185,
    /** Content stays below this line: under the small face and its round
     *  background (center 202 − 147 = 55, radius 202 × 0.3 ≈ 61 → bottom ≈ 116). */
    contentTop: 118,
    /** The content's center moves down by this much to make room. */
    contentShift: 26,
    /** The small face looks down at the content (gaze y, -1..1). */
    gazeY: 0.6,
  },
  dial: {
    /** The face shrinks to this scale in the middle of the dial. */
    faceScale: 0.3,
    radius: 138,
    item: 60,
    iconSize: 28,
    topScale: 1.3,
    nameY: 124,
    nameSize: 15,
  },
} as const;
