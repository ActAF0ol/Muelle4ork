// Kuro's poses. Every pose family fills the same flat vector of numbers, so
// blending between families and layering gestures on top is plain arithmetic
// and nothing ever snaps. Families are authored facing screen right in "cat
// units": the origin is the ground under the cat, y grows downward, and the
// cat sitting upright is CAT_HEIGHT units from the ground to the ear tips.
// The body mirrors x by the side the cat faces when it draws.

import { DANCE_BPM, DANCE_PHRASE_BEATS, HIGH_FIVE_SLAP, RPS_PAPER, RPS_REVEAL, RPS_SCISSORS, type Gesture, type Mood } from "../types";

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
// A turntable turn of the upright cat as cos and sin (1, 0 faces the viewer;
// 0, 1 shows her side with the front toward +x; -1, 0 her back), for the
// spin and for turning toward a partner. Families leave it at (1, 0).
export const SPIN_C = EAR_OUT + 4;
export const SPIN_S = EAR_OUT + 5;
/** Claws out on the near front paw (scissors), 0 … 1. */
export const CLAWS = EAR_OUT + 6;
/** A front paw up in front of the collar and face (near, far), 0 … 1: its leg is drawn over them. */
export const OVER_N = EAR_OUT + 7;
export const OVER_F = EAR_OUT + 8;
/** How the tail runs in depth as it goes out to the side, for the turntable: + back, - forward round her. */
export const TAIL_Z = EAR_OUT + 9;
export const POSE_SIZE = EAR_OUT + 10;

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

// The last seven are not bases: "bow" is the stretch (and catStretch),
// "chin", "lie" and "pounce" are whole-body idle gestures (chin, kick on a
// ledge, bounce), and "leap", "roll" and "bread" are her cat habits (0.1.62:
// the pounce, rolling over, a loaf with the paws tucked in).
export const FAMILIES = ["stand", "walk", "sit", "floorSit", "air", "dangle", "peek", "bow", "chin", "lie", "pounce", "leap", "roll", "bread"] as const;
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
  o[SPIN_C] = 1;
  o[SPIN_S] = 0;
  o[CLAWS] = 0;
  o[OVER_N] = 0;
  o[OVER_F] = 0;
  o[TAIL_Z] = 0.7;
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

// ------------------------------------------------------------- cat habits (0.1.62)

/** Seconds a pounce takes, wiggle to wiggle. */
export const POUNCE_CYCLE = 2.5;
/** Seconds of one roll over: over onto her back, a happy wiggle, back up. */
export const ROLL_CYCLE = 6;
/** Seconds of one big stretch and its yawn. */
export const STRETCH_CYCLE = 5;
/** Seconds of a tail chase: two turns, a dizzy sit, calm again. */
export const CHASE_CYCLE = 5.4;
/** Seconds of a grooming round: licking the paw, then washing face and ear twice. */
export const GROOM_CYCLE = 3.4;
/** Seconds of a head bump and its cheek rub. */
export const BUMP_CYCLE = 2.4;
/** Seconds of a batting round: three quick swats and a look. */
export const BAT_CYCLE = 1.6;
/** Seconds between slow blinks ("slowBlink"). */
export const BLINK_CYCLE = 3.4;

/** How far over she is (0 upright … 1 on her back) in the roll-over loop. */
export function rollCurve(gt: number): number {
  const p = gt % ROLL_CYCLE;
  return smooth01((p - 0.1) / 0.75) * (1 - smooth01((p - 4.5) / 0.85));
}

/** How deep into the bow she is in the catStretch loop (0 … 1). */
export function stretchCurve(gt: number): number {
  const p = gt % STRETCH_CYCLE;
  return smooth01((p - 0.05) / 0.7) * (1 - smooth01((p - 2.5) / 0.7));
}

/** The little yawn after each big stretch (0 … 1). */
export function stretchYawn(gt: number): number {
  const p = gt % STRETCH_CYCLE;
  return smooth01((p - 2.55) / 0.45) * (1 - smooth01((p - 3.55) / 0.5));
}

/** Dizzy after the tail chase (0 … 1). */
export function chaseDizzy(gt: number): number {
  const p = gt % CHASE_CYCLE;
  return smooth01((p - 2.45) / 0.25) * (1 - smooth01((p - 4.2) / 0.6));
}

/** Washing (1) rather than licking the paw (0) in the grooming loop. */
export function groomWash(gt: number): number {
  const p = gt % GROOM_CYCLE;
  return smooth01((p - 1.2) / 0.22) * (1 - smooth01((p - 2.85) / 0.3));
}

/** Seconds per loop of "lap" (lapping, then a look up licking her lips) and "nibble" (nibbling, then a chew with her head up). */
export const LAP_CYCLE = 5.2;
export const NIBBLE_CYCLE = 4.4;
/** Tongue flicks, nibbles and chews per loop (whole numbers, so each loop is the same). */
const LAP_FLICKS = 16, NIBBLE_BITES = 10, NIBBLE_CHEWS = 11;
/** 0 … 1: her head up from the saucer, licking her lips, through each loop of "lap". */
export function lapUp(gt: number): number {
  const p = gt % LAP_CYCLE;
  return smooth01((p - 3.55) / 0.35) * (1 - smooth01((p - 4.75) / 0.4));
}
/** 0 … 1: her head up from the treat, chewing, through each loop of "nibble". */
export function nibbleUp(gt: number): number {
  const p = gt % NIBBLE_CYCLE;
  return smooth01((p - 2.75) / 0.3) * (1 - smooth01((p - 3.85) / 0.35));
}

// Key poses of the pounce, blended in `leap`.
const KEY_CROUCH = new Float64Array(POSE_SIZE);
const KEY_FLY = new Float64Array(POSE_SIZE);
const KEY_PIN = new Float64Array(POSE_SIZE);

/**
 * The pounce, side on toward +x (the brain turns her to the pointer):
 * crouched low with her rear and tail tip wiggling, a spring at 1.2 s, both
 * paws pinning it down at 1.55 s, and a creep back; every POUNCE_CYCLE s.
 */
function leap(o: Float64Array, c: Ctx): void {
  const g = c.gt;
  const cyc = g % POUNCE_CYCLE;
  const wig = smooth01(cyc / 0.45) * (1 - smooth01((cyc - 1.02) / 0.16));
  const wx = 6 * Math.sin(g * 16) * wig;
  const tread = Math.sin(g * 16);
  const a = KEY_CROUCH;
  head(a, 62, -84, -0.02, 0.55);
  torso(a, 24, -36, 40, 27, -28 + wx, -66, 42, 31);
  leg(a, FN, 34, -34, 52, -8, -0.55);
  leg(a, FF, 22, -34, 40, -8, -0.55);
  leg(a, HN, -26 + wx, -54, -18, -8 - 3 * Math.max(0, tread) * wig, 0.6);
  leg(a, HF, -38 + wx, -54, -32, -8 - 3 * Math.max(0, -tread) * wig, 0.6);
  tail(a, -66 + wx, -66, -2.0, 0.05, 0.7, 0.18 + 0.3 * wig, g * 10);
  rest(a, -0.12, 1.06);
  // In flight: stretched out, front paws reaching for it, hind legs pushing off.
  const b = KEY_FLY;
  head(b, 84, -128, -0.1, 0.55);
  torso(b, 46, -70, 44, 26, -12, -72, 40, 28);
  leg(b, FN, 60, -72, 166, -52, -0.2, 0.6, 0.8);
  leg(b, FF, 50, -72, 156, -44, -0.2, 0.6, 0.8);
  leg(b, HN, -20, -64, -70, -42, 0.15);
  leg(b, HF, -30, -64, -78, -36, 0.15);
  tail(b, -48, -70, -1.6, 0.03, 0.25, 0.08, g * 6);
  rest(b, -0.05, 0.9);
  // Landed on it: paws together holding it down, head low over them, rear up, tail swishing.
  const p = KEY_PIN;
  head(p, 90, -94, 0.14, 0.6);
  torso(p, 58, -36, 40, 27, 8, -60, 42, 31);
  leg(p, FN, 70, -36, 132, -9, -0.35, 0.15);
  leg(p, FF, 60, -36, 121, -9, -0.35, 0.15);
  leg(p, HN, 6, -52, 14, -8, 0.55);
  leg(p, HF, -6, -52, -2, -8, 0.55);
  tail(p, -30, -64, -1.0, 0.07, 0.6, 0.35, g * 11);
  rest(p, -0.08, 1.04);
  const up = smooth01((cyc - 1.2) / 0.18);
  const down = smooth01((cyc - 1.4) / 0.16);
  const back = smooth01((cyc - 1.9) / 0.55);
  const kf = up * (1 - down);
  const kp = down * (1 - back);
  const kc = 1 - kf - kp;
  for (let i = 0; i < POSE_SIZE; i++) o[i] = a[i] * kc + b[i] * kf + p[i] * kp;
  o[BOUNCE] = -26 * Math.sin(clamp((cyc - 1.2) / 0.36, 0, 1) * Math.PI);
}

