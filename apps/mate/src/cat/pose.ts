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
  /** Seconds into the current gesture. */
  gt: number;
  /** 0 on the floor … 1 on a window's edge (the sit base's share). */
  ledge: number;
}

// The last four are not bases: "bow" is the stretch, "chin", "lie" and
// "pounce" are whole-body idle gestures (chin, kick on a ledge, bounce).
export const FAMILIES = ["stand", "walk", "sit", "floorSit", "air", "dangle", "peek", "bow", "chin", "lie", "pounce"] as const;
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

/** A loaf with the chin resting on crossed paws; on a ledge the tail hangs over the edge. */
function chin(o: Float64Array, c: Ctx): void {
  const t = c.t;
  const l = c.ledge;
  const br = Math.sin(t * 1.5);
  const sway = Math.sin(c.gt * 0.8);
  head(o, 30, -84 + br * 0.5, 0.1 + 0.05 * sway, 0.16, 0.97);
  torso(o, 14, -36 + br * 0.3, 58, 35 + br * 0.8, -36, -39 + br * 0.2, 56, 37 + br * 0.9);
  // The paws come out under the chin (drawn over the head's lower edge).
  leg(o, FN, 40, -16, 50, -20, 0, 0.15, 0, 0.95, 0);
  leg(o, FF, 16, -16, 14, -19, 0, 0.15, 0, 0.95, 0);
  leg(o, HN, -40, -34, -44, -18, 0, 0, 0, 0);
  leg(o, HF, -50, -34, -54, -18, 0, 0, 0, 0);
  tail(o, lerp(-84, -80, l), lerp(-17, -10, l), lerp(-4.4, -2.95, l), lerp(-0.06, -0.03, l), lerp(-0.5, 0.3, l) + 0.12 * sway, lerp(0.08, 0.14, l), t * 1.1);
  rest(o, 0.1);
}

/** Lying on a window's edge, front paws over it swinging in turn (kick on a ledge). */
function lie(o: Float64Array, c: Ctx): void {
  const t = c.t;
  const a = c.gt * 4.2;
  const br = Math.sin(t * 1.6);
  const sa = Math.sin(a);
  head(o, 30, -104 + br * 0.6 - 1.5 * Math.abs(sa), 0.06 * Math.sin(a * 0.5), 0.18);
  torso(o, 14, -36 + br * 0.3, 58, 35 + br * 0.8, -36, -38 + br * 0.2, 56, 37 + br * 0.9);
  // Each paw kicks up toward the viewer in turn, beans showing, and swings back.
  const k1 = 0.5 + 0.5 * sa;
  const k2 = 1 - k1;
  const drift = 3 * Math.sin(a * 0.5);
  leg(o, FN, 40, -14, 47 + drift + 4 * k1, 31 - 14 * k1, -0.5 * k1, 0.5 * k1, 0.9 * k1 * k1, 1 + 0.1 * k1);
  leg(o, FF, 18, -14, 17 + drift - 4 * k2, 31 - 14 * k2, 0.5 * k2, 0.5 * k2, 0.9 * k2 * k2, 1 + 0.1 * k2);
  leg(o, HN, -40, -34, -44, -18, 0, 0, 0, 0);
  leg(o, HF, -50, -34, -54, -18, 0, 0, 0, 0);
  // The tail hangs over the edge too, swishing.
  tail(o, -82, -10, -2.9, -0.04, 0.4, 0.35, t * 2.6);
  rest(o, 0.04);
}

/**
 * Side on and low before a pounce: chest down, rear up and wiggling, hind
 * feet treading; then a little hop, and again (bounce).
 */
function pounce(o: Float64Array, c: Ctx): void {
  const g = c.gt;
  const cyc = g % 3.4;
  const wig = smooth01(cyc / 1.4) * (1 - smooth01((cyc - 2.3) / 0.25));
  const hop = Math.sin(clamp((cyc - 2.45) / 0.5, 0, 1) * Math.PI);
  const wx = 6 * Math.sin(g * 15) * wig;
  const tread = Math.sin(g * 15);
  head(o, 64, -90 - 6 * hop, -0.04 - 0.05 * hop, 0.55);
  torso(o, 26, -40 - 4 * hop, 40, 28, -26 + wx, -70 - 3 * hop, 42, 32);
  leg(o, FN, 36, -36, 54 + 6 * hop, -8 - 12 * hop, -0.5, 0.2 * hop);
  leg(o, FF, 24, -36, 42 + 6 * hop, -8 - 12 * hop, -0.5, 0.2 * hop);
  leg(o, HN, -24 + wx, -58, -16, -8 - 3 * Math.max(0, tread) * wig, 0.6);
  leg(o, HF, -36 + wx, -58, -30, -8 - 3 * Math.max(0, -tread) * wig, 0.6);
  // The tail low behind, its tip twitching.
  tail(o, -64 + wx, -72, -2.05, 0.04, 0.6, 0.22 + 0.2 * wig, g * 9);
  rest(o, -0.1, 1.06);
  o[BOUNCE] = -12 * hop;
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
  chin,
  lie,
  pounce,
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
  chin: false,
  lie: false,
  pounce: true,
};

