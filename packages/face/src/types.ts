// Types for spec/face.json (input) and for computeFace's output (FaceVisual).
// Units: px on the 404×404 canvas, degrees, ms, percentages as 0-100, colors as hex.

export const EMOTIONS = [
  'neutral', 'content', 'starry', 'smug', 'happy', 'playful',
  'curious', 'worried', 'surprised', 'sleepy', 'angry',
] as const;
export const COMPONENTS = ['card', 'ask', 'ring', 'list', 'rec', 'focus'] as const;
export const EYE_STYLES = ['neon', 'glow', 'white', 'iris'] as const;
export const BROW_STYLES = ['none', 'straight', 'arch'] as const;
export const MOUTH_MODES = ['never', 'some', 'always'] as const;

export type Emotion = (typeof EMOTIONS)[number];
export type ComponentKind = (typeof COMPONENTS)[number];
export type Mode = Emotion | ComponentKind;
export type EyeStyle = (typeof EYE_STYLES)[number];
export type BrowStyle = (typeof BROW_STYLES)[number];
export type MouthMode = (typeof MOUTH_MODES)[number];
export type Locale = 'en' | 'es';

export type Hex = string;
export type Pair = [number, number];
export type EasingName = 'spring' | 'ease' | 'easeOut' | 'easeInOut' | 'linear' | 'fill';

// ── Paint ────────────────────────────────────────────────────────────────────

export interface GradientStop {
  color: Hex;
  /** Position in % (0-100). */
  at: number;
  alpha?: number;
}
export interface LinearGradient {
  kind: 'linear';
  angle: number;
  stops: GradientStop[];
}
export interface RadialGradient {
  kind: 'radial';
  shape: 'circle';
  /** Center in % of the box; omitted = centered. */
  at?: Pair;
  /** Radius in % (SVG gradients only). */
  radius?: number;
  stops: GradientStop[];
}
export type Gradient = LinearGradient | RadialGradient;
/** A solid hex color, a gradient, or null for transparent. */
export type Paint = Hex | Gradient | null;

export interface Glow {
  blur: number;
  color: Hex;
  alpha: number;
}
/** Per-corner radii in %, order: top-left, top-right, bottom-right, bottom-left. */
export interface PctRadius {
  x: [number, number, number, number];
  y: [number, number, number, number];
}

// ── Motion ───────────────────────────────────────────────────────────────────

export type TransitionProp =
  | 'x' | 'y' | 'w' | 'h' | 'radius' | 'fill' | 'border' | 'opacity'
  | 'transform' | 'shadow' | 'all' | 'dash';

export interface Transition {
  prop: TransitionProp;
  ms: number;
  easing: EasingName;
  delayMs?: number;
}
export interface Timing {
  ms: number;
  easing: EasingName;
  delayMs?: number;
}
export type KeyframeName =
  | 'blink' | 'look' | 'spin' | 'spinReverse' | 'ripple' | 'recPulse' | 'recBlink' | 'wave';

export interface Keyframe {
  /** Offsets in % (0-100) sharing the same values. */
  at: number[];
  lidTopPct?: number;
  translate?: Pair;
  rotate?: number;
  scale?: number;
  scaleY?: number;
  opacity?: number;
  shadow?: Glow[];
}
export interface Animation {
  keyframes: KeyframeName;
  ms: number;
  easing: EasingName;
  delayMs?: number;
  iterations: number | 'infinite';
  fill?: 'both';
}
export interface RiseMotion {
  offset: number;
  opacity: Timing;
  move: Timing;
  out: Timing;
}

