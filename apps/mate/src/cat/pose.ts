// Kuro's poses. Every pose family fills the same flat vector of numbers, so
// blending between families and layering gestures on top is plain arithmetic
// and nothing ever snaps. Families are authored facing screen right in "cat
// units": the origin is the ground under the cat, y grows downward, and the
// cat sitting upright is CAT_HEIGHT units from the ground to the ear tips.
// The body mirrors x by the side the cat faces when it draws.

import type { Gesture, Mood } from "../types";

export const CAT_HEIGHT = 235;
/** The scruff, where a held cat hangs from, in units above the ground. */
export const SCRUFF = 100;

/** Tail joints: short segments keep its outline smooth at any size. */
export const TAIL_SEGMENTS = 16;
export const TAIL_STEP = 128 / TAIL_SEGMENTS;

// ------------------------------------------------------------ pose layout
// Head: center, tilt (radians, clockwise), pseudo-3D turn (-1 … 1), squish (scale y).
export const HX = 0, HY = 1, TILT = 2, TURN = 3, SQUISH = 4;
// Chest and haunch: two ellipses whose union is the torso.
export const CX = 5, CY = 6, CRX = 7, CRY = 8;
export const BX = 9, BY = 10, BRX = 11, BRY = 12;
// Legs: shoulder or hip, paw, knee bend (-1 … 1), raise (paw turned up),
// beans (pads shown), paw size (0 hides the leg), outline (0 when the leg
// lies inside the body and should melt into it).
export const LEGS = 13;
export const LEG_SIZE = 9;
export const RX = 0, RY = 1, PX = 2, PY = 3, BEND = 4, RAISE = 5, BEANS = 6, PAW = 7, LINE = 8;
/** Front near, front far, hind near, hind far (near = toward the viewer in side views). */
export const FN = 0, FF = 1, HN = 2, HF = 3;
// Tail: root and one direction per segment (0 points up, positive turns toward +x).
export const TAIL_X = LEGS + 4 * LEG_SIZE;
export const TAIL_Y = TAIL_X + 1;
export const TAIL_A = TAIL_X + 2;
// Ears turned outward (radians) and flattened (scale y), a lean of the whole
// cat around the ground point, and a vertical bounce.
export const EAR_OUT = TAIL_A + TAIL_SEGMENTS;
export const EAR_FLAT = EAR_OUT + 1;
export const LEAN = EAR_OUT + 2;
export const BOUNCE = EAR_OUT + 3;
export const POSE_SIZE = EAR_OUT + 4;

/** Upper and lower segment lengths of front and hind legs. */
export const LEG_LENGTH = [
  [26, 24],
  [26, 24],
  [24, 24],
  [24, 24],
] as const;

/** What a family needs besides the motion. */
export interface Ctx {
  t: number;
  phase: number;
  /** Smoothed air lift: -1 rising … +1 falling. */
  lift: number;
  /** |facing|, clamped to 1. */
  turn: number;
  /** 0 awake … 1 asleep, smoothed. */
  sleep: number;
  /** Swing angular velocity while dangling (rad/s), smoothed. */
  swingVel: number;
}

export const FAMILIES = ["stand", "walk", "sit", "floorSit", "air", "dangle", "peek", "bow"] as const;
export type Family = (typeof FAMILIES)[number];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const smooth01 = (v: number) => {
  const x = clamp(v, 0, 1);
  return x * x * (3 - 2 * x);
};

function head(o: Float64Array, x: number, y: number, tilt: number, turn: number, squish = 1): void {
  o[HX] = x;
  o[HY] = y;
  o[TILT] = tilt;
  o[TURN] = turn;
  o[SQUISH] = squish;
}

function torso(o: Float64Array, cx: number, cy: number, crx: number, cry: number, bx: number, by: number, brx: number, bry: number): void {
  o[CX] = cx;
  o[CY] = cy;
  o[CRX] = crx;
  o[CRY] = cry;
  o[BX] = bx;
  o[BY] = by;
  o[BRX] = brx;
  o[BRY] = bry;
}