// ------------------------------------------------------------- gestures

export const GESTURES = [
  "wave", "reach", "shy", "cheer", "talk", "pat",
  "heart", "fingerHeart", "peace", "waveBoth", "hug", "sway", "bounce", "kick", "chin", "tilt", "search", "yawn",
] as const satisfies readonly Gesture[];
export type CatGesture = (typeof GESTURES)[number];
/** Where each gesture's weight sits in GESTURES. */
export const G = Object.fromEntries(GESTURES.map((g, i) => [g, i])) as Record<CatGesture, number>;
/** Gestures from here on are idle ones: they ease in softly and only show on a resting base. */
export const IDLE_FROM = G.heart;

/** A slow blink, the cat way of saying "I love you": lids down, held, up, over 1.8 s. */
export function slowBlink(t: number): number {
  if (t <= 0 || t >= 1.8) return 0;
  return smooth01(t / 0.6) * (1 - smooth01((t - 1.05) / 0.75));
}

/** How wide the looping yawn is (0 … 1): one big yawn every 6.5 s. */
export function yawnCurve(gt: number): number {
  const p = gt % 6.5;
  return smooth01((p - 0.2) / 0.7) * (1 - smooth01((p - 2.1) / 0.6));
}

/** Where a point on the head (head units, upright) is in authored units, from the last head values. */
const onHead = { x: 0, y: 0 };
function headPoint(o: Float64Array, lx: number, ly: number): void {
  const c = Math.cos(o[TILT]);
  const s = Math.sin(o[TILT]);
  const sq = o[SQUISH];
  onHead.x = o[HX] + lx * c - ly * sq * s;
  onHead.y = o[HY] + lx * s + ly * sq * c;
}

/** Bends the tail toward a shape written as in `tail`, by weight `w`. */
function tailTo(o: Float64Array, w: number, x: number, y: number, a0: number, bend: number, tip: number, sway: number, wave: number): void {
  o[TAIL_X] = lerp(o[TAIL_X], x, w);
  o[TAIL_Y] = lerp(o[TAIL_Y], y, w);
  for (let i = 0; i < TAIL_SEGMENTS; i++) {
    const v = (i * 8) / TAIL_SEGMENTS;
    const curl = Math.max(0, v - 4) / 3;
    const a = a0 + bend * v + tip * curl + sway * ((v + 1) / 8) * Math.sin(wave - v * 0.55);
    o[TAIL_A + i] = lerp(o[TAIL_A + i], a, w);
  }
}

/** Adds a wave along the tail (growing toward the tip) and a curl of the last three eighths. */
export function tailWave(o: Float64Array, sway: number, wave: number, tip: number): void {
  for (let i = 0; i < TAIL_SEGMENTS; i++) {
    const v = (i * 8) / TAIL_SEGMENTS;
    o[TAIL_A + i] += sway * ((v + 1) / 8) * Math.sin(wave - v * 0.5) + (tip * Math.max(0, v - 5)) / 3;
  }
}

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