/** On her back, side on, head toward +x tipped back, all four paws up showing their beans: a happy wiggle. */
function roll(o: Float64Array, c: Ctx): void {
  const g = c.gt;
  const wig = Math.sin(g * 3.3);
  const pad = Math.sin(g * 6.6);
  head(o, 66, -68 + 2 * wig, 1.45 + 0.1 * wig, 0.3, 0.97);
  torso(o, 14, -36, 48, 31, -42, -37, 50, 33);
  leg(o, FN, 30, -54, 46 + 3 * pad, -100 - 5 * pad, 0.7, 1, 1);
  leg(o, FF, 16, -54, 18 - 3 * pad, -96 + 5 * pad, -0.6, 1, 1);
  leg(o, HN, -34, -54, -28 - 3 * pad, -98 + 4 * pad, 0.6, 1, 1);
  leg(o, HF, -52, -52, -64 + 3 * pad, -92 - 4 * pad, -0.5, 1, 1);
  tail(o, -86, -20, -1.75, 0.03, 0.5, 0.35, c.t * 3.2);
  rest(o, 0.3, 0.95);
  o[LEAN] = 0.04 * wig;
}

/** A content loaf, paws tucked out of sight, head sunk into her shoulders; on a ledge the tail hangs over the edge. */
function bread(o: Float64Array, c: Ctx): void {
  const t = c.t;
  const l = c.ledge;
  const br = Math.sin(t * 1.3);
  head(o, 24, -98 + br * 0.6, 0.05 + 0.03 * Math.sin(c.gt * 0.45), 0.18, 0.97);
  torso(o, 12, -37 + br * 0.3, 60, 37 + br * 0.8, -34, -39 + br * 0.2, 57, 38 + br * 0.9);
  leg(o, FN, 42, -16, 44, -12, 0, 0, 0, 0, 0);
  leg(o, FF, 18, -16, 20, -12, 0, 0, 0, 0, 0);
  leg(o, HN, -40, -34, -44, -18, 0, 0, 0, 0);
  leg(o, HF, -50, -34, -54, -18, 0, 0, 0, 0);
  tail(o, lerp(-84, -80, l), lerp(-17, -10, l), lerp(-4.45, -2.95, l), lerp(-0.07, -0.03, l), lerp(-0.45, 0.3, l), lerp(0.05, 0.12, l), t);
  rest(o, 0.1);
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
  leap,
  roll,
  bread,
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
  leap: true,
  roll: true,
  bread: false,
};

// ------------------------------------------------------------- gestures

export const GESTURES = [
  "wave", "reach", "shy", "cheer", "talk", "pat",
  "heart", "fingerHeart", "peace", "waveBoth", "hug", "sway", "bounce", "kick", "chin", "tilt", "search", "yawn",
  "danceStep", "danceSpin", "danceWave", "danceHop", "danceIdol", "danceRobot",
  "pattyCake", "rps", "highFive", "clap", "listen", "purr",
  "groom", "knead", "pounce", "bat", "slowBlink", "rollOver", "loaf", "catStretch", "tailChase", "headBump",
  "lap", "nibble",
] as const satisfies readonly Gesture[];
export type CatGesture = (typeof GESTURES)[number];
/** Where each gesture's weight sits in GESTURES. */
export const G = Object.fromEntries(GESTURES.map((g, i) => [g, i])) as Record<CatGesture, number>;
/** Whether Kuro draws a gesture (embrace, cheekKiss and petCat are the women's: she lets them pass). */
export function known(gesture: Gesture): boolean {
  return (G as Partial<Record<Gesture, number>>)[gesture] !== undefined;
}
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
  variant = 0, clock?: Float64Array,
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
  moves(o, weights, t, gt, lookX, lookY, loaf, ledge, variant);
  habits(o, weights, t, gt, lookX, lookY, loaf, ledge, clock);
  meals(o, weights, t, gt, loaf, clock);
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

// ------------------------------------------------------------- dances and games

const TAU = Math.PI * 2;
/** Seconds a beat. */
export const BEAT = 60 / DANCE_BPM;
/** Seconds between strokes while she is petted ("purr"): her hand lands on her head at 0, slides down her back from about 0.3 to 0.8 of it. */
export const PURR_STROKE = 1.1;

/** Signed distance in beats from `b` to the nearest beat `k` (0 … 7) of a phrase. */
function toBeat(b: number, k: number): number {
  const n = DANCE_PHRASE_BEATS;
  return ((((b - k) % n) + 1.5 * n) % n) - n / 2;
}

/** A soft hit on beat `k` (0 … 7, beat k + 1) of every phrase, `width` beats wide. */
function onBeat(b: number, k: number, width: number): number {
  const d = toBeat(b, k) / width;
  return Math.exp(-d * d);
}

/** Moves a paw toward (x, y) by weight `w`, with its bend, turn up, beans, size and outline. */
function paw(o: Float64Array, i: number, x: number, y: number, w: number, bend: number, raise: number, beans: number, size = 1, line = 1): void {
  const b = LEGS + i * LEG_SIZE;
  o[b + PX] = lerp(o[b + PX], x, w);
  o[b + PY] = lerp(o[b + PY], y, w);
  o[b + BEND] = lerp(o[b + BEND], bend, w);
  o[b + RAISE] = lerp(o[b + RAISE], raise, w);
  o[b + BEANS] = lerp(o[b + BEANS], beans, w);
  o[b + PAW] = lerp(o[b + PAW], size, w);
  o[b + LINE] = lerp(o[b + LINE], line, w);
}

/** Moves the whole cat sideways (a step or a hop to the side). */
function shiftX(o: Float64Array, dx: number): void {
  o[HX] += dx;
  o[CX] += dx;
  o[BX] += dx;
  o[TAIL_X] += dx;
  for (let i = 0; i < 4; i++) {
    const b = LEGS + i * LEG_SIZE;
    o[b + RX] += dx;
    o[b + PX] += dx;
  }
}

/** Sitting up tall on the haunches: head, chest and shoulders rise. */
function sitUp(o: Float64Array, w: number): void {
  o[HY] -= 12 * w;
  o[CY] -= 8 * w;
  o[CRY] += 5 * w;
  o[CRX] -= 2 * w;
  o[LEGS + FN * LEG_SIZE + RY] -= 8 * w;
  o[LEGS + FF * LEG_SIZE + RY] -= 8 * w;
}

/** Marks the front paws as up in front of the collar and face. */
function over(o: Float64Array, n: number, f: number): void {
  if (n > o[OVER_N]) o[OVER_N] = n;
  if (f > o[OVER_F]) o[OVER_F] = f;
}

/** Swings the whole tail by `a` radians, more toward the tip. */
function tailSwing(o: Float64Array, a: number): void {
  for (let i = 0; i < TAIL_SEGMENTS; i++) o[TAIL_A + i] += a * (0.35 + (0.65 * i) / TAIL_SEGMENTS);
}

// The robot, one key a beat: head turn, head tilt; near paw out and up from
// its shoulder and how raised (0 rests where the pose has it); far paw the
// same; the tail's angle; ears out.
const UP_OUT = 28, UP_Y = -46, SIDE_OUT = 44, SIDE_Y = -4, FWD_OUT = 6, FWD_Y = -16;
const ROBOT = [
  [0.6, 0, UP_OUT, UP_Y, 1, 0, 0, 0, -0.5, 0.16],
  [0, 0, 0, 0, 0, UP_OUT, UP_Y, 1, -0.12, -0.06],
  [-0.6, 0, SIDE_OUT, SIDE_Y, 1, SIDE_OUT, SIDE_Y, 1, -0.5, 0.16],
  [0, 0.22, UP_OUT, UP_Y, 1, UP_OUT, UP_Y, 1, -0.12, -0.06],
  [0.6, 0, SIDE_OUT, SIDE_Y, 1, 0, 0, 0, -0.5, 0.16],
  [-0.6, 0, 0, 0, 0, SIDE_OUT, SIDE_Y, 1, -0.12, -0.06],
  [0, 0, FWD_OUT, FWD_Y, 1, FWD_OUT, FWD_Y, 1, -0.32, 0.16],
  [0, -0.22, UP_OUT, UP_Y, 1, SIDE_OUT, SIDE_Y, 1, -0.32, -0.06],
] as const;
const R_TURN = 0, R_TILT = 1, R_NX = 2, R_NY = 3, R_NR = 4, R_FX = 5, R_FY = 6, R_FR = 7, R_TAIL = 8, R_EAR = 9;