export interface MotionSpec {
  easings: Record<EasingName, [number, number, number, number]>;
  squash: { scale: Pair; ms: number };
  beat: { holdMs: number };
  react: { holdMs: number };
  /**
   * Life at rest, the same on the board and the pet: after a random wait in
   * `everyMs` ([min, max]) on the plain face, one move from `moves` (a clip
   * of moves.json → its weight), never the same twice in a row, then `back`.
   * Smaller glances, brow raises and tilts use `microEveryMs` without resetting sleep.
   * After `sleepAfterMs` without a touch, the pointer or a message it falls
   * asleep (sleepy → yawn → doze); a tap or a new mailbox item wakes it.
   */
  idle: { everyMs: Pair; microEveryMs: Pair; moves: Record<string, number>; back: Emotion; sleepAfterMs: number };
  /**
   * Calling for attention (the mailbox's "puppy"), PROVISIONAL: the same move
   * every time, without changing the emotion. `hops` little jumps that squash
   * on landing (motion.squash), a look at the badge (`look`, gaze -1..1) with
   * the head tilted toward it, then `blinks` quick blinks back at the person.
   * `badge` is the pulse the host draws on the mailbox badge. `remind`: the
   * move repeats every `askMs` while a question waits; for cards after each
   * step of `cardMs`, staying at the last one (they slow down, never stop).
   */
  attention: {
    provisional?: boolean;
    hops: number; hopPx: number; hopMs: number;
    look: Pair; lookMs: number; tiltDeg: number;
    blinks: number; blinkMs: number; blinkGapMs: number;
    badge: { keyframes: KeyframeName; ms: number; easing: EasingName };
    remind: { askMs: number; cardMs: number[] };
  };
  /**
   * Thinking (status "thinking"), PROVISIONAL: the `emotion` face, the gears
   * (`layers.gears`) turning inside the head, and the eyes looking at them
   * (`look`, gaze -1..1) with a slow blink of `blinkMs` every `blinkEveryMs`.
   */
  thinking: {
    provisional?: boolean; look: Pair; blinkEveryMs: number; blinkMs: number; emotion: Emotion;
    /** The gears: center from the head's center, size of the layer's 72-unit box, grow-in time. */
    gears: { at: Pair; size: number; inMs: number };
  };
  gaze: { pupilX: number; pupilY: number; browFactor: number };
  hiddenEyeScale: number;
  transitions: Record<
    | 'eye' | 'lid' | 'lowLid' | 'pupil' | 'highlight' | 'brow' | 'mouth' | 'face'
    | 'closedArcs' | 'stars' | 'gears' | 'sparks' | 'tongue' | 'blush' | 'accent' | 'head',
    Transition[]
  >;
  rise: RiseMotion;
  rowRise: RiseMotion;
  draw: { in: Timing; out: Timing };
  progress: { in: Timing; out: Timing };
  barAppear: { in: Timing; out: Timing };
  keyframes: Record<KeyframeName, Keyframe[]>;
  animations: { blink: Animation; look: Animation };
}

// ── Styles ───────────────────────────────────────────────────────────────────

export interface Catchlight {
  at: Pair;
  r: number;
  color: Hex;
}
export type PupilPaint =
  | {
      /** Solid disc with a hard-edged catchlight. With edgeInset the disc ends
       *  edgeInset px before the box edge (1px soft edge); otherwise it fills the box. */
      kind: 'dot';
      catchlight: Catchlight;
      color: Hex;
      edgeInset?: number;
    }
  | {
      /** Iris: dark core, colored ring out to the edge, catchlight on top. */
      kind: 'iris';
      catchlight: Catchlight;
      core: { color: Hex; r: number };
      ring: { inner: Hex; mid: Hex; midInset: number; outer: Hex; outerInset: number };
    };

export interface PupilSpec {
  visible: boolean;
  d: number;
  dBig: number;
  /** Resting vertical center in % of the eye height. */
  restTopPct: number;
  restTopPctNeutral: number;
  /** Added to the center of the visible part of the eye when a lid is down. */
  lidBiasPct: number;
  /** Where the pupil sits in drowsy emotions (sleepy). */
  drowsy: { kind: 'fixed'; topPct: number } | { kind: 'belowLid'; offsetPct: number };
  paint: PupilPaint;
}