/** Raises a front leg's shoulder toward a paw held up high, so the leg doesn't stretch so far. */
function shoulder(o: Float64Array, i: number, dx: number, dy: number, w: number): void {
  const b = LEGS + i * LEG_SIZE;
  o[b + RX] += dx * w;
  o[b + RY] += dy * w;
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
 * `loaf` and `ledge` are the floorSit and sit shares, for the idle gestures.
 * Chin, bounce, and kick on a ledge are families of their own (see body).
 */
export function gestures(
  o: Float64Array, weights: Float64Array, t: number, gt: number, lookX: number, lookY: number, loaf: number, ledge: number,
): void {
  const fn = LEGS + FN * LEG_SIZE;
  const ff = LEGS + FF * LEG_SIZE;
  const wave = weights[G.wave];
  const reach = weights[G.reach];
  const shy = weights[G.shy];
  const cheer = weights[G.cheer];
  const talk = weights[G.talk];
  const pat = weights[G.pat];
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
  idle(o, weights, t, gt, lookX, loaf, ledge);
}

/** The idle gestures that layer on a resting base. */
function idle(o: Float64Array, weights: Float64Array, t: number, gt: number, lookX: number, loaf: number, ledge: number): void {
  const fn = LEGS + FN * LEG_SIZE;
  const ff = LEGS + FF * LEG_SIZE;
  const up = 1 - loaf;
  const look = Number.isFinite(lookX);
  const heart = weights[G.heart];
  const fingerHeart = weights[G.fingerHeart];
  const peace = weights[G.peace];
  const waveBoth = weights[G.waveBoth];
  const hug = weights[G.hug];
  const sway = weights[G.sway];
  const kick = weights[G.kick] * (1 - ledge);
  const tilt = weights[G.tilt];
  const search = weights[G.search];
  const yawn = weights[G.yawn];
  if (heart > 0.001) {
    // Sitting up tall, paws together under the chin: "please".
    const w = heart;
    o[HY] -= 7 * w;
    o[CY] -= 5 * up * w;
    o[CRY] += 4 * up * w;
    o[TILT] += 0.07 * Math.sin(gt * 1.2) * w;
    headPoint(o, o[TURN] * 16, 60);
    const bob = 1.5 * Math.sin(t * 2.2);
    setPaw(o, FN, onHead.x + 11, onHead.y + bob, w, -0.4, 1);
    setPaw(o, FF, onHead.x - 11, onHead.y + bob, w, 0.4, 1);
  }
  if (fingerHeart > 0.001) {
    // A beckoning lucky-cat paw by the cheek (the wink is in the face).
    const w = fingerHeart;
    const beck = 0.5 - 0.5 * Math.cos(gt * 4.4);
    o[TILT] += 0.09 * w;
    shoulder(o, FN, 8, -22, w);
    headPoint(o, 60 + o[TURN] * 8, 22 + 8 * beck);
    setPaw(o, FN, onHead.x, onHead.y, w, -0.5, 0.25);
    o[fn + RAISE] -= 0.8 * beck * w;
  }
  if (peace > 0.001) {
    // A paw held up high by the head, wiggling, the head tilted away.
    const w = peace;
    o[TILT] -= 0.15 * w;
    o[HX] -= 4 * w;
    shoulder(o, FN, 10, -26, w);
    headPoint(o, 82, -20 + 2.5 * Math.sin(gt * 6));
    setPaw(o, FN, onHead.x, onHead.y, w, -0.7, 1);
    o[BOUNCE] -= 1.5 * Math.abs(Math.sin(gt * 3)) * w;
  }
  if (waveBoth > 0.001) {
    // Both paws batting the air in turn, up by the cheeks.
    const w = waveBoth;
    const a = gt * 7.5;
    const u1 = Math.max(0, Math.sin(a));
    const u2 = Math.max(0, -Math.sin(a));
    const dx = 58 - 16 * loaf;
    shoulder(o, FN, 4, -14 * up, w);
    shoulder(o, FF, -4, -14 * up, w);
    setPaw(o, FN, o[HX] + dx - 8 * u1, o[HY] + 46 - 18 * u1, w, -0.6, 1);
    setPaw(o, FF, o[HX] - dx + 8 * u2, o[HY] + 46 - 18 * u2, w, 0.6, 1);
    o[BOUNCE] -= 3 * (u1 + u2) * w;
    o[TILT] += 0.05 * Math.sin(a) * w;
  }
  if (hug > 0.001) {
    // The tail wrapped round her paws, kneading in turn: purring.
    const w = hug;
    const a = gt * 4.6;
    const k1 = Math.max(0, Math.sin(a));
    const k2 = Math.max(0, -Math.sin(a));
    o[fn + PY] -= 6 * k1 * w;
    o[ff + PY] -= 6 * k2 * w;
    o[fn + PX] += 1.5 * k1 * w;
    o[ff + PX] -= 1.5 * k2 * w;
    o[HY] += 3 * w;
    o[SQUISH] = lerp(o[SQUISH], 0.96, w);
    o[TILT] += (0.06 + 0.04 * Math.sin(gt * 0.9)) * w;
    o[EAR_OUT] += 0.1 * w;
    // A loaf's tail is round the front already; on a ledge it lies along it.
    tailTo(o, w * up, -42, -12, -4.0 - 0.5 * ledge, -0.09 + 0.05 * ledge, -1.4, 0.05, t * 1.2);
  }
  if (sway > 0.001) {
    // Rocking gently side to side, the tail swaying slowly with her (humming).
    const w = sway;
    const a = gt * 1.8;
    o[LEAN] += 0.055 * (1 - 0.4 * loaf) * Math.sin(a) * w;
    o[TILT] += 0.08 * Math.sin(a - 0.6) * w;
    tailWave(o, 0.32 * w, a * 0.9, 0);
  }
  if (kick > 0.001) {
    // Weight shifting from paw to paw, the tail flicking with it.
    const w = kick;
    const a = gt * 2.4;
    const sa = Math.sin(a);
    o[LEAN] += 0.045 * (1 - 0.5 * loaf) * sa * w;
    o[TILT] -= 0.05 * sa * w;
    o[fn + PY] -= 7 * Math.max(0, -sa) * up * w;
    o[ff + PY] -= 7 * Math.max(0, sa) * up * w;
    const flick = Math.max(0, Math.sin(gt * 4.8));
    tailWave(o, 0.25 * w, a, (0.6 * flick * flick * flick - 0.2) * w);
  }
  if (tilt > 0.001) {
    // A curious head tilt toward what she looks at, or to each side in turn.
    const w = tilt;
    const dir = look ? clamp((lookX - o[HX]) / 50, -1, 1) : clamp(2.5 * Math.sin(gt * 0.7 + 1), -1, 1);
    const deep = 0.3 + 0.04 * Math.sin(gt * 2.1);
    o[TILT] += dir * deep * w;
    o[HX] += dir * 7 * w;
    o[LEAN] += dir * 0.03 * w;
    o[EAR_OUT] -= 0.1 * w;
    o[EAR_FLAT] *= 1 + 0.08 * w;
  }
  if (search > 0.001) {
    // Periscope: sitting tall, neck stretched, ears forward, scanning.
    const w = search;
    o[HY] -= (28 - 6 * loaf) * w;
    o[CY] -= (12 - 4 * loaf) * w;
    o[CRY] += 9 * w;
    o[EAR_OUT] -= 0.14 * w;
    o[EAR_FLAT] *= 1 + 0.1 * w;
    if (!look) o[TURN] += 0.6 * Math.sin(gt * 0.8) * w;
    // A quick focusing bob now and then.
    o[HY] += 2 * Math.sin(gt * 11) * smooth01(Math.sin(gt * 0.9) * 4 - 3) * w;
  }
  if (yawn > 0.001) {
    // Head back and ears out at the top of each yawn (the mouth is in the face).
    const w = yawn;
    const y = yawnCurve(gt) * w;
    o[HY] -= 5 * y;
    o[SQUISH] *= 1 + 0.05 * y;
    o[TILT] -= 0.05 * y;
    o[EAR_OUT] += 0.3 * y;
    o[EAR_FLAT] *= 1 - 0.1 * y;
    o[CY] -= 3 * up * y;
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
/** A wink: the eye away from the near front paw closes in a happy curve. */
export const F_WINK = 17;
export const FACE_SIZE = 18;

/** How fast each face value follows its target (1/s). */
export const FACE_RATE = Float64Array.from([16, 16, 16, 16, 11, 10, 12, 8, 20, 20, 20, 16, 16, 5, 10, 10, 12, 12]);

const MOODS: Record<Mood, number[]> = {
  //          open happy closed cross lid  tilt  wide round mw   open  wideM frown fangs blush earO earF  puff wink
  neutral:   [1, 0, 0, 0, 0.06, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0],
  happy:     [0, 1, 0, 0, 0, 0, 0, 0.2, 1, 0.5, 1, 0, 0, 0.75, -0.06, 1, 0, 0],
  surprised: [1, 0, 0, 0, 0, 0, 0.12, 1, 0, 0.55, 0.55, 0, 0, 0, -0.12, 1, 1, 0],
  angry:     [0, 0, 0, 1, 0, 0, 0, 0, 0, 0.4, 0.9, 0.6, 1, 0, 0.75, 0.72, 1, 0],
  sleepy:    [1, 0, 0, 0, 0.58, -0.08, 0, 0, 1, 0, 1, 0, 0, 0, 0.18, 1, 0, 0],
  relaxed:   [1, 0, 0, 0, 0.42, 0, 0, 0.15, 1, 0, 1, 0, 0, 0.35, 0.1, 1, 0, 0],
  sad:       [1, 0, 0, 0, 0.3, -0.32, 0.04, 0.45, 0, 0, 1, 1, 0, 0, 0.7, 0.88, 0, 0],
};

function style(f: Float64Array, which: number): void {
  for (let i = F_OPEN; i <= F_CROSS; i++) f[i] = i === which ? 1 : 0;
}

/** The idle gestures' faces: soft and sweet whatever the mood. */
function idleFace(f: Float64Array, gesture: Gesture, gt: number): void {
  f[F_LID] = 0;
  f[F_LID_TILT] = 0;
  f[F_FROWN] = 0;
  f[F_FANGS] = 0;
  f[F_PUFF] = 0;
  f[F_MOUTH_W] = 1;
  f[F_OPEN_M] = 0;
  f[F_WIDE_M] = 1;
  f[F_WIDE] = 0;
  f[F_EAR_OUT] = Math.min(f[F_EAR_OUT], 0.1);
  f[F_EAR_FLAT] = 1;
  switch (gesture) {
    case "heart":
      // Soft round eyes; the body adds slow blinks on a beat.
      style(f, F_OPEN);
      f[F_ROUND] = 0.6;
      f[F_BLUSH] = 0.9;
      break;
    case "fingerHeart":
      style(f, F_OPEN);
      f[F_WINK] = 1;
      f[F_ROUND] = 0.45;
      f[F_OPEN_M] = 0.35;
      f[F_BLUSH] = 0.75;
      break;
    case "peace":
      style(f, F_HAPPY);
      f[F_OPEN_M] = 0.6;
      f[F_BLUSH] = 0.7;
      break;
    case "waveBoth":
      style(f, F_OPEN);
      f[F_ROUND] = 0.75;
      f[F_OPEN_M] = 0.55;
      f[F_BLUSH] = 0.45;
      break;
    case "hug":
      style(f, F_HAPPY);
      f[F_BLUSH] = 1;
      f[F_EAR_OUT] = 0.12;
      break;
    case "sway":
      // Eyes smiling, humming.
      style(f, F_HAPPY);
      f[F_OPEN_M] = 0.12 + 0.12 * Math.max(0, Math.sin(gt * 3.4));
      f[F_WIDE_M] = 0.6;
      f[F_BLUSH] = 0.45;
      break;
    case "bounce":
      // Hunting eyes: wide, pupils huge.
      style(f, F_OPEN);
      f[F_ROUND] = 1;
      f[F_WIDE] = 0.12;
      f[F_EAR_OUT] = -0.15;
      break;
    case "kick":
      style(f, F_HAPPY);
      f[F_OPEN_M] = 0.4;
      f[F_BLUSH] = 0.4;
      break;
    case "chin":
      style(f, F_OPEN);
      f[F_ROUND] = 0.55;
      f[F_OPEN_M] = 0.12;
      f[F_BLUSH] = 0.6;
      break;
    case "tilt":
      // A little "o?".
      style(f, F_OPEN);
      f[F_ROUND] = 0.9;
      f[F_WIDE] = 0.1;
      f[F_OPEN_M] = 0.24;
      f[F_WIDE_M] = 0.5;
      f[F_MOUTH_W] = 0.3;
      f[F_EAR_OUT] = -0.08;
      break;
    case "search":
      style(f, F_OPEN);
      f[F_ROUND] = 0.7;
      f[F_WIDE] = 0.14;
      f[F_EAR_OUT] = -0.16;
      break;
    case "yawn": {
      // Eyes squeezed shut, mouth wide with the fangs out; drowsy between yawns.
      const y = yawnCurve(gt);
      const p = gt % 6.5;
      style(f, y > 0.25 ? F_CROSS : F_OPEN);
      // Drowsy lids droop at the outer corners rather than lying flat (a glare).
      f[F_LID] = y > 0.25 ? 0 : p > 2 ? 0.45 - 0.2 * smooth01((p - 3) / 3) : 0.25;
      f[F_LID_TILT] = -0.14;
      f[F_OPEN_M] = 1.45 * y;
      f[F_WIDE_M] = 1 + 0.2 * y;
      f[F_FANGS] = y;
      f[F_MOUTH_W] = 1 - y;
      f[F_EAR_OUT] = 0.3 * y;
      f[F_BLUSH] = Math.max(f[F_BLUSH], 0.3);
      break;
    }
  }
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
  } else if (gesture !== "none" && gesture !== "stretch") {
    idleFace(f, gesture, gt);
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