function leg(o: Float64Array, i: number, rx: number, ry: number, px: number, py: number, bend = 0, raise = 0, beans = 0, paw = 1, line = 1): void {
  const b = LEGS + i * LEG_SIZE;
  o[b + RX] = rx;
  o[b + RY] = ry;
  o[b + PX] = px;
  o[b + PY] = py;
  o[b + BEND] = bend;
  o[b + RAISE] = raise;
  o[b + BEANS] = beans;
  o[b + PAW] = paw;
  o[b + LINE] = line;
}

/**
 * A tail from (x, y), measured in eighths of its length: it starts pointing
 * at a0, turns by `bend` per eighth, curls by `tip` more over the last three
 * eighths, and a wave of `sway` runs along it, growing toward the tip.
 */
function tail(o: Float64Array, x: number, y: number, a0: number, bend: number, tip: number, sway: number, wave: number): void {
  o[TAIL_X] = x;
  o[TAIL_Y] = y;
  for (let i = 0; i < TAIL_SEGMENTS; i++) {
    const v = (i * 8) / TAIL_SEGMENTS;
    const curl = Math.max(0, v - 4) / 3;
    o[TAIL_A + i] = a0 + bend * v + tip * curl + sway * ((v + 1) / 8) * Math.sin(wave - v * 0.55);
  }
}

function rest(o: Float64Array, earOut = 0, earFlat = 1): void {
  o[EAR_OUT] = earOut;
  o[EAR_FLAT] = earFlat;
  o[LEAN] = 0;
  o[BOUNCE] = 0;
}

// ------------------------------------------------------------- families

/** Sitting upright, idle: breathing, a swishing tail. Dozes off with `sleep`. */
function stand(o: Float64Array, c: Ctx): void {
  const t = c.t;
  const s = c.sleep;
  const br = Math.sin(t * (1.7 - 0.6 * s));
  head(o, c.turn * 4, -144 + br * 0.9 + s * 9, 0.03 * Math.sin(t * 0.6) + s * 0.16, c.turn * 0.8);
  torso(o, c.turn * 2, -70 + br * 0.5 + s * 2, 44, 34 + br * 0.9, 0, -33, 60, 31);
  // Front legs melt into the chest: only the paws show, as in the concept.
  leg(o, FN, 19, -58, 21, -9, 0, 0, 0, 1, 0);
  leg(o, FF, -19, -58, -21, -9, 0, 0, 0, 1, 0);
  // Hind feet tucked behind the haunches.
  leg(o, HN, 26, -30, 26, -15, 0, 0, 0, 0.9);
  leg(o, HF, -26, -30, -26, -15, 0, 0, 0, 0.9);
  tail(o, -44, -14, -1.7, 0.25, 0.4, 0.2 * (1 - 0.7 * s), t * 1.8);
  rest(o, 0.14 * s);
}

/** On a window's top edge: the same, with the tail hanging over the edge. */
function sit(o: Float64Array, c: Ctx): void {
  stand(o, c);
  tail(o, -32, -8, -2.45, -0.1, -0.08, 0.12 * (1 - 0.6 * c.sleep), c.t * 1.3);
}

/** A trot, side on: diagonal legs together, the body bobbing twice a cycle. */
function walk(o: Float64Array, c: Ctx): void {
  const p = c.phase;
  const bob = -3.2 * (0.5 - 0.5 * Math.cos(2 * p));
  head(o, 56, -120 + bob * 0.6, 0.045 * Math.sin(2 * p + 0.8), 0.55);
  torso(o, 24, -60 + bob, 40, 32, -30, -58 + bob, 44, 34);
  step(o, FN, 32, -50 + bob, p, -0.35);
  step(o, FF, 20, -50 + bob, p + Math.PI, -0.35);
  step(o, HN, -32, -48 + bob, p + Math.PI, 0.45);
  step(o, HF, -44, -48 + bob, p, 0.45);
  tail(o, -66, -72 + bob, -0.6, 0.12, 0.45, 0.2, p);
  rest(o, 0.06);
}

function step(o: Float64Array, i: number, rx: number, ry: number, phase: number, bend: number): void {
  // The paw slides back on the ground and swings forward lifted.
  const px = rx + 15 * Math.cos(phase);
  const lift = Math.max(0, -Math.sin(phase));
  leg(o, i, rx, ry, px, -8 - 10 * lift, bend * (1 + lift));
}