export interface EyeStyleSpec {
  fill: Paint;
  /** Line color for brows, mouth, closed eyes and focus lines. */
  ink: Hex;
  /** Fill of the open (crescent) mouth. */
  mouthFill: Hex;
  shape: PctRadius;
  pupil: PupilSpec;
  /** Inner highlight (only the glow style has one). */
  highlight: { rightPct: number; topPct: number; w: number; h: number; r: number; color: Hex; alpha: number } | null;
  /** Optional shine layer, used only when style.shine is true. */
  shine: {
    eye: Glow[];
    /** Glow behind ink strokes (mouth, closed eyes): blur comes from the part, alpha × alphaScale. */
    ink: { color: Hex; alphaScale: number } | null;
    brow: Glow[] | null;
  };
}

export interface BrowShapeArch {
  kind: 'arch';
  h: number;
  stroke: number;
}
export interface BrowShapeBar {
  kind: 'bar';
  h: number;
  offsetY: number;
  radius: number;
}

export interface FaceStyle {
  eyes: EyeStyle;
  brows: BrowStyle;
  mouth: MouthMode;
  shine: boolean;
  /** The soft head shape behind the eyes, at rest (design/referencia-cara-reposo.png). */
  head: boolean;
}

// ── Emotions ─────────────────────────────────────────────────────────────────

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface LidPose {
  /** Lid top in % of the eye height: -100 fully open, 0 closed. */
  topPct: number;
  rot: number;
}
export interface BrowPose {
  x: number;
  y: number;
  rot: number;
}
export type MouthKind = 'smile' | 'frown' | 'bar' | 'o' | 'crescent';
export interface MouthShape {
  kind: MouthKind;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Line width for smile / frown / o. */
  stroke?: number;
  /** Corner radius in px for smile / frown / bar. */
  radius?: number;
  rot?: number;
}
export type LayerName = 'closedArcs' | 'stars' | 'sparks' | 'gears' | 'tongue';

export interface EmotionSpec {
  eyes: [Rect, Rect];
  lids: [LidPose, LidPose];
  /** Lower lid top in % of the eye height (110 = hidden). */
  lowLids: Pair;
  pupils: { big: [boolean, boolean]; offset: Pair };
  brows: { w: number; left: BrowPose; right: BrowPose };
  mouth: MouthShape;
  face: { dy: number; rot: number; scale: number };
  accent: Hex;
  blink: boolean;
  lookAround: boolean;
  drowsy: boolean;
  eyesReplacedBy: 'closedArcs' | 'stars' | null;
  hideMouth: boolean;
  layers: LayerName[];
}

// ── Components ───────────────────────────────────────────────────────────────

export interface ComponentEye extends Rect {
  radius: number;
  /** 'eye' = the eye style's fill, 'ink' = the style's ink color. */
  fill: Paint | 'eye' | 'ink';
  border?: { width: number; color: Hex; alpha: number };
  opacity?: number;
  /** Shine glow ('eye' = the eye style's glow). Only drawn when shine is on. */
  shadow?: Glow[] | 'eye';
  animation?: { shine: Animation; plain: Animation };
}

export type FontRole = 'display' | 'body' | 'mono';
export interface TextStyle {
  font: FontRole;
  size: number;
  weight?: number;
  /** In em. */
  letterSpacing?: number;
  color: Hex;
  padY?: number;
  background?: Hex;
  radius?: number;
  /** Clamp to this many lines, ending in "…". Omit for no limit. */
  maxLines?: number;
}
export interface StrokeDraw {
  points: Pair[];
  width: number;
  color: Hex;
  dash: number;
  draw: { ms: number; delayMs: number };
}