/** The robot's value `j` at beat `k` (0 … 7), snapping from the last key with a small servo overshoot. */
function robot(j: number, k: number, snap: number): number {
  const a = ROBOT[(k + 7) % 8][j];
  return a + (ROBOT[k][j] - a) * snap;
}

/** Where a robot paw goes: from its pose's own paw toward its shoulder plus (out, up). */
function robotPaw(o: Float64Array, i: number, out: number, y: number, raised: number, w: number): void {
  const b = LEGS + i * LEG_SIZE;
  const dir = i === FN ? 1 : -1;
  const x = lerp(o[b + PX], o[b + RX] + dir * out, raised);
  const py = lerp(o[b + PY], o[b + RY] + y, raised);
  // Resting, the leg melts into the chest as the pose has it.
  paw(o, i, x, py, w, -0.75 * dir * raised, raised, raised, 1, lerp(o[b + LINE], 1, raised));
}

/**
 * The dances and the games with another companion. Dances keep DANCE_BPM
 * from gestureTime 0; "full" is the share sitting up on the floor, where the
 * whole cat moves; on a ledge or in a loaf only head, paws and tail do.
 */
function moves(
  o: Float64Array, weights: Float64Array, t: number, gt: number, lookX: number, lookY: number, loaf: number, ledge: number,
  variant: number,
): void {
  const step = weights[G.danceStep];
  const spin = weights[G.danceSpin];
  const waving = weights[G.danceWave];
  const hop = weights[G.danceHop];
  const idol = weights[G.danceIdol];
  const bot = weights[G.danceRobot];
  const patty = weights[G.pattyCake];
  const rps = weights[G.rps];
  const high = weights[G.highFive];
  const clap = weights[G.clap];
  const listen = weights[G.listen];
  const purr = weights[G.purr];
  if (step + spin + waving + hop + idol + bot + patty + rps + high + clap + listen + purr < 0.001) return;
  const fn = LEGS + FN * LEG_SIZE;
  const ff = LEGS + FF * LEG_SIZE;
  const hn = LEGS + HN * LEG_SIZE;
  const hf = LEGS + HF * LEG_SIZE;
  const up = 1 - loaf;
  const full = clamp(1 - loaf - ledge, 0, 1);
  const look = Number.isFinite(lookX);
  const b = gt / BEAT;
  const pb = b % DANCE_PHRASE_BEATS;
  // The turntable turn this frame (radians, front toward +x).
  let psi = 0;

  if (step > 0.001) {
    // Side to side with the beat, the leading paw tapping out on it, a bob,
    // the tail swishing; both paws pat together on beats 4 and 8.
    const w = step;
    const c = Math.cos(Math.PI * b);
    const lr = Math.sign(c) * Math.sqrt(Math.abs(c)); // +1 on beats 1, 3, 5, 7
    const sn = Math.sin(Math.PI * b);
    const liftN = Math.max(0, -sn);
    const liftF = Math.max(0, sn);
    const dip = 0.5 + 0.5 * Math.cos(TAU * b);
    const x = 12 * lr * full * w;
    o[HX] += x * 1.15;
    o[CX] += x;
    o[BX] += x * 0.55;
    o[TAIL_X] += x * 0.5;
    o[fn + RX] += x;
    o[ff + RX] += x;
    o[hn + PX] += x * 0.7;
    o[hf + PX] += x * 0.7;
    o[hn + PY] -= 5 * liftN * full * w;
    o[hf + PY] -= 5 * liftF * full * w;
    o[fn + PX] += x + 13 * Math.max(0, lr) * w;
    o[ff + PX] += x - 13 * Math.max(0, -lr) * w;
    o[fn + PY] -= 17 * liftN * w;
    o[ff + PY] -= 17 * liftF * w;
    o[HY] += 3.5 * dip * w;
    o[CY] += 2 * dip * w;
    o[CRY] -= 1.2 * dip * w;
    o[TILT] += 0.15 * lr * w;
    o[LEAN] += 0.03 * lr * full * w;
    o[EAR_OUT] += 0.06 * dip * w;
    tailWave(o, 0.5 * w, Math.PI * b + 1, 0);
    const pat = (onBeat(b, 3, 0.32) + onBeat(b, 7, 0.32)) * w;
    if (pat > 0.001) {
      headPoint(o, o[TURN] * 16, 62);
      setPaw(o, FN, onHead.x + 9, onHead.y, pat, -0.4, 1);
      setPaw(o, FF, onHead.x - 9, onHead.y, pat, 0.4, 1);
      over(o, pat, pat);
    }
  }

  if (spin > 0.001) {
    // Chasing her tail once round (beats 1–6), then two happy bounces. On a
    // ledge or in a loaf she looks round at her tail and bats at it instead.
    const w = spin;
    const turnW = w * full;
    const seated = w - turnW;
    const chase = smooth01(pb / 0.5) * (1 - smooth01((pb - 5.5) / 0.5));
    let a = TAU * smooth01(pb / 6);
    if (a > Math.PI) a -= TAU;
    psi += a * turnW;
    o[TURN] += 0.3 * Math.sin(a * turnW);
    // Leading with her nose, head low, ears out, the tail up and curled forward.
    o[TURN] += 0.3 * chase * turnW;
    o[HY] += 5 * chase * turnW;
    o[TILT] += 0.1 * chase * turnW;
    o[EAR_OUT] += 0.12 * chase * w;
    tailTo(o, chase * turnW, -40, -18, -1.5, 0.14, 0.8, 0.22, gt * 9);
    o[TAIL_Z] = lerp(o[TAIL_Z], -1.1, chase * turnW);
    const trot = Math.sin(TAU * b);
    o[fn + PY] -= 8 * Math.max(0, trot) * chase * turnW;
    o[ff + PY] -= 8 * Math.max(0, -trot) * chase * turnW;
    o[hn + PY] -= 5 * Math.max(0, -trot) * chase * turnW;
    o[hf + PY] -= 5 * Math.max(0, trot) * chase * turnW;
    if (seated > 0.001) {
      // Looking round at the tail, the far paw batting at it as it flicks by.
      const s = chase * seated;
      o[TURN] -= 0.55 * s;
      o[TILT] -= 0.1 * s;
      o[HX] -= 6 * s;
      const bat = Math.sin(TAU * b);
      paw(o, FF, o[ff + PX] - 22 - 6 * bat, o[ff + PY] - 24 + 8 * Math.cos(TAU * b), s, 0.5, 1, 1);
      tailWave(o, 0.45 * s, gt * 7, 0.6 * s);
    }
    // Two bounces, landing on beat 8 and on the next phrase's beat 1, paws up.
    const after = pb - 6;
    const bounce = after > 0 ? Math.sin(Math.PI * (after % 1)) : 0;
    const cheer = smooth01((pb - 5.6) / 0.5) * (1 - smooth01((pb - 7.3) / 0.65)) * w;
    o[BOUNCE] -= 14 * bounce * (0.3 + 0.7 * full) * w;
    if (cheer > 0.001) {
      setPaw(o, FN, o[fn + RX] + 30, o[fn + RY] - 52 - 4 * bounce, cheer, -0.6, 1);
      setPaw(o, FF, o[ff + RX] - 30, o[ff + RY] - 52 - 4 * bounce, cheer, 0.6, 1);
      over(o, cheer, cheer);
    }
  }

  if (waving > 0.001) {
    // Sitting up, both paws up high swaying side to side together, one sweep
    // a beat; the tail sweeps the other way.
    const w = waving;
    sitUp(o, w * up);
    const sw = Math.cos(Math.PI * b);
    o[TILT] += 0.1 * sw * w;
    o[HX] += 3 * sw * w;
    o[LEAN] += 0.03 * sw * full * w;
    // Paws up over her head: the legs go up behind it, the paws peek out
    // above, the outer one dipping a little at each end of the sway.
    shoulder(o, FN, 4, -10 * up, w);
    shoulder(o, FF, -4, -10 * up, w);
    const arc = Math.sign(sw) * Math.abs(sw) ** 0.6;
    const outN = Math.max(0, arc);
    const outF = Math.max(0, -arc);
    headPoint(o, 40 + 34 * arc, -104 + 20 * outN - 6 * outF);
    setPaw(o, FN, onHead.x, onHead.y, w, 0, 1);
    headPoint(o, -40 + 34 * arc, -104 + 20 * outF - 6 * outN);
    setPaw(o, FF, onHead.x, onHead.y, w, 0, 1);
    tailSwing(o, -0.45 * sw * w * up);
    tailWave(o, 0.15 * w, Math.PI * b, 0);
  }

  if (hop > 0.001) {
    // Pronking: up on all fours, legs stiff, little hops landing on every
    // beat, zigzagging, a bigger one every fourth. Seated: a bob on the beat.
    const w = hop;
    const fw = w * full;
    const sw = w - fw;
    const n = Math.floor(b);
    const f = b - n;
    const h = 4 * f * (1 - f) * (n % 4 === 3 ? 1.45 : 1);
    const land = Math.exp(-((f / 0.1) ** 2)) + Math.exp(-(((1 - f) / 0.1) ** 2));
    if (fw > 0.001) {
      o[HY] -= 12 * fw;
      o[CY] -= 14 * fw;
      o[CRY] -= 2 * fw;
      o[BY] -= 12 * fw;
      o[BRX] -= 14 * fw;
      o[BRY] -= 6 * fw;
      legTo(o, FN, 17, -66, 16, -8, fw);
      legTo(o, FF, -17, -66, -16, -8, fw);
      legTo(o, HN, 32, -42, 34, -8, fw);
      legTo(o, HF, -32, -42, -34, -8, fw);
      o[BOUNCE] -= 22 * h * fw;
      o[HY] += 5 * land * fw;
      o[CY] += 3 * land * fw;
      o[CRY] -= 2 * land * fw;
      shiftX(o, 6 * Math.cos(Math.PI * b) * fw);
      o[LEAN] -= 0.06 * Math.sin(Math.PI * b) * fw;
      tailTo(o, fw, -34, -44, -0.75, 0.05, 0.9, 0.2, TAU * b + 1);
    }
    if (sw > 0.001) {
      o[HY] -= 7 * h * sw;
      o[CY] -= 3 * h * sw;
      o[fn + PY] -= 8 * h * sw;
      o[ff + PY] -= 8 * h * sw;
      tailWave(o, 0.2 * sw, TAU * b, 0);
    }
    o[EAR_OUT] += 0.1 * h * w;
    o[EAR_FLAT] *= 1 - 0.1 * land * w;
  }

  if (idol > 0.001) {
    // Sitting up, paws together under the chin ("please"), swaying and
    // tilting her head, a wink on beat 4; on beat 8 a paw shoots up: ta-da.
    const w = idol;
    sitUp(o, w * up);
    const sway = Math.cos((Math.PI * b) / 2);
    const dip = 0.5 + 0.5 * Math.cos(TAU * b);
    const pose = smooth01((pb - 6.65) / 0.35) * (1 - smooth01((pb - 7.45) / 0.55));
    const wind = onBeat(b, 6, 0.45) * (1 - pose);
    o[TILT] += (0.16 * sway * (1 - pose) - 0.2 * pose) * w;
    o[HX] += (4 * sway * (1 - pose) - 4 * pose) * w;
    o[LEAN] += 0.03 * sway * full * (1 - pose) * w;
    o[HY] += (2.5 * dip + 5 * wind) * w;
    o[BOUNCE] -= 6 * onBeat(b, 7, 0.18) * (0.4 + 0.6 * full) * w;
    headPoint(o, o[TURN] * 16, 60 - 3 * wind);
    const bob = 1.5 * dip;
    setPaw(o, FN, onHead.x + 11, onHead.y + bob, w, -0.4, 1);
    setPaw(o, FF, onHead.x - 11, onHead.y + bob, w, 0.4, 1);
    over(o, w, w);
    if (pose > 0.001) {
      shoulder(o, FN, 10, -26 * up, w * pose);
      headPoint(o, 84 - 10 * loaf, -22 + 30 * loaf);
      setPaw(o, FN, onHead.x, onHead.y, w * pose, -0.7, 1);
    }
    tailWave(o, 0.3 * w, (Math.PI * b) / 2, 0.3 * pose * w);
  }

  if (bot > 0.001) {
    // Stiff poses snapping on each beat: head ticks, paws at right angles,
    // ears flicking; the tail a stiff rod that ticks too, then flicks (beats 7–8).
    const w = bot;
    const k = Math.floor(pb);
    const fr = pb - k;
    const s0 = smooth01(fr / 0.17);
    const snap = s0 + 0.1 * Math.sin(clamp((fr - 0.1) / 0.25, 0, 1) * Math.PI);
    o[TURN] += robot(R_TURN, k, snap) * w;
    o[TILT] += robot(R_TILT, k, snap) * w;
    o[EAR_OUT] += robot(R_EAR, k, snap) * w;
    o[HY] += 2.5 * (1 - s0) * w;
    const nr = robot(R_NR, k, s0);
    const fr2 = robot(R_FR, k, s0);
    robotPaw(o, FN, robot(R_NX, k, s0), robot(R_NY, k, s0), nr, w);
    robotPaw(o, FF, robot(R_FX, k, s0), robot(R_FY, k, s0), fr2, w);
    over(o, nr * w, fr2 * w);
    const flick = smooth01((pb - 6) / 0.2);
    const tip = 0.9 * Math.sin(gt * 22) * flick;
    tailTo(o, w * full, -40, -16, robot(R_TAIL, k, snap), 0, tip, 0, 0);
    if (w > full + 0.001) tailWave(o, 0, 0, tip * (w - w * full));
  }

  if (patty > 0.001) {
    // Pat-a-cake, sitting up and turned to the partner (+x): both paws tap
    // her chest on beats 1, 3, 5, 7; a paw pats forward on 2, 4, 6, both on 8.
    const w = patty;
    sitUp(o, w * up);
    psi += 0.42 * w * up;
    const chest = onBeat(b, 0, 0.28) + onBeat(b, 2, 0.28) + onBeat(b, 4, 0.28) + onBeat(b, 6, 0.28);
    const n = onBeat(b, 1, 0.3) + onBeat(b, 5, 0.3) + onBeat(b, 7, 0.3);
    const f = onBeat(b, 3, 0.3) + onBeat(b, 7, 0.3);
    // Ready: paws up in front of the chest, apart; a tap brings them
    // together on the chest; a pat reaches out past her cheek to the partner.
    headPoint(o, o[TURN] * 16, 66);
    const cx = onHead.x;
    const cy = onHead.y;
    const nx = cx + 20 + chest * (8 - 20) + n * (82 - 20);
    const ny = cy + 8 + chest * 2 + n * (-8 - 8);
    const fx = cx - 18 + chest * (-8 + 18) + f * (70 + 18);
    const fy = cy + 8 + chest * 2 + f * (-12 - 8);
    paw(o, FN, nx, ny, w, 0.1 - 0.5 * n, 1, 0.35 + 0.65 * n);
    paw(o, FF, fx, fy, w, -0.1, 1, 0.35 + 0.65 * f);
    over(o, w, w);
    o[LEAN] += 0.04 * Math.min(1, n + f) * full * w;
    o[HY] += 2.5 * chest * w;
    o[TILT] += 0.06 * Math.sin(Math.PI * b * 0.5) * w;
    tailWave(o, 0.25 * w, Math.PI * b, 0);
  }

  if (rps > 0.001) {
    // Rock-paper-scissors: the near paw pumps (down at 0, 0.45, 0.9 s), then
    // shows the hand at RPS_REVEAL, held toward the partner.
    const w = rps;
    sitUp(o, 0.6 * w * up);
    psi += 0.38 * w * up;
    const shown = smooth01((gt - RPS_REVEAL + 0.12) / 0.12);
    const pump = gt < RPS_REVEAL ? Math.sin(Math.PI * ((gt % 0.45) / 0.45)) : 0;
    const rx = o[fn + RX];
    const ry = o[fn + RY];
    const x = rx + lerp(22, 54, shown);
    const y = ry + lerp(-22 - 20 * pump, -26, shown);
    let beans = 0;
    let raise = 0.35;
    let size = 0.95;
    if (variant === RPS_PAPER) {
      beans = shown;
      raise = lerp(0.35, 1, shown);
      size = lerp(0.95, 1.18, shown);
    } else if (variant === RPS_SCISSORS) {
      raise = lerp(0.35, 0.85, shown);
      o[CLAWS] = lerp(o[CLAWS], 1, shown * w);
    }
    paw(o, FN, x, y, w, -0.6, raise, beans, size);
    over(o, w, 0);
    o[HY] += 2 * pump * w;
    o[EAR_OUT] -= 0.08 * shown * w;
  }

  if (high > 0.001) {
    // A paw up toward the partner's head, the slap at HIGH_FIVE_SLAP, a happy
    // bounce back down, settled by 1.4 s.
    const w = high;
    psi += 0.32 * w * up;
    const raise = smooth01(gt / 0.42) * (1 - smooth01((gt - 0.82) / 0.5)) * w;
    const slap = Math.exp(-(((gt - HIGH_FIVE_SLAP) / 0.07) ** 2));
    const bounce = Math.sin(Math.PI * clamp((gt - 0.66) / 0.42, 0, 1));
    if (raise > 0.001) {
      sitUp(o, 0.5 * raise * up);
      shoulder(o, FN, 6, -20 * up, raise);
      let dx = 0.55;
      let dy = -0.84;
      if (look) {
        dx = lookX - o[fn + RX];
        dy = Math.min(lookY - o[fn + RY], -Math.abs(dx));
        const d = Math.hypot(dx, dy) || 1;
        dx /= d;
        dy /= d;
      }
      const reach = 64 + 8 * slap;
      setPaw(o, FN, o[fn + RX] + dx * reach, o[fn + RY] + dy * reach, raise, dx > 0 ? -0.5 : 0.5, 1);
      o[fn + PAW] += 0.12 * slap * raise;
      over(o, raise, 0);
    }
    o[BOUNCE] -= 10 * bounce * (0.4 + 0.6 * full) * w;
    o[LEAN] += 0.04 * slap * full * w;
    o[EAR_OUT] += 0.12 * slap * w;
  }

  if (clap > 0.001) {
    // Sitting up, paws patting together quickly under the chin.
    const w = clap;
    sitUp(o, w * up);
    const sep = Math.abs(Math.sin((gt * Math.PI) / 0.36)) ** 0.7;
    headPoint(o, o[TURN] * 16, 66);
    setPaw(o, FN, onHead.x + 7 + 21 * sep, onHead.y + 3 * sep, w, -0.3, 1);
    setPaw(o, FF, onHead.x - 7 - 21 * sep, onHead.y + 3 * sep, w, 0.3, 1);
    over(o, w, w);
    o[HY] += 1.5 * (1 - sep) * w;
    o[TILT] += 0.07 * Math.sin(gt * 2.2) * w;
    o[BOUNCE] -= 2 * (1 - sep) * full * w;
    tailWave(o, 0.2 * w, gt * 3, 0);
  }

  if (listen > 0.001) {
    // Ears perked toward the one talking, little head tilts and a double nod
    // now and then, paws together, the tail curled round them.
    const w = listen;
    const dir = look ? clamp((lookX - o[HX]) / 60, -1, 1) : 0;
    o[EAR_OUT] -= 0.12 * w;
    o[EAR_FLAT] *= 1 + 0.1 * w;
    const cyc = gt % 3.4;
    const nod = 0.5 - 0.5 * Math.cos(2 * TAU * clamp((cyc - 1.7) / 0.9, 0, 1));
    o[HY] += 4 * nod * w;
    o[TILT] += (0.08 * dir + 0.06 * Math.sin(gt * 0.9)) * w;
    o[HX] += 3 * dir * w;
    o[fn + PX] -= 5 * w;
    o[ff + PX] += 5 * w;
    tailTo(o, w * up, -42, -12, -4.0 - 0.5 * ledge, -0.09 + 0.05 * ledge, -1.4, 0.05, t * 1.2);
    tailWave(o, 0, 0, 0.3 * Math.sin(gt * 2.6) * w);
  }

  if (purr > 0.001) {
    // Petted by a friend kneeling beside her (toward `look`): leaning into her
    // hand, the head sinking a little under it as it lands each PURR_STROKE s
    // and the back rising to meet it as it slides down, the front paws
    // kneading, the tail up with its tip curling slowly (the ear flick is the
    // body's). Eyes closed happily: the face.
    const w = purr;
    const dir = look ? clamp((lookX - o[HX]) / 50, -1, 1) : 1;
    const ph = (gt % PURR_STROKE) / PURR_STROKE;
    const pressed = smooth01(ph / 0.1) * (1 - smooth01((ph - 0.24) / 0.12));
    const back = smooth01((ph - 0.26) / 0.14) * (1 - smooth01((ph - 0.66) / 0.16));
    const settle = smooth01(gt / 0.7);
    o[LEAN] += 0.065 * dir * full * w;
    o[HX] += dir * (10 + 2 * back) * w;
    o[HY] += (-5 + 5 * pressed + 2 * back) * w;
    o[TILT] += dir * (0.13 + 0.05 * back - 0.04 * pressed) * w;
    o[SQUISH] = lerp(o[SQUISH], 0.95, pressed * w);
    o[EAR_OUT] += (0.12 + 0.35 * pressed) * w;
    o[EAR_FLAT] = lerp(o[EAR_FLAT], 0.88, pressed * w);
    // The back arches up under the stroke (the haunch most), chest following.
    o[CY] -= 2 * back * full * w;
    o[BY] -= 4.5 * back * full * w;
    o[BRY] += 2 * back * full * w;
    // Kneading: one paw then the other pressing down, toes spread on the push.
    const a = gt * 5.4;
    const k1 = Math.max(0, Math.sin(a));
    const k2 = Math.max(0, -Math.sin(a));
    o[fn + PY] -= 7 * k1 * up * settle * w;
    o[ff + PY] -= 7 * k2 * up * settle * w;
    o[fn + PX] += 2.5 * k1 * up * settle * w;
    o[ff + PX] -= 2.5 * k2 * up * settle * w;
    o[fn + BEANS] = lerp(o[fn + BEANS], 1, 0.6 * k1 * up * w);
    o[ff + BEANS] = lerp(o[ff + BEANS], 1, 0.6 * k2 * up * w);
    // The tail held up happily, its tip hooking over and opening again slowly, a soft sway.
    const curl = 0.5 - 0.5 * Math.cos((gt * TAU) / 3.6);
    tailTo(o, w * up * settle, -40, -16, -0.85, 0.08, 0.5 + 1.1 * curl, 0.12, t * 1.1);
  }

  if (psi !== 0) {
    o[SPIN_C] = Math.cos(psi);
    o[SPIN_S] = Math.sin(psi);
    // The head turns with the body.
    o[TURN] += 0.6 * Math.sin(psi);
  }
}