/** A loaf on the floor, paws tucked and the tail around the front; curled up asleep. */
function floorSit(o: Float64Array, c: Ctx): void {
  const t = c.t;
  const s = c.sleep;
  const br = Math.sin(t * (1.6 - 0.75 * s)) * (1 + 0.5 * s);
  head(o, lerp(28, 34, s), lerp(-110, -88, s) + br * 0.6, lerp(0.04, 0.26, s), lerp(0.25, 0.12, s));
  torso(o, 14, -38 + br * 0.3, 58, 36 + br * 0.8, -36, -40 + br * 0.2, lerp(56, 58, s), 38 + br * 0.9);
  leg(o, FN, 44, -16, 46, -8, 0, 0, 0, lerp(0.9, 0, s));
  leg(o, FF, 18, -16, 20, -8, 0, 0, 0, lerp(0.9, 0, s));
  leg(o, HN, -40, -34, -44, -18, 0, 0, 0, 0);
  leg(o, HF, -50, -34, -54, -18, 0, 0, 0, 0);
  // Angles past -π keep the blend from other families swinging the tail
  // down and around rather than up over the back.
  tail(o, -84, -17, -4.4 + 0.05 * s, -0.06, -0.4 - 0.3 * s, 0.1 * (1 - s), t * 1.2);
  rest(o, lerp(0.05, 0.22, s));
}

/** In the air: tucked while rising, stretched with paws forward while falling. */
function air(o: Float64Array, c: Ctx): void {
  const u = smooth01(0.5 + c.lift * 0.8);
  const w = c.t * 9;
  head(o, lerp(6, 12, u), lerp(-138, -152, u), lerp(-0.04, 0.05, u), c.turn * 0.6);
  torso(o, lerp(0, 4, u), lerp(-74, -90, u), lerp(42, 40, u), lerp(36, 38, u), lerp(0, 0, u), lerp(-50, -60, u), lerp(48, 44, u), lerp(30, 34, u));
  leg(o, FN, lerp(18, 20, u), lerp(-64, -80, u), lerp(22, 38, u), lerp(-36, -16, u), lerp(0.3, 0.3, u), lerp(0.3, 0.2, u), lerp(0.4, 0.1, u));
  leg(o, FF, lerp(-16, -14, u), lerp(-64, -80, u), lerp(-20, -28, u), lerp(-36, -18, u), lerp(-0.3, -0.3, u), lerp(0.3, 0.2, u), lerp(0.4, 0.1, u));
  leg(o, HN, lerp(30, 28, u), lerp(-36, -46, u), lerp(38, 42, u), lerp(-22, -9, u), 0.4);
  leg(o, HF, lerp(-30, -28, u), lerp(-36, -46, u), lerp(-38, -40, u), lerp(-22, -9, u), -0.4);
  // The tail streams behind the motion: down while rising, up while falling.
  tail(o, lerp(-30, -26, u), lerp(-40, -58, u), lerp(-2.4, -0.75, u), lerp(-0.1, 0.08, u), lerp(-0.3, 0.45, u), 0.12, w);
  rest(o, lerp(0.05, 0.3, u), lerp(1, 0.85, u));
  o[LEAN] = c.turn * lerp(0.05, 0.12, u);
}

/** Held by the scruff: limp, legs and tail hanging. */
function dangle(o: Float64Array, c: Ctx): void {
  const t = c.t;
  const lag = clamp(c.swingVel * 0.16, -0.6, 0.6);
  head(o, 0, -140, 0.02 * Math.sin(t * 0.8), c.turn * 0.35);
  torso(o, 0, -64, 35, 35, 0, -12, 40, 44);
  leg(o, FN, 17, -70, 18 - lag * 8, -20, 0, 0.35);
  leg(o, FF, -17, -70, -18 - lag * 8, -20, 0, 0.35);
  leg(o, HN, 21, 16, 23 - lag * 16, 60, 0, 0.45);
  leg(o, HF, -21, 16, -23 - lag * 16, 60, 0, 0.45);
  tail(o, 0, 22, -Math.PI + lag * 0.5, lag * 0.12, 0.2, 0.1, t * 1.4);
  rest(o, 0.18, 0.95);
}