export type TextSource = { prop: string; format?: 'percent' | 'time' } | { message: MessageKey };
export interface TextElement {
  kind: 'text';
  id: string;
  text: TextSource;
  uppercase?: boolean;
  y: number;
  left?: number;
  /** null = auto (text starts at `left`). */
  right?: number | null;
  style: TextStyle;
  riseDelayMs: number;
}
export interface StrokeElement extends StrokeDraw {
  kind: 'stroke';
  id: string;
}
export interface RippleElement {
  kind: 'ripple';
  id: string;
  x: number;
  y: number;
  size: number;
  width: number;
  color: Hex;
  animation: Animation;
}
export interface ButtonElement {
  kind: 'button';
  id: 'no' | 'yes';
  answer: boolean;
  x: number;
  y: number;
  size: number;
  icon: { w: number; h: number; strokes: StrokeDraw[] };
}
export interface ProgressElement {
  kind: 'progress';
  id: string;
  cx: number;
  cy: number;
  r: number;
  width: number;
  color: Hex;
  /** Dash length used for the arc (≈ circumference). */
  dash: number;
  startDeg: number;
  valueProp: string;
  shine: Glow[];
}
export interface RowsElement {
  kind: 'rows';
  id: string;
  prop: string;
  x: number;
  y: number;
  w: number;
  gap: number;
  row: { padX: number; padY: number; radius: number; background: Hex; gap: number; dimOpacity: number };
  time: TextStyle;
  label: TextStyle;
  riseDelayMs: number;
  staggerMs: number;
}
export interface BarsElement {
  kind: 'bars';
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  gap: number;
  heights: number[];
  bar: { w: number; radius: number; color: Hex };
  appear: { delayMs: number; staggerMs: number };
  wave: { keyframes: KeyframeName; baseMs: number; stepMs: number; cycle: number; delayStepMs: number; easing: EasingName };
}
export type ElementSpec =
  | TextElement | StrokeElement | RippleElement | ButtonElement
  | ProgressElement | RowsElement | BarsElement;

export interface ComponentSpec {
  beat: Emotion;
  accent: Hex;
  /** Whether the component's overlay takes pointer input while shown. */
  pointer: boolean;
  eyes: [ComponentEye, ComponentEye];
  elements: ElementSpec[];
  answers?: { no: { react: Emotion }; yes: { react: Emotion }; back: Emotion };
  /** Tap a cut text to read it in full (ask detail). */
  expand?: ExpandSpec;
}

/**
 * When the `text` element is cut (maxLines), a "more" link appears under it.
 * Tapping it opens a panel with the full text that covers the rest of the
 * component (so the buttons cannot be pressed while reading); a tap closes it.
 */
export interface ExpandSpec {
  /**
   * Ids of the text elements shown in full, in order ("rows" = every list row
   * as "time  label"). "See more" sits under the last one; the panel opens
   * when any of them is cut.
   */
  texts: string[];
  /** "See more" link: `gap` px under the last text. Paragraphs are `hint.gap` apart. */
  more: { gap: number; style: TextStyle };
  /**
   * Panel area (insets from the canvas edges), padding and text. Without
   * `background` the text sits on the head itself, with no box.
   */
  panel: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    padX: number;
    padY: number;
    /** How far from its top and bottom a text that goes on fades out. */
    fade: number;
    background?: Hex;
    lineHeight: number;
    /** A thin bar along the right rim when the text scrolls. */
    scrollbar?: { width: number; inset: number; color: Hex; trackOpacity: number };
    style: TextStyle;
  };
  /** "Tap to go back", `gap` px under the full text. */
  hint: { gap: number; style: TextStyle };
  /** Panel grows from the text box; the full text fades in after it starts. */
  motion: { ms: number; easing: EasingName; textFadeMs: number; textDelayMs: number };
}

// ── Layers & parts ───────────────────────────────────────────────────────────