/** Moves a leg's shoulder (or hip) and paw toward new places, the leg shown straight. */
function legTo(o: Float64Array, i: number, rx: number, ry: number, px: number, py: number, w: number): void {
  const b = LEGS + i * LEG_SIZE;
  o[b + RX] = lerp(o[b + RX], rx, w);
  o[b + RY] = lerp(o[b + RY], ry, w);
  o[b + PX] = lerp(o[b + PX], px, w);
  o[b + PY] = lerp(o[b + PY], py, w);
  o[b + BEND] = lerp(o[b + BEND], 0, w);
  o[b + RAISE] = lerp(o[b + RAISE], 0, w);
  o[b + BEANS] = lerp(o[b + BEANS], 0, w);
  o[b + PAW] = lerp(o[b + PAW], 1, w);
  o[b + LINE] = lerp(o[b + LINE], 1, w);
}

/**
 * Her cat habits (0.1.62) layered on the pose. The pounce, rolling over, the
 * loaf and the bow of the big stretch are families of their own (see body);
 * here go the paws, head, ears and tail of each, and the tail chase's spin.
 */
function habits(
  o: Float64Array, weights: Float64Array, t: number, gt0: number, lookX: number, lookY: number, loaf: number, ledge: number,
  clock?: Float64Array,
): void {
  const groom = weights[G.groom];
  const knead = weights[G.knead];
  const bat = weights[G.bat];
  const blink = weights[G.slowBlink];
  const stretch = weights[G.catStretch];
  const chase = weights[G.tailChase];
  const bump = weights[G.headBump];
  const lying = weights[G.rollOver];
  if (groom + knead + bat + blink + stretch + chase + bump + lying < 0.001) return;
  const fn = LEGS + FN * LEG_SIZE;
  const ff = LEGS + FF * LEG_SIZE;
  const hn = LEGS + HN * LEG_SIZE;
  const hf = LEGS + HF * LEG_SIZE;
  const up = 1 - loaf;
  const full = clamp(1 - loaf - ledge, 0, 1);
  const look = Number.isFinite(lookX);

  if (groom > 0.001) {
    const gt = clock ? clock[G.groom] : gt0;
    // Licking her near front paw, then washing over her face and ear with it,
    // twice, head ducked into the paw; back to licking.
    const w = groom;
    const p = gt % GROOM_CYCLE;
    const wash = groomWash(gt);
    const stroke = 0.5 - 0.5 * Math.cos(clamp((p - 1.3) / 0.75, 0, 2) * Math.PI);
    const lick = Math.max(0, Math.sin(gt * 12)) * (1 - wash);
    o[HY] += (3 + 2 * lick + 4 * wash) * w;
    o[TILT] += (0.06 + wash * (0.12 + 0.12 * stroke)) * w;
    o[EAR_OUT] += 0.16 * wash * stroke * w;
    o[EAR_FLAT] = lerp(o[EAR_FLAT], 0.9, wash * stroke * w);
    shoulder(o, FN, 4, -(16 + 14 * wash) * up - 12 * loaf, w);
    // Licking: just beside the mouth, bobbing with the tongue. Washing: cheek, over the eye, behind the ear.
    const lx = 19 + o[TURN] * 14;
    const ly = 47 - 3 * lick;
    const s1 = 1 - stroke;
    const wx = s1 * s1 * 36 + 2 * stroke * s1 * 22 + stroke * stroke * 44;
    const wy = s1 * s1 * 34 + 2 * stroke * s1 * -10 + stroke * stroke * -30;
    headPoint(o, lerp(lx, wx + o[TURN] * 10, wash), lerp(ly, wy, wash));
    paw(o, FN, onHead.x, onHead.y, w, -0.7, 1, 0.7 * (1 - wash));
    over(o, w, 0);
  }

  if (knead > 0.001) {
    const gt = clock ? clock[G.knead] : gt0;
    // Making biscuits: front paws pressing in turn, her weight rocking with
    // them, the tail curled round her paws, its tip curling slowly.
    const w = knead;
    const settle = smooth01(gt / 0.6);
    const a = gt * 4.4;
    const s = Math.sin(a);
    const k1 = Math.max(0, s);
    const k2 = Math.max(0, -s);
    const lift = (17 - 3 * loaf) * w * settle;
    o[fn + PY] -= lift * k1;
    o[ff + PY] -= lift * k2;
    o[fn + PX] += 2.5 * (k1 - 0.5 * k2) * w;
    o[ff + PX] -= 2.5 * (k2 - 0.5 * k1) * w;
    o[fn + RAISE] = lerp(o[fn + RAISE], 0.5, k1 * w);
    o[ff + RAISE] = lerp(o[ff + RAISE], 0.5, k2 * w);
    // The pressing paw spreads its toes.
    o[fn + PAW] *= 1 + 0.08 * k2 * w;
    o[ff + PAW] *= 1 + 0.08 * k1 * w;
    o[CY] += 1.5 * (k1 + k2) * up * w;
    o[LEAN] += 0.025 * s * (1 - 0.5 * loaf) * w;
    o[HY] += (2 + 1.5 * Math.abs(s)) * w;
    o[TILT] += (0.07 + 0.04 * s) * w;
    o[EAR_OUT] += 0.14 * w;
    tailTo(o, w * up, -42, -12, -4.0 - 0.5 * ledge, -0.09 + 0.05 * ledge, -1.4, 0.05, t * 1.2);
    tailWave(o, 0, 0, 0.3 * Math.sin(gt * 1.6) * w);
  }

  if (bat > 0.001) {
    const gt = clock ? clock[G.bat] : gt0;
    // Sitting up, ears forward, the paw on its side batting at it: three
    // quick swats, a look, again.
    const w = bat;
    sitUp(o, 0.7 * w * up);
    const i = !look || lookX >= o[HX] ? FN : FF;
    const r = LEGS + i * LEG_SIZE;
    const side = i === FN ? 1 : -1;
    let dx = 0.82 * side;
    let dy = -0.57;
    if (look) {
      dx = lookX - o[r + RX];
      dy = clamp(lookY - o[r + RY], -Math.abs(dx) * 0.9 - 20, Math.abs(dx) * 0.3);
      const d = Math.hypot(dx, dy) || 1;
      dx /= d;
      dy /= d;
    }
    const cyc = gt % BAT_CYCLE;
    let swat = 0;
    for (let k = 0; k < 3; k++) {
      const d = (cyc - 0.22 - 0.22 * k) / 0.075;
      swat = Math.max(swat, Math.exp(-d * d));
    }
    const ready = smooth01(gt / 0.3) * w;
    const reach = 28 + 48 * swat;
    shoulder(o, i, 5 * side, -14 * up, w);
    paw(o, i, o[r + RX] + dx * reach, o[r + RY] + dy * reach - 6 * (1 - swat), ready, dx > 0 ? -0.6 : 0.6, 0.5 + 0.5 * swat, swat);
    if (i === FN) over(o, w, 0);
    else over(o, 0, w);
    o[BOUNCE] -= 2.5 * swat * w;
    o[LEAN] += 0.04 * Math.sign(dx) * swat * (1 - loaf) * w;
    o[HX] += 4 * Math.sign(dx) * w;
    o[EAR_OUT] -= 0.15 * w;
    o[EAR_FLAT] *= 1 + 0.08 * w;
    tailWave(o, 0.2 * w, gt * 8, 0.5 * Math.sin(gt * 11) * w);
  }

  if (blink > 0.001) {
    const gt = clock ? clock[G.slowBlink] : gt0;
    // Soft and still for the slow blink (the blink itself is the body's):
    // facing the viewer, head a little tilted, ears relaxed.
    const w = blink;
    o[TILT] += 0.08 * w;
    o[TURN] *= 1 - 0.8 * w;
    o[HY] += 2 * w;
    o[EAR_OUT] += 0.1 * w;
    o[SQUISH] = lerp(o[SQUISH], 0.98, w);
    tailWave(o, 0.12 * w, gt * 1.2, 0);
  }

  if (lying > 0.001) {
    const gt = clock ? clock[G.rollOver] : gt0;
    // On her back (the roll family): paws paddling at the air, ears relaxed.
    const w = lying * rollCurve(gt);
    o[EAR_OUT] += 0.1 * w;
  }

  if (stretch > 0.001) {
    const gt = clock ? clock[G.catStretch] : gt0;
    // The big stretch is the bow; at its deepest her rear trembles a little
    // and her toes spread, then the head goes back for the yawn.
    const b = stretchCurve(gt) * stretch;
    const deep = smooth01((b - 0.85) / 0.15);
    o[BY] += 0.9 * Math.sin(t * 38) * deep;
    o[TAIL_A + TAIL_SEGMENTS - 1] += 0.15 * Math.sin(t * 30) * deep;
    o[fn + PAW] *= 1 + 0.1 * deep;
    o[ff + PAW] *= 1 + 0.1 * deep;
    const y = stretchYawn(gt) * stretch;
    o[HY] -= 5 * y;
    o[SQUISH] *= 1 + 0.05 * y;
    o[TILT] -= 0.06 * y;
    o[EAR_OUT] += 0.3 * y;
    o[EAR_FLAT] *= 1 - 0.1 * y;
    o[CY] -= 3 * up * y;
  }

  if (chase > 0.001) {
    const gt = clock ? clock[G.tailChase] : gt0;
    // Off after her own tail: two turns on the spot nose first, then sitting,
    // a little dizzy (head wobbling round). On a ledge or in a loaf she looks
    // round at her tail and bats at it instead.
    const w = chase;
    const turnW = w * full;
    const seated = w - turnW;
    const p = gt % CHASE_CYCLE;
    const on = smooth01(p / 0.35) * (1 - smooth01((p - 2.15) / 0.3));
    let a = (2 * TAU * smooth01(p / 2.45)) % TAU;
    if (a > Math.PI) a -= TAU;
    if (turnW > 0.001) {
      const psi = Math.atan2(o[SPIN_S], o[SPIN_C]) + a * turnW;
      o[SPIN_C] = Math.cos(psi);
      o[SPIN_S] = Math.sin(psi);
      // The head turns with the body, leading with her nose.
      o[TURN] += 0.9 * Math.sin(a * turnW) + 0.3 * on * turnW;
      o[HY] += 6 * on * turnW;
      o[TILT] += 0.1 * on * turnW;
      tailTo(o, on * turnW, -40, -18, -1.5, 0.14, 0.8, 0.22, gt * 9);
      o[TAIL_Z] = lerp(o[TAIL_Z], -1.1, on * turnW);
      const trot = Math.sin(gt * 13);
      o[fn + PY] -= 8 * Math.max(0, trot) * on * turnW;
      o[ff + PY] -= 8 * Math.max(0, -trot) * on * turnW;
      o[hn + PY] -= 5 * Math.max(0, -trot) * on * turnW;
      o[hf + PY] -= 5 * Math.max(0, trot) * on * turnW;
    }
    if (seated > 0.001) {
      const s = on * seated;
      o[TURN] -= 0.55 * s;
      o[TILT] -= 0.1 * s;
      o[HX] -= 6 * s;
      const swat = Math.sin(gt * 9);
      paw(o, FF, o[ff + PX] - 22 - 6 * swat, o[ff + PY] - 24 + 8 * Math.cos(gt * 9), s, 0.5, 1, 1);
      tailWave(o, 0.45 * s, gt * 7, 0.6 * s);
    }
    const dz = chaseDizzy(gt) * w;
    if (dz > 0.001) {
      const wob = gt * 5.5;
      o[TILT] += 0.16 * Math.sin(wob) * dz;
      o[HX] += 5 * Math.cos(wob) * dz;
      o[HY] += 3 * dz;
      o[LEAN] += 0.035 * Math.sin(wob + 0.6) * full * dz;
      o[EAR_OUT] += 0.22 * dz;
      o[EAR_FLAT] *= 1 - 0.06 * dz;
    }
  }

  if (bump > 0.001) {
    const gt = clock ? clock[G.headBump] : gt0;
    // A head bonk toward `look` (a friend's leg or the pointer), then rubbing
    // her cheek along it, the body following, tail up with its tip hooked.
    const w = bump;
    const dir = look ? clamp((lookX - o[HX]) / 50, -1, 1) : 1;
    const ph = gt % BUMP_CYCLE;
    const bonk = Math.exp(-(((ph - 0.3) / 0.13) ** 2));
    const rub = smooth01((ph - 0.35) / 0.3) * (1 - smooth01((ph - 1.75) / 0.45));
    const settle = smooth01(gt / 0.4);
    o[HX] += dir * (6 + 12 * bonk + 9 * rub) * settle * w;
    o[HY] += (2 + 3 * bonk - 2 * rub) * w;
    o[TILT] += dir * (0.1 + 0.08 * bonk + 0.26 * rub * (0.6 + 0.4 * Math.sin((ph - 0.35) * 4.5))) * w;
    o[SQUISH] = lerp(o[SQUISH], 0.94, bonk * w);
    o[LEAN] += dir * (0.03 + 0.02 * bonk + 0.06 * rub) * full * w;
    o[EAR_OUT] += (0.15 + 0.3 * bonk + 0.15 * rub) * w;
    o[EAR_FLAT] = lerp(o[EAR_FLAT], 0.9, bonk * w);
    o[CY] -= 2 * rub * full * w;
    o[BY] -= 3 * rub * full * w;
    tailTo(o, w * up * settle, -40, -16, -0.8, 0.07, 0.6 + 0.5 * rub, 0.12, t * 1.4);
  }
}