/** Tucked at a screen edge (on the -x side), peeking in. */
function peek(o: Float64Array, c: Ctx): void {
  const t = c.t;
  head(o, -8, -98 + Math.sin(t * 1.3) * 1.2, 0.34 + 0.04 * Math.sin(t * 0.9), 0.5);
  torso(o, -82, -48, 42, 32, -122, -38, 50, 34);
  // One paw holds on to the screen edge; the other rests on the floor.
  leg(o, FN, -60, -58, -30, -64, 0.4, 1, 1);
  leg(o, FF, -68, -40, -40, -9);
  leg(o, HN, -110, -30, -100, -8, 0, 0, 0, 0);
  leg(o, HF, -126, -30, -116, -8, 0, 0, 0, 0);
  tail(o, -160, -50, -0.4, 0.1, 0.35, 0.25, t * 1.6);
  rest(o, 0.05);
}

/** The big stretch: front low with paws far forward, rear up. */
function bow(o: Float64Array, c: Ctx): void {
  head(o, 52, -92, -0.3, 0.4);
  torso(o, 30, -36, 36, 26, -32, -66, 40, 34);
  leg(o, FN, 40, -32, 124, -8, -0.15);
  leg(o, FF, 30, -32, 112, -8, -0.15);
  leg(o, HN, -24, -50, -22, -8, 0.3);
  leg(o, HF, -36, -50, -34, -8, 0.3);
  tail(o, -62, -86, -0.25, 0.09, 0.3, 0.12, c.t * 1.5);
  rest(o, 0.35, 0.9);
}

export const POSES: Record<Family, (o: Float64Array, c: Ctx) => void> = {
  stand,
  walk,
  sit,
  floorSit,
  air,
  dangle,
  peek,
  bow,
};

/** Families drawn side on (the far front leg goes behind the body). */
export const SIDE_ON: Record<Family, boolean> = {
  stand: false,
  walk: true,
  sit: false,
  floorSit: false,
  air: false,
  dangle: false,
  peek: false,
  bow: true,
};

// ------------------------------------------------------------- gestures

export const GESTURES = ["wave", "reach", "shy", "cheer", "talk", "pat"] as const satisfies readonly Gesture[];

/** How far through a gesture of `length` seconds the body is: eases in and out. */
export function envelope(t: number, rise: number, fall: number, length: number): number {
  return smooth01(t / rise) * (1 - smooth01((t - (length - fall)) / fall));
}

function setPaw(o: Float64Array, i: number, x: number, y: number, w: number, bend: number, beans: number): void {
  const b = LEGS + i * LEG_SIZE;
  o[b + PX] = lerp(o[b + PX], x, w);
  o[b + PY] = lerp(o[b + PY], y, w);
  o[b + BEND] = lerp(o[b + BEND], bend, w);
  o[b + RAISE] = lerp(o[b + RAISE], 1, w);
  o[b + BEANS] = lerp(o[b + BEANS], beans, w);
  o[b + PAW] = lerp(o[b + PAW], 1, w);
  o[b + LINE] = lerp(o[b + LINE], 1, w);
}

/** Puts a paw over the eye at head x `ex`. */
function overEye(o: Float64Array, i: number, ex: number, w: number, bend: number): void {
  const c = Math.cos(o[TILT]);
  const s = Math.sin(o[TILT]);
  const lx = ex * (1 - 0.12 * Math.abs(o[TURN])) + o[TURN] * 14;
  const ly = 10;
  setPaw(o, i, o[HX] + lx * c - ly * s, o[HY] + lx * s + ly * c, w, bend, 0);
}

/**
 * Layers the upper-body gestures on a blended pose (authored side on).
 * `weights` follows GESTURES; `look` is the pointer in authored units, or NaN.
 */