export interface LayersSpec {
  closedArcs: {
    color: 'ink';
    origin: Pair;
    hiddenScale: number;
    shine: { blur: number; alpha: number };
    /** mouth: the small smile under the closed eyes, hidden when the mouth style is never. */
    paths: { from: Pair; ctrl: Pair; to: Pair; width: number; mouth?: boolean }[];
  };
  stars: {
    origin: Pair;
    hiddenScale: number;
    fill: RadialGradient;
    stroke: { color: Hex; width: number };
    polygons: Pair[][];
    shine: Glow[];
  };
  gears: {
    x: number;
    y: number;
    size: number;
    origin: Pair;
    hiddenScale: number;
    color: Hex;
    holeColor: Hex;
    gears: { center: Pair; hole: number; polygon: Pair[]; animation: Animation }[];
  };
  sparks: {
    x: number;
    y: number;
    size: number;
    origin: Pair;
    hiddenScale: number;
    color: Hex;
    radius: number;
    lines: { x: number; y: number; w: number; h: number; rot: number }[];
  };
  tongue: Rect & { radius: [number, number, number, number]; origin: Pair; fill: LinearGradient };
  blush: { enabled: boolean; x: Pair; y: number; w: number; h: number; fill: RadialGradient };
  /** A rounded square with slightly pinched sides behind the eyes: a superellipse
   *  |x/(w/2)|^n + |y/(h/2)|^n = 1 whose radius shrinks by `pinch` at the middle
   *  of each side. Shown in emotions only, when the head style is on. */
  head: { cx: number; cy: number; w: number; h: number; n: number; pinch: number; crest?: number; fill: LinearGradient; stroke: { color: Hex; width: number; alpha?: number } };
}

export interface LidPartSpec {
  xPct: number;
  wPct: number;
  color: Hex;
  radius: PctRadius;
  /** Top in % when the lid is not posed (open upper lid / hidden lower lid). */
  restTopPct: number;
  origin?: Pair;
}

export interface FaceSpec {
  version: number;
  canvas: {
    size: number;
    targetSize: number;
    background: Gradient;
    textColor: Hex;
    bezel: { size: number; padding: number; shadow: { y: number; blur: number; color: Hex; alpha: number } };
  };
  typography: { fonts: Record<FontRole, { family: string; fallback: string }> };
  palette: { lid: Hex; buttonNo: Hex; buttonYes: Hex };
  motion: MotionSpec;
  styles: {
    eyes: Record<EyeStyle, EyeStyleSpec>;
    brows: { none: null; straight: BrowShapeBar; arch: BrowShapeArch; opacity: number };
    mouth: Record<MouthMode, Emotion[]>;
    mouthShapes: { crescent: { ellipse: Pair; edgePct: number } };
  };
  defaults: FaceStyle;
  /** How the robot looks while it has no link to the hub, and when it gets it back. */
  connection: {
    offline: { emotion: Emotion; opacity: number; gaze: boolean; idle: boolean };
    online: { react: Emotion; back: Emotion };
  };
  emotions: Record<Emotion, EmotionSpec>;
  components: Record<ComponentKind, ComponentSpec>;
  layers: LayersSpec;
  parts: {
    face: { origin: Pair };
    lid: LidPartSpec & { origin: Pair };
    lowLid: LidPartSpec;
    /** Brow pose while a component is shown (brows are hidden, but keep a position). */
    brow: { rest: { w: number; left: BrowPose; right: BrowPose } };
    mouth: { shine: { blur: number; alpha: number } };
  };
}

// ── Inputs to computeFace ────────────────────────────────────────────────────

export interface ListItem {
  time: string;
  label: string;
  dim?: boolean;
}
export interface ComponentProps {
  card: { title: string; subtitle?: string };
  ask: { label?: string; title: string; detail?: string };
  ring: { value: number; label?: string };
  list: { title?: string; items: ListItem[] };
  rec: { elapsed: string | number };
  focus: { remaining: string | number; label?: string };
}
export type AnyComponentProps = { [K in ComponentKind]?: Partial<ComponentProps[K]> };