/**
 * Kuro at a meal (0.1.62), sitting on the floor: her saucer of milk and a
 * fish treat lie on the floor just in front of her paws (the meal layer
 * draws them, in front of her). Lapping: head down to the saucer, elbows
 * out, tongue flicking, then a look up licking her lips. Nibbling: sitting
 * up a little with the treat held in both paws under her chin (the meal
 * layer draws it between them, at hands()), nibbling at it, then chewing.
 */
function meals(o: Float64Array, weights: Float64Array, t: number, gt0: number, loaf: number, clock?: Float64Array): void {
  const lap = weights[G.lap];
  const nibble = weights[G.nibble];
  if (lap + nibble < 0.001) return;
  const fn = LEGS + FN * LEG_SIZE;
  const ff = LEGS + FF * LEG_SIZE;
  const up = 1 - loaf;

  if (lap > 0.001) {
    const gt = clock ? clock[G.lap] : gt0;
    const w = lap;
    const lu = lapUp(gt);
    const down = (1 - lu) * w;
    // A quick little flick of the tongue, the head dipping with it.
    const flick = Math.max(0, Math.sin((gt * TAU * LAP_FLICKS) / LAP_CYCLE)) ** 2 * (1 - lu);
    o[HY] += ((66 + 3 * flick) * (1 - lu) + 24 * lu) * (1 - 0.35 * loaf) * w;
    o[SQUISH] = lerp(o[SQUISH], 0.93, down);
    o[TILT] += (0.03 * Math.sin(gt * 2.1) * (1 - lu) + 0.1 * lu) * w;
    // Chest down behind the head, shoulders hunched.
    o[CY] += 15 * down * up;
    o[CRX] += 4 * down;
    o[CRY] -= 3 * down * up;
    // Front paws a little apart on the floor, elbows out.
    legTo(o, FN, 23, -50, 31, -9, w * up);
    legTo(o, FF, -23, -50, -31, -9, w * up);
    o[fn + BEND] = lerp(o[fn + BEND], -0.75, w * up);
    o[ff + BEND] = lerp(o[ff + BEND], 0.75, w * up);
    o[EAR_OUT] += (-0.06 * (1 - lu) + 0.1 * lu) * w;
    // Tail up behind her, its tip curling, happy.
    tailTo(o, w * up, -42, -16, -1.0, 0.1, 0.9 + 0.25 * Math.sin(gt * 1.3), 0.1, t * 1.5);
  }

  if (nibble > 0.001) {
    const gt = clock ? clock[G.nibble] : gt0;
    // Sitting up a little, the treat held in both paws under her chin: a
    // nibble every half second or so (head down to it, paws up to meet it),
    // then a happy chew with her head up.
    const w = nibble;
    const nu = nibbleUp(gt);
    const bite = Math.max(0, Math.sin((gt * TAU * NIBBLE_BITES) / NIBBLE_CYCLE)) ** 2 * (1 - nu);
    const chew = Math.sin((gt * TAU * NIBBLE_CHEWS) / NIBBLE_CYCLE) * nu;
    sitUp(o, (0.5 + 0.3 * nu) * w * up);
    o[HY] += (3 * bite - 6 * nu) * w;
    o[TILT] += (0.12 + 0.05 * bite + 0.04 * chew + 0.06 * nu) * w;
    o[SQUISH] = lerp(o[SQUISH], 0.96, bite * w);
    o[EAR_OUT] += (0.08 + 0.06 * nu) * w;
    shoulder(o, FN, 3, -10 * up, w);
    shoulder(o, FF, -3, -10 * up, w);
    // Under the mouth, the paws close round the treat (lower while she chews).
    headPoint(o, o[TURN] * 16, 64 - 6 * bite + 12 * nu);
    const x = onHead.x;
    const y = onHead.y;
    paw(o, FN, x + 13, y, w, -0.45, 0.35, 0);
    paw(o, FF, x - 13, y, w, 0.45, 0.35, 0);
    over(o, w, w);
    tailWave(o, 0.18 * w, t * 1.6, 0.25 * w);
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
    case "danceStep": {
      // Smiling eyes, a little "mew" on each beat.
      const b = gt / BEAT;
      style(f, F_HAPPY);
      f[F_OPEN_M] = 0.25 + 0.25 * (0.5 + 0.5 * Math.cos(TAU * b));
      f[F_BLUSH] = 0.55;
      break;
    }
    case "danceSpin": {
      // Wide-eyed while chasing, beaming on the bounces.
      const pb = (gt / BEAT) % DANCE_PHRASE_BEATS;
      if (pb < 5.8) {
        style(f, F_OPEN);
        f[F_ROUND] = 1;
        f[F_WIDE] = 0.1;
        f[F_OPEN_M] = 0.3;
        f[F_WIDE_M] = 0.6;
        f[F_MOUTH_W] = 0.2;
      } else {
        style(f, F_HAPPY);
        f[F_OPEN_M] = 0.75;
        f[F_BLUSH] = 0.6;
      }
      break;
    }
    case "danceWave":
      // Singing along.
      style(f, F_HAPPY);
      f[F_OPEN_M] = 0.35 + 0.25 * Math.max(0, Math.sin((gt / BEAT) * Math.PI));
      f[F_BLUSH] = 0.5;
      break;
    case "danceHop":
      style(f, F_OPEN);
      f[F_ROUND] = 0.85;
      f[F_WIDE] = 0.06;
      f[F_OPEN_M] = 0.5;
      f[F_BLUSH] = 0.4;
      break;
    case "danceIdol": {
      // Sparkly "please" eyes, a wink on beat 4 and with the pose on beat 8.
      const pb = (gt / BEAT) % DANCE_PHRASE_BEATS;
      style(f, F_OPEN);
      f[F_ROUND] = 0.7;
      f[F_BLUSH] = 0.9;
      f[F_OPEN_M] = 0.2;
      const wink = smooth01((pb - 2.85) / 0.15) * (1 - smooth01((pb - 3.7) / 0.15)) + smooth01((pb - 6.85) / 0.15) * (1 - smooth01((pb - 7.75) / 0.2));
      f[F_WINK] = wink;
      f[F_OPEN_M] = 0.2 + 0.4 * smooth01((pb - 6.85) / 0.15) * (1 - smooth01((pb - 7.75) / 0.2));
      break;
    }
    case "danceRobot":
      // Round "beep boop" eyes, mouth shut.
      style(f, F_OPEN);
      f[F_ROUND] = 1;
      f[F_WIDE] = 0.04;
      f[F_MOUTH_W] = 0.5;
      break;
    case "pattyCake": {
      const b = gt / BEAT;
      style(f, F_HAPPY);
      f[F_OPEN_M] = 0.3 + 0.3 * (0.5 + 0.5 * Math.cos(TAU * b));
      f[F_BLUSH] = 0.6;
      break;
    }
    case "rps":
      // Focused while pumping, eager when the hands are out.
      style(f, F_OPEN);
      if (gt < RPS_REVEAL) {
        f[F_ROUND] = 0.6;
        f[F_LID] = 0.08;
        f[F_MOUTH_W] = 1;
        f[F_BLUSH] = 0.3;
      } else {
        f[F_ROUND] = 0.95;
        f[F_WIDE] = 0.1;
        f[F_OPEN_M] = 0.35;
        f[F_WIDE_M] = 0.6;
        f[F_MOUTH_W] = 0.3;
      }
      break;
    case "highFive":
      if (gt < HIGH_FIVE_SLAP - 0.02) {
        style(f, F_OPEN);
        f[F_ROUND] = 0.8;
        f[F_OPEN_M] = 0.3;
      } else {
        style(f, F_HAPPY);
        f[F_OPEN_M] = 0.7;
        f[F_BLUSH] = 0.7;
      }
      break;
    case "clap":
      style(f, F_HAPPY);
      f[F_OPEN_M] = 0.7;
      f[F_BLUSH] = 0.6;
      break;
    case "listen":
      // Soft attentive eyes; the body adds slow blinks.
      style(f, F_OPEN);
      f[F_ROUND] = 0.55;
      f[F_BLUSH] = 0.3;
      f[F_EAR_OUT] = -0.06;
      break;
    case "purr":
      // Blissful: eyes closed in a smile, a soft little open mouth, rosy.
      style(f, F_HAPPY);
      f[F_BLUSH] = 0.95;
      f[F_OPEN_M] = 0.1 + 0.06 * Math.sin(gt * 2.4);
      break;
    // Cat habits (0.1.62).
    case "groom": {
      // Eyes half closed (nearly shut while washing), the tongue out licking the paw.
      const wash = groomWash(gt);
      const lick = Math.max(0, Math.sin(gt * 12)) * (1 - wash);
      style(f, wash > 0.5 ? F_HAPPY : F_OPEN);
      f[F_LID] = 0.42;
      f[F_LID_TILT] = -0.14;
      f[F_ROUND] = 0.2;
      f[F_OPEN_M] = (0.55 + 0.3 * lick) * (1 - wash);
      f[F_WIDE_M] = 0.5;
      f[F_MOUTH_W] = wash;
      f[F_BLUSH] = 0.35;
      break;
    }
    case "knead":
      // Squinting happily, purring.
      style(f, F_HAPPY);
      f[F_BLUSH] = 0.85;
      f[F_EAR_OUT] = 0.1;
      break;
    case "pounce":
      // Hunting eyes: wide, pupils huge, ears forward; a little open mouth as she springs.
      style(f, F_OPEN);
      f[F_ROUND] = 1;
      f[F_WIDE] = 0.12;
      f[F_EAR_OUT] = -0.15;
      f[F_OPEN_M] = 0.3 * Math.sin(clamp(((gt % POUNCE_CYCLE) - 1.15) / 0.6, 0, 1) * Math.PI);
      f[F_WIDE_M] = 0.6;
      break;
    case "bat":
      style(f, F_OPEN);
      f[F_ROUND] = 0.95;
      f[F_WIDE] = 0.08;
      f[F_EAR_OUT] = -0.12;
      f[F_OPEN_M] = 0.18;
      f[F_WIDE_M] = 0.5;
      f[F_MOUTH_W] = 0.4;
      break;
    case "slowBlink":
      // Soft, sleepy-sweet eyes; the slow blinks are the body's.
      style(f, F_OPEN);
      f[F_LID] = 0.3;
      f[F_LID_TILT] = -0.14;
      f[F_ROUND] = 0.5;
      f[F_BLUSH] = 0.6;
      break;
    case "rollOver":
      // Big round eyes and a happy little "mew", upside down.
      style(f, F_OPEN);
      f[F_ROUND] = 0.9;
      f[F_WIDE] = 0.05;
      f[F_OPEN_M] = 0.35;
      f[F_WIDE_M] = 0.75;
      f[F_BLUSH] = 0.7;
      break;
    case "loaf":
      // Content: eyes half closed, a soft blush.
      style(f, F_OPEN);
      f[F_LID] = 0.45;
      f[F_LID_TILT] = -0.15;
      f[F_ROUND] = 0.3;
      f[F_BLUSH] = 0.4;
      f[F_EAR_OUT] = 0.08;
      break;
    case "catStretch": {
      // Eyes squeezed shut in the stretch, then the little yawn with the fangs out.
      const b = stretchCurve(gt);
      const y = stretchYawn(gt);
      style(f, y > 0.25 ? F_CROSS : b > 0.45 ? F_HAPPY : F_OPEN);
      f[F_LID] = y > 0.25 || b > 0.45 ? 0 : 0.3;
      f[F_LID_TILT] = -0.1;
      f[F_OPEN_M] = 1.4 * y;
      f[F_WIDE_M] = 1 + 0.2 * y;
      f[F_FANGS] = y;
      f[F_MOUTH_W] = 1 - y;
      f[F_EAR_OUT] = 0.1 + 0.25 * y;
      f[F_BLUSH] = 0.3;
      break;
    }
    case "tailChase": {
      // Wide-eyed after her tail, then a dizzy little "o" (the pupils circle: the body).
      const dz = chaseDizzy(gt);
      style(f, F_OPEN);
      f[F_ROUND] = lerp(1, 0.6, dz);
      f[F_WIDE] = 0.1 * (1 - dz);
      f[F_OPEN_M] = 0.3 + 0.08 * dz;
      f[F_WIDE_M] = 0.55;
      f[F_MOUTH_W] = 0.2;
      f[F_BLUSH] = 0.3 + 0.3 * dz;
      break;
    }
    case "headBump":
      style(f, F_HAPPY);
      f[F_BLUSH] = 0.9;
      f[F_EAR_OUT] = 0.12;
      break;
    // At a meal (0.1.62).
    case "lap": {
      // Eyes shut in delight, a little tongue lapping; looking up, licking her lips twice.
      const lu = lapUp(gt);
      const p = gt % LAP_CYCLE;
      const flick = Math.max(0, Math.sin((gt * TAU * LAP_FLICKS) / LAP_CYCLE));
      const lick = Math.max(0, Math.sin(clamp((p - 3.75) / 0.8, 0, 1) * 2 * Math.PI)) ** 0.6;
      style(f, lu > 0.5 ? F_OPEN : F_HAPPY);
      f[F_ROUND] = 0.75;
      f[F_BLUSH] = 0.8;
      f[F_OPEN_M] = (0.32 + 0.3 * flick) * (1 - lu) + 0.5 * lick * lu;
      f[F_WIDE_M] = 0.55;
      f[F_MOUTH_W] = lu * (1 - lick);
      break;
    }
    case "nibble": {
      // A happy squint, chewing.
      const chew = Math.max(0, Math.sin((gt * TAU * NIBBLE_CHEWS) / NIBBLE_CYCLE));
      style(f, F_HAPPY);
      f[F_BLUSH] = 0.9;
      f[F_OPEN_M] = 0.08 + 0.22 * chew;
      f[F_WIDE_M] = 0.7;
      f[F_MOUTH_W] = 0.5;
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
  } else if (gesture !== "none" && gesture !== "stretch" && known(gesture)) {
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