export function gestures(o: Float64Array, weights: Float64Array, t: number, gt: number, lookX: number, lookY: number): void {
  const fn = LEGS + FN * LEG_SIZE;
  const ff = LEGS + FF * LEG_SIZE;
  const wave = weights[0];
  const reach = weights[1];
  const shy = weights[2];
  const cheer = weights[3];
  const talk = weights[4];
  const pat = weights[5];
  if (wave > 0.001) {
    // The paw beside the head, waving from the elbow.
    const a = 0.32 * Math.sin(gt * 9);
    const dx = 46;
    const dy = -56;
    const x = o[fn + RX] + dx * Math.cos(a) - dy * Math.sin(a);
    const y = o[fn + RY] + dx * Math.sin(a) + dy * Math.cos(a);
    setPaw(o, FN, x, y, wave, -0.6, 1);
    o[TILT] += 0.07 * wave;
  }
  if (reach > 0.001) {
    // The paw on the pointer's side reaches for it, batting a little.
    const i = !Number.isFinite(lookX) || lookX >= o[HX] ? FN : FF;
    const r = LEGS + i * LEG_SIZE;
    let dx = 0.72;
    let dy = -0.7;
    if (Number.isFinite(lookX)) {
      dx = lookX - o[r + RX];
      dy = Math.min(lookY - o[r + RY], Math.abs(dx) * 0.4);
      const d = Math.hypot(dx, dy) || 1;
      dx /= d;
      dy /= d;
    }
    const swipe = 4 * Math.sin(gt * 12);
    setPaw(o, i, o[r + RX] + dx * (62 + swipe), o[r + RY] + dy * (62 + swipe), reach, dx > 0 ? -0.5 : 0.5, 1);
  }
  if (shy > 0.001) {
    // Paws over the eyes.
    o[HY] += 6 * shy;
    o[TILT] += 0.05 * shy;
    overEye(o, FN, 26, shy, 0.7);
    overEye(o, FF, -26, shy, -0.7);
  }
  if (cheer > 0.001) {
    const b = Math.abs(Math.sin(gt * 7));
    setPaw(o, FN, o[fn + RX] + 34, o[fn + RY] - 58 - 4 * b, cheer, -0.6, 1);
    setPaw(o, FF, o[ff + RX] - 34, o[ff + RY] - 58 - 4 * b, cheer, 0.6, 1);
    o[BOUNCE] -= 10 * b * cheer;
  }
  if (talk > 0.001) {
    o[BOUNCE] -= 2.5 * Math.abs(Math.sin(gt * 7)) * talk;
    o[TILT] += 0.05 * Math.sin(gt * 3.5) * talk;
  }
  if (pat > 0.001) {
    // Leaning into the hand, ears folded back.
    o[HY] += 3 * pat;
    o[SQUISH] = lerp(o[SQUISH], 0.94, pat);
    o[TILT] += 0.07 * Math.sin(t * 2.2) * pat;
    o[EAR_OUT] += 0.45 * pat;
    o[EAR_FLAT] = lerp(o[EAR_FLAT], 0.86, pat);
  }
}

// ------------------------------------------------------------- face

// Eye styles (weights): open, happy ^^, closed (asleep), cross ><.
export const F_OPEN = 0, F_HAPPY = 1, F_CLOSED = 2, F_CROSS = 3;
// Upper lid (0 open … 1 shut) and its tilt (+ angry, - sad), eye size bonus, pupil roundness.
export const F_LID = 4, F_LID_TILT = 5, F_WIDE = 6, F_ROUND = 7;
// Mouth: the :3 line, opening (0 … 1), width, frown, fangs.
export const F_MOUTH_W = 8, F_OPEN_M = 9, F_WIDE_M = 10, F_FROWN = 11, F_FANGS = 12;
export const F_BLUSH = 13, F_EAR_OUT = 14, F_EAR_FLAT = 15, F_PUFF = 16;
export const FACE_SIZE = 17;

/** How fast each face value follows its target (1/s). */
export const FACE_RATE = Float64Array.from([16, 16, 16, 16, 11, 10, 12, 8, 20, 20, 20, 16, 16, 5, 10, 10, 12]);