export interface FaceState {
  mode: Mode;
  squash: boolean;
  /** Normalized pointer position, -1..1 on each axis; null when not tracking. */
  gaze: Pair | null;
  style: FaceStyle;
  locale: Locale;
  /** The current component's texts are open in full (see ExpandSpec). */
  expanded?: boolean;
}

// ── computeFace output ───────────────────────────────────────────────────────

export type Radius = { unit: 'px'; value: number } | ({ unit: '%' } & PctRadius);

export interface Visibility {
  opacity: number;
  transition: Transition[];
}

export interface EyeVisual {
  x: number;
  y: number;
  w: number;
  h: number;
  radius: Radius;
  fill: Paint;
  border: { width: number; color: Hex; alpha: number } | null;
  opacity: number;
  squash: Pair;
  /** Extra uniform scale when the eye is replaced (content / starry). */
  pop: number | null;
  shadow: Glow[];
  transition: Transition[];
  animation: Animation | null;
  lid: { topPct: number; rot: number; blink: Animation | null; transition: Transition[] };
  lowLid: { topPct: number; transition: Transition[] };
  pupil: {
    d: number;
    topPct: number;
    dx: number;
    dy: number;
    opacity: number;
    paint: PupilPaint;
    look: Animation | null;
    transition: Transition[];
  };
  highlight: (NonNullable<EyeStyleSpec['highlight']> & { opacity: number }) | { opacity: 0 };
}

export interface BrowVisual {
  x: number;
  y: number;
  w: number;
  rot: number;
  dx: number;
  dy: number;
  opacity: number;
  color: Hex;
  shape: BrowShapeArch | BrowShapeBar;
  shadow: Glow[];
  transition: Transition[];
}

export interface MouthVisual {
  /** null while a component is shown (the mouth collapses, as in the prototype). */
  shape: MouthShape | null;
  color: Hex;
  fill: Hex;
  crescent: { ellipse: Pair; edgePct: number };
  opacity: number;
  shadow: Glow[];
  transition: Transition[];
}

export interface LayerVisual {
  opacity: number;
  scale: number;
  shadow: Glow[];
  transition: Transition[];
}

export interface RiseVisual {
  opacity: number;
  dy: number;
  transition: Transition[];
}
export interface TextVisual extends RiseVisual {
  id: string;
  text: string;
  y: number;
  left: number;
  right: number | null;
  style: TextStyle;
}
export interface DrawVisual {
  dashOffset: number;
  transition: Transition[];
}
export interface ComponentVisual {
  kind: ComponentKind;
  active: boolean;
  /** Takes pointer input (false while expanded: the buttons are covered). */
  interactive: boolean;
  /** Showing the full text panel (ExpandSpec). */
  expanded: boolean;
  texts: TextVisual[];
  strokes: Record<string, DrawVisual>;
  ripple: Animation | null;
  progress: { dashOffset: number; shadow: Glow[]; transition: Transition[] } | null;
  rows: { item: ListItem; opacity: number; dy: number; transition: Transition[] }[];
  bars: { h: number; opacity: number; transition: Transition[]; wave: Animation }[];
}

export interface FaceVisual {
  mode: Mode;
  isEmotion: boolean;
  accent: { color: Hex; transition: Transition[] };
  face: { dy: number; rot: number; scale: number; origin: Pair; transition: Transition[] };
  eyes: [EyeVisual, EyeVisual];
  brows: [BrowVisual, BrowVisual];
  mouth: MouthVisual;
  layers: {
    closedArcs: LayerVisual & { color: Hex; mouth: boolean };
    stars: LayerVisual;
    sparks: LayerVisual;
    gears: LayerVisual;
    tongue: LayerVisual;
    blush: Visibility;
    head: Visibility;
  };
  components: Record<ComponentKind, ComponentVisual>;
}

export type MessageKey =
  | 'recLabel' | 'approve' | 'deny' | 'faceLabel' | 'more' | 'back';