const MOODS: Record<Mood, number[]> = {
  //          open happy closed cross lid  tilt  wide round mw   open  wideM frown fangs blush earO earF  puff
  neutral:   [1, 0, 0, 0, 0.06, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0],
  happy:     [0, 1, 0, 0, 0, 0, 0, 0.2, 1, 0.5, 1, 0, 0, 0.75, -0.06, 1, 0],
  surprised: [1, 0, 0, 0, 0, 0, 0.12, 1, 0, 0.55, 0.55, 0, 0, 0, -0.12, 1, 1],
  angry:     [0, 0, 0, 1, 0, 0, 0, 0, 0, 0.4, 0.9, 0.6, 1, 0, 0.75, 0.72, 1],
  sleepy:    [1, 0, 0, 0, 0.58, -0.08, 0, 0, 1, 0, 1, 0, 0, 0, 0.18, 1, 0],
  relaxed:   [1, 0, 0, 0, 0.42, 0, 0, 0.15, 1, 0, 1, 0, 0, 0.35, 0.1, 1, 0],
  sad:       [1, 0, 0, 0, 0.3, -0.32, 0.04, 0.45, 0, 0, 1, 1, 0, 0, 0.7, 0.88, 0],
};

function style(f: Float64Array, which: number): void {
  for (let i = F_OPEN; i <= F_CROSS; i++) f[i] = i === which ? 1 : 0;
}

/** The face a mood and gesture ask for. `talkOpen` animates the mouth while talking. */
export function faceTarget(f: Float64Array, mood: Mood, gesture: Gesture, gt: number, closed: boolean, stretch: number): void {
  const m = MOODS[mood];
  for (let i = 0; i < FACE_SIZE; i++) f[i] = m[i];
  if (gesture === "pat") {
    style(f, F_HAPPY);
    f[F_BLUSH] = 0.85;
    f[F_MOUTH_W] = 1;
    f[F_OPEN_M] = 0.18;
    f[F_EAR_OUT] = Math.max(f[F_EAR_OUT], 0);
    f[F_FROWN] = 0;
    f[F_PUFF] = 0;
  } else if (gesture === "shy") {
    style(f, F_CLOSED);
    f[F_BLUSH] = 1;
    f[F_EAR_OUT] = Math.max(f[F_EAR_OUT], 0.35);
  } else if (gesture === "cheer") {
    style(f, F_HAPPY);
    f[F_OPEN_M] = 0.7;
    f[F_MOUTH_W] = 1;
    f[F_FROWN] = 0;
    f[F_BLUSH] = Math.max(f[F_BLUSH], 0.5);
  } else if (gesture === "talk") {
    // A meow every half second or so.
    const meow = Math.max(0, Math.sin(gt * 7.5));
    f[F_OPEN_M] = Math.max(f[F_OPEN_M] * 0.5, 0.15 + 0.6 * meow * meow);
    f[F_WIDE_M] = 0.8;
    f[F_FROWN] = 0;
  } else if (gesture === "wave") {
    f[F_OPEN_M] = Math.max(f[F_OPEN_M], 0.25);
  } else if (gesture === "reach") {
    f[F_ROUND] = Math.max(f[F_ROUND], 0.7);
    f[F_WIDE] = Math.max(f[F_WIDE], 0.06);
  }
  if (stretch > 0.01) {
    // A yawn at the top of the stretch, eyes squeezed shut.
    const yawn = smooth01((stretch - 0.35) / 0.5);
    if (yawn > 0.4) style(f, F_CROSS);
    f[F_OPEN_M] = Math.max(f[F_OPEN_M], yawn);
    f[F_WIDE_M] = lerp(f[F_WIDE_M], 0.85, yawn);
    f[F_FANGS] = Math.max(f[F_FANGS], yawn * 0.8);
    f[F_FROWN] = 0;
    f[F_MOUTH_W] = 1 - yawn;
    f[F_EAR_OUT] = Math.max(f[F_EAR_OUT], 0.3 * yawn);
  }
  if (closed) {
    style(f, F_CLOSED);
    f[F_LID] = 0;
    f[F_OPEN_M] = Math.min(f[F_OPEN_M], 0.0);
    f[F_MOUTH_W] = 1;
    f[F_FROWN] = 0;
    f[F_FANGS] = 0;
    f[F_PUFF] = 0;
  }
}
