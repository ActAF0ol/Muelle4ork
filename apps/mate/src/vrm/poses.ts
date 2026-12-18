// Procedural poses for a VRM humanoid. Angles are radians on the normalized
// rig, in VRM 1.0 terms: the model faces +Z, its left side is +X.
//
//   upper arms  z: left < 0 / right > 0 lowers the arm; x < 0 swings it forward
//   lower arms  y: left < 0 / right > 0 bends the elbow forward
//   upper legs  x < 0 lifts the thigh forward; z: left > 0 / right < 0 spreads
//   lower legs  x > 0 bends the knee
//   feet        x > 0 points the toes down
//   hips/spine  x > 0 leans forward; y > 0 turns toward screen right;
//   head        z > 0 tilts toward screen left
//
// Arms can also be aimed (directions) or reach for a point near a body part
// (two-bone IK in the body); both keep the elbow bending like a hinge, so
// poses work on any model whatever its proportions.
//
// A pose is written into a reused PoseTarget every frame: nothing here
// allocates once the target exists.

import {
  CHEEK_KISS_AT, DANCE_BPM, DANCE_PHRASE_BEATS, DANCES, EMBRACE_BACK, EMBRACE_GAP, HIGH_FIVE_SLAP,
  CHEERS_CLINK, FEED_AT, KISS_GAP, KISS_RECEIVER, MEAL_TABLE_TOP, PET_GAP, RPS_PAPER, RPS_REVEAL, RPS_SCISSORS, type Contact, type Gesture, type Motion,
} from "../types";
import { CUP_HOLD, UTENSIL_BITE, type CupHold } from "../meal/geometry";

export const POSE_BONES = [
  "hips", "spine", "chest", "upperChest", "neck", "head",
  "leftShoulder", "rightShoulder", "leftUpperArm", "rightUpperArm",
  "leftLowerArm", "rightLowerArm", "leftHand", "rightHand",
  "leftUpperLeg", "rightUpperLeg", "leftLowerLeg", "rightLowerLeg",
  "leftFoot", "rightFoot", "leftToes", "rightToes",
] as const;
export type BoneName = (typeof POSE_BONES)[number];
export const BONE_INDEX = Object.fromEntries(POSE_BONES.map((b, i) => [b, i])) as Record<BoneName, number>;

/** Expressions a pose can ask for (VRM 1.0 preset names; the body maps them per model). */
export const FACE = [
  "happy", "angry", "sad", "relaxed", "surprised", "aa", "ih", "ou", "ee", "oh", "blink", "blinkLeft", "blinkRight",
  // Pink cheeks: the model's own expression if it has one, else the body paints them.
  "blush",
] as const;
export type FaceName = (typeof FACE)[number];
const F = Object.fromEntries(FACE.map((f, i) => [f, i])) as Record<FaceName, number>;
const VOWELS = [F.aa, F.ih, F.ou, F.ee, F.oh];
const SIDES = [0, 1] as const;

/** What rests on the window's anchor point. `floor` is whichever of seat or soles is lower. */
export type Anchor = "feet" | "seat" | "grip" | "floor";

/** The character's measured proportions, in units of her height. */
export interface Proportions {
  /** Hip joint to knee, knee to ankle. */
  thigh: number;
  shin: number;
  /** Ankle above the ground when standing. */
  sole: number;
  /** Hip joints above the seat when sitting (thigh thickness). */
  seatDrop: number;
  /** Head bone (base of the skull) to the top of the head. */
  head: number;
  /** Ankle to the ball of the foot (the toes bone). */
  toe: number;
  /** Hip joints beside and below the hips bone. */
  hipWidth: number;
  hipDrop: number;
  /** Her lower lip below and in front of the head bone, in the head's frame (measured from the face's open-mouth shape). */
  lipDrop: number;
  lipOut: number;
}

export const DEFAULT_PROPORTIONS: Proportions = {
  thigh: 0.23, shin: 0.23, sole: 0.045, seatDrop: 0.05, head: 0.15, toe: 0.07, hipWidth: 0.055, hipDrop: 0.03, lipDrop: 0.001, lipOut: 0.058,
};

/** Distance walked per walk cycle, in heights. Must match the brain's STRIDE. */
const STRIDE = 0.65;

/** How an arm is posed. */
export const ARM_ROTATE = 0; // Euler angles on the upper and lower arm, like other bones
export const ARM_AIM = 1; // directions for the upper and lower arm
export const ARM_REACH = 2; // the wrist reaches a point near a body part

export class ArmGoal {
  mode = ARM_ROTATE;
  /** ARM_AIM: unit directions in the shoulder's frame (body space), this arm's own side. */
  readonly upper = new Float64Array(3);
  readonly lower = new Float64Array(3);
  /** ARM_REACH: the body part, and the wrist's offset in that part's frame (heights). */
  landmark: BoneName = "chest";
  readonly offset = new Float64Array(3);
  /** ARM_REACH: measure the offset along this bone's axes instead of the landmark's (null: the landmark's). */
  axes: BoneName | null = null;
  /** ARM_REACH: which way the elbow points (body space). */
  readonly pole = new Float64Array(3);
  /** ARM_REACH: a second point, near another body part (offset and axes as above), the wrist goes `blend` of the way to; 0 none. */
  landmark2: BoneName = "head";
  readonly offset2 = new Float64Array(3);
  axes2: BoneName | null = null;
  blend = 0;
  /** How far a held thing's direction turns the hand, from the wrist's own rotation (0) to `holdDir` (1). */
  hold = 0;
  /** With `hold`: where the thumb side of the fist points (a held fork, a cup's up) and about where the fingers point, in body space (x her left). */
  readonly holdDir = new Float64Array(3);
  readonly holdFingers = new Float64Array(3);
  /** Forearm roll in radians; positive turns the palm down (pronation). */
  twist = 0;
  /**
   * ARM_REACH (0.1.63): how far the wrist goes from its reach point to where
   * the palm's middle lands on `touchX`, `touchY` (window CSS pixels, as
   * `Motion.contact`), 0 … 1; the hand turns palm first as far.
   */
  touch = 0;
  touchX = 0;
  touchY = 0;
  /** With `touch`: how far in front of her hips the palm is (heights, toward the viewer; the screen shows no depth). */
  touchZ = 0;
  /** With `touch`: where the palm faces and about where the fingers point, in screen terms (x screen right, y up, z toward the viewer). */
  readonly palm = new Float64Array(3);
  readonly palmFingers = new Float64Array(3);
}

export class PoseTarget {
  /** Euler XYZ per bone; bones not flagged in `has` return to rest. */
  readonly rot = new Float64Array(POSE_BONES.length * 3);
  readonly has = new Uint8Array(POSE_BONES.length);
  /** Left, right. */
  readonly arms: readonly [ArmGoal, ArmGoal] = [new ArmGoal(), new ArmGoal()];
  /** Finger curl per hand, 0 open … 1 fist. */
  readonly curl = new Float64Array(2);
  /** Per-finger curl, left hand then right (thumb, index, middle, ring, little); NaN follows `curl`. */
  readonly digits = new Float64Array(10);
  /** How far the fingers fan apart per hand, 0 … 1. */
  readonly spread = new Float64Array(2);
  /** Hips offset in units of the character's height. */
  readonly hips = new Float64Array(3);
  anchor: Anchor = "feet";
  /** Whole-body turn about the vertical axis. */
  yaw = 0;
  /** A twirl on top of `yaw` (radians, any value: the body turns the short way to it). */
  spin = 0;
  /** How high the lowest sole is off the ground (a hop), in heights. */
  lift = 0;
  /** Whole-body roll about the grip (dangling). */
  roll = 0;
  /** How quickly the body follows this pose (per second). */
  follow = 9;
  /** Expression weights, indexed like FACE. */
  readonly face = new Float64Array(FACE.length);
  /** 0 … 1, how much the head turns toward the look target. */
  headTrack = 0.55;
  /** An idle gesture: the body eases into and out of it slowly. */
  soft = false;
  /**
   * 0 … 1, how far the eyes leave what she looks at for a glance of the
   * pose's own: `gazeSide` toward screen right (1) or left (-1), `gazeDown`
   * below the horizon (0 … 1).
   */
  gaze = 0;
  gazeSide = 0;
  gazeDown = 0;

  reset(): void {
    this.rot.fill(0);
    this.has.fill(0);
    for (const a of this.arms) {
      a.mode = ARM_ROTATE;
      a.twist = 0;
      a.blend = 0;
      a.hold = 0;
      a.touch = 0;
    }
    this.curl.fill(0.35);
    this.digits.fill(NaN);
    this.spread.fill(0);
    this.hips.fill(0);
    this.anchor = "feet";
    this.yaw = 0;
    this.spin = 0;
    this.lift = 0;
    this.roll = 0;
    this.follow = 9;
    this.face.fill(0);
    this.headTrack = 0.55;
    this.soft = false;
    this.gaze = 0;
    this.gazeSide = 0;
    this.gazeDown = 0;
  }
}

const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const smooth = (k: number) => {
  const x = clamp(k, 0, 1);
  return x * x * (3 - 2 * x);
};

/** The other side's bone ("leftFoot" ⇄ "rightFoot"). */
const MIRROR = Object.fromEntries(
  POSE_BONES.map((b) => [b, b.startsWith("left") ? b.replace("left", "right") : b.startsWith("right") ? b.replace("right", "left") : b]),
) as Record<BoneName, BoneName>;

function set(p: PoseTarget, bone: BoneName, x: number, y: number, z: number): void {
  const i = BONE_INDEX[bone];
  p.rot[i * 3] = x;
  p.rot[i * 3 + 1] = y;
  p.rot[i * 3 + 2] = z;
  p.has[i] = 1;
}

/** Adds to a bone's rotation (from rest if the pose left it alone). */
export function addRotation(p: PoseTarget, bone: BoneName, x: number, y: number, z: number): void {
  const i = BONE_INDEX[bone];
  if (!p.has[i]) set(p, bone, 0, 0, 0);
  p.rot[i * 3] += x;
  p.rot[i * 3 + 1] += y;
  p.rot[i * 3 + 2] += z;
}
const add = addRotation;

function put(out: Float64Array, x: number, y: number, z: number): void {
  const n = Math.sqrt(x * x + y * y + z * z) || 1;
  out[0] = x / n;
  out[1] = y / n;
  out[2] = z / n;
}

/**
 * Aims one arm. Directions are given as for the LEFT arm (x toward her
 * outside) and mirrored for the right one, so callers write each pose once.
 */
function aimArm(p: PoseTarget, side: 0 | 1, ux: number, uy: number, uz: number, lx: number, ly: number, lz: number, twist = 0): void {
  const a = p.arms[side];
  const m = side === 0 ? 1 : -1;
  a.mode = ARM_AIM;
  put(a.upper, m * ux, uy, uz);
  put(a.lower, m * lx, ly, lz);
  a.twist = twist;
}

function aimArms(p: PoseTarget, ux: number, uy: number, uz: number, lx: number, ly: number, lz: number, twist = 0): void {
  aimArm(p, 0, ux, uy, uz, lx, ly, lz, twist);
  aimArm(p, 1, ux, uy, uz, lx, ly, lz, twist);
}

/**
 * Puts one wrist near a body part. `landmark` and the offset are given as for
 * the LEFT arm (offset x toward her outside, in the part's own frame, in
 * heights) and mirrored for the right one; `pole` says where the elbow points.
 * With `axes` the offset is measured along that bone instead (mirrored too).
 */
function reachArm(
  p: PoseTarget, side: 0 | 1, landmark: BoneName,
  ox: number, oy: number, oz: number, px: number, py: number, pz: number, twist = 0, axes: BoneName | null = null,
): void {
  const a = p.arms[side];
  const m = side === 0 ? 1 : -1;
  a.mode = ARM_REACH;
  a.landmark = side === 0 ? landmark : MIRROR[landmark];
  a.axes = axes && (side === 0 ? axes : MIRROR[axes]);
  a.offset[0] = m * ox;
  a.offset[1] = oy;
  a.offset[2] = oz;
  put(a.pole, m * px, py, pz);
  a.twist = twist;
  a.blend = 0;
}

/** Arms hanging by Euler angles, mirrored. `down` from horizontal, `forward` swing, `elbow` bend. */
function hang(p: PoseTarget, down: number, forward: number, elbow: number): void {
  p.arms[0].mode = ARM_ROTATE;
  p.arms[1].mode = ARM_ROTATE;
  set(p, "leftUpperArm", forward, 0, -down);
  set(p, "rightUpperArm", forward, 0, down);
  set(p, "leftLowerArm", 0, -elbow, 0);
  set(p, "rightLowerArm", 0, elbow, 0);
  set(p, "leftHand", 0, 0, -0.1);
  set(p, "rightHand", 0, 0, 0.1);
}

/** Legs with the soles kept level whatever the thigh and knee do. */
function legs(p: PoseTarget, thighL: number, thighR: number, kneeL: number, kneeR: number, spread = 0.03): void {
  set(p, "leftUpperLeg", thighL, 0, spread);
  set(p, "rightUpperLeg", thighR, 0, -spread);
  set(p, "leftLowerLeg", kneeL, 0, 0);
  set(p, "rightLowerLeg", kneeR, 0, 0);
  set(p, "leftFoot", -(thighL + kneeL), 0, -spread);
  set(p, "rightFoot", -(thighR + kneeR), 0, spread);
}

function breathe(p: PoseTarget, t: number, depth = 1): void {
  const b = Math.sin((t * TAU) / 3.8) * depth;
  add(p, "spine", 0.012 * b, 0, 0);
  add(p, "chest", -0.02 * b, 0, 0);
  add(p, "upperChest", -0.012 * b, 0, 0);
  add(p, "leftShoulder", 0, 0, 0.018 * b);
  add(p, "rightShoulder", 0, 0, -0.018 * b);
}

// ------------------------------------------------------------------ bases

function stand(p: PoseTarget, m: Motion): void {
  const t = m.time;
  // A slow weight shift from foot to foot, with the head drifting a little.
  const shift = Math.sin((t * TAU) / 7.5);
  const drift = Math.sin((t * TAU) / 11 + 1.3);
  const onLeft = Math.max(0, shift);
  const onRight = Math.max(0, -shift);
  hang(p, 1.33 + 0.02 * Math.sin((t * TAU) / 3.8), -0.06, 0.28);
  // The free leg's knee softens and its hip drops; the standing leg stays straight.
  legs(p, -0.03 - 0.05 * onRight, -0.03 - 0.05 * onLeft, 0.04 + 0.1 * onRight, 0.04 + 0.1 * onLeft, 0.035);
  const tilt = 0.035 * shift;
  set(p, "hips", 0, 0.025 * drift, tilt);
  add(p, "leftUpperLeg", 0, 0, -tilt);
  add(p, "rightUpperLeg", 0, 0, -tilt);
  set(p, "spine", 0.02, -0.02 * drift, -0.6 * tilt);
  set(p, "chest", 0, 0, -0.3 * tilt);
  set(p, "neck", 0, 0.02 * drift, 0);
  set(p, "head", 0.03, 0.04 * drift, 0.02 * shift);
  breathe(p, t);
}

/** Share of a walk cycle each foot spends on the ground. */
const STANCE = 0.54;

/** Leg angles that put the ankle `z` forward of and `y` below the hip joint (heights). */
function legTo(P: Proportions, z: number, y: number, out: Float64Array, i: number): void {
  const T = P.thigh;
  const S = P.shin;
  const d = Math.min(Math.sqrt(z * z + y * y), (T + S) * 0.9995);
  const knee = Math.acos(clamp((d * d - T * T - S * S) / (2 * T * S), -1, 1));
  const lean = Math.acos(clamp((T * T + d * d - S * S) / (2 * T * d), -1, 1));
  out[i] = -(Math.atan2(z, y) + lean);
  out[i + 1] = knee;
}

/** Per leg: ankle forward (z), lift and toe pitch; then thigh and knee angles. */
const GAIT = new Float64Array(6);
const LEG = new Float64Array(4);

/** One foot's place in the walk cycle: `u` is 0 at heel strike, STANCE at toe-off. */
function step(u: number, half: number, leg: number, P: Proportions, out: Float64Array, i: number): void {
  let z: number;
  let lift = 0;
  let toe: number;
  if (u < STANCE) {
    // Planted: it slides back under her at her walking speed.
    const k = u / STANCE;
    z = half * (1 - 2 * k);
    // Heel rises over the toes before it pushes off; toes up as it lands.
    toe = 0.5 * smooth((k - 0.6) / 0.4) - 0.16 * (1 - smooth(k / 0.15));
  } else {
    // Swing: a cubic that leaves and lands at the planted foot's speed.
    const v = (u - STANCE) / (1 - STANCE);
    const g = -(1 - STANCE) / STANCE;
    const h = (v * v * v - 2 * v * v + v) * g + (-2 * v * v * v + 3 * v * v) + (v * v * v - v * v) * g;
    z = half * (2 * h - 1);
    lift = 0.11 * leg * Math.sin(Math.PI * Math.min(1, v * 1.15)) ** 0.8;
    toe = 0.5 * (1 - smooth(v / 0.45)) - 0.16 * smooth((v - 0.7) / 0.3);
  }
  // Rising onto the toes lifts the ankle.
  out[i] = z;
  out[i + 1] = lift + Math.max(0, toe) * P.toe * 0.9;
  out[i + 2] = toe;
}

function walk(p: PoseTarget, m: Motion, P: Proportions): void {
  const φ = m.walkPhase;
  const s = Math.sin(φ);
  const c = Math.cos(φ);
  // Each foot stays put on the ground while planted, as far as her legs
  // reach (seen three-quarters on, her stride across the screen is shorter
  // than along her path). The hips ride over the planted leg like a
  // pendulum, a little lower between steps.
  const leg = P.thigh + P.shin;
  const stand = 0.98 * leg;
  // Turned toward the viewer (turning round) she takes small steps: the
  // stride would not show, and long ones look like marching.
  const across = Math.abs(Math.sin(m.facing));
  const half = Math.min(0.44 * leg * (0.4 + 0.6 * across), (STANCE * STRIDE) / Math.max(0.5, across) / 2);
  // Left heel strikes at φ = π/2 (left thigh forward, right arm forward).
  const uL = (((φ - Math.PI / 2) / TAU) % 1 + 1) % 1;
  const uR = (uL + 0.5) % 1;
  step(uL, half, leg, P, GAIT, 0);
  step(uR, half, leg, P, GAIT, 3);
  let y = stand;
  if (uL < STANCE) y = Math.min(y, Math.sqrt(stand * stand - GAIT[0] * GAIT[0]));
  if (uR < STANCE) y = Math.min(y, Math.sqrt(stand * stand - GAIT[3] * GAIT[3]));
  y = stand - 0.7 * (stand - y);
  legTo(P, GAIT[0], y - GAIT[1], LEG, 0);
  legTo(P, GAIT[3], y - GAIT[4], LEG, 2);
  legs(p, LEG[0], LEG[2], LEG[1], LEG[3], 0.025);
  add(p, "leftFoot", GAIT[2], 0, 0);
  add(p, "rightFoot", GAIT[5], 0, 0);
  // Pelvis turns with the swinging leg and dips on its side; the chest
  // counters, the head stays steady.
  set(p, "hips", 0, -0.11 * s, -0.035 * c);
  set(p, "spine", 0.05, 0.08 * s, 0.02 * c);
  set(p, "chest", 0.02, 0.05 * s, 0);
  set(p, "neck", 0, -0.03 * s, 0);
  set(p, "head", 0.03 + 0.015 * Math.cos(2 * φ), -0.03 * s, 0.015 * c);
  // Arms swing against the legs, a little more forward than back, elbows
  // bending as they come forward.
  hang(p, 1.3, -0.06, 0.3);
  add(p, "leftUpperArm", 0.36 * s, 0, 0);
  add(p, "rightUpperArm", -0.36 * s, 0, 0);
  add(p, "leftLowerArm", 0, -0.3 * Math.max(0, -s), 0);
  add(p, "rightLowerArm", 0, 0.3 * Math.max(0, s), 0);
  breathe(p, m.time, 0.5);
  // Brisk, so smoothing does not shorten her steps.
  p.follow = 24;
}

function sit(p: PoseTarget, m: Motion, P: Proportions): void {
  const t = m.time;
  // Legs swing idly over the edge, each in its own rhythm, the amount drifting.
  const amount = 0.13 + 0.09 * Math.sin(t * 0.53);
  const kickL = amount * Math.sin(t * 2.3);
  const kickR = amount * Math.sin(t * 2.6 + 2.1);
  // Thighs level along the ledge, knees together, shins hanging.
  const thigh = -1.53;
  set(p, "leftUpperLeg", thigh, 0, -0.05);
  set(p, "rightUpperLeg", thigh, 0, 0.05);
  set(p, "leftLowerLeg", 1.5 + kickL, 0, 0);
  set(p, "rightLowerLeg", 1.5 + kickR, 0, 0);
  // Feet relaxed, toes a little down.
  set(p, "leftFoot", 0.3 + 0.3 * kickL, 0, 0.05);
  set(p, "rightFoot", 0.3 + 0.3 * kickR, 0, -0.05);
  // Hands resting on the lap, palms down, elbows soft.
  reachArm(p, 0, "leftUpperLeg", 0.004, -0.68 * P.thigh, 0.05, 0.9, -0.1, -0.5, 1.3);
  reachArm(p, 1, "leftUpperLeg", 0.004, -0.68 * P.thigh, 0.05, 0.9, -0.1, -0.5, 1.3);
  set(p, "leftHand", 0, 0, -0.1);
  set(p, "rightHand", 0, 0, 0.1);
  p.curl.fill(0.3);
  set(p, "spine", 0.05, 0, 0);
  set(p, "chest", 0.03, 0, 0);
  set(p, "neck", 0.02, 0, 0);
  set(p, "head", 0.05, 0.05 * Math.sin((t * TAU) / 9), 0.05 * Math.sin((t * TAU) / 13));
  set(p, "leftShoulder", 0, 0, 0.03);
  set(p, "rightShoulder", 0, 0, -0.03);
  breathe(p, t);
  p.anchor = "seat";
  p.follow = 7;
}

function floorSit(p: PoseTarget, m: Motion, P: Proportions): void {
  const t = m.time;
  const dozing = m.eyesClosed;
  // Pelvis rolled back, back rounded, knees up and hugged.
  const tilt = -0.16;
  set(p, "hips", tilt, 0, 0);
  // Thigh angle from straight down; the shin is solved so the soles rest on
  // the floor beside the seat, whatever her leg lengths.
  const a = 2.3;
  const ankle = -(P.seatDrop - P.sole);
  const g = Math.acos(clamp((-P.thigh * Math.cos(a) - ankle) / P.shin, -1, 1));
  const knee = a - g;
  set(p, "leftUpperLeg", -a - tilt, 0, 0.0);
  set(p, "rightUpperLeg", -a - tilt, 0, -0.0);
  set(p, "leftLowerLeg", knee, 0, 0);
  set(p, "rightLowerLeg", knee, 0, 0);
  set(p, "leftFoot", g, 0, 0);
  set(p, "rightFoot", g, 0, 0);
  // Arms around the shins, hands meeting in front of them.
  reachArm(p, 0, "leftLowerLeg", -0.04, -0.35 * P.shin, 0.055, 1, -0.4, 0.1, 0.4);
  reachArm(p, 1, "leftLowerLeg", -0.04, -0.35 * P.shin, 0.055, 1, -0.4, 0.1, 0.4);
  p.curl.fill(0.5);
  set(p, "spine", 0.26, 0, 0);
  set(p, "chest", 0.14, 0, 0);
  set(p, "upperChest", 0.08, 0, 0);
  if (dozing) {
    // Head resting on the knees, tipped to one side.
    set(p, "neck", 0.25, 0, 0.08);
    set(p, "head", 0.3, 0, 0.2);
  } else {
    set(p, "neck", -0.1, 0, 0);
    set(p, "head", -0.04, 0.05 * Math.sin((t * TAU) / 10), 0.04 * Math.sin((t * TAU) / 14));
  }
  breathe(p, t, dozing ? 1.6 : 1);
  p.anchor = "floor";
  p.follow = 5;
  p.headTrack = dozing ? 0 : 0.4;
}

function air(p: PoseTarget, m: Motion): void {
  const t = m.time;
  const r = Math.max(0, -m.airLift);
  const f = Math.max(0, m.airLift);
  const n = 1 - r - f;
  // Knees tuck going up; legs reach for the ground, one knee bent, coming down.
  legs(p, -0.18 - 0.55 * r - 0.08 * f, -0.12 - 0.3 * r + 0.06 * f, 0.3 + 0.85 * r + 0.1 * f, 0.38 + 0.55 * r + 0.42 * f, 0.04);
  add(p, "leftFoot", 0.35 - 0.2 * f, 0, 0);
  add(p, "rightFoot", 0.35 - 0.1 * f, 0, 0);
  // Arms: up and forward on the way up, out for balance on the way down,
  // elbows always a little bent; a small flutter while falling.
  const flap = 0.12 * f * Math.sin(t * 13);
  aimArms(
    p,
    0.55 * n + 0.42 * r + 0.86 * f, -0.55 * n + 0.55 * r + 0.32 * f + flap, 0.62 * n + 0.62 * r + 0.32 * f,
    0.3 * n + 0.3 * r + 0.5 * f, -0.2 * n + 0.8 * r + 0.78 * f + flap, 0.9 * n + 0.55 * r + 0.3 * f,
  );
  p.curl.fill(0.15);
  set(p, "spine", 0.1 * r - 0.06 * f + 0.04 * n, 0, 0);
  set(p, "head", -0.1 * r + 0.08 * f, 0, 0);
  p.follow = 12;
}

function dangle(p: PoseTarget, m: Motion): void {
  const t = m.time;
  const sw = m.swing;
  // Legs hang loose and trail the swing a little, kicking out of step.
  const kick = Math.sin(t * 5.2);
  const kick2 = Math.sin(t * 4.3 + 1.7);
  const trail = -0.22 * sw;
  set(p, "leftUpperLeg", -0.1 + 0.13 * kick, 0, trail + 0.01);
  set(p, "rightUpperLeg", -0.06 - 0.13 * kick2, 0, trail - 0.01);
  set(p, "leftLowerLeg", 0.28 + 0.22 * Math.max(0, kick), 0, 0);
  set(p, "rightLowerLeg", 0.28 + 0.22 * Math.max(0, kick2), 0, 0);
  set(p, "leftFoot", 0.45, 0, 0);
  set(p, "rightFoot", 0.45, 0, 0);
  // Held under the arms: shoulders up, arms hanging toward the ground a little
  // out from the body, so they lean against the body's roll.
  const lean = -0.65 * sw;
  const cl = Math.cos(lean);
  const sl = Math.sin(lean);
  for (const side of SIDES) {
    const sx = side === 0 ? 1 : -1;
    // Rotate the hanging direction in the body's plane by `lean`, per side.
    const ux = 0.5 * sx;
    const uy = -0.84;
    const lx = 0.3 * sx;
    const ly = -0.88;
    aimArm(
      p, side,
      sx * (ux * cl - uy * sl), ux * sl + uy * cl, 0.22,
      sx * (lx * cl - ly * sl), lx * sl + ly * cl, 0.42,
      0.2,
    );
  }
  p.curl.fill(0.3);
  set(p, "leftShoulder", 0, 0, 0.17);
  set(p, "rightShoulder", 0, 0, -0.17);
  set(p, "spine", -0.03, 0, 0.05 * sw);
  set(p, "neck", 0.04, 0, 0);
  set(p, "head", 0.05, 0, -0.3 * sw);
  p.anchor = "grip";
  p.roll = sw;
  p.follow = 16;
}

function peek(p: PoseTarget, m: Motion): void {
  stand(p, m);
  // Lean out toward the screen she faces, from behind its edge.
  const lean = Math.sign(m.facing) || 1;
  set(p, "hips", 0, 0, -0.06 * lean);
  set(p, "spine", 0.04, 0, -0.14 * lean);
  set(p, "chest", 0.02, 0, -0.08 * lean);
  set(p, "neck", 0, 0, -0.08 * lean);
  set(p, "head", 0.05, 0, -0.16 * lean);
  add(p, "leftUpperLeg", 0, 0, 0.06 * lean);
  add(p, "rightUpperLeg", 0, 0, 0.06 * lean);
  // Hands held together in front, a little shy.
  reachArm(p, 0, "upperChest", 0.01, -0.07, 0.11, 0.6, -1, -0.2, 0.2);
  reachArm(p, 1, "upperChest", 0.01, -0.07, 0.11, 0.6, -1, -0.2, 0.2);
  p.curl.fill(0.45);
  p.follow = 6;
}

function crouch(p: PoseTarget, amount: number): void {
  if (amount <= 0) return;
  const thigh = -1.05 * amount;
  const knee = 1.9 * amount;
  legs(p, thigh, thigh, knee, knee, 0.05);
  add(p, "hips", 0.1 * amount, 0, 0);
  add(p, "spine", 0.28 * amount, 0, 0);
  add(p, "head", -0.2 * amount, 0, 0);
  // Arms swing back, ready to throw them forward.
  if (p.arms[0].mode === ARM_ROTATE) add(p, "leftUpperArm", 0.3 * amount, 0, 0.1 * amount);
  if (p.arms[1].mode === ARM_ROTATE) add(p, "rightUpperArm", 0.3 * amount, 0, -0.1 * amount);
}

// --------------------------------------------------------------- gestures

function gesture(p: PoseTarget, m: Motion, look: { side: number; height: number }, P: Proportions): void {
  const g = m.gesture;
  const t = m.gestureTime;
  if (g === "none") return;
  if (IDLE.has(g)) {
    idle(p, m, look, P);
    return;
  }
  if (MOVES.has(g)) {
    moves(p, m, look, P);
    return;
  }
  if (PERSONA.has(g)) {
    persona(p, m, look, P);
    return;
  }
  if (MEAL.has(g)) {
    meal(p, m, look, P);
    return;
  }
  const ease = smooth(t / 0.3);
  const seated = m.base === "sit" || m.base === "floorSit";
  if (g === "wave") {
    // A hand up beside the head, palm out, the forearm swaying from the elbow.
    // The hand on the pointer's side waves.
    const side: 0 | 1 = look.side > 0.35 ? 0 : 1;
    const sway = Math.sin(t * 10) * 0.42 * ease;
    aimArm(
      p, side,
      mix(0.25, 0.72, ease), mix(-0.95, 0.22, ease), mix(0.15, 0.4, ease),
      mix(0.15, 0.05 + sway, ease), mix(-0.9, 0.98, ease), mix(0.3, 0.12, ease),
      -0.15,
    );
    set(p, side === 0 ? "leftHand" : "rightHand", 0, 0, 0);
    p.curl[side] = 0.08;
    add(p, "head", 0, 0, (side === 0 ? -0.08 : 0.08) * ease);
    add(p, side === 0 ? "leftShoulder" : "rightShoulder", 0, 0, (side === 0 ? 0.06 : -0.06) * ease);
    if (m.mood === "neutral") p.face[F.relaxed] = Math.max(p.face[F.relaxed], 0.5 * ease);
  } else if (g === "pat") {
    // Being patted: shoulders up, hands clasped under the chin, leaning into it.
    reachArm(p, 0, "upperChest", 0.012, 0.035 + 0.006 * Math.sin(t * 3.4), 0.1, 0.5, -1, -0.15, -0.2);
    reachArm(p, 1, "upperChest", 0.012, 0.035 + 0.006 * Math.sin(t * 3.4), 0.1, 0.5, -1, -0.15, -0.2);
    p.curl.fill(0.55);
    add(p, "leftShoulder", 0, 0, 0.1);
    add(p, "rightShoulder", 0, 0, -0.1);
    add(p, "head", 0.1, 0, -0.16 * Math.sign(look.side || 1) + 0.06 * Math.sin(t * 3.4));
    add(p, "spine", 0.03, 0, 0.04 * Math.sin(t * 3.4));
    if (!seated && m.base !== "dangle") {
      // A little happy bounce at the knees.
      const b = 0.06 * (1 - Math.cos(t * 6.8));
      add(p, "leftLowerLeg", b, 0, 0);
      add(p, "rightLowerLeg", b, 0, 0);
      add(p, "leftUpperLeg", -b * 0.5, 0, 0);
      add(p, "rightUpperLeg", -b * 0.5, 0, 0);
      add(p, "leftFoot", -b * 0.5, 0, 0);
      add(p, "rightFoot", -b * 0.5, 0, 0);
    }
    p.headTrack = 0.15;
  } else if (g === "reach") {
    // The arm on the pointer's side stretches for it, fingers spread; the
    // body leans after it, up on her toes for a high one.
    const side: 0 | 1 = look.side >= 0 ? 0 : 1;
    const sx = side === 0 ? 1 : -1;
    const angle = clamp(look.height, -1.0, 1.25);
    const wiggle = 0.06 * Math.sin(t * 7);
    const dx = Math.cos(angle) * 0.85;
    const dy = Math.sin(angle);
    aimArm(
      p, side,
      mix(0.25, dx, ease), mix(-0.95, dy, ease), mix(0.15, 0.42, ease),
      mix(0.15, dx, ease), mix(-0.9, dy + 0.12 + wiggle, ease), mix(0.3, 0.5, ease),
      mix(0, -0.4, ease),
    );
    p.curl[side] = 0.06 + 0.08 * (1 + Math.sin(t * 9));
    add(p, "spine", 0, 0, -0.1 * sx * ease);
    add(p, "chest", -0.04 * Math.max(0, angle) * ease, 0, -0.05 * sx * ease);
    if (!seated && m.base !== "walk" && angle > 0.4) {
      // Tiptoe.
      const up = (angle - 0.4) * ease;
      add(p, "leftFoot", 0.4 * up, 0, 0);
      add(p, "rightFoot", 0.4 * up, 0, 0);
    }
  } else if (g === "shy") {
    // Hands to the cheeks, head down, knees in.
    const sway = Math.sin(t * 2.4);
    const h = P.head;
    reachArm(p, 0, "head", 0.55 * h, -0.05 * h, 0.5 * h, 0.4, -1, 0.2, -0.6);
    reachArm(p, 1, "head", 0.55 * h, -0.05 * h, 0.5 * h, 0.4, -1, 0.2, -0.6);
    p.curl.fill(0.25);
    add(p, "head", 0.22, 0.08 * sway, 0.06 * sway);
    add(p, "spine", 0.06, 0.06 * sway, 0);
    if (!seated && m.base !== "dangle" && m.base !== "walk") {
      add(p, "leftUpperLeg", -0.04, 0.12, -0.05);
      add(p, "rightUpperLeg", -0.04, -0.12, 0.05);
      add(p, "leftLowerLeg", 0.08, 0, 0);
      add(p, "rightLowerLeg", 0.08, 0, 0);
      add(p, "leftFoot", -0.04, 0, 0);
      add(p, "rightFoot", -0.04, 0, 0);
    }
    p.headTrack = 0;
  } else if (g === "stretch") {
    // Arms up in front and overhead, up on the toes, leaning back; then the
    // arms drop out to the sides.
    const up = t < 1.6 ? smooth(t / 0.7) : 1 - smooth((t - 1.6) / 0.7);
    const rising = t < 1.6;
    const α = up * Math.PI * 0.94; // from hanging (0) to overhead
    const side = rising ? 0.18 : 0.55; // in front going up, out to the sides coming down
    const fwd = rising ? 0.55 : 0.25;
    aimArms(
      p,
      0.2 + side * Math.sin(α), -Math.cos(α), fwd * Math.sin(α) * (1 - up * 0.7) + 0.05,
      0.15 + (side - 0.45 * up) * Math.sin(α), -Math.cos(α) + 0.15 * up, fwd * Math.sin(α) * (1 - up * 0.8) + 0.1,
      0.6 * up,
    );
    p.curl.fill(0.2 - 0.1 * up);
    add(p, "spine", -0.1 * up, 0, 0);
    add(p, "chest", -0.06 * up, 0, 0);
    add(p, "head", -0.16 * up, 0, 0.05 * up);
    if (!seated && m.base !== "dangle") {
      add(p, "leftFoot", 0.3 * up, 0, 0);
      add(p, "rightFoot", 0.3 * up, 0, 0);
    }
    p.headTrack = 0;
  } else if (g === "cheer") {
    // Both fists up, bouncing.
    const bounce = Math.abs(Math.sin(t * 7));
    aimArms(p, 0.62, 0.5 + 0.2 * bounce, 0.38, 0.25, 0.95, 0.2, -0.3);
    p.curl.fill(0.85);
    add(p, "head", -0.06, 0, 0.05 * Math.sin(t * 3.5));
    if (!seated && m.base !== "dangle" && m.base !== "walk") {
      const b = 0.14 * bounce;
      add(p, "leftUpperLeg", -b * 0.5, 0, 0);
      add(p, "rightUpperLeg", -b * 0.5, 0, 0);
      add(p, "leftLowerLeg", b, 0, 0);
      add(p, "rightLowerLeg", b, 0, 0);
      add(p, "leftFoot", -b * 0.5, 0, 0);
      add(p, "rightFoot", -b * 0.5, 0, 0);
    }
  } else if (g === "talk") {
    // One hand out in front, palm up, beating gently with the words; small nods.
    const beat = Math.sin(t * 4.4);
    aimArm(p, 0, 0.22, -0.96, 0.16, 0.42, -0.08 + 0.07 * beat, 0.9, -1.35);
    p.curl[0] = 0.18;
    add(p, "leftHand", 0, 0, 0.12 + 0.06 * beat);
    add(p, "head", 0.03 * Math.sin(t * 4.4), 0, 0.05 * Math.sin(t * 2.2));
  }
}

// ---------------------------------------------------------- idle gestures

/** Gestures she does on her own while idle: eased into and out of slowly. */
const IDLE: ReadonlySet<Gesture> = new Set<Gesture>([
  "heart", "fingerHeart", "peace", "waveBoth", "hug", "sway", "bounce", "kick", "chin", "tilt", "search", "yawn",
]);

type Look = { side: number; height: number };

/** Curl per finger on one hand (0 open … 1 curled), and how far they fan apart. */
function fingers(p: PoseTarget, side: 0 | 1, thumb: number, index: number, middle: number, ring: number, little: number, spread = 0): void {
  const d = p.digits;
  const i = side * 5;
  d[i] = thumb;
  d[i + 1] = index;
  d[i + 2] = middle;
  d[i + 3] = ring;
  d[i + 4] = little;
  p.spread[side] = spread;
}

/** -1 or 1 per gesture, picked by when it started (stable all through it), so sides vary from one time to the next. */
function coin(m: Motion): number {
  return Math.round(m.time - m.gestureTime) % 2 === 0 ? 1 : -1;
}

/**
 * The hand for a one-handed gesture: the one nearer the viewer when she is
 * turned, else either. Never the pointer's: it would swap hands mid-gesture.
 */
function handFor(m: Motion): 0 | 1 {
  const turn = m.base === "floorSit" ? Math.sign(m.facing) || 1 : Math.abs(m.facing) > 0.25 ? Math.sign(m.facing) : 0;
  if (turn) return turn > 0 ? 1 : 0;
  return coin(m) > 0 ? 1 : 0;
}

/** Which way (screen right 1, left -1) to lean or tilt, and how far: toward what she looks at, else either. */
function toward(m: Motion, look: Look): number {
  return m.look ? clamp(4 * look.side + 0.5 * coin(m), -1, 1) : coin(m);
}

/** Bends the standing knees by `b`, soles kept flat. */
function dip(p: PoseTarget, b: number): void {
  add(p, "leftUpperLeg", -0.5 * b, 0, 0);
  add(p, "rightUpperLeg", -0.5 * b, 0, 0);
  add(p, "leftLowerLeg", b, 0, 0);
  add(p, "rightLowerLeg", b, 0, 0);
  add(p, "leftFoot", -0.5 * b, 0, 0);
  add(p, "rightFoot", -0.5 * b, 0, 0);
}

/** Rises onto the toes by `up` (0 … 1); toes down lifts her off her heels. */
function tiptoe(p: PoseTarget, up: number): void {
  add(p, "leftFoot", 0.34 * up, 0, 0);
  add(p, "rightFoot", 0.34 * up, 0, 0);
}

/** Sitting on the floor (seen from the side): sits up and turns her shoulders and face toward the viewer. */
function openUp(p: PoseTarget, m: Motion, k: number, up = 1): void {
  const s = Math.sign(m.facing) || 1;
  add(p, "spine", -0.1 * up * k, -0.14 * s * k, 0);
  add(p, "chest", -0.06 * up * k, -0.14 * s * k, 0);
  add(p, "upperChest", -0.03 * up * k, -0.1 * s * k, 0);
  add(p, "neck", 0.06 * up * k, -0.12 * s * k, 0);
  add(p, "head", 0.06 * up * k, -0.16 * s * k, 0);
}

/** Hands clasped behind her back (standing). */
function handsBehind(p: PoseTarget): void {
  reachArm(p, 0, "hips", 0.035, 0.01, -0.1, 0.5, -0.4, -1, 0.5);
  reachArm(p, 1, "hips", 0.035, 0.01, -0.1, 0.5, -0.4, -1, 0.5);
  p.curl.fill(0.45);
}

/** A double "thump" every 1.2 s, 0 … 1. */
function heartbeat(t: number): number {
  const u = (t % 1.2) / 1.2;
  return Math.exp(-(((u - 0.12) / 0.06) ** 2)) + 0.7 * Math.exp(-(((u - 0.32) / 0.06) ** 2));
}

/** A soft bump every `period` seconds, 0 … 1, peaking `at` seconds in. */
function bump(t: number, period: number, at: number, width: number): number {
  const u = (t % period) - at;
  return Math.exp(-((u / width) ** 2));
}

function heartHands(p: PoseTarget, m: Motion, k: number): void {
  // Wrists at the lower sides of the heart, fingers curled over its top,
  // thumbs below; the heart thumps now and then.
  const t = m.gestureTime;
  const floor = m.base === "floorSit";
  const beat = heartbeat(t);
  const sway = Math.sin((t * TAU) / 3.6);
  for (const side of SIDES) {
    // Elbows out, forearms level; the wrists bend back so the fingers point
    // up, and the hands turn palm to palm so the curled fingers meet on top.
    reachArm(p, side, "upperChest", 0.045, floor ? 0.03 : 0, 0.14 + 0.012 * beat, 1, -0.2, -0.2, -0.4);
    set(p, side === 0 ? "leftHand" : "rightHand", 0.9, 0, (side === 0 ? 1 : -1) * 1.2);
    fingers(p, side, -0.4, 0.75, 0.8, 0.85, 0.9);
  }
  if (floor) openUp(p, m, k);
  add(p, "spine", 0.03 * k, 0, 0.03 * sway * k);
  add(p, "neck", 0, 0, 0.04 * sway * k);
  add(p, "head", 0.02 * k, 0, 0.1 * sway * k);
  p.headTrack = 0.3;
}

function fingerHeart(p: PoseTarget, m: Motion, P: Proportions, k: number): void {
  // A small finger heart held up by the cheek, offered toward the viewer now and then.
  const t = m.gestureTime;
  const side = handFor(m);
  const sx = side === 0 ? 1 : -1;
  const h = P.head;
  const pop = bump(t, 3.2, 0.9, 0.35);
  reachArm(p, side, "head", 0.72 * h, -0.06 * h, (0.6 + 0.12 * pop) * h, 0.5, -1, -0.1, 0.9);
  fingers(p, side, 0.1, 0.5, 1, 1, 1);
  if (m.base === "floorSit") openUp(p, m, k);
  add(p, "neck", 0, 0, -0.05 * sx * k);
  add(p, "head", 0.03 * k, 0, (-0.14 - 0.04 * pop) * sx * k);
  add(p, side === 0 ? "leftShoulder" : "rightShoulder", 0, 0, 0.05 * sx * k);
  p.headTrack = 0.3;
}

function peace(p: PoseTarget, m: Motion, P: Proportions, k: number): void {
  // A peace sign beside the face, the head tilted to it, wiggling a little.
  const t = m.gestureTime;
  const side = handFor(m);
  const sx = side === 0 ? 1 : -1;
  const h = P.head;
  const wig = Math.sin(t * 5.5) * k;
  reachArm(p, side, "head", 0.85 * h, -0.12 * h, 0.42 * h, 0.6, -1, -0.3, 0.6 + 0.12 * wig);
  fingers(p, side, 0.9, 0, 0, 1, 1, 1.3);
  if (m.base === "floorSit") openUp(p, m, k);
  add(p, "neck", 0, 0, -0.05 * sx * k);
  add(p, "head", 0.02 * k, 0, (-0.16 + 0.03 * wig) * sx * k);
  p.headTrack = 0.3;
}

function waveBoth(p: PoseTarget, m: Motion, k: number): void {
  // Both hands up by the shoulders, palms out, small quick waves.
  const t = m.gestureTime;
  const w = Math.sin(t * 12) * k;
  for (const side of SIDES) {
    aimArm(p, side, 0.42, -0.8, 0.42, 0.2 + 0.22 * w, 0.96, 0.25, -0.15);
    p.curl[side] = 0.1;
    set(p, side === 0 ? "leftHand" : "rightHand", 0, 0, (side === 0 ? 1 : -1) * 0.15 * w);
  }
  if (m.base === "floorSit") openUp(p, m, k);
  add(p, "leftShoulder", 0, 0, 0.05 * k);
  add(p, "rightShoulder", 0, 0, -0.05 * k);
  add(p, "head", 0, 0, 0.06 * Math.sin(t * 6) * k);
  if (m.base === "stand") dip(p, 0.05 * (1 - Math.cos(t * 12)) * k);
  p.headTrack = 0.3;
}

function hug(p: PoseTarget, m: Motion, P: Proportions, k: number): void {
  const t = m.gestureTime;
  const squeeze = (0.5 - 0.5 * Math.cos((t * TAU) / 1.7)) * k;
  const rock = Math.sin((t * TAU) / 3.4) * k;
  if (m.base === "floorSit") {
    // Hugs her knees tight, cheek resting on them, rocking.
    const s = Math.sign(m.facing) || 1;
    reachArm(p, 0, "leftLowerLeg", -0.035, -0.22 * P.shin, 0.06, 1, -0.3, 0.1, 0.4);
    reachArm(p, 1, "leftLowerLeg", -0.035, -0.22 * P.shin, 0.06, 1, -0.3, 0.1, 0.4);
    p.curl.fill(0.6);
    add(p, "spine", 0.06 * k + 0.02 * squeeze, 0, 0.04 * rock);
    add(p, "neck", 0.1 * k, -0.1 * s * k, 0.05 * s * k);
    add(p, "head", 0.1 * k, -0.25 * s * k, (0.16 * s + 0.06 * rock) * k);
  } else {
    // Arms crossed over her chest, hands on her shoulders, a happy squeeze.
    reachArm(p, 0, "upperChest", -0.035, 0.025 + 0.004 * squeeze, 0.09, 0.2, -1, 0.6, 0.3);
    reachArm(p, 1, "upperChest", -0.035, -0.01 + 0.004 * squeeze, 0.075, 0.2, -1, 0.6, 0.3);
    p.curl.fill(0.4);
    add(p, "leftShoulder", 0, 0, 0.04 * k + 0.05 * squeeze);
    add(p, "rightShoulder", 0, 0, -0.04 * k - 0.05 * squeeze);
    add(p, "spine", 0.04 * k + 0.02 * squeeze, 0.07 * rock, 0.04 * rock);
    add(p, "head", 0.06 * k, 0.04 * rock, 0.12 * rock);
  }
  p.headTrack = 0.1;
}

function swayHum(p: PoseTarget, m: Motion, k: number): void {
  // Hands behind her back, swaying side to side and rocking onto her toes,
  // humming; seated, a soft rock.
  const t = m.gestureTime;
  const s = Math.sin((t * TAU) / 3.2) * k;
  if (m.base === "stand") {
    handsBehind(p);
    add(p, "spine", 0, 0.03 * s, -0.06 * s);
    add(p, "chest", 0, 0, -0.03 * s);
    add(p, "head", 0, 0, 0.12 * s);
    tiptoe(p, 0.5 * (0.5 - 0.5 * Math.cos((t * TAU) / 1.6)) * k);
  } else {
    add(p, "spine", 0, 0, 0.06 * s);
    add(p, "chest", 0, 0, 0.03 * s);
    add(p, "head", 0, 0, 0.1 * s);
  }
}

function bounce(p: PoseTarget, m: Motion, k: number): void {
  const t = m.gestureTime;
  if (m.base === "stand") {
    // Little happy bounces on her toes, fists by her chest.
    const up = (0.5 - 0.5 * Math.cos(t * TAU * 1.9)) * k;
    tiptoe(p, 0.9 * up);
    dip(p, 0.16 * (1 - up) * k);
    for (const side of SIDES) reachArm(p, side, "upperChest", 0.065, -0.025 + 0.012 * up, 0.11, 0.6, -1, -0.2, 0.3);
    p.curl.fill(0.8);
    add(p, "head", -0.03 * up, 0, 0.04 * Math.sin(t * TAU * 0.95) * k);
  } else {
    // Seated: a little shoulder wiggle, fists by her chest on a ledge.
    const w = Math.sin(t * TAU * 1.6) * k;
    if (m.base === "sit") {
      for (const side of SIDES) reachArm(p, side, "upperChest", 0.065, -0.025 + 0.01 * w * (side === 0 ? 1 : -1), 0.11, 0.6, -1, -0.2, 0.3);
      p.curl.fill(0.8);
    }
    add(p, "leftShoulder", 0, 0, 0.07 * w);
    add(p, "rightShoulder", 0, 0, 0.07 * w);
    add(p, "spine", 0, 0.05 * w, 0.03 * w);
    add(p, "chest", 0, 0.03 * w, 0.02 * w);
    add(p, "head", 0, -0.04 * w, -0.06 * w);
  }
}

function kick(p: PoseTarget, m: Motion, k: number): void {
  const t = m.gestureTime;
  if (m.base === "sit") {
    // Legs swing and kick in turn, hands on the edge beside her, leaning back.
    const a = t * 4.6;
    const kl = Math.max(0, Math.sin(a)) ** 1.5 * k;
    const kr = Math.max(0, -Math.sin(a)) ** 1.5 * k;
    set(p, "leftLowerLeg", 1.5 - 0.75 * kl, 0, 0);
    set(p, "rightLowerLeg", 1.5 - 0.75 * kr, 0, 0);
    set(p, "leftFoot", 0.3 + 0.25 * kl, 0, 0.05);
    set(p, "rightFoot", 0.3 + 0.25 * kr, 0, -0.05);
    for (const side of SIDES) reachArm(p, side, "hips", 0.15, -0.05, 0.03, 0.5, 0.2, -1, -0.2);
    p.curl.fill(0.55);
    add(p, "spine", -0.06 * k, 0, 0);
    add(p, "chest", -0.03 * k, 0, 0);
    add(p, "head", 0.02 * Math.sin(a * 2) * k, 0, 0.05 * Math.sin(a) * k);
  } else if (m.base === "floorSit") {
    // Taps her feet in turn, rocking a little.
    const a = t * 5;
    add(p, "leftFoot", -0.35 * Math.max(0, Math.sin(a)) * k, 0, 0);
    add(p, "rightFoot", -0.35 * Math.max(0, -Math.sin(a)) * k, 0, 0);
    add(p, "spine", 0.03 * Math.sin(a / 2) * k, 0, 0);
    add(p, "head", 0, 0, 0.05 * Math.sin(a / 2) * k);
  } else {
    // Standing: rocks heel to toe, hands clasped in front.
    const r = Math.sin((t * TAU) / 1.7) * k;
    add(p, "leftFoot", r > 0 ? 0.3 * r : 0.4 * r, 0, 0);
    add(p, "rightFoot", r > 0 ? 0.3 * r : 0.4 * r, 0, 0);
    add(p, "spine", 0.03 * r, 0, 0);
    add(p, "head", -0.02 * r, 0, 0.04 * Math.sin((t * TAU) / 3.4) * k);
    for (const side of SIDES) reachArm(p, side, "hips", 0.035, 0.03, 0.12, 0.6, -1, 0, 0.6);
    p.curl.fill(0.4);
  }
}

function chin(p: PoseTarget, m: Motion, P: Proportions, k: number): void {
  const t = m.gestureTime;
  const h = P.head;
  const rest = Math.sin((t * TAU) / 4.6) * k;
  if (m.base === "sit" || m.base === "floorSit") {
    // Chin in her hands (cupping her jaw), elbows on her knees, head resting
    // side to side.
    for (const side of SIDES) reachArm(p, side, "head", 0.29 * h, -0.5 * h, 0.41 * h, 0.2, -1, 0.6, -0.6);
    p.curl.fill(0.3);
    if (m.base === "sit") {
      // Leaning forward, elbows on her thighs, face up to the viewer.
      add(p, "spine", 0.24 * k, 0, 0);
      add(p, "chest", 0.14 * k, 0, 0);
      add(p, "upperChest", 0.07 * k, 0, 0);
      add(p, "neck", -0.16 * k, 0, 0);
      add(p, "head", -0.14 * k, 0, 0);
    } else {
      const s = Math.sign(m.facing) || 1;
      add(p, "neck", 0, -0.12 * s * k, 0);
      add(p, "head", 0, -0.18 * s * k, 0);
    }
    add(p, "head", 0.04 * k, 0, 0.1 * rest);
  } else {
    // Standing: a hand to her chin, thinking, the other arm across under its elbow.
    const side = handFor(m);
    const sx = side === 0 ? 1 : -1;
    const tap = bump(t, 2.6, 1.6, 0.12) + bump(t, 2.6, 1.9, 0.12);
    reachArm(p, side, "head", 0.18 * h, -0.38 * h, 0.55 * h, 0.4, -1, 0.3, -0.4);
    fingers(p, side, 0.45, 0.25 + 0.2 * tap, 0.75, 0.85, 0.9);
    reachArm(p, side === 0 ? 1 : 0, "spine", -0.025, 0.06, 0.12, 0.3, -1, 0.2, 0.8);
    p.curl[side === 0 ? 1 : 0] = 0.4;
    add(p, "head", -0.06 * k, 0, (-0.1 * sx + 0.04 * rest) * k);
  }
  p.headTrack = 0.35;
}

function tilt(p: PoseTarget, m: Motion, look: Look, k: number): void {
  // A curious head tilt toward what she looks at, leaning in.
  const t = m.gestureTime;
  const dir = toward(m, look);
  const bob = 1 + 0.15 * Math.sin(t * 2.2) + 0.25 * bump(t, 3.4, 2.2, 0.25);
  add(p, "spine", 0.05 * k, 0, -0.04 * dir * k);
  add(p, "chest", 0.03 * k, 0, -0.02 * dir * k);
  add(p, "neck", 0.03 * k, 0, -0.08 * dir * k);
  add(p, "head", 0.03 * k, 0, -0.24 * dir * bob * k);
  if (m.base === "stand") handsBehind(p);
  p.headTrack = 0.9;
}

function search(p: PoseTarget, m: Motion, look: Look, P: Proportions, k: number): void {
  // A hand shading her eyes, looking into the distance; scanning when there
  // is nothing to look at. She turns her shoulders toward what she looks at
  // and keeps her head square on them (the eyes do the rest), so the hand
  // stays over her brows; a head turned on its own would pull it aside. The
  // hand away from where she looks comes round to the viewer's side as she
  // turns; the other would go edge-on behind her head.
  const t = m.gestureTime;
  const h = P.head;
  const side: 0 | 1 = m.look ? (look.side >= 0 ? 1 : 0) : handFor(m);
  // Over her forehead, palm down, the elbow up at the hand's height so the
  // forearm and hand lie level.
  reachArm(p, side, "head", 0.6 * h, 0.6 * h, 0.8 * h, 1, 0.15, -0.2, -0.2);
  set(p, side === 0 ? "leftHand" : "rightHand", 0, 0, (side === 0 ? -1 : 1) * 0.3);
  fingers(p, side, 0.25, 0.08, 0.06, 0.08, 0.12);
  const turn = (m.look ? 0.25 * look.side : 0.3 * Math.sin((t * TAU) / 6)) * k;
  if (m.base === "floorSit") openUp(p, m, k, 0.6);
  add(p, "spine", 0.04 * k, 0.35 * turn, 0);
  add(p, "chest", 0.03 * k, 0.35 * turn, 0);
  add(p, "upperChest", 0, 0.3 * turn, 0);
  if (!m.look) add(p, "head", -0.04 * k, 0, 0);
  if (m.base === "stand") tiptoe(p, 0.7 * bump(t, 4, 2.5, 0.6) * k);
  p.headTrack = 0.15;
}

function yawn(p: PoseTarget, m: Motion, P: Proportions, k: number): void {
  // A hand comes up over the mouth as she yawns, head tipping back; then it
  // rests on her chest, sleepy, until the next one.
  const t = m.gestureTime;
  const h = P.head;
  const c = t % 6.5;
  const open = smooth((c - 0.3) / 0.6) * (1 - smooth((c - 2.2) / 0.6));
  const up = smooth(c / 0.6) * (1 - smooth((c - 2.6) / 0.7));
  const side = handFor(m);
  reachArm(p, side, "head", mix(0.5, 0.13, up) * h, mix(-1.6, -0.34, up) * h, mix(0.75, 0.72, up) * h, 0.5, -1, 0.3, 0.2);
  p.curl[side] = 0.25;
  if (m.base === "floorSit") openUp(p, m, k, 0.5);
  add(p, "spine", -0.04 * open, 0, 0);
  add(p, "head", -0.14 * open + 0.06 * (1 - up) * k, 0, 0.05 * k);
  add(p, "leftShoulder", 0, 0, 0.05 * open);
  add(p, "rightShoulder", 0, 0, -0.05 * open);
  p.headTrack = 0.15;
}

function idle(p: PoseTarget, m: Motion, look: Look, P: Proportions): void {
  const k = smooth(m.gestureTime / 0.6);
  p.soft = true;
  // Made for standing and sitting: elsewhere only a head tilt or a wave,
  // which do not fight the pose.
  const placed = m.base === "stand" || m.base === "sit" || m.base === "floorSit";
  if (!placed && !(m.gesture === "tilt" || (m.gesture === "waveBoth" && (m.base === "walk" || m.base === "peek")))) return;
  switch (m.gesture) {
    case "heart":
      heartHands(p, m, k);
      break;
    case "fingerHeart":
      fingerHeart(p, m, P, k);
      break;
    case "peace":
      peace(p, m, P, k);
      break;
    case "waveBoth":
      waveBoth(p, m, k);
      break;
    case "hug":
      hug(p, m, P, k);
      break;
    case "sway":
      swayHum(p, m, k);
      break;
    case "bounce":
      bounce(p, m, k);
      break;
    case "kick":
      kick(p, m, k);
      break;
    case "chin":
      chin(p, m, P, k);
      break;
    case "tilt":
      tilt(p, m, look, k);
      break;
    case "search":
      search(p, m, look, P, k);
      break;
    case "yawn":
      yawn(p, m, P, k);
      break;
    default:
      break;
  }
}

/** Faces that go with the idle gestures, on top of the mood's. */
function idleFace(p: PoseTarget, m: Motion): void {
  const e = p.face;
  const t = m.gestureTime;
  const k = smooth(t / 0.6);
  switch (m.gesture) {
    case "heart":
    case "peace":
    case "hug":
      e[F.happy] = Math.max(e[F.happy], k);
      break;
    case "waveBoth":
    case "bounce":
      e[F.happy] = Math.max(e[F.happy], 0.9 * k);
      break;
    case "kick":
      e[F.happy] = Math.max(e[F.happy], 0.6 * k);
      break;
    case "fingerHeart": {
      // A wink, then a bright smile, in turn.
      const u = t % 3.2;
      const wink = smooth((u - 0.35) / 0.12) * (1 - smooth((u - 1.8) / 0.12));
      const side = handFor(m);
      e[side === 0 ? F.blinkRight : F.blinkLeft] = wink * k;
      e[F.happy] = Math.max(e[F.happy], (0.3 + 0.7 * (1 - wink)) * k);
      break;
    }
    case "sway": {
      // Humming, eyes soft.
      e[F.relaxed] = Math.max(e[F.relaxed], 0.6 * k);
      e[F.ou] = Math.max(e[F.ou], (0.18 + 0.1 * Math.sin(t * 5.3)) * k);
      break;
    }
    case "chin":
      e[F.happy] = Math.max(e[F.happy], 0.25 * k);
      break;
    case "tilt":
      if (m.mood === "neutral") e[F.surprised] = 0.25 * k;
      break;
    case "search":
      // Squinting into the distance.
      e[F.blink] = Math.max(e[F.blink], 0.25 * k);
      break;
    case "yawn": {
      const c = t % 6.5;
      const open = smooth((c - 0.3) / 0.6) * (1 - smooth((c - 2.2) / 0.6));
      // Smiles close the mouth on some models: none while yawning.
      e[F.happy] *= 1 - open;
      e[F.relaxed] = Math.max(e[F.relaxed] * (1 - open), 0.3 * k);
      e[F.aa] = Math.max(e[F.aa], 0.85 * open);
      e[F.blink] = Math.max(e[F.blink], 0.45 * k, 0.9 * open);
      break;
    }
    default:
      break;
  }
}

// --------------------------------------------------- personality gestures

/** The women's personality gestures (0.1.62): eased in and out like the idle ones. */
const PERSONA: ReadonlySet<Gesture> = new Set<Gesture>([
  "wink", "blowKiss", "hairTwirl", "armsCrossed", "handsOnHips", "flex", "fidget", "stare", "pout", "pester", "tapFoot",
]);

/** Seconds per wink, per blown kiss, per flex before the arms swap, per stomp, per sway of "pester". */
const WINK_LOOP = 2.6;
const BLOW_KISS_LOOP = 2.2;
const FLEX_SWAP = 3.2;
const POUT_LOOP = 2.6;
const PESTER_SWAY = 0.9;

/** 1 for her left side (screen right when she faces the viewer), -1 for her right. */
const sign = (side: 0 | 1) => (side === 0 ? 1 : -1);

/** The hand toward what she looks at, else the usual one. */
function lookHand(m: Motion, look: Look): 0 | 1 {
  return m.look ? (look.side >= 0 ? 0 : 1) : handFor(m);
}

/**
 * Standing with her weight on one foot: the hips over it and up on its
 * side, the free foot a little out and forward, its heel up by `heel`; the
 * chest leans back over the hips. Feet stay where they are.
 */
function weightOn(p: PoseTarget, P: Proportions, side: 0 | 1, k: number, heel = 0.15): void {
  const sx = sign(side);
  const free: 0 | 1 = side === 0 ? 1 : 0;
  step2(side, 0, 0, 0, 0);
  step2(free, -0.012 * sx, 0.025, 0, heel);
  const tilt = 0.05 * sx;
  footwork(p, P, k, 0.016 * sx, -0.003, 0, 0.05 * sx, tilt);
  add(p, "spine", 0, 0, -0.55 * tilt * k);
  add(p, "chest", 0, 0, -0.35 * tilt * k);
}

/**
 * Arms folded across her chest: the `under` arm's forearm lower and nearer
 * her, its hand tucked by her other elbow; the other forearm over it, its
 * hand on her upper arm.
 */
function foldArms(p: PoseTarget, under: 0 | 1, squeeze = 0): void {
  const over: 0 | 1 = under === 0 ? 1 : 0;
  reachArm(p, under, "upperChest", -0.03, -0.075, 0.085, 1, -0.5, -0.1, 0.2);
  reachArm(p, over, "upperChest", -0.045, -0.055 + 0.004 * squeeze, 0.11, 1, -0.4, 0, 0.1);
  p.curl[under] = 0.55;
  p.curl[over] = 0.35;
}

function winkPoint(p: PoseTarget, m: Motion, k: number): void {
  // A point at the viewer by her shoulder, popped forward with each wink,
  // her head tilted to it.
  const t = m.gestureTime;
  const side = handFor(m);
  const sx = sign(side);
  const c = t % WINK_LOOP;
  const on = between(c, 0.3, 0.42) * (1 - between(c, 1.5, 1.65));
  const pop = accent(c, 0.42, 0.14);
  // On the floor her knees are up in front: the hand goes higher, over them.
  const floor = m.base === "floorSit" ? 1 : 0;
  reachArm(
    p, side, "upperChest",
    0.08, 0.035 + 0.05 * floor + 0.012 * pop, 0.24 - 0.02 * floor + 0.035 * pop,
    0.3, -1, -0.6, -0.5,
  );
  // The index toward the viewer, the others curled, the thumb tucked.
  wrist(p, side, 0, 0.3, 0.3);
  fingers(p, side, 0.85, 0, 1, 1, 1);
  if (m.base === "floorSit") openUp(p, m, k);
  add(p, side === 0 ? "leftShoulder" : "rightShoulder", 0, 0, 0.04 * sx * k);
  add(p, "spine", 0, 0, -0.03 * sx * k);
  add(p, "neck", 0, 0, -0.05 * sx * k);
  add(p, "head", 0.02 * k, 0, (-0.1 - 0.06 * on) * sx * k);
  if (m.base === "stand") dip(p, 0.05 * pop * k);
  p.headTrack = 0.3;
}

function blowKiss(p: PoseTarget, m: Motion, look: Look, P: Proportions, k: number): void {
  // Fingertips to her lips, a kiss, then the hand tossed out toward what she
  // looks at (or the viewer), opening; back to her lips for the next one.
  const t = m.gestureTime;
  const h = P.head;
  const side = lookHand(m, look);
  const sx = sign(side);
  const c = t % BLOW_KISS_LOOP;
  const toss = c < 0.5 ? 1 - between(c, 0, 0.5) : between(c, 1.05, 1.35);
  const at = 1 - toss;
  // Wrist under her mouth, the fingers up to her lips; then out in front.
  reachArm(
    p, side, "head",
    mix(0.1, 0.85, toss) * h, mix(-0.55, -0.2, toss) * h, mix(0.75, 1.9, toss) * h,
    0.6, -1, -0.2, mix(-0.3, -1.2, toss),
  );
  wrist(p, side, 0, 0, mix(0.6, 0.3, toss));
  p.curl[side] = mix(0.2, 0.05, toss);
  p.spread[side] = 0.3 * toss;
  if (m.base === "floorSit") openUp(p, m, k);
  add(p, "spine", 0.03 * at * k, 0, 0);
  add(p, "neck", 0, 0, -0.04 * sx * k);
  add(p, "head", (0.05 * at - 0.02 * toss) * k, 0, (-0.06 - 0.06 * toss) * sx * k);
  if (m.base === "stand") tiptoe(p, 0.3 * accent(c, 1.3, 0.15) * k);
  p.headTrack = 0.4;
}

function hairTwirl(p: PoseTarget, m: Motion, P: Proportions, k: number): void {
  // A finger winding a lock of hair by her cheek in small circles, head
  // tilted to it, swaying a little.
  const t = m.gestureTime;
  const h = P.head;
  const side = handFor(m);
  const sx = sign(side);
  const a = (t * TAU) / 1.1;
  const sway = Math.sin((t * TAU) / 3.6) * k;
  // In front of long hair falling past her cheek, the index up in it.
  reachArm(p, side, "head", (0.72 + 0.04 * Math.cos(a)) * h, (-0.16 + 0.05 * Math.sin(a)) * h, 0.25 * h, 0.3, -1, 0.1, 0.9);
  wrist(p, side, 0, 0.3, 0);
  fingers(p, side, 0.5, 0.15, 0.75, 0.85, 0.9);
  if (m.base === "floorSit") openUp(p, m, k);
  add(p, "spine", 0, 0, 0.03 * sway);
  add(p, "neck", 0, 0, -0.05 * sx * k);
  add(p, "head", 0.05 * k, 0, (-0.13 * sx + 0.03 * sway) * k);
  p.headTrack = 0.3;
  p.gaze = 0.5 * k;
  p.gazeSide = -0.3 * sx;
  p.gazeDown = 0.25;
}

function armsCrossed(p: PoseTarget, m: Motion, look: Look, P: Proportions, k: number): void {
  // "Hmph": arms folded, chin up, looking away from what she looks at, her
  // weight on one leg; now and then a glance back.
  const t = m.gestureTime;
  const away = -toward(m, look);
  const peek = bump(t, 5.2, 3.6, 0.5);
  foldArms(p, away > 0 ? 1 : 0);
  if (m.base === "stand") weightOn(p, P, away > 0 ? 1 : 0, k);
  else if (m.base === "floorSit") openUp(p, m, k);
  add(p, "spine", -0.03 * k, 0, 0);
  add(p, "neck", -0.04 * k, 0.16 * away * k * (1 - 0.6 * peek), 0);
  add(p, "head", -0.1 * k, 0.42 * away * k * (1 - 0.7 * peek), 0.07 * away * k);
  p.headTrack = 0.1;
  p.gaze = (1 - peek) * k;
  p.gazeSide = 0.9 * away;
  p.gazeDown = 0.1;
}

function handsOnHips(p: PoseTarget, m: Motion, P: Proportions, k: number): void {
  // Fists on her hips, elbows out, chest up; a firm nod now and then.
  const t = m.gestureTime;
  const nod = bump(t, 3.4, 2, 0.13);
  for (const side of SIDES) {
    reachArm(p, side, "hips", 0.118, 0.035, 0.0, 1, 0.1, -0.5, 0.6);
    p.curl[side] = 0.85;
  }
  if (m.base === "stand") {
    step2(0, 0.022, 0, 0, 0);
    step2(1, -0.022, 0, 0, 0);
    footwork(p, P, k, 0.006 * Math.sin((t * TAU) / 6), -0.004, 0, 0, 0.02 * Math.sin((t * TAU) / 6));
  } else if (m.base === "floorSit") openUp(p, m, k);
  add(p, "spine", -0.04 * k, 0, 0);
  add(p, "chest", -0.03 * k, 0, 0);
  add(p, "neck", -0.03 * k, 0, 0);
  add(p, "head", (-0.04 + 0.18 * nod) * k, 0, 0.04 * Math.sin((t * TAU) / 5) * k);
  p.headTrack = 0.5;
}

function flex(p: PoseTarget, m: Motion, P: Proportions, k: number): void {
  // One arm up flexing, the other hand patting its biceps; fists by her chest
  // between, then the other arm.
  const t = m.gestureTime;
  const n = Math.floor(t / FLEX_SWAP);
  const u = t - n * FLEX_SWAP;
  const arm: 0 | 1 = (n + (coin(m) > 0 ? 1 : 0)) % 2 === 0 ? 0 : 1;
  const pat: 0 | 1 = arm === 0 ? 1 : 0;
  const up = between(u, 0, 0.45) * (1 - between(u, FLEX_SWAP - 0.45, FLEX_SWAP));
  const pump = bump(u, 0.9, 0.45, 0.12) * up;
  // The fist up by her head, the elbow out at her shoulder's height.
  reachArm(p, arm, "upperChest", mix(0.065, 0.15, up), mix(-0.025, 0.17 - 0.012 * pump, up), mix(0.11, 0.05, up), 1, -0.35, -0.2, mix(0.3, -0.6, up));
  p.curl[arm] = 0.85 + 0.15 * pump;
  if (up > 0.6) {
    // Pats on the biceps, between her elbow and shoulder.
    const tap = Math.max(0, Math.sin(u * TAU * 2.2)) ** 2;
    // Clear of a puffy sleeve, palm down on the upper arm.
    reachArm(p, pat, "rightLowerArm", 0.05, 0.012 * tap, 0.12 + 0.01 * tap, 0.6, -1, -0.2, 0.6, "upperChest");
    p.curl[pat] = 0.15;
  } else {
    reachArm(p, pat, "upperChest", 0.065, -0.025, 0.11, 0.6, -1, -0.2, 0.3);
    p.curl[pat] = 0.8;
  }
  const sa = sign(arm);
  if (m.base === "stand") {
    step2(0, 0.022, 0, 0, 0);
    step2(1, -0.022, 0, 0, 0);
    footwork(p, P, k, 0.008 * sa * up, -0.005, 0, 0.06 * sa * up, 0.02 * sa * up);
  } else if (m.base === "floorSit") openUp(p, m, k);
  add(p, "spine", -0.02 * k, -0.06 * sa * up * k, -0.03 * sa * up * k);
  add(p, "head", (-0.04 + 0.03 * pump) * k, 0.1 * sa * up * k, 0.05 * sa * up * k);
  p.headTrack = 0.3;
}

function fidget(p: PoseTarget, m: Motion, look: Look, k: number): void {
  // Shy: index fingertips poking together in front of her chest, shoulders
  // in, eyes down and away, swaying a little.
  const t = m.gestureTime;
  const c = t % 2.8;
  const apart = c < 1.8 ? 0.5 - 0.5 * Math.cos((c * TAU) / 0.6) : 0;
  const sway = Math.sin((t * TAU) / 3.4) * k;
  const away = -toward(m, look);
  const floor = m.base === "floorSit";
  for (const side of SIDES) {
    reachArm(p, side, "upperChest", 0.059 + 0.014 * apart, floor ? -0.03 : -0.04, 0.12, 0.4, -1, -0.4, 0.5);
    wrist(p, side, 0, -0.1, -0.8);
    fingers(p, side, 0.7, 0, 0.95, 1, 1);
  }
  if (floor) openUp(p, m, k, 0.6);
  add(p, "leftShoulder", 0, -0.08 * k, 0.05 * k);
  add(p, "rightShoulder", 0, 0.08 * k, -0.05 * k);
  add(p, "spine", 0.05 * k, 0.03 * sway, 0.03 * sway);
  add(p, "neck", 0.05 * k, 0.06 * away * k, 0);
  add(p, "head", 0.14 * k, 0.12 * away * k, (0.05 * away + 0.03 * sway) * k);
  if (m.base === "stand") {
    // Knees in a little, toes turned in.
    add(p, "leftUpperLeg", -0.02 * k, 0.08 * k, -0.02 * k);
    add(p, "rightUpperLeg", -0.02 * k, -0.08 * k, 0.02 * k);
    add(p, "leftLowerLeg", 0.05 * k, 0, 0);
    add(p, "rightLowerLeg", 0.05 * k, 0, 0);
    add(p, "leftFoot", -0.03 * k, 0, 0);
    add(p, "rightFoot", -0.03 * k, 0, 0);
  }
  p.headTrack = 0.1;
  p.gaze = k;
  p.gazeSide = 0.7 * away;
  p.gazeDown = 0.6;
}

function stare(p: PoseTarget, m: Motion, look: Look, k: number): void {
  // Devoted: hands clasped under her chin, head tilted, leaning in, eyes on
  // what she looks at (or the viewer).
  const t = m.gestureTime;
  const dir = toward(m, look);
  const drift = Math.sin((t * TAU) / 5.2) * k;
  for (const side of SIDES) reachArm(p, side, "upperChest", 0.012, 0.035, 0.1, 0.5, -1, -0.15, -0.2);
  p.curl.fill(0.55);
  if (m.base === "floorSit") openUp(p, m, k);
  add(p, "leftShoulder", 0, 0, 0.04 * k);
  add(p, "rightShoulder", 0, 0, -0.04 * k);
  add(p, "spine", 0.07 * k, 0, -0.04 * dir * k);
  add(p, "chest", 0.03 * k, 0, -0.02 * dir * k);
  add(p, "neck", 0, 0, -0.05 * dir * k);
  add(p, "head", 0.02 * k, 0, (-0.14 * dir + 0.02 * drift) * k);
  p.headTrack = 0.9;
}

function pout(p: PoseTarget, m: Motion, look: Look, P: Proportions, k: number): void {
  // Arms stiff at her sides, fists clenched, a little stomp once a loop,
  // her face turned away from what she looks at.
  const t = m.gestureTime;
  const away = -toward(m, look);
  const c = t % POUT_LOOP;
  const lift = between(c, 0.2, 0.38) * (1 - between(c, 0.4, 0.48));
  const jolt = accent(c, 0.5, 0.07);
  const foot: 0 | 1 = away > 0 ? 1 : 0;
  if (m.base === "stand") {
    aimArms(p, 0.24, -0.96, -0.12, 0.2, -0.97, -0.14, 0.3);
    step2(foot, 0, 0.01, 0.06 * lift, 0.1 * lift);
    step2(foot === 0 ? 1 : 0, 0, 0, 0, 0);
    footwork(p, P, k, -0.008 * sign(foot) * lift, -0.004 - 0.01 * jolt, 0, 0, -0.02 * sign(foot) * lift);
  } else {
    // Fists pressed down on the ledge or the floor beside her.
    for (const side of SIDES) reachArm(p, side, "hips", 0.15, m.base === "sit" ? -0.05 : -0.07, 0.03, 0.5, 0.2, -1, -0.2);
    if (m.base === "sit") {
      add(p, "leftLowerLeg", -0.5 * lift, 0, 0);
      add(p, "rightLowerLeg", -0.5 * lift, 0, 0);
    } else openUp(p, m, k, 0.5);
  }
  p.curl.fill(1);
  add(p, "leftShoulder", 0, 0, (0.06 + 0.03 * jolt) * k);
  add(p, "rightShoulder", 0, 0, (-0.06 - 0.03 * jolt) * k);
  add(p, "spine", 0.02 * jolt, 0, 0);
  add(p, "neck", 0, 0.1 * away * k, 0);
  add(p, "head", (-0.06 + 0.06 * jolt) * k, 0.3 * away * k, 0.05 * away * k);
  p.headTrack = 0.05;
  p.gaze = k;
  p.gazeSide = 0.8 * away;
  p.gazeDown = 0.15;
}

function pester(p: PoseTarget, m: Motion, k: number): void {
  // "Hey! Hey!": both arms waving overhead from side to side, bouncing;
  // seated, both hands waving up by her head.
  const t = m.gestureTime;
  const w = Math.sin((t * TAU) / PESTER_SWAY) * k;
  const seated = m.base !== "stand";
  for (const side of SIDES) {
    const s = w * sign(side);
    if (seated) aimArm(p, side, 0.62 + 0.08 * s, 0.3, 0.45, 0.12 + 0.4 * s, 0.95, 0.2, -0.2);
    else aimArm(p, side, 0.4 + 0.12 * s, 0.88, 0.22, 0.12 + 0.4 * s, 0.97, 0.12, -0.2);
    p.curl[side] = 0.06;
    p.spread[side] = 0.4;
    wrist(p, side, 0, 0, 0.2 * s);
  }
  if (m.base === "floorSit") openUp(p, m, k);
  add(p, "spine", 0, 0, -0.04 * w);
  add(p, "head", -0.04 * k, 0, 0.07 * w);
  if (m.base === "stand") {
    const up = (0.5 - 0.5 * Math.cos((t * TAU * 2) / PESTER_SWAY)) * k;
    tiptoe(p, 0.7 * up);
    dip(p, 0.1 * (1 - up) * k);
  }
  p.headTrack = 0.6;
}

function tapFoot(p: PoseTarget, m: Motion, P: Proportions, k: number): void {
  // Impatient, eyes on what she looks at: arms folded, one foot tapping
  // fast; seated, her fingers drumming on her knee.
  const t = m.gestureTime;
  const side = handFor(m);
  if (m.base === "stand") {
    foldArms(p, side);
    const free: 0 | 1 = side === 0 ? 1 : 0;
    weightOn(p, P, side, k, 0);
    // The free foot forward, its toes tapping, the heel down.
    const tap = Math.max(0, Math.sin(t * TAU * 3)) ** 0.7;
    step2(free, -0.006 * sign(side), 0.035, 0.004, -0.35 * tap);
    plant(p, P, free, STEP[free * 4] * k, STEP[free * 4 + 1] * k, STEP[free * 4 + 2] * k, STEP[free * 4 + 3] * k);
  } else {
    // Drumming on the near knee: the little finger first, rolling to the index.
    reachArm(p, side, "leftUpperLeg", 0.004, -0.92 * P.thigh, 0.05, 0.9, -0.1, -0.5, 1.3);
    const d = p.digits;
    for (let f = 1; f <= 4; f++) {
      const lift = Math.max(0, Math.sin(t * TAU * 2.2 + (f - 4) * 0.9)) ** 3;
      d[side * 5 + f] = 0.2 + 0.55 * lift * k;
    }
    d[side * 5] = 0.3;
    if (m.base === "floorSit") openUp(p, m, k, 0.4);
  }
  add(p, "head", 0.02 * k, 0, 0.05 * Math.sin((t * TAU) / 2.6) * k);
  p.headTrack = 0.85;
}

function persona(p: PoseTarget, m: Motion, look: Look, P: Proportions): void {
  const k = smooth(m.gestureTime / 0.6);
  p.soft = true;
  // Made for standing and sitting; elsewhere nothing that fights the pose.
  if (m.base !== "stand" && m.base !== "sit" && m.base !== "floorSit") return;
  switch (m.gesture) {
    case "wink":
      winkPoint(p, m, k);
      break;
    case "blowKiss":
      blowKiss(p, m, look, P, k);
      break;
    case "hairTwirl":
      hairTwirl(p, m, P, k);
      break;
    case "armsCrossed":
      armsCrossed(p, m, look, P, k);
      break;
    case "handsOnHips":
      handsOnHips(p, m, P, k);
      break;
    case "flex":
      flex(p, m, P, k);
      break;
    case "fidget":
      fidget(p, m, look, k);
      break;
    case "stare":
      stare(p, m, look, k);
      break;
    case "pout":
      pout(p, m, look, P, k);
      break;
    case "pester":
      pester(p, m, k);
      break;
    case "tapFoot":
      tapFoot(p, m, P, k);
      break;
    default:
      break;
  }
}

/** Faces for the personality gestures, on top of the mood's. */
function personaFace(p: PoseTarget, m: Motion, look: Look): void {
  const e = p.face;
  const t = m.gestureTime;
  const k = smooth(t / 0.6);
  // The eye away from the hand winks, so the hand never hides it.
  const winkEye = handFor(m) === 0 ? F.blinkRight : F.blinkLeft;
  switch (m.gesture) {
    case "wink": {
      const c = t % WINK_LOOP;
      const on = between(c, 0.3, 0.42) * (1 - between(c, 1.5, 1.65));
      e[winkEye] = on * k;
      // Smiles close the eyes on many models: only a little, so the open eye
      // stays open and the wink reads.
      e[F.happy] = Math.max(e[F.happy], (0.3 + 0.2 * (1 - on)) * k);
      e[F.ih] = Math.max(e[F.ih], 0.2 * on * k);
      break;
    }
    case "blowKiss": {
      const c = t % BLOW_KISS_LOOP;
      const kiss = between(c, 0.35, 0.55) * (1 - between(c, 1.0, 1.2));
      const wink = between(c, 1.2, 1.32) * (1 - between(c, 1.85, 2.0));
      e[lookHand(m, look) === 0 ? F.blinkRight : F.blinkLeft] = wink * k;
      e[F.ou] = Math.max(e[F.ou], 0.55 * kiss * k);
      e[F.blink] = Math.max(e[F.blink], 0.75 * kiss * k);
      e[F.happy] = Math.max(e[F.happy], (0.6 * (1 - kiss) * (1 - wink) + 0.3 * wink) * k);
      e[F.blush] = Math.max(e[F.blush], 0.35 * k);
      break;
    }
    case "hairTwirl":
      e[F.relaxed] = Math.max(e[F.relaxed], 0.35 * k);
      e[F.happy] = Math.max(e[F.happy], 0.15 * k);
      e[F.blush] = Math.max(e[F.blush], 0.3 * k);
      break;
    case "armsCrossed":
      e[F.angry] = Math.max(e[F.angry], 0.4 * k);
      e[F.happy] = Math.min(e[F.happy], 0.2);
      e[F.blink] = Math.max(e[F.blink], 0.2 * k);
      break;
    case "handsOnHips":
      e[F.happy] = Math.max(e[F.happy], 0.3 * k);
      e[F.ih] = Math.max(e[F.ih], 0.25 * k);
      break;
    case "flex":
      e[F.happy] = Math.max(e[F.happy], 0.85 * k);
      e[F.aa] = Math.max(e[F.aa], 0.2 * k);
      break;
    case "fidget":
      e[F.sad] = Math.max(e[F.sad], 0.25 * k);
      e[F.blush] = Math.max(e[F.blush], 0.75 * k);
      e[F.happy] = Math.min(e[F.happy], 0.3);
      break;
    case "stare": {
      // Slow blinks: the lids close slowly, rest, and open slowly.
      const c = t % 4.4;
      const close = between(c, 2.6, 2.95) * (1 - between(c, 3.15, 3.55));
      e[F.blink] = Math.max(e[F.blink], close * k);
      // Eyes wide open on her: smiles narrow them on some models.
      e[F.relaxed] = Math.max(e[F.relaxed], 0.1 * k);
      e[F.happy] = Math.max(e[F.happy], 0.12 * k);
      e[F.blush] = Math.max(e[F.blush], 0.4 * k);
      break;
    }
    case "pout":
      e[F.angry] = Math.max(e[F.angry], 0.85 * k);
      e[F.happy] = Math.min(e[F.happy], 0.1);
      e[F.blush] = Math.max(e[F.blush], 0.5 * k);
      e[F.ou] = Math.max(e[F.ou], 0.2 * k);
      break;
    case "pester": {
      const hey = Math.abs(Math.sin((t * TAU) / PESTER_SWAY)) ** 6;
      e[F.happy] = Math.max(e[F.happy], 0.45 * k);
      e[F.aa] = Math.max(e[F.aa], 0.6 * hey * k);
      break;
    }
    case "tapFoot":
      e[F.angry] = Math.max(e[F.angry], 0.3 * k);
      e[F.happy] = Math.min(e[F.happy], 0.1);
      break;
    default:
      break;
  }
}

// ------------------------------------------------------------------ meals

/** Meals (0.1.62), standing behind the table: eating and sipping ease in softly; clinking and feeding keep their times. */
const MEAL: ReadonlySet<Gesture> = new Set<Gesture>(["eat", "sip", "cheers", "feedBite", "takeBite"]);
/** Seconds per bite (the meal layer shows a bite on her fork for the first half of each) and per sip. */
const BITE_LOOP = 2.4;
const SIP_LOOP = 3;
/**
 * Her wrists at rest, in heights above the floor: just above the table
 * top's far edge, as the table is drawn in front of her.
 */
const TABLE_WRISTS = MEAL_TABLE_TOP + 0.125;
/** Her right hand holds what she eats or drinks with (the meal layer draws it there); the left is free. */
const ITEM: 0 | 1 = 1;
const FREE: 0 | 1 = 0;

/** reachArm in her own frame (x toward her left), for either hand. */
function reachBody(
  p: PoseTarget, side: 0 | 1, landmark: BoneName,
  x: number, y: number, z: number, px: number, py: number, pz: number, twist = 0, axes: BoneName | null = null,
): void {
  const s = sign(side);
  reachArm(p, side, landmark, s * x, y, z, s * px, py, pz, twist, axes);
}

/**
 * A reaching hand turned so what it holds points along (ux, uy, uz), its
 * fingers about along (fx, fy, fz), in body space (x her left); `w` of the
 * way from the wrist's own rotation.
 */
function holdAlong(p: PoseTarget, side: 0 | 1, ux: number, uy: number, uz: number, fx: number, fy: number, fz: number, w = 1): void {
  const a = p.arms[side];
  a.hold = w;
  put(a.holdDir, ux, uy, uz);
  put(a.holdFingers, fx, fy, fz);
}

/** After reachBody: the wrist goes `blend` of the way to a second point, near another body part (her own frame). */
function reachAlso(p: PoseTarget, side: 0 | 1, landmark: BoneName, x: number, y: number, z: number, blend: number, axes: BoneName | null = null): void {
  const a = p.arms[side];
  a.landmark2 = side === 0 ? landmark : MIRROR[landmark];
  a.axes2 = axes && (side === 0 ? axes : MIRROR[axes]);
  a.offset2[0] = x;
  a.offset2[1] = y;
  a.offset2[2] = z;
  a.blend = blend;
}

/** Scratch: what she looks at, from her head bone, in heights: [screen right, up]. */
const SEEN = new Float64Array(2);

/** Where what she looks at is (the inverse of the body's look measure). */
function seen(look: Look): void {
  const dx = look.side * 0.6;
  SEEN[0] = dx;
  SEEN[1] = Math.tan(clamp(look.height, -1.4, 1.4)) * (Math.abs(dx) + 0.006) - 0.12;
}

/** Which way her friend is on screen: 1 right, -1 left. */
function friendSide(m: Motion, look: Look): number {
  return m.facing > 0.05 ? 1 : m.facing < -0.05 ? -1 : m.look ? (look.side >= 0 ? 1 : -1) : coin(m);
}

/** Standing at the table, leaning a little over it: her free hand (0), the other (1) or both (2) on it. */
function atTable(p: PoseTarget, m: Motion, P: Proportions, k: number, hands: 0 | 1 | 2): void {
  add(p, "spine", 0.05 * k, 0, 0);
  add(p, "chest", 0.02 * k, 0, 0);
  const y = TABLE_WRISTS - hipsHeight(P);
  if (hands !== 1) {
    // Her free hand on the table by her plate, relaxed.
    reachBody(p, FREE, "hips", 0.085, y, 0.135, 1, -0.4, -0.6, 0.7);
    wrist(p, FREE, 0, 0, -0.25);
    p.curl[FREE] = 0.4;
  }
  if (hands !== 0) {
    // In her other hand a cup standing up, or what she eats with pointing in
    // at her plate; with nothing in it, relaxed like the first.
    reachBody(p, ITEM, "hips", -0.08, y, 0.13, -1, -0.4, -0.6, 0.2);
    if (!m.item) {
      reachBody(p, ITEM, "hips", -0.085, y, 0.135, -1, -0.4, -0.6, 0.7);
      wrist(p, ITEM, 0, 0, -0.25);
      p.curl[ITEM] = 0.4;
    } else if (cupIn(m)) {
      holdAlong(p, ITEM, 0, 1, 0.1, 0.2, 0, 1);
      holdCup(p, ITEM);
    } else {
      holdAlong(p, ITEM, 0.8, -0.45, 0.4, 0, -0.3, 1);
      holdUtensil(p, ITEM);
    }
  }
}

/** Whether she holds a cup (else what she eats with, or nothing). */
function cupIn(m: Motion): boolean {
  return m.item === "cup" || m.item === "mug" || m.item === "teacup";
}

/** Fingers round a fork, spoon or chopsticks. */
function holdUtensil(p: PoseTarget, side: 0 | 1): void {
  fingers(p, side, 0.55, 0.55, 0.75, 0.85, 0.9);
}

/** Fingers through a cup's handle, the thumb on top. */
function holdCup(p: PoseTarget, side: 0 | 1): void {
  fingers(p, side, 0.35, 0.7, 0.8, 0.85, 0.9);
}

/** Scratch: a held thing's direction while it moves between two (body space). */
const DIR = new Float64Array(3);

function mixDir(ax: number, ay: number, az: number, bx: number, by: number, bz: number, k: number): void {
  DIR[0] = mix(ax, bx, k);
  DIR[1] = mix(ay, by, k);
  DIR[2] = mix(az, bz, k);
}


/**
 * Sipping (0.1.63): her right hand holds the cup's handle with its fingers
 * forward and in (HANDLE_FINGERS, her own frame: x her left, y up, z
 * forward), the grip GRIP_ALONG along them from the wrist and GRIP_OUT out
 * of the palm (as body.hands() finds it: most of the way to the middle
 * finger's root); her left is under the cup, palm up, fingers in and
 * forward, its wrist BASE_WRIST from the middle of the cup's base (heights).
 */
const HANDLE_FINGERS = [0.2, 0, 1] as const;
const GRIP_ALONG = 0.033;
const GRIP_OUT = 0.01;
/** And a hair lower than that line, in her curled fingers (measured on the three women). */
const GRIP_DOWN = 0.003;
const BASE_WRIST = [0.015, -0.006, -0.02] as const;
/** Scratch: the grip from the wrist (gripFrom). */
const GRIP = new Float64Array(3);

/**
 * Where her right hand grips what it holds, from its wrist, holding it with
 * the thumb's side along (ux, uy, uz) and the fingers about along (fx0, fy0,
 * fz0) (holdAlong): into GRIP.
 */
function gripFrom(ux: number, uy: number, uz: number, fx0: number, fy0: number, fz0: number): void {
  const nu = Math.hypot(ux, uy, uz) || 1;
  ux /= nu;
  uy /= nu;
  uz /= nu;
  // The fingers square to the thumb's side, and out of the palm (toward what it holds).
  const d = fx0 * ux + fy0 * uy + fz0 * uz;
  let fx = fx0 - d * ux;
  let fy = fy0 - d * uy;
  let fz = fz0 - d * uz;
  const nf = Math.hypot(fx, fy, fz) || 1;
  fx /= nf;
  fy /= nf;
  fz /= nf;
  GRIP[0] = GRIP_ALONG * fx + GRIP_OUT * (uy * fz - uz * fy);
  GRIP[1] = GRIP_ALONG * fy + GRIP_OUT * (uz * fx - ux * fz) - GRIP_DOWN;
  GRIP[2] = GRIP_ALONG * fz + GRIP_OUT * (ux * fy - uy * fx);
}
/** Which way a cup's top points when tipped for a sip (her own frame): back toward her face, and a little to her right as her wrist turns. */
const SIP_TIP = [-0.25, 0.85, -0.45] as const;
/** Scratch: a hand's place by a cup at her lips (x, y screen terms; see cupHand). */
const AT = new Float64Array(2);

/** The cup she holds, as the meal layer draws it. */
function cupOf(m: Motion): CupHold {
  return CUP_HOLD[m.item === "mug" || m.item === "teacup" ? m.item : "cup"];
}

/**
 * How far a cup tipped SIP_TIP leans on screen, toward screen left
 * (radians), with her turned `facing`: as body.hands() sees its lean (up its
 * handle, seen a little from the front).
 */
function sipLean(facing: number): number {
  const x = SIP_TIP[0] * Math.cos(facing) + SIP_TIP[2] * Math.sin(facing);
  return Math.atan2(-x, SIP_TIP[1] + 0.25);
}

/**
 * Where something on a cup at her lips is, from her lower lip, the cup
 * leaning `lean` toward screen left about the lip (screen terms: x right,
 * y up): `x`, `y` from the lip with the cup upright. Into AT.
 */
function cupHand(x: number, y: number, lean: number): void {
  const c = Math.cos(lean);
  const s = Math.sin(lean);
  AT[0] = x * c - y * s;
  AT[1] = x * s + y * c;
}

/**
 * reachAlso to a point by her lips, in her head's frame (heights from her
 * lower lip: x her left, y up, z forward): `sx` across as the screen should
 * see it when she turns (`facing`), stretched so it does (a cup's handle
 * beside the cup in front of her lips), and `x`, `y`, `z` that turn with her
 * (the hand's own place by it).
 */
function atLips(p: PoseTarget, m: Motion, P: Proportions, side: 0 | 1, sx: number, x: number, y: number, z: number, blend: number): void {
  reachAlso(p, side, "head", sx / Math.max(0.4, Math.cos(m.facing)) + x, y - P.lipDrop, z + P.lipOut, blend);
}

/** Her right hand's cup upright (its top a little forward), or `tip` of the way to tipped for a sip, `lean` (her own x) leaning it toward her friend. Leaves its top's way in DIR. */
function tipCup(p: PoseTarget, tip: number, lean = 0): void {
  mixDir(lean, 1, 0.1, SIP_TIP[0], SIP_TIP[1], SIP_TIP[2], tip);
  holdAlong(p, ITEM, DIR[0], DIR[1], DIR[2], HANDLE_FINGERS[0], HANDLE_FINGERS[1], HANDLE_FINGERS[2]);
  holdCup(p, ITEM);
}

/**
 * After tipCup: her right hand to the cup's handle with its rim at her lower
 * lip, tipped `tip` of the way for a sip, `blend` of the way from where it
 * is; with `both`, her left too, under the cup.
 */
function cupToLips(p: PoseTarget, m: Motion, P: Proportions, blend: number, tip: number, both: boolean): void {
  if (!(blend > 0)) return;
  const cup = cupOf(m);
  const lean = sipLean(m.facing) * tip;
  // As she turns, her lip meets the rim lower down its far edge (heldLips).
  const y = cup.lipY + cup.rim * (1 - Math.cos(m.facing));
  // The grip, then the middle of the base, from the lip (screen terms, y up);
  // her wrist back from the grip as her hand holds the cup now.
  gripFrom(DIR[0], DIR[1], DIR[2], HANDLE_FINGERS[0], HANDLE_FINGERS[1], HANDLE_FINGERS[2]);
  cupHand(-cup.lipX, y, lean);
  atLips(p, m, P, ITEM, AT[0], -GRIP[0], AT[1] - GRIP[1], cup.depth - GRIP[2], blend);
  if (!both) return;
  cupHand(cup.baseX - cup.lipX, y - cup.baseY, lean);
  atLips(p, m, P, FREE, AT[0], BASE_WRIST[0], AT[1] + BASE_WRIST[1], cup.depth + BASE_WRIST[2], blend);
}

/** Her right hand's fingers round a fork, spoon or chopsticks (her own frame), and how far in front of her lips its grip is with the bite at them (heights). */
const UTENSIL_FINGERS = [0, -0.3, 1] as const;
const BITE_DEPTH = 0.03;
/** And how much lower than her curled fingers' line the drawn utensil sits (measured on the three women). */
const BITE_DROP = 0.006;

/**
 * After holdAlong for it (DIR): her right hand brings the bite on her fork,
 * spoon or chopsticks (UTENSIL_BITE, as the meal layer draws it) to her
 * lips, `blend` of the way from where it is; the hand below and to the side,
 * where the utensil comes up from.
 */
function biteToLips(p: PoseTarget, m: Motion, P: Proportions, blend: number): void {
  if (!(blend > 0)) return;
  const along = UTENSIL_BITE[m.item === "spoon" || m.item === "chopsticks" ? m.item : "fork"][0];
  // Which way it points on screen (x right, y up), as body.hands() sees it.
  const x = DIR[0] * Math.cos(m.facing) + DIR[2] * Math.sin(m.facing);
  const y = DIR[1];
  const n = Math.hypot(x, y) || 1;
  gripFrom(DIR[0], DIR[1], DIR[2], UTENSIL_FINGERS[0], UTENSIL_FINGERS[1], UTENSIL_FINGERS[2]);
  // (Her hand is in front of her lips but the bite is drawn flat at them: undo
  // the sideways shift that depth makes on screen when she is turned.)
  atLips(p, m, P, ITEM, (-along * x) / n - BITE_DEPTH * Math.sin(m.facing), -GRIP[0], (-along * y) / n - GRIP[1] - BITE_DROP, BITE_DEPTH - GRIP[2], blend);
}

function eat(p: PoseTarget, m: Motion, P: Proportions, k: number): void {
  // A bite from her plate up to her mouth (with it there by 0.85 s, taken by
  // BITE_LOOP / 2), the fork back down, chewing; the next bite picked up.
  const t = m.gestureTime;
  const c = t % BITE_LOOP;
  const up = between(c, 0.2, 0.8) * (1 - between(c, 1.22, 1.7)) * k;
  const scoop = arc(c, 1.85, 2.3);
  atTable(p, m, P, k, 2);
  const y = TABLE_WRISTS - hipsHeight(P);
  // Her elbow down by her side, so it comes up from below.
  reachBody(p, ITEM, "hips", -0.075 + 0.01 * scoop, y - 0.012 * scoop, 0.14, -0.5, -1, -0.4, 0.2);
  // At her mouth the fork points up and in to it from below, the bite at her lips.
  mixDir(0.8, -0.45 - 0.2 * scoop, 0.4, 0.5, 0.75, -0.45, up);
  holdAlong(p, ITEM, DIR[0], DIR[1], DIR[2], UTENSIL_FINGERS[0], UTENSIL_FINGERS[1], UTENSIL_FINGERS[2]);
  holdUtensil(p, ITEM);
  biteToLips(p, m, P, up);
  // Leaning in to meet it, then a happy little wiggle while she chews.
  const chew = between(c, 1.2, 1.5) * (1 - between(c, 2.1, 2.4));
  add(p, "neck", 0.05 * up, 0, 0);
  add(p, "head", 0.04 * up - 0.03 * chew, 0, 0.05 * chew * Math.sin(t * 5.5));
  dip(p, 0.04 * accent(c, 1.25, 0.12));
  p.headTrack = mix(0.5, 0.05, up);
}

function sip(p: PoseTarget, m: Motion, P: Proportions, k: number): void {
  // The cup in both hands by her chest; every SIP_LOOP seconds up to her
  // lips, tipped for a sip, and down again with a content sigh.
  const t = m.gestureTime;
  const c = t % SIP_LOOP;
  const up = between(c, 0.8, 1.3) * (1 - between(c, 1.95, 2.45));
  const tip = between(c, 1.3, 1.55) * (1 - between(c, 1.75, 1.95));
  const sigh = bump(t, SIP_LOOP, 2.7, 0.25) * k;
  add(p, "spine", 0.03 * k, 0, 0);
  // By her chest: her right hand by the handle, her left under the cup;
  // her elbows down by her sides.
  reachBody(p, ITEM, "upperChest", -0.056, -0.044, 0.114, -0.35, -1, 0, -0.6);
  reachBody(p, FREE, "upperChest", 0.015, -0.075, 0.124, 0.35, -1, 0, -0.9);
  // Up to her lips with both, the rim at her lower lip; tipped there, its top toward her.
  tipCup(p, tip);
  cupToLips(p, m, P, up, tip, true);
  // Her left palm up under it, fingers in and forward.
  holdAlong(p, FREE, 0.8, 0, 0.6, -0.6, 0, 0.8);
  p.curl[FREE] = 0.3;
  // Leaning in to meet it, chin up for the sip; shoulders down as she sighs.
  add(p, "neck", 0.03 * up * (1 - tip) - 0.04 * tip, 0, 0);
  add(p, "head", 0.04 * up * (1 - tip) - 0.08 * tip, 0, 0.04 * sigh);
  add(p, "leftShoulder", 0, 0, -0.04 * sigh);
  add(p, "rightShoulder", 0, 0, 0.04 * sigh);
  p.headTrack = 0.4 * (1 - up);
}

function cheers(p: PoseTarget, m: Motion, look: Look, P: Proportions): void {
  // Her cup up toward her friend's, a clink at CHEERS_CLINK, then a sip; the
  // cup back by her chest by 2.2 s.
  const t = m.gestureTime;
  const A = CHEERS_CLINK;
  const dir = friendSide(m, look);
  const raise = between(t, 0.1, A - 0.2) * (1 - between(t, A + 0.2, A + 0.5));
  const clink = accent(t, A - 0.04, 0.07);
  const drink = between(t, A + 0.2, A + 0.55) * (1 - between(t, 1.75, 2.15));
  const tip = between(t, A + 0.55, A + 0.75) * (1 - between(t, 1.6, 1.8));
  atTable(p, m, P, 1, 0);
  // Halfway to her friend (from where she looks), at her chin; the cup's
  // body toward her, or its handle. Her elbow down.
  if (m.look) seen(look);
  const half = m.look ? clamp(Math.abs(SEEN[0]) / 2, 0.12, 0.24) : 0.16;
  beside(m.facing, half - (dir > 0 ? 0.14 : 0.07) + 0.012 * clink, 0.05);
  const ready = 1 - raise;
  reachBody(
    p, ITEM, "upperChest",
    mix(-0.06, dir * BESIDE[0], raise), mix(-0.035, 0.06 + 0.01 * clink, raise), mix(0.12, 0.1 + BESIDE[1], raise),
    -0.45, -1, 0, -0.6,
  );
  // Upright, leaning in a little to clink; then a sip, its rim to her lower lip, tipped.
  tipCup(p, tip, 0.15 * dir * raise);
  cupToLips(p, m, P, drink, tip, false);
  add(p, "spine", 0.03 * raise, 0.06 * dir * raise, -0.04 * dir * raise);
  add(p, "neck", 0.03 * drink * (1 - tip) - 0.04 * tip, 0, 0);
  add(p, "head", 0.03 * drink * (1 - tip) - 0.08 * tip, 0, -0.06 * dir * raise);
  dip(p, 0.05 * accent(t, A + 0.12, 0.1));
  p.headTrack = 0.6 * (1 - drink) * ready + 0.6 * raise;
}

/**
 * Her fork held out to her friend points this much up for each across; her
 * wrist is aimed this much nearer her and higher than the fork's line puts
 * it, as her arm falls short at full stretch (measured on the three women).
 */
const FEED_UP = 1.1;
const FEED_WRIST = [0.012, -0.04] as const;

function feedBite(p: PoseTarget, m: Motion, look: Look, P: Proportions): void {
  // A bite on her fork held out to her friend's mouth ("aaah~"), until it is
  // taken at FEED_AT; the fork back and a giggle; done by 2.4 s.
  const t = m.gestureTime;
  const T = FEED_AT;
  const dir = friendSide(m, look);
  const offer = between(t, 0.15, 0.75) * (1 - between(t, T + 0.15, T + 0.7));
  const taken = accent(t, T + 0.05, 0.08);
  const giggle = between(t, T + 0.2, T + 0.5) * (1 - between(t, 2.0, 2.4));
  atTable(p, m, P, 1, 2);
  // The bite at what she looks at (her friend's lips): the fork pointing up
  // at them from below (FEED_UP), so her hand stays under her face, her
  // wrist back along it; as far as she can reach.
  if (m.look) seen(look);
  beside(m.facing, 1, 0);
  const ux = dir * BESIDE[0];
  const uz = BESIDE[1];
  const along = UTENSIL_BITE.fork[0] / Math.hypot(1, FEED_UP);
  gripFrom(ux, FEED_UP, uz, UTENSIL_FINGERS[0], UTENSIL_FINGERS[1], UTENSIL_FINGERS[2]);
  const gripAcross = dir * (GRIP[0] * Math.cos(m.facing) + GRIP[2] * Math.sin(m.facing));
  const across = m.look ? clamp(Math.abs(SEEN[0]) - along - gripAcross - FEED_WRIST[0], 0.06, 0.24) : 0.14;
  const rise = m.look ? clamp(SEEN[1] - along * FEED_UP - GRIP[1] - FEED_WRIST[1], -0.35, 0.07) : -0.03;
  beside(m.facing, across - 0.01 * taken, 0.03);
  const x = dir * BESIDE[0];
  const z = BESIDE[1];
  // Her elbow down, so the arm comes up from below instead of across her face.
  reachBody(p, ITEM, "hips", -0.08, TABLE_WRISTS - hipsHeight(P), 0.13, mix(-1, -0.3, offer), -1, mix(-0.6, -0.1, offer), 0.2);
  reachAlso(p, ITEM, "head", x, rise, 0.02 + z, offer, "upperChest");
  mixDir(0.8, -0.45, 0.4, ux, FEED_UP, uz, offer);
  holdAlong(p, ITEM, DIR[0], DIR[1], DIR[2], UTENSIL_FINGERS[0], UTENSIL_FINGERS[1], UTENSIL_FINGERS[2]);
  holdUtensil(p, ITEM);
  // Her other hand cupped under it.
  reachBody(p, FREE, "head", x - dir * 0.01, rise - 0.075, 0.03 + z, 0.4, -1, -0.4, -0.9, "upperChest");
  reachAlso(p, FREE, "hips", 0.085, TABLE_WRISTS - hipsHeight(P), 0.135, 1 - offer);
  p.curl[FREE] = 0.3;
  if (m.base === "stand") leanOver(p, P, m.facing, dir, 0, 0.03 * offer, 0.1 * offer, 0);
  add(p, "head", 0.03 * offer, 0, -0.06 * dir * offer + 0.05 * giggle * Math.sin(t * 9));
  add(p, "leftShoulder", 0, 0, 0.04 * giggle);
  add(p, "rightShoulder", 0, 0, -0.04 * giggle);
  p.headTrack = 0.7;
}

function takeBite(p: PoseTarget, m: Motion, look: Look, P: Proportions): void {
  // Leaning in to her friend's fork, mouth open, the bite taken at FEED_AT;
  // back with a hand to her cheek, chewing happily; done by 2.4 s.
  const t = m.gestureTime;
  const T = FEED_AT;
  const dir = friendSide(m, look);
  const lean = between(t, 0.1, 0.85) * (1 - between(t, T + 0.1, T + 0.6));
  const bite = accent(t, T + 0.04, 0.07);
  const cheek = between(t, T + 0.15, T + 0.45) * (1 - between(t, 1.95, 2.35));
  atTable(p, m, P, 1, 2);
  if (m.base === "stand") leanOver(p, P, m.facing, dir, 0, 0.03 * lean, 0.2 * lean, 0);
  add(p, "neck", 0.06 * lean, 0.05 * dir * lean, -0.08 * dir * lean);
  add(p, "head", 0.05 * lean - 0.04 * bite, 0.06 * dir * lean, -0.06 * dir * lean + 0.06 * dir * cheek);
  // Mmm: her free hand to her cheek.
  reachAlso(p, FREE, "head", 0.075, -0.035, 0.035, cheek);
  if (cheek > 0) p.curl[FREE] = mix(0.4, 0.3, cheek);
  p.headTrack = 0.3 * (1 - lean) * (1 - cheek);
}

function meal(p: PoseTarget, m: Motion, look: Look, P: Proportions): void {
  const k = smooth(m.gestureTime / 0.6);
  // Over in a moment with her friend; on her own, eased in.
  p.soft = m.gesture === "eat" || m.gesture === "sip";
  if (m.base !== "stand") return;
  switch (m.gesture) {
    case "eat":
      eat(p, m, P, k);
      break;
    case "sip":
      sip(p, m, P, k);
      break;
    case "cheers":
      cheers(p, m, look, P);
      break;
    case "feedBite":
      feedBite(p, m, look, P);
      break;
    case "takeBite":
      takeBite(p, m, look, P);
      break;
    default:
      break;
  }
}

/** Faces at a meal, on top of the mood's. */
function mealFace(p: PoseTarget, m: Motion): void {
  const e = p.face;
  const t = m.gestureTime;
  const k = smooth(t / 0.4);
  const chew = (from: number, to: number, c: number) =>
    between(c, from, from + 0.1) * (1 - between(c, to - 0.15, to)) * (0.5 + 0.5 * Math.sin(t * TAU * 2.6));
  switch (m.gesture) {
    case "eat": {
      const c = t % BITE_LOOP;
      // Open for the bite, shut on it, chewing; now and then eyes closed in delight.
      const open = between(c, 0.55, 0.85) * (1 - between(c, 1.05, 1.2));
      const yum = Math.floor(t / BITE_LOOP) % 2 === 1 ? between(c, 1.3, 1.5) * (1 - between(c, 2.0, 2.25)) : 0;
      e[F.aa] = Math.max(e[F.aa], 0.55 * open * k, 0.3 * chew(1.2, 2.2, c));
      e[F.happy] = Math.max(e[F.happy], (0.35 * (1 - open) + 0.65 * yum) * k);
      e[F.blink] = Math.max(e[F.blink], 0.35 * yum);
      e[F.blush] = Math.max(e[F.blush], 0.25 * yum);
      break;
    }
    case "sip": {
      const c = t % SIP_LOOP;
      const tip = between(c, 1.25, 1.5) * (1 - between(c, 1.8, 2.0));
      const sigh = bump(t, SIP_LOOP, 2.7, 0.3);
      e[F.blink] = Math.max(e[F.blink], 0.85 * tip, 0.6 * sigh);
      e[F.relaxed] = Math.max(e[F.relaxed], (0.3 + 0.4 * sigh) * k);
      e[F.ou] = Math.max(e[F.ou], 0.3 * tip, 0.2 * sigh);
      e[F.happy] = Math.min(e[F.happy], 1 - tip);
      break;
    }
    case "cheers": {
      const A = CHEERS_CLINK;
      const shout = between(t, A - 0.3, A - 0.1) * (1 - between(t, A + 0.15, A + 0.35));
      const tip = between(t, A + 0.5, A + 0.7) * (1 - between(t, 1.6, 1.8));
      e[F.happy] = Math.max(e[F.happy], 0.7 * k * (1 - tip));
      e[F.aa] = Math.max(e[F.aa], 0.5 * shout);
      e[F.blink] = Math.max(e[F.blink], 0.8 * tip);
      break;
    }
    case "feedBite": {
      const T = FEED_AT;
      const say = between(t, 0.4, 0.6) * (1 - between(t, T - 0.1, T + 0.05));
      const giggle = between(t, T + 0.15, T + 0.4) * (1 - between(t, 2.0, 2.4));
      e[F.aa] = Math.max(e[F.aa], 0.5 * say);
      e[F.happy] = Math.max(e[F.happy], (0.5 + 0.45 * giggle) * k);
      break;
    }
    case "takeBite": {
      const T = FEED_AT;
      const open = between(t, 0.55, 0.85) * (1 - between(t, T, T + 0.08));
      const yum = between(t, T + 0.15, T + 0.4) * (1 - between(t, 2.05, 2.4));
      e[F.aa] = Math.max(e[F.aa], 0.6 * open, 0.3 * yum * chew(T + 0.1, 2.3, t));
      e[F.blink] = Math.max(e[F.blink], 0.5 * open);
      e[F.happy] = Math.max(e[F.happy], (0.3 * (1 - open) + 0.7 * yum) * k);
      e[F.blush] = Math.max(e[F.blush], 0.4 * yum);
      break;
    }
    default:
      break;
  }
}

// ------------------------------------------------------ dances and games

/** Danced or played with another companion: kept on the beat, eased in quickly. */
const MOVES: ReadonlySet<Gesture> = new Set<Gesture>([
  ...DANCES, "pattyCake", "rps", "highFive", "clap", "listen", "embrace", "cheekKiss", "petCat",
]);
const BEATS_PER_SECOND = DANCE_BPM / 60;
const PHRASE = DANCE_PHRASE_BEATS;

// Feet on the ground for dance steps: thigh, knee and ankle solved so each
// foot stands where the step puts it, wherever the hips sway.

/** Ankle below the hip joint when standing, as a share of the leg's length (knees soft). */
const LEG_REST = 0.985;
const LEG_BONES = [
  ["leftUpperLeg", "leftLowerLeg", "leftFoot"],
  ["rightUpperLeg", "rightLowerLeg", "rightFoot"],
] as const;
/** 3×3 rotation matrices (row-major), reused. */
const MH = new Float64Array(9);
const MA = new Float64Array(9);
const MB = new Float64Array(9);
const MC = new Float64Array(9);

/** The rotation matrix of Euler angles in "XYZ" order (as three.js composes them). */
function rotation(o: Float64Array, x: number, y: number, z: number): void {
  const a = Math.cos(x);
  const b = Math.sin(x);
  const c = Math.cos(y);
  const d = Math.sin(y);
  const e = Math.cos(z);
  const f = Math.sin(z);
  o[0] = c * e;
  o[1] = -c * f;
  o[2] = d;
  o[3] = a * f + b * e * d;
  o[4] = a * e - b * f * d;
  o[5] = -b * c;
  o[6] = b * f - a * e * d;
  o[7] = b * e + a * f * d;
  o[8] = a * c;
}

/** o = A·B, or Aᵀ·B (o is neither). */
function multiply(o: Float64Array, A: Float64Array, B: Float64Array, transposeA = false): void {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      let v = 0;
      for (let i = 0; i < 3; i++) v += (transposeA ? A[i * 3 + r] : A[r * 3 + i]) * B[i * 3 + c];
      o[r * 3 + c] = v;
    }
  }
}

/** Sets a bone to a rotation matrix, as "XYZ" Euler angles. */
function setMatrix(p: PoseTarget, bone: BoneName, m: Float64Array): void {
  const y = Math.asin(clamp(m[2], -1, 1));
  if (Math.abs(m[2]) < 0.9999999) set(p, bone, Math.atan2(-m[5], m[8]), y, Math.atan2(-m[1], m[0]));
  else set(p, bone, Math.atan2(m[7], m[4]), y, 0);
}

/**
 * Stands one foot `fx` across (toward her left) and `fz` forward of where it
 * rests and `lift` off the ground (heights), its sole level but for `toe`
 * (toes down), solving thigh, knee and ankle for wherever the hips are
 * (their offset and rotation already in `p`).
 */
function plant(p: PoseTarget, P: Proportions, side: 0 | 1, fx: number, fz: number, lift: number, toe: number): void {
  const T = P.thigh;
  const S = P.shin;
  const h = BONE_INDEX.hips * 3;
  rotation(MH, p.rot[h], p.rot[h + 1], p.rot[h + 2]);
  const jx = (side === 0 ? 1 : -1) * P.hipWidth;
  const jy = -P.hipDrop;
  // From the hip joint, where the hips put it, to the ankle (on its toes the
  // ankle rises so the ball of the foot stays down), in the hips' frame.
  const wx = jx + fx - (p.hips[0] + MH[0] * jx + MH[1] * jy);
  const wy = jy - LEG_REST * (T + S) + lift + Math.max(0, Math.sin(toe)) * P.toe * 0.9 - (p.hips[1] + MH[3] * jx + MH[4] * jy);
  const wz = fz - (p.hips[2] + MH[6] * jx + MH[7] * jy);
  const dx = MH[0] * wx + MH[3] * wy + MH[6] * wz;
  const dy = MH[1] * wx + MH[4] * wy + MH[7] * wz;
  const dz = MH[2] * wx + MH[5] * wy + MH[8] * wz;
  const d = clamp(Math.sqrt(dx * dx + dy * dy + dz * dz), Math.abs(T - S) + 1e-4, (T + S) * 0.9995);
  // The knee bends to the distance; the thigh spreads to the side, then
  // swings so the bent leg reaches the ankle.
  const knee = Math.acos(clamp((d * d - T * T - S * S) / (2 * T * S), -1, 1));
  const reach = T + S * Math.cos(knee);
  const spread = Math.asin(clamp(dx / reach, -1, 1));
  const swing = Math.atan2(-S * Math.sin(knee), reach * Math.cos(spread)) - Math.atan2(dz, -dy);
  const bones = LEG_BONES[side];
  set(p, bones[0], swing, 0, spread);
  set(p, bones[1], knee, 0, 0);
  // The sole lies level in body space, but for the toes.
  rotation(MA, swing, 0, spread);
  multiply(MB, MH, MA);
  rotation(MA, knee, 0, 0);
  multiply(MC, MB, MA);
  rotation(MB, toe, 0, 0);
  multiply(MA, MC, MB, true);
  setMatrix(p, bones[2], MA);
}

/** Dance steps, per foot (left, right): across, forward, lift, toes. */
const STEP = new Float64Array(8);

function step2(side: 0 | 1, across: number, forward: number, lift: number, toe: number): void {
  const i = side * 4;
  STEP[i] = across;
  STEP[i + 1] = forward;
  STEP[i + 2] = lift;
  STEP[i + 3] = toe;
}

/** On her feet: the hips `hx` across, `hy` up and `hz` forward (heights), turned and tilted, the feet as in STEP; all eased in by `k`. */
function footwork(p: PoseTarget, P: Proportions, k: number, hx: number, hy: number, hz: number, yaw: number, tilt: number): void {
  p.hips[0] = hx * k;
  p.hips[1] = hy * k;
  p.hips[2] = hz * k;
  set(p, "hips", 0, yaw * k, tilt * k);
  for (const side of SIDES) {
    const i = side * 4;
    plant(p, P, side, STEP[i] * k, STEP[i + 1] * k, STEP[i + 2] * k, STEP[i + 3] * k);
  }
}

/** 1 on each beat, 0 halfway between: bounces go down on the beat. */
const onBeat = (b: number) => 0.5 + 0.5 * Math.cos(TAU * b);
/** Progress through [a, b], eased at both ends. */
const between = (x: number, a: number, b: number) => smooth((x - a) / (b - a));
/** 0 → 1 → 0 across [a, b] (a foot's lift while it moves). */
function arc(x: number, a: number, b: number): number {
  const u = (x - a) / (b - a);
  return u > 0 && u < 1 ? Math.sin(Math.PI * u) : 0;
}
/** A sharp accent at `at`, `width` wide, 0 … 1. */
function accent(x: number, at: number, width: number): number {
  const d = (x - at) / width;
  return Math.exp(-d * d);
}
/** Ease out with a small overshoot, for robot snaps. */
function snap(x: number): number {
  if (x >= 1) return 1;
  if (x <= 0) return 0;
  const u = x - 1;
  return 1 + 2.70158 * u * u * u + 1.70158 * u * u;
}

/** Arm directions mixed from key poses (left arm terms, x outward): upper then lower. */
const AIM = new Float64Array(6);

function aimAdd(w: number, ux: number, uy: number, uz: number, lx: number, ly: number, lz: number): void {
  AIM[0] += w * ux;
  AIM[1] += w * uy;
  AIM[2] += w * uz;
  AIM[3] += w * lx;
  AIM[4] += w * ly;
  AIM[5] += w * lz;
}

function aimFrom(p: PoseTarget, side: 0 | 1, twist: number): void {
  aimArm(p, side, AIM[0], AIM[1], AIM[2], AIM[3], AIM[4], AIM[5], twist);
  AIM.fill(0);
}

/**
 * A hand at an offset from her upper chest (heights, x toward her outside),
 * held to clap (`palm` 0: palm inward, fingers up and forward) or pushed out
 * palm first (1: palm forward, fingers up), or between; `w` mixes that wrist
 * in from a relaxed one.
 */
function handTo(p: PoseTarget, side: 0 | 1, x: number, y: number, z: number, palm: number, w = 1): void {
  reachArm(p, side, "upperChest", x, y, z, mix(0.8, 0.9, palm), -1, mix(-0.35, -0.2, palm), w * mix(-0.9, 0.7, palm));
  wrist(p, side, w * 0.3 * (1 - palm), w * -0.6 * (1 - palm), w * mix(0.5, 1.4, palm));
}

/** Bends a wrist, given as for the left hand (y turns the fingers toward the thumb, z bends them back) and mirrored for the right. */
function wrist(p: PoseTarget, side: 0 | 1, x: number, y: number, z: number): void {
  const sx = side === 0 ? 1 : -1;
  set(p, side === 0 ? "leftHand" : "rightHand", x, sx * y, sx * z);
}

/** Hands meet in front of her chest, `gap` apart (heights), palms together. */
function clapHands(p: PoseTarget, gap: number, y: number, z: number): void {
  for (const side of SIDES) {
    handTo(p, side, 0.012 + gap / 2, y, z, 0);
    fingers(p, side, 0.2, 0.04, 0.04, 0.06, 0.08);
  }
}

/** Turns the shoulders and head with the beat on a ledge or the floor (the legs stay put). */
function seatedGroove(p: PoseTarget, m: Motion, k: number, sway: number, down: number): void {
  if (m.base === "floorSit") openUp(p, m, k);
  add(p, "spine", 0.02 * down * k, 0, 0.05 * sway * k);
  add(p, "chest", 0, 0.04 * sway * k, 0.03 * sway * k);
  add(p, "leftShoulder", 0, 0, 0.04 * down * k);
  add(p, "rightShoulder", 0, 0, -0.04 * down * k);
}

function danceStep(p: PoseTarget, m: Motion, P: Proportions, b: number, k: number): void {
  // Step-touch: out to her right on beat 1, the left foot closes on 2; out
  // to the left on 3, the right closes on 4. Arms swing with her weight and
  // clap on 4 and 8.
  const u = b % 4;
  const c = -Math.sin((Math.PI * u) / 2);
  const down = onBeat(b);
  const clap = accent(u, 3, 0.22);
  const open = between(u, 2.4, 2.75) * (1 - between(u, 3.25, 3.6));
  if (m.base === "stand") {
    const s = 0.055;
    const w = P.hipWidth;
    const wt = 0.55 * w;
    // Offsets from where each foot rests: the right one out at her right,
    // or in beside the left; the left out at her left, or in beside the right.
    const rOut = -s - wt + w;
    const rIn = s - wt + w;
    const lOut = s + wt - w;
    const lIn = -s + wt - w;
    let rx = rOut;
    let rl = 0;
    let rt = 0;
    if (u >= 2.5 && u < 3) {
      rx = mix(rOut, rIn, between(u, 2.5, 3));
      rl = arc(u, 2.5, 3);
      rt = 0.35 * between(u, 2.5, 3);
    } else if (u >= 3 && u < 3.5) {
      rx = rIn;
      rt = 0.35;
    } else if (u >= 3.5) {
      rx = mix(rIn, rOut, between(u, 3.5, 4));
      rl = arc(u, 3.5, 4);
      rt = 0.35 * (1 - between(u, 3.5, 4));
    }
    let lx = lOut;
    let ll = 0;
    let lt = 0;
    if (u >= 0.5 && u < 1) {
      lx = mix(lOut, lIn, between(u, 0.5, 1));
      ll = arc(u, 0.5, 1);
      lt = 0.35 * between(u, 0.5, 1);
    } else if (u >= 1 && u < 1.5) {
      lx = lIn;
      lt = 0.35;
    } else if (u >= 1.5 && u < 2) {
      lx = mix(lIn, lOut, between(u, 1.5, 2));
      ll = arc(u, 1.5, 2);
      lt = 0.35 * (1 - between(u, 1.5, 2));
    }
    step2(0, lx, 0, 0.04 * ll, lt);
    step2(1, rx, 0, 0.04 * rl, rt);
    footwork(p, P, k, s * c, -(0.01 + 0.022 * down), 0, 0.08 * c, 0.05 * c);
    add(p, "spine", 0.02 * k, -0.06 * c * k, -0.035 * c * k);
    add(p, "chest", 0, -0.04 * c * k, -0.02 * c * k);
  } else seatedGroove(p, m, k, c, down);
  // The second half of the phrase the arms swing higher; seated, above her lap.
  const v = b % PHRASE;
  const high = between(v, 3.6, 4.2) * (1 - between(v, 7.4, 8)) + (m.base === "stand" ? 0 : 0.8);
  for (const side of SIDES) {
    const sx = side === 0 ? 1 : -1;
    // Loose fists swing across with her weight, forearms up; on 4 and 8 they meet.
    const x = 0.08 + 0.085 * c * sx;
    const gap = 0.012 + 0.055 * (1 - clap);
    handTo(p, side, mix(x, gap, open), mix(-0.16 + 0.07 * high + 0.035 * down, -0.04, open), mix(0.1 + 0.03 * high, 0.13, open), 0, open);
    p.curl[side] = mix(0.6, 0.06, open);
  }
  add(p, "neck", 0, 0, 0.03 * c * k);
  add(p, "head", (0.05 * down - 0.02) * k, 0, 0.1 * c * k);
  p.headTrack = 0.3;
}

function danceSpin(p: PoseTarget, m: Motion, P: Proportions, b: number, k: number): void {
  // Beats 1–4 sway with the hands up; 5 winds up; then a full twirl on her
  // toes, arms out; ta-da on 8.
  const u = b % PHRASE;
  const down = onBeat(b);
  const sway = Math.cos((Math.PI * b) / 2);
  const wind = between(u, 4, 4.5) * (1 - between(u, 4.75, 5.2));
  const twirl = between(u, 4.75, 5.2) * (1 - between(u, 6.55, 6.9));
  const tada = between(u, 6.55, 6.9) * (1 - between(u, 7.65, 8));
  const swaying = Math.max(0, 1 - wind - twirl - tada);
  const dir = m.facing < -0.1 ? -1 : 1;
  const standing = m.base === "stand";
  if (standing) {
    p.spin = dir * (TAU * between(u, 4.7, 6.85) - 0.4 * between(u, 4, 4.6) * (1 - between(u, 4.7, 5.4))) * k;
    const w = P.hipWidth;
    const together = twirl + wind;
    // Feet a little apart while swaying, together for the twirl; ta-da points the right toe forward.
    step2(0, 0.012 * swaying - 0.35 * w * together, 0, 0, 0.32 * twirl + 0.08 * wind);
    step2(1, -0.012 * swaying + 0.35 * w * together + 0.01 * tada, 0.07 * tada, 0.012 * tada, 0.32 * twirl + 0.08 * wind + 0.55 * tada);
    footwork(p, P, k, 0.03 * sway * swaying - 0.012 * tada, -(0.006 + 0.016 * down) * (1 - twirl) - 0.02 * wind, 0, 0.06 * sway * swaying, 0.04 * sway * swaying);
  } else {
    seatedGroove(p, m, k, sway * swaying, down);
    // No twirl sitting down: the shoulders turn to and fro instead.
    add(p, "spine", 0, 0.22 * Math.sin(Math.PI * b) * twirl * k, 0);
  }
  for (const side of SIDES) {
    const sx = side === 0 ? 1 : -1;
    // Swaying: hands up, leaning with her. Wind-up: arms across her chest.
    // Twirl: out to the sides. Ta-da: up and out.
    aimAdd(swaying, 0.42 + 0.3 * sway * sx, 0.85, 0.2, 0.2 + 0.35 * sway * sx, 0.95, 0.15);
    aimAdd(wind, 0.3, -0.75, 0.6, -0.8, 0.25, 0.55);
    aimAdd(twirl, 1, -0.12, 0.3, 1, 0.02, 0.35);
    aimAdd(tada, 0.7, 0.6, 0.4, 0.55, 0.75, 0.35);
    aimFrom(p, side, -0.2 * swaying + 0.3 * twirl);
    p.curl[side] = 0.12 + 0.3 * wind;
    p.spread[side] = 0.5 * tada;
  }
  add(p, "spine", -0.03 * tada * k, 0, -0.04 * sway * swaying * k);
  add(p, "head", (0.04 * down - 0.02 - 0.06 * tada) * k, 0, (0.08 * sway * swaying + 0.1 * dir * tada) * k);
  p.headTrack = 0.3 * (1 - twirl);
}

/** How high the arm wave lifts the joint at `x` (her right hand -1 … left hand 1) while it passes `X`. */
function crest(X: number, x: number): number {
  const d = (X - x) / 0.38;
  return Math.exp(-d * d);
}

function danceWave(p: PoseTarget, m: Motion, P: Proportions, b: number, k: number): void {
  // Arms out; a wave runs from her right hand through the shoulders to the
  // left over beats 1–2 and back over 3–4. The hips groove side to side.
  const u = b % 4;
  const X = u < 2 ? -1.35 + 1.35 * u : 1.35 - 1.35 * (u - 2);
  const down = onBeat(b);
  const sway = Math.cos(Math.PI * b);
  for (const side of SIDES) {
    const sx = side === 0 ? 1 : -1;
    const shoulder = crest(X, sx * 0.22);
    const elbow = crest(X, sx * 0.6);
    const hand = crest(X, sx * 0.98);
    const tip = crest(X, sx * 1.25);
    // Heights (angles above level) of upper arm, forearm and hand; the
    // arms reach forward a little so the hands stay in the window.
    const up = -0.42 + 0.95 * elbow - 0.2 * hand;
    const fore = -0.3 + 1.05 * hand - 0.6 * elbow;
    const palm = -0.2 + 1.0 * tip - 0.65 * hand;
    p.arms[side].mode = ARM_ROTATE;
    set(p, side === 0 ? "leftUpperArm" : "rightUpperArm", -0.06 * (1 - k), -sx * 0.42 * k, sx * mix(-1.33, up, k));
    set(p, side === 0 ? "leftLowerArm" : "rightLowerArm", 0, -sx * mix(0.28, 0.15, k), sx * (fore - up) * k);
    set(p, side === 0 ? "leftHand" : "rightHand", 0, 0, sx * (palm - fore) * k);
    add(p, side === 0 ? "leftShoulder" : "rightShoulder", 0, 0, sx * 0.25 * shoulder * k);
    p.curl[side] = 0.12;
  }
  // The chest rolls as the wave crosses it; the head follows the wave.
  const roll = crest(X, 0.22) - crest(X, -0.22);
  if (m.base === "stand") {
    // Weight from foot to foot on each beat, the free heel lifting.
    const w = 0.5 + 0.5 * sway;
    step2(0, 0.015, 0, 0, 0.28 * (1 - w));
    step2(1, -0.015, 0, 0, 0.28 * w);
    footwork(p, P, k, 0.025 * sway, -(0.008 + 0.016 * down), 0, 0.05 * sway, 0.05 * sway);
    add(p, "spine", 0.01 * k, 0, -0.035 * sway * k);
  } else seatedGroove(p, m, k, sway, down);
  add(p, "chest", 0, 0, 0.06 * roll * k);
  add(p, "neck", 0, 0, -0.03 * (X / 1.35) * k);
  add(p, "head", (0.04 * down - 0.02) * k, 0.05 * (X / 1.35) * k, -0.06 * (X / 1.35) * k);
  p.headTrack = 0.3;
}

/** Where the bunny hops leave her feet after landing on beat index `n` (forward, back, …). */
function hopAt(n: number): number {
  return n >= 4 && n <= 7 && n % 2 === 0 ? 0.05 : 0;
}

function danceHop(p: PoseTarget, m: Motion, P: Proportions, b: number, k: number): void {
  // Bunny hop: hands up as ears; heel taps out to the side, right twice and
  // left twice; then little hops forward, back, forward, back on 5–8.
  const u = b % PHRASE;
  const h = P.head;
  const down = onBeat(b);
  const standing = m.base === "stand";
  // Feet out at each tap beat, back in between.
  const tapR = u < 1.5 ? onBeat(u) : u >= 7.5 ? onBeat(u) : 0;
  const tapL = u >= 1.5 && u < 3.5 ? onBeat(u) : 0;
  // Hops land on 5, 6, 7, 8 (forward, back, forward, back), off the
  // ground for the half beat before each; between, the knees soak up the
  // landing and load the next one.
  let air = 0;
  let ground = 0;
  let z = 0;
  const last = Math.floor(u);
  const g = u - last;
  if (g >= 0.55 && last >= 3 && last <= 6) {
    const x = (g - 0.55) / 0.45;
    air = Math.sin(Math.PI * x);
    z = mix(hopAt(last), hopAt(last + 1), smooth(x));
  } else if (last >= 4) {
    z = hopAt(last);
    ground = g < 0.55 ? Math.sin((Math.PI * g) / 0.55) : 0;
  }
  if (standing) {
    // Her weight on the foot that does not tap.
    const lean = u < 1.3 ? 1 : u < 1.7 ? mix(1, -1, between(u, 1.3, 1.7)) : u < 3.3 ? -1 : u < 3.7 ? -1 + between(u, 3.3, 3.7) : u < 7.3 ? 0 : between(u, 7.3, 7.7);
    const weight = 0.022 * lean;
    // A tap: the foot out to the side and forward, heel down, toes up.
    step2(0, 0.055 * tapL, z + 0.05 * tapL, 0.02 * air + 0.012 * Math.abs(Math.sin(TAU * u)) * (tapL > 0 ? 1 : 0), -0.45 * tapL + 0.45 * air);
    step2(1, -0.055 * tapR, z + 0.05 * tapR, 0.02 * air + 0.012 * Math.abs(Math.sin(TAU * u)) * (tapR > 0 ? 1 : 0), -0.45 * tapR + 0.45 * air);
    const dip = 0.035 * ground + (u < 3.5 || u >= 7.5 ? 0.012 * down : 0);
    footwork(p, P, k, weight, -dip, z, 0, 0.03 * lean);
    p.lift = 0.055 * air * k;
    add(p, "spine", (0.06 * ground - 0.02 * air) * k, 0, -0.02 * lean * k);
  } else {
    // Seated: a little bounce of the shoulders on each beat, bigger on 5–8.
    seatedGroove(p, m, k, 0, down * (u >= 3.5 && u < 7.5 ? 1.8 : 1));
  }
  // Ears: hands up on top of her head, palms forward; they flop on the beat.
  const flop = Math.max(0, down * 2 - 1) ** 2;
  for (const side of SIDES) {
    reachArm(p, side, "head", 0.5 * h, 0.8 * h, 0.15 * h, 1, 0.3, -0.35);
    wrist(p, side, 0, 0.8, 0);
    fingers(p, side, 0.6, 0.1 + 0.75 * flop, 0.1 + 0.75 * flop, 0.15 + 0.8 * flop, 0.2 + 0.8 * flop);
  }
  add(p, "head", (0.06 * down - 0.03) * k, 0, 0.05 * Math.sin(Math.PI * b) * k);
  p.headTrack = 0.25;
}

function danceIdol(p: PoseTarget, m: Motion, P: Proportions, b: number, k: number): void {
  // Idol pop: right hand points up on 1–2, left on 3–4; heart hands swaying
  // on 5–6; sparkle hands on 7; on 8 a peace sign by her eye with a wink.
  const u = b % PHRASE;
  const h = P.head;
  const down = onBeat(b);
  const sway = Math.cos(Math.PI * b);
  const standing = m.base === "stand";
  // Switch a little before each beat so the hands arrive on it.
  const v = (u + 0.2) % PHRASE;
  const pose = v < 2 ? 0 : v < 4 ? 1 : v < 6 ? 2 : v < 7 ? 3 : 4;
  if (pose <= 1) {
    const up = pose === 0 ? 1 : 0;
    const hip = up === 1 ? 0 : 1;
    const pump = 0.12 * down;
    aimArm(p, up, 0.48, 0.74 + pump, 0.34, 0.36, 0.88 + pump, 0.22, -0.3);
    fingers(p, up, 0.85, 0, 1, 1, 1);
    reachArm(p, hip, "hips", 0.115, 0.04, 0.0, 1, 0.1, -0.5, 0.6);
    p.curl[hip] = 0.6;
  } else if (pose === 2) {
    for (const side of SIDES) {
      reachArm(p, side, "upperChest", 0.045, 0, 0.14, 1, -0.2, -0.2, -0.4);
      set(p, side === 0 ? "leftHand" : "rightHand", 0.9, 0, (side === 0 ? 1 : -1) * 1.2);
      fingers(p, side, -0.4, 0.75, 0.8, 0.85, 0.9);
    }
  } else if (pose === 3) {
    // Sparkle: open hands by her face, fingers spread, twinkling.
    const tw = Math.sin(TAU * 4 * b);
    for (const side of SIDES) {
      reachArm(p, side, "head", 0.75 * h, -0.3 * h, 0.55 * h, 0.5, -1, -0.1, -1 + 0.25 * tw);
      p.curl[side] = 0.02;
      p.spread[side] = 1;
    }
  } else {
    // Peace by her eye with the right hand, the left on her hip.
    reachArm(p, 1, "head", 0.75 * h, 0.02 * h, 0.55 * h, 0.6, -1, -0.3, 0.6);
    fingers(p, 1, 0.9, 0, 0, 1, 1, 1.3);
    reachArm(p, 0, "hips", 0.115, 0.04, 0.0, 1, 0.1, -0.5, 0.6);
    p.curl[0] = 0.6;
  }
  const cute = between(u, 6.85, 7.05) * (1 - between(u, 7.8, 8));
  // She leans away from a pointing hand, sways with the hearts.
  const lean = pose === 0 ? 1 : pose === 1 ? -1 : pose === 2 ? sway : 0;
  if (standing) {
    // Weight shifts with the lean; on 8 the left foot pops up behind her.
    const w = 0.5 + 0.5 * lean;
    step2(0, 0.01, -0.07 * cute, 0.07 * cute, 0.2 * (1 - w) * (1 - cute) + 0.4 * cute);
    step2(1, -0.01, 0, 0, 0.2 * w * (1 - cute));
    footwork(p, P, k, 0.02 * lean * (1 - cute) - 0.02 * cute, -(0.008 + 0.012 * down) * (1 - cute) - 0.01 * cute, 0, 0.05 * lean, 0.04 * lean);
    add(p, "spine", 0.01 * k, 0, -0.05 * lean * k);
  } else seatedGroove(p, m, k, lean, down);
  add(p, "neck", 0, 0, 0.04 * lean * k);
  add(p, "head", (0.03 * down - 0.01) * k, 0, (0.08 * lean + 0.16 * cute) * k);
  p.headTrack = 0.3;
}

/** Robot poses, one per beat: left upper and lower arm, right upper and lower arm (each in its own side's terms),
 *  then chest turn, head turn, head tilt, head nod, bow. */
const ROBOT = new Float64Array([
  // Arms bent at right angles, the left forearm up and the right down; then swapped.
  1, 0, 0.1, 0, 1, 0.08, 1, 0, 0.1, 0, -1, 0.08, 0, 0.3, 0, 0, 0,
  1, 0, 0.1, 0, -1, 0.08, 1, 0, 0.1, 0, 1, 0.08, 0, -0.3, 0, 0, 0,
  // Both forearms down, the chest turning one way, then the other.
  1, 0, 0.12, 0, -1, 0.1, 1, 0, 0.12, 0, -1, 0.1, 0.3, 0.25, 0, 0, 0,
  1, 0, 0.12, 0, -1, 0.1, 1, 0, 0.12, 0, -1, 0.1, -0.3, -0.25, 0, 0, 0,
  // One arm straight out to the side, the other bent across the chest; swapped.
  0.5, -0.85, 0.25, -0.75, 0.1, 0.65, 1, 0.02, 0.18, 1, 0.02, 0.18, 0, 0, 0.15, 0, 0,
  1, 0.02, 0.18, 1, 0.02, 0.18, 0.5, -0.85, 0.25, -0.75, 0.1, 0.65, 0, 0, -0.15, 0, 0,
  // Both forearms up, chin up; then powering down: arms hanging, a stiff bow.
  1, 0, 0.05, 0, 1, 0.05, 1, 0, 0.05, 0, 1, 0.05, 0, 0, 0, -0.12, 0,
  0.2, -1, 0.05, 0.12, -1, 0.1, 0.2, -1, 0.05, 0.12, -1, 0.1, 0, 0, 0, 0.25, 0.28,
]);
const ROBOT_SIZE = 17;
/** The robot's pose this frame. */
const POSE = new Float64Array(ROBOT_SIZE);

function danceRobot(p: PoseTarget, m: Motion, P: Proportions, b: number, k: number): void {
  // Stiff right angles snapping to a new pose on every beat, with a servo's
  // overshoot; the head ticks on the off-beats too.
  const n = Math.floor(b);
  const f = b - n;
  const now = (n % PHRASE) * ROBOT_SIZE;
  const was = ((n + PHRASE - 1) % PHRASE) * ROBOT_SIZE;
  const s = n === 0 ? 1 : snap(f / 0.2);
  for (let i = 0; i < ROBOT_SIZE; i++) POSE[i] = mix(ROBOT[was + i], ROBOT[now + i], s);
  for (const side of SIDES) {
    const o = side * 6;
    aimArm(p, side, POSE[o], POSE[o + 1], POSE[o + 2], POSE[o + 3], POSE[o + 4], POSE[o + 5], 0);
    p.curl[side] = 0.05;
    set(p, side === 0 ? "leftHand" : "rightHand", 0, 0, 0);
  }
  const tick = (f > 0.5 ? snap((f - 0.5) / 0.15) : 0) * (n % 2 === 0 ? 1 : -1);
  const chest = POSE[12];
  if (m.base === "stand") {
    step2(0, 0.02, 0, 0, 0);
    step2(1, -0.02, 0, 0, 0);
    // The knees lock and give on alternate beats.
    footwork(p, P, k, 0, -(n % 2 === 0 ? 0.004 : 0.018) * mix(1, 0.6, s), 0, 0.5 * chest, 0);
    add(p, "spine", POSE[16] * k, 0.3 * chest * k, 0);
  } else {
    if (m.base === "floorSit") openUp(p, m, k);
    add(p, "spine", 0.5 * POSE[16] * k, 0.6 * chest * k, 0);
  }
  add(p, "chest", 0, 0.4 * chest * k, 0);
  add(p, "neck", 0, 0.4 * POSE[13] * k, 0);
  add(p, "head", (POSE[15] + 0.03 * (n % 2)) * k, 0.6 * POSE[13] * k, (POSE[14] + 0.06 * tick) * k);
  p.headTrack = 0.1;
}

/** Pat-a-cake, what the hands do on each beat: 0 own clap, 1 both palms, 2 right across, 3 left across. */
const PATTY = [0, 1, 0, 2, 0, 3, 0, 1] as const;
/** Scratch: a hand's offset and how much its palm faces forward. */
const HAND = new Float64Array(8);

/**
 * `toward` leans the pushes to the partner's side; `meet` (0 … 1, how far she is
 * turned to them) moves the crossing hand to where the partner-side hands meet, so
 * both right (or left) hands reach the same spot between the two of them.
 */
function pattyHand(kind: number, side: 0 | 1, toward: number, meet: number, out: Float64Array, i: number): void {
  const sx = side === 0 ? 1 : -1;
  const across = (kind === 2 && side === 1) || (kind === 3 && side === 0);
  const idle = (kind === 2 && side === 0) || (kind === 3 && side === 1);
  if (kind === 0) {
    out[i] = 0.012;
    out[i + 1] = -0.035;
    out[i + 2] = 0.13;
    out[i + 3] = 0;
  } else if (kind === 1 || across) {
    // Pushed out toward the partner at her shoulders' height; the crossing hand to her middle
    // or, turned to the partner, a little deeper, to meet the partner's.
    out[i] = across ? mix(-0.03, (0.075 + 0.035) * sx * Math.sign(toward), meet) : 0.075 + sx * toward;
    out[i + 1] = 0.025;
    out[i + 2] = mix(0.24, across ? 0.31 : 0.25, meet);
    out[i + 3] = 1;
  } else if (idle) {
    out[i] = 0.08;
    out[i + 1] = -0.08;
    out[i + 2] = 0.1;
    out[i + 3] = 0;
  }
}

/** 1 when the beat's crossing hand is the one away from the partner. */
function farCross(kind: number, facing: number): number {
  return (kind === 2 && facing > 0) || (kind === 3 && facing < 0) ? 1 : 0;
}

// Palms that meet another woman's (0.1.63). Each is drawn in her own window,
// so both reach for one spot on the screen, `Motion.contact` (social.ts
// `palmsMeet`), and touch whatever their sizes and wherever they stand. The
// pose says which hands, how far in front of her each is (depth the screen
// does not show) and which way the palm faces: her partner, fingers up.

/** Both palms at once: the pair nearer the viewer this share of `Contact.size` below the other, so both pairs show. */
const PAT_PAIRS = 0.035;
/** A crossing pat meets this share of `Contact.size` over toward the one who crosses: her far hand has further to go. */
const PAT_CROSS = 0.03;
/** How far in front of her hips each palm is (heights): her hand on her partner's side, and the far one, crossing in front of her. */
const PAT_NEAR_Z = 0.05;
const PAT_FAR_Z = 0.09;
/** The palm turned this much toward the viewer from facing her partner straight (as a slope). */
const PALM_OPEN = 0.12;
/** Pat-a-cake fingers lean this much toward the partner (a slope), so the palm stands flat against hers. */
const PAT_FINGERS = 0.05;
/** How far she leans in (radians) when her far hand pats. */
const PAT_LEAN = 0.12;
/** A high five's palm, this far in front of her hips (heights). */
const HIGH_FIVE_Z = 0.06;
/** Scratch: whether a hand pats the partner's on a beat and where (touchArm's dx, dy, z), on this beat and the next. */
const TOUCH = new Float64Array(8);

/**
 * After reachArm: the palm `w` of the way onto the spot both reach for, `c`
 * (Motion.contact), `dx`, `dy` of `c.size` beside it (screen right, up) and
 * `z` heights in front of her hips, facing her partner (on screen right for
 * `dir` 1), fingers up and leaning `lean` toward the partner.
 */
function touchArm(p: PoseTarget, side: 0 | 1, c: Contact, dx: number, dy: number, z: number, dir: number, lean: number, w: number): void {
  const a = p.arms[side];
  a.touch = w;
  // The body turns the hand palm first (holdDir and holdFingers, from `palm`): set here, so it does so only once.
  a.hold = w;
  a.touchX = c.x + dx * c.size;
  a.touchY = c.y - dy * c.size;
  a.touchZ = z;
  put(a.palm, dir, -lean, PALM_OPEN);
  put(a.palmFingers, lean * dir, 1, 0);
}

/** Whether a hand (`near` the one on her partner's side) pats the partner's on a beat of this kind, and where, into out[i…i+3]. */
function pattyTouch(kind: number, side: 0 | 1, near: 0 | 1, out: Float64Array, i: number): void {
  const across = (kind === 2 && side === 1) || (kind === 3 && side === 0);
  out[i] = kind === 1 || across ? 1 : 0;
  // A right hand across meets nearer the one on the left (it is her far hand), a left one nearer the one on the right.
  out[i + 1] = kind === 2 ? -PAT_CROSS : kind === 3 ? PAT_CROSS : 0;
  out[i + 2] = kind === 1 ? (side === near ? PAT_PAIRS / 2 : -PAT_PAIRS / 2) : 0;
  out[i + 3] = side === near ? PAT_NEAR_Z : PAT_FAR_Z;
}

function pattyCake(p: PoseTarget, m: Motion, look: Look, b: number, k: number): void {
  const n = Math.floor(b);
  const f = b - n;
  const kind = PATTY[n % 8];
  const next = PATTY[(n + 1) % 8];
  // Each contact lands on the beat and holds a moment; the hands travel between.
  const g = between(f, 0.3, 0.9);
  // Toward the partner: she faces them only partly.
  const toward = Math.abs(m.facing) > 0.2 ? 0.035 * Math.sign(m.facing) : 0;
  const meet = smooth((Math.abs(m.facing) - 0.2) / 0.4);
  // With another woman, palms meet on the spot both reach for (0.1.63).
  const c = m.contact ?? null;
  const near = nearHand(m, look);
  const dir = near === 0 ? 1 : -1;
  let push = 0;
  let far = 0;
  for (const side of SIDES) {
    pattyHand(kind, side, toward, meet, HAND, 0);
    pattyHand(next, side, toward, meet, HAND, 4);
    const x = mix(HAND[0], HAND[4], g);
    const y = mix(HAND[1], HAND[5], g);
    const z = mix(HAND[2], HAND[6], g);
    const palm = mix(HAND[3], HAND[7], g);
    push = Math.max(push, palm);
    handTo(p, side, x, y, z, palm);
    fingers(p, side, 0.2, 0.04, 0.04, 0.06, 0.08);
    if (!c) continue;
    pattyTouch(kind, side, near, TOUCH, 0);
    pattyTouch(next, side, near, TOUCH, 4);
    const w = mix(TOUCH[0], TOUCH[4], g) * k;
    if (w <= 0) continue;
    // From one pat to the next with the same hand it goes straight over; else from (or to) her own clap.
    const u = TOUCH[0] && TOUCH[4] ? g : TOUCH[0] ? 0 : 1;
    touchArm(p, side, c, mix(TOUCH[1], TOUCH[5], u), mix(TOUCH[2], TOUCH[6], u), mix(TOUCH[3], TOUCH[7], u), dir, PAT_FINGERS, w);
    p.spread[side] = 0.15 * w;
    if (side !== near) far = w;
  }
  if (far > 0) {
    // Her far hand has further to go: she leans in toward her partner for it.
    const f = Math.abs(m.facing);
    add(p, "spine", PAT_LEAN * Math.sin(f) * far, 0, -PAT_LEAN * Math.cos(f) * dir * far);
    add(p, "chest", 0.5 * PAT_LEAN * Math.sin(f) * far, 0, -0.5 * PAT_LEAN * Math.cos(f) * dir * far);
  }
  const hit = accent(f > 0.5 ? f - 1 : f, 0, 0.12);
  if (m.base === "floorSit") openUp(p, m, k);
  // Crossing with the hand away from the partner: her shoulders turn into it.
  const twist = 0.16 * Math.sign(m.facing) * meet * mix(farCross(kind, m.facing), farCross(next, m.facing), g);
  add(p, "spine", 0.06 * push * k, 0.4 * twist * k, 0);
  add(p, "chest", 0, 0.6 * twist * k, 0);
  add(p, "head", (0.04 * hit - 0.01) * k, 0, 0.04 * Math.sin(Math.PI * b) * k);
  if (m.base === "stand") dip(p, 0.08 * onBeat(b) * k);
  p.headTrack = 0.6;
}

function rps(p: PoseTarget, m: Motion, k: number): void {
  // Fist pumps bottoming out at 0, 0.45 and 0.9 s; the throw lands at
  // RPS_REVEAL and holds, the hand (`variant`) out toward the partner.
  const t = m.gestureTime;
  const side: 0 | 1 = m.facing < -0.15 ? 0 : 1;
  const throwAt = RPS_REVEAL - 0.17;
  const shown = smooth((t - throwAt) / 0.17);
  const up = (0.5 - 0.5 * Math.cos((TAU * t) / 0.45)) * (1 - shown);
  const x = mix(mix(0.06, 0.08, up), 0.04, shown);
  const y = mix(mix(-0.1, 0.07, up), 0.03, shown);
  const z = mix(mix(0.17, 0.11, up), 0.26, shown);
  handTo(p, side, x, y, z, 1, shown);
  p.curl[side] = 0.92;
  if (shown > 0.5) {
    const v = m.variant;
    if (v === RPS_SCISSORS) fingers(p, side, 0.9, 0, 0, 1, 1, 1.3);
    else if (v === RPS_PAPER) {
      p.curl[side] = 0.02;
      p.spread[side] = 0.35;
    }
  }
  if (m.base === "floorSit") openUp(p, m, k);
  add(p, "spine", 0.05 * shown * k, 0, 0);
  add(p, "head", (0.04 * (1 - up) * (1 - shown) + 0.03 * shown) * k, 0, 0);
  if (m.base === "stand") dip(p, 0.08 * (1 - up) * (1 - shown) * k);
  p.headTrack = 0.6;
}

function highFive(p: PoseTarget, m: Motion, look: Look): void {
  // A hand up and ready, swung to meet the partner's at HIGH_FIVE_SLAP, a
  // happy bounce, and the arm back down by 1.4 s.
  const t = m.gestureTime;
  // The hand on the partner's side (her left when she turns to screen
  // right): reaching across, it would cross her face.
  const side: 0 | 1 = m.facing > 0.15 ? 0 : m.facing < -0.15 ? 1 : look.side >= 0 ? 0 : 1;
  const lateral = 0.42;
  // The swing arrives just before the slap: the body's smoothing lags a little.
  const S = HIGH_FIVE_SLAP;
  const ready = between(t, 0, 0.3) * (1 - between(t, S - 0.27, S - 0.04));
  const slap = between(t, S - 0.27, S - 0.04) * (1 - between(t, S + 0.06, S + 0.3));
  const back = between(t, S + 0.06, S + 0.3) * (1 - between(t, 0.95, 1.3));
  const rest = Math.max(0, 1 - ready - slap - back);
  const c = m.contact ?? null;
  if (c) {
    // With another woman (0.1.63): the hand up by her shoulder, then the
    // palm onto the spot both reach for, facing hers, fingers up and a
    // little toward her; back up after, and down.
    const up = ready + slap;
    reachArm(p, side, "upperChest", 0.1 * rest + 0.18 * up + 0.16 * back, -0.2 * rest + 0.2 * up + 0.23 * back, 0.025 * rest + 0.08 * up + 0.07 * back, 0.9, -1, -0.2);
    wrist(p, side, 0, 0, 1 - rest);
    const hit = between(t, S - 0.3, S - 0.1) * (1 - between(t, S + 0.06, S + 0.3));
    touchArm(p, side, c, 0, 0, HIGH_FIVE_Z, side === 0 ? 1 : -1, 0.08, hit);
  } else {
    aimAdd(rest, 0.2, -0.97, 0.05, 0.15, -0.95, 0.25);
    aimAdd(ready, 0.6, 0.2, 0.35, 0.15, 0.95, 0.25);
    aimAdd(slap, lateral, 0.58, 0.8, lateral, 0.68, 0.7);
    aimAdd(back, 0.5, 0.35, 0.35, 0.1, 0.97, 0.15);
    aimFrom(p, side, 1 - rest);
    wrist(p, side, 0, 0, 1 - rest);
  }
  p.curl[side] = 0.05 + 0.3 * rest;
  p.spread[side] = 0.3 * slap;
  const sx = side === 0 ? 1 : -1;
  add(p, "spine", 0.03 * slap, 0.12 * sx * lateral * slap, -0.06 * sx * slap);
  add(p, "head", -0.05 * slap, 0, 0);
  if (m.base === "stand") {
    // Up on her toes for the slap (not when she bends down to a shorter friend's hand); a bounce after.
    tiptoe(p, 0.6 * slap * (c ? Math.max(0, 1 - 2.5 * m.crouch) : 1));
    dip(p, 0.14 * accent(t, HIGH_FIVE_SLAP + 0.18, 0.1) + 0.08 * accent(t, HIGH_FIVE_SLAP + 0.5, 0.1));
    tiptoe(p, 0.5 * accent(t, HIGH_FIVE_SLAP + 0.34, 0.08));
  } else if (m.base === "floorSit") openUp(p, m, 1 - rest);
  p.headTrack = 0.7;
}

function clap(p: PoseTarget, m: Motion, k: number): void {
  // Quick, small applause in front of her chest.
  const t = m.gestureTime;
  const c = Math.abs(Math.sin(Math.PI * 3.4 * t)) ** 0.7;
  clapHands(p, 0.075 * c * k, -0.04, 0.13);
  if (m.base === "floorSit") openUp(p, m, k);
  add(p, "leftShoulder", 0, 0, 0.03 * (1 - c) * k);
  add(p, "rightShoulder", 0, 0, -0.03 * (1 - c) * k);
  add(p, "head", 0.03 * Math.sin(TAU * 1.7 * t) * k, 0, 0.04 * Math.sin(TAU * 0.85 * t) * k);
  if (m.base === "stand") dip(p, 0.05 * (0.5 - 0.5 * Math.cos(TAU * 1.7 * t)) * k);
  p.headTrack = 0.4;
}

function listen(p: PoseTarget, m: Motion, look: Look, k: number): void {
  // Attentive: hands together in front, small nods now and then, head a little to one side.
  const t = m.gestureTime;
  for (const side of SIDES) reachArm(p, side, "hips", 0.03, 0.05, 0.12, 0.6, -1, 0, 0.6);
  p.curl.fill(0.4);
  const nod = bump(t, 3.1, 1.3, 0.16) + 0.7 * bump(t, 3.1, 1.62, 0.14);
  const dir = toward(m, look);
  if (m.base === "floorSit") openUp(p, m, k);
  add(p, "spine", 0.03 * k, 0, 0);
  add(p, "neck", 0.03 * k, 0, -0.04 * dir * k);
  add(p, "head", (0.03 + 0.12 * nod) * k, 0, -0.1 * dir * k);
  p.headTrack = 0.8;
  p.soft = true;
}

// ------------------------------------------------------------ affection

// Two windows draw two bodies, the raised one over the other. So the one in
// front never reaches behind her partner, and the one behind keeps whatever
// reaches the partner behind the partner's body.

/** Seconds per stroke of "petCat": the cat's purr is timed to it. */
const PET_STROKE = 1.1;

/** Hips bone above the floor when standing, in heights. */
function hipsHeight(P: Proportions): number {
  return P.sole + LEG_REST * (P.thigh + P.shin) + P.hipDrop;
}

/** Which hand is nearer the partner: her left (0) when the partner is on screen right. */
function nearHand(m: Motion, look: Look): 0 | 1 {
  return m.facing > 0.05 ? 0 : m.facing < -0.05 ? 1 : look.side >= 0 ? 0 : 1;
}

/** The partner's head above her own (heights), from where she looks; 0 without a look. */
function partnerRise(m: Motion, look: Look): number {
  if (!m.look) return 0;
  return clamp(Math.tan(clamp(look.height, -1.3, 1.3)) * Math.abs(look.side) * 0.6 - 0.19, -0.12, 0.12);
}

/** Scratch: a point beside her in her own frame: [lateral toward the partner, forward]. */
const BESIDE = new Float64Array(2);

/** The point `across` heights toward the partner on screen and `out` toward the viewer, in her frame. */
function beside(facing: number, across: number, out: number): void {
  const f = Math.abs(facing);
  BESIDE[0] = across * Math.cos(f) - out * Math.sin(f);
  BESIDE[1] = across * Math.sin(f) + out * Math.cos(f);
}

/**
 * Leans her whole body `lean` toward her friend (on screen right for `dir` 1,
 * turned toward her by `facing`): the near foot a `step` her way, the hips
 * `shift` over, on her toes by `up`.
 */
function leanOver(p: PoseTarget, P: Proportions, facing: number, dir: number, step: number, shift: number, lean: number, up: number): void {
  // Toward her friend in her own frame: across (x is her left, screen right
  // when she faces the viewer) and forward.
  const c = Math.cos(facing);
  const s = Math.abs(Math.sin(facing));
  const near = dir > 0 ? 0 : 1;
  step2(near, step * c * dir, step * s, 0, 0.7 * up);
  step2(near === 0 ? 1 : 0, 0, 0, 0, 0.7 * up);
  footwork(p, P, 1, shift * c * dir, P.toe * 0.55 * Math.sin(0.7 * up), shift * s, 0, -0.5 * lean * c * dir);
  add(p, "spine", 0.6 * lean * s, 0, -0.6 * lean * c * dir);
  add(p, "chest", 0.4 * lean * s, 0, -0.4 * lean * c * dir);
}

function embrace(p: PoseTarget, m: Motion, look: Look, P: Proportions, k: number): void {
  // A side hug. In front: her near hand on her friend's shoulder, her head
  // leaning on her friend's. Behind: her near arm round her friend's waist,
  // out of sight behind her. Both sway together, the same way on screen.
  const t = m.gestureTime;
  const near = nearHand(m, look);
  const far: 0 | 1 = near === 0 ? 1 : 0;
  const dir = near === 0 ? 1 : -1;
  const back = m.variant === EMBRACE_BACK;
  const rise = partnerRise(m, look);
  const sway = Math.sin((t * TAU) / 2.8) * k;
  const standing = m.base === "stand";
  const shift = standing ? 0.02 * k : 0;
  if (standing) {
    step2(0, 0, 0, 0, 0);
    step2(1, 0, 0, 0, 0);
    footwork(p, P, 1, shift * dir + 0.01 * sway, -0.006 * k, 0, 0, (-0.03 * dir + 0.025 * sway) * k);
  }
  if (back) {
    // Round her waist, the hand at the far side of her back.
    beside(m.facing, EMBRACE_GAP * 0.95, -0.075);
    reachArm(p, near, "hips", mix(0.1, BESIDE[0] - shift, k), mix(-0.03, 0.07, k), mix(0.04, BESIDE[1], k), 0.6, -0.2, -1, 0.3);
    p.curl[near] = 0.35;
    add(p, near === 0 ? "leftShoulder" : "rightShoulder", 0, 0, -0.05 * dir * k);
  } else {
    // Her hand up on her friend's near shoulder, the elbow down between them,
    // the hand bent over the top of it; on a taller friend's upper arm.
    beside(m.facing, EMBRACE_GAP * 0.5 + 0.4 * Math.max(0, rise), 0);
    const y = 0.21 + Math.min(rise, 0.035);
    reachArm(p, near, "hips", mix(0.1, BESIDE[0] - shift, k), mix(-0.03, y, k), mix(0.04, BESIDE[1], k), 0.4, -1, 0.5, 1.6 * k);
    wrist(p, near, 0, 0, -1.3 * k);
    p.curl[near] = 0.45;
  }
  // The other hand relaxed by her side, a little forward.
  reachArm(p, far, "hips", 0.12, -0.05, 0.07, 1, -0.2, -0.3, 0.3);
  p.curl[far] = 0.4;
  add(p, "spine", 0.02 * k, 0.05 * dir * k, -0.05 * dir * k + 0.02 * sway);
  add(p, "chest", 0, 0.04 * dir * k, -0.03 * dir * k);
  // Heads together: tilted in, turned back to the viewer; the shorter one
  // tilts less, so her head never covers her friend's face.
  const tiltIn = back ? 0.13 - 0.9 * Math.max(0, -rise) : 0.2 - 1.6 * Math.max(0, rise);
  add(p, "neck", 0, -0.12 * dir * k, -0.5 * tiltIn * dir * k);
  add(p, "head", 0.04 * k, -0.18 * dir * k, (-tiltIn * dir + 0.03 * sway) * k);
  p.headTrack = 0.15;
}

function cheekKiss(p: PoseTarget, m: Motion, look: Look, P: Proportions): void {
  // The giver rises on her toes, leans in and pecks her friend's cheek at
  // CHEEK_KISS_AT, then steps back with a giggle; the receiver offers her
  // cheek, blushes and puts her hand to it. Done by 2.4 s.
  const t = m.gestureTime;
  const near = nearHand(m, look);
  const far: 0 | 1 = near === 0 ? 1 : 0;
  const dir = near === 0 ? 1 : -1;
  const A = CHEEK_KISS_AT;
  const standing = m.base === "stand";
  if (m.variant === KISS_RECEIVER) {
    const offer = between(t, 0.15, A - 0.15) * (1 - between(t, A + 0.35, A + 0.9));
    const shy = between(t, A, A + 0.3) * (1 - between(t, 1.9, 2.35));
    // Bending down a little to a shorter friend.
    const stoop = Math.max(0, -partnerRise(m, look)) * offer;
    if (standing) leanOver(p, P, m.facing, dir, 0, 0.012 * offer + 0.2 * stoop, 0.03 * offer + 1.5 * stoop, 0);
    if (standing) dip(p, 4 * stoop);
    // Her cheek turned to her friend; then her hand to it, shoulders up.
    add(p, "neck", 0, -0.12 * dir * offer, (0.04 * offer - stoop) * dir);
    add(p, "head", -0.03 * offer + 0.06 * shy, (-0.22 * offer - 0.1 * shy) * dir, (0.08 * offer - 2 * stoop - 0.1 * shy) * dir);
    if (t > A + 0.35 && t < 2.05) {
      reachArm(p, near, "head", 0.075, -0.035, 0.035, 0.6, -1, 0.3, 0.8);
      p.curl[near] = 0.3;
    }
    add(p, "leftShoulder", 0, 0, 0.05 * shy);
    add(p, "rightShoulder", 0, 0, -0.05 * shy);
    if (standing) dip(p, 0.06 * accent(t, A + 0.15, 0.12));
    p.headTrack = 0.25 * (1 - offer);
    return;
  }
  const lean = between(t, 0.08, A - 0.14) * (1 - between(t, A + 0.18, A + 0.65));
  const peck = accent(t, A, 0.1);
  const giggle = between(t, A + 0.3, A + 0.55) * (1 - between(t, 1.85, 2.3));
  const away = between(t, A + 0.2, A + 0.6) * (1 - between(t, 1.7, 2.3));
  const rise = partnerRise(m, look);
  // A small step in, then over onto her toes: far enough for KISS_GAP.
  const step = Math.max(0, KISS_GAP - 0.22);
  if (standing) leanOver(p, P, m.facing, dir, step * lean, (0.6 * step + 0.01) * lean - 0.015 * away, 0.16 * lean + 0.02 * peck, lean);
  else add(p, "spine", 0.06 * lean, 0, -0.14 * dir * lean);
  // Turned in and leaning down to her friend's cheek (lower if she is
  // shorter); up to a taller friend's, chin up.
  add(p, "spine", (0.04 - 0.8 * rise) * lean, 0.16 * dir * lean, 0);
  add(p, "neck", (0.02 - 0.8 * Math.max(0, rise)) * lean, 0.12 * dir * lean, -0.05 * dir * lean);
  add(p, "head", (0.06 - 1.2 * rise) * lean + 0.03 * peck, 0.22 * dir * lean, -0.1 * dir * lean);
  // Hands together in front as she leans in; then a giggle behind one; by
  // her sides again at the end.
  const hold = 1 - between(t, 1.95, 2.4);
  for (const side of SIDES) reachArm(p, side, "hips", mix(0.1, 0.03, hold), mix(-0.05, 0.05, hold), mix(0.03, 0.12, hold), 0.6, -1, 0, 0.6 * hold);
  p.curl.fill(0.4);
  if (t > A + 0.3 && t < 1.9) {
    reachArm(p, far, "head", 0.035, -0.085, 0.085, 0.4, -1, 0.5, 0.5);
    p.curl[far] = 0.55;
  }
  add(p, "leftShoulder", 0, 0, 0.05 * giggle);
  add(p, "rightShoulder", 0, 0, -0.05 * giggle);
  add(p, "head", 0.05 * giggle, 0, 0.05 * dir * giggle * Math.sin(t * 9));
  if (standing) dip(p, 0.05 * giggle * (0.5 + 0.5 * Math.sin(t * 18)));
  p.headTrack = 0.2;
}

/** Scratch: where her knuckles are on a stroke, [toward the cat, up], in heights from her centre and the floor. */
const STROKE = new Float64Array(2);

/** A point on the quadratic curve from (ax, ay) through control (cx, cy) to (bx, by), into STROKE. */
function curve(u: number, ax: number, ay: number, cx: number, cy: number, bx: number, by: number): void {
  const v = 1 - u;
  STROKE[0] = v * v * ax + 2 * u * v * cx + u * u * bx;
  STROKE[1] = v * v * ay + 2 * u * v * cy + u * u * by;
}

/**
 * One stroke, `u` 0 … 1 (PET_STROKE seconds; the cat's purr follows it),
 * for the cat PET_GAP away: down onto the top of Kuro's head, round the side of
 * it on her side (never over Kuro's face) to Kuro's nape, then up and over again.
 */
function strokeAt(u: number): void {
  if (u < 0.27) {
    const a = smooth(u / 0.27);
    STROKE[0] = mix(0.31, 0.3, a);
    STROKE[1] = mix(0.405, 0.36, a);
  } else if (u < 0.73) {
    curve(smooth((u - 0.27) / 0.46), 0.3, 0.36, 0.15, 0.37, 0.15, 0.21);
  } else {
    curve(smooth((u - 0.73) / 0.27), 0.15, 0.21, 0.14, 0.45, 0.31, 0.405);
  }
}

function petCat(p: PoseTarget, m: Motion, look: Look, P: Proportions, k: number): void {
  // Down on her near knee beside the cat, the far foot forward (so no knee
  // ever covers Kuro's face), the near hand stroking from the top of Kuro's head to
  // Kuro's nape every PET_STROKE seconds, the other hand on her raised knee.
  const t = m.gestureTime;
  const near = nearHand(m, look);
  const far: 0 | 1 = near === 0 ? 1 : 0;
  const dir = near === 0 ? 1 : -1;
  const standing = m.base === "stand";
  const hips = hipsHeight(P);
  // The kneeling thigh nearly upright, its knee just off the floor.
  const low = standing ? hips - (P.hipDrop + P.thigh * 0.97 + 0.045) : 0;
  if (standing) {
    step2(near, 0.01 * dir, -P.shin * 0.95, -0.045, 1.3);
    step2(far, -0.025 * dir, 0.11, 0, 0);
    footwork(p, P, k, 0.015 * dir, -low, 0.01, 0, -0.03 * dir);
  }
  const u = (t % PET_STROKE) / PET_STROKE;
  strokeAt(u);
  // The wrist above the knuckles, a little short of them on top of Kuro's head,
  // straight above them down the side of it.
  const down = between(u, 0.3, 0.6) * (1 - between(u, 0.75, 0.95));
  beside(m.facing, STROKE[0] + PET_GAP - 0.32 - mix(0.02, 0.0, down), 0.02);
  const y = STROKE[1] + mix(0.03, 0.04, down) - (hips - low * k);
  reachArm(p, near, "hips", mix(0.12, BESIDE[0] - 0.015 * k, k), mix(-0.03, y, k), mix(0.08, BESIDE[1], k), 0.8, 0.2, -0.4, mix(1.2, 0.6, down));
  p.curl[near] = 0.15;
  p.spread[near] = 0.12;
  // The other hand on her raised knee.
  if (standing) reachArm(p, far, "leftUpperLeg", 0.01, -0.85 * P.thigh, 0.045, 1, 0.1, 0.4, 0.8);
  else reachArm(p, far, "hips", 0.1, -0.02, 0.12, 1, -0.2, 0.2, 0.5);
  p.curl[far] = 0.45;
  // Leaning into the stroke as it goes down Kuro's side.
  add(p, "spine", (0.18 + 0.1 * down) * k, 0.1 * dir * k, -(0.08 + 0.2 * down) * dir * k);
  add(p, "chest", 0.06 * k, 0.05 * dir * k, -0.04 * dir * k);
  add(p, "head", -0.06 * k, 0, (-0.12 * dir + 0.03 * Math.sin((t * TAU) / PET_STROKE)) * k);
  p.headTrack = 0.45;
}

function moves(p: PoseTarget, m: Motion, look: Look, P: Proportions): void {
  if (m.base !== "stand" && m.base !== "sit" && m.base !== "floorSit") return;
  const t = m.gestureTime;
  const k = smooth(t / 0.3);
  const b = t * BEATS_PER_SECOND;
  // Soft start, then close on the beat.
  p.follow = 6 + 12 * k;
  switch (m.gesture) {
    case "danceStep":
      danceStep(p, m, P, b, k);
      break;
    case "danceSpin":
      danceSpin(p, m, P, b, k);
      break;
    case "danceWave":
      danceWave(p, m, P, b, k);
      break;
    case "danceHop":
      danceHop(p, m, P, b, k);
      break;
    case "danceIdol":
      danceIdol(p, m, P, b, k);
      break;
    case "danceRobot":
      danceRobot(p, m, P, b, k);
      p.follow = 6 + 24 * k;
      break;
    case "pattyCake":
      pattyCake(p, m, look, b, k);
      break;
    case "rps":
      rps(p, m, k);
      break;
    case "highFive":
      highFive(p, m, look);
      p.follow = 20;
      break;
    case "clap":
      clap(p, m, k);
      p.follow = 6 + 24 * k;
      break;
    case "listen":
      listen(p, m, look, smooth(t / 0.6));
      p.follow = 7;
      break;
    case "embrace":
      embrace(p, m, look, P, smooth(t / 0.8));
      p.follow = 6;
      break;
    case "cheekKiss":
      cheekKiss(p, m, look, P);
      p.follow = 10;
      break;
    case "petCat":
      petCat(p, m, look, P, smooth(t / 0.7));
      p.follow = 8;
      break;
    default:
      break;
  }
}

/** Faces for dances and games, on top of the mood's. */
function moveFace(p: PoseTarget, m: Motion): void {
  const e = p.face;
  const t = m.gestureTime;
  const k = smooth(t / 0.3);
  const b = t * BEATS_PER_SECOND;
  const u = b % PHRASE;
  switch (m.gesture) {
    case "danceRobot": {
      // Focused; powering down on 8 the eyes close, and open again on 1.
      const off = between(u, 7.15, 7.3) * (1 - between(u, 7.85, 8));
      e[F.happy] = Math.min(e[F.happy], 0.15);
      e[F.blink] = Math.max(e[F.blink], 0.12 * k, off);
      break;
    }
    case "danceIdol": {
      // Singing along, a wink with the pose on 8.
      const wink = between(u, 6.9, 7.05) * (1 - between(u, 7.75, 7.95));
      e[F.blinkRight] = wink * k;
      e[F.happy] = Math.max(e[F.happy], (0.75 + 0.25 * wink) * k);
      e[F.aa] = Math.max(e[F.aa], 0.25 * onBeat(b) * (1 - wink) * k);
      break;
    }
    case "pattyCake": {
      // Chanting the rhyme, a syllable a beat.
      const vowel = VOWELS[Math.floor(b) % 3 === 0 ? 0 : Math.floor(b) % 3 === 1 ? 3 : 4];
      e[F.happy] = Math.max(e[F.happy], 0.7 * k);
      e[vowel] = Math.max(e[vowel], 0.35 * Math.max(0, Math.cos(Math.PI * (b - Math.round(b)))) ** 2 * k);
      break;
    }
    case "rps": {
      // "Rock, paper, scissors…" on the pumps, then a bright look at the hands.
      const shown = smooth((t - RPS_REVEAL + 0.1) / 0.2);
      const count = Math.round(t / 0.45);
      if (shown < 1 && count < 3) {
        const vowel = VOWELS[count === 0 ? 4 : count === 1 ? 0 : 3];
        e[vowel] = Math.max(e[vowel], 0.4 * accent(t, count * 0.45, 0.1));
      }
      e[F.oh] = Math.max(e[F.oh], 0.35 * shown * Math.exp(-Math.max(0, t - RPS_REVEAL) * 3));
      e[F.happy] = Math.max(e[F.happy], 0.3 + 0.3 * shown);
      break;
    }
    case "highFive": {
      const slap = accent(t, HIGH_FIVE_SLAP + 0.1, 0.25);
      e[F.happy] = Math.max(e[F.happy], smooth(t / 0.3) * (1 - smooth((t - 1.2) / 0.3)) * 0.6 + 0.4 * slap);
      e[F.aa] = Math.max(e[F.aa], 0.45 * slap);
      break;
    }
    case "clap":
      e[F.happy] = Math.max(e[F.happy], k);
      e[F.aa] = Math.max(e[F.aa], 0.25 * k);
      break;
    case "listen":
      e[F.relaxed] = Math.max(e[F.relaxed], 0.35 * smooth(t / 0.6));
      e[F.happy] = Math.max(e[F.happy], 0.2 * smooth(t / 0.6));
      break;
    case "embrace":
      // Eyes closed in a smile.
      e[F.happy] = Math.max(e[F.happy], 0.9 * smooth(t / 0.8));
      e[F.relaxed] = Math.max(e[F.relaxed], 0.2 * smooth(t / 0.8));
      break;
    case "cheekKiss": {
      const A = CHEEK_KISS_AT;
      if (m.variant === KISS_RECEIVER) {
        const surprise = accent(t, A + 0.12, 0.18);
        const after = between(t, A + 0.2, A + 0.45);
        e[F.relaxed] = Math.max(e[F.relaxed], 0.35 * smooth(t / 0.4) * (1 - after));
        e[F.surprised] = Math.max(e[F.surprised], 0.45 * surprise);
        e[F.happy] = Math.max(e[F.happy], 0.75 * after);
        e[F.blush] = Math.max(e[F.blush], between(t, A - 0.02, A + 0.25) * (1 - between(t, 2.0, 2.4)));
      } else {
        const close = between(t, A - 0.3, A - 0.12) * (1 - between(t, A + 0.12, A + 0.3));
        const giggle = between(t, A + 0.3, A + 0.5) * (1 - between(t, 1.9, 2.3));
        e[F.happy] = Math.max(e[F.happy], 0.45 * smooth(t / 0.3) * (1 - close), 0.95 * giggle);
        e[F.blink] = Math.max(e[F.blink], 0.9 * close);
        e[F.ou] = Math.max(e[F.ou], 0.45 * close);
        e[F.ih] = Math.max(e[F.ih], 0.3 * giggle * (0.5 + 0.5 * Math.sin(t * 18)));
        e[F.blush] = Math.max(e[F.blush], 0.4 * giggle);
      }
      break;
    }
    case "petCat":
      e[F.happy] = Math.max(e[F.happy], 0.55 * smooth(t / 0.7));
      e[F.relaxed] = Math.max(e[F.relaxed], 0.3 * smooth(t / 0.7));
      break;
    default:
      // The other dances: bright and happy, singing a little now and then.
      e[F.happy] = Math.max(e[F.happy], 0.85 * k);
      e[F.aa] = Math.max(e[F.aa], 0.15 * onBeat(b) * k * (u >= 4 ? 1 : 0));
      break;
  }
}

// ------------------------------------------------------------ expressions

/** Weights a mood asks for, and a little body language to go with it. */
function mood(p: PoseTarget, m: Motion): void {
  const e = p.face;
  const busy = m.gesture !== "none";
  switch (m.mood) {
    case "happy":
      e[F.happy] = 1;
      if (!busy) add(p, "head", 0, 0, 0.05 * Math.sin(m.time * 2.6));
      break;
    case "relaxed":
      e[F.relaxed] = 0.85;
      break;
    case "surprised":
      e[F.surprised] = 1;
      add(p, "leftShoulder", 0, 0, 0.08);
      add(p, "rightShoulder", 0, 0, -0.08);
      add(p, "spine", -0.04, 0, 0);
      if (!busy) p.curl.fill(0.08);
      break;
    case "angry":
      e[F.angry] = 1;
      add(p, "head", 0.06, 0, 0);
      if (!busy) p.curl.fill(0.8);
      break;
    case "sad":
      e[F.sad] = 0.9;
      add(p, "head", 0.14, 0, 0);
      add(p, "spine", 0.05, 0, 0);
      add(p, "leftShoulder", 0, 0, -0.04);
      add(p, "rightShoulder", 0, 0, 0.04);
      break;
    case "sleepy":
      // Heavy eyelids, a soft face, now and then a yawn.
      e[F.relaxed] = 0.35;
      e[F.blink] = m.eyesClosed ? 1 : 0.5;
      if (!m.eyesClosed && !busy) {
        const y = (m.time % 9) / 9;
        const yawn = y > 0.78 ? Math.sin(((y - 0.78) / 0.22) * Math.PI) : 0;
        e[F.aa] = Math.max(e[F.aa], 0.75 * yawn);
        e[F.blink] = Math.max(e[F.blink], 0.5 + 0.5 * yawn);
        add(p, "head", -0.12 * yawn, 0, 0);
      }
      break;
    default:
      break;
  }
  if (m.gesture === "talk") {
    // A new mouth shape every syllable, picked pseudo-randomly but
    // deterministically, with short pauses between words.
    const k = m.gestureTime * 8.5;
    const syllable = Math.floor(k);
    const phase = k - syllable;
    const word = (syllable * 0.6180339) % 1;
    const open = word > 0.82 ? 0 : Math.sin(phase * Math.PI) * (0.45 + 0.4 * ((syllable * 0.7548776) % 1));
    const vowel = Math.floor(((syllable * 0.5698403) % 1) * 5);
    e[VOWELS[vowel]] = Math.max(0, open);
  }
  if (m.gesture === "stretch" && m.gestureTime < 1.9) {
    // A yawn.
    const k = smooth(m.gestureTime / 0.6) * (1 - smooth((m.gestureTime - 1.3) / 0.6));
    e[F.aa] = Math.max(e[F.aa], 0.8 * k);
    e[F.blink] = Math.max(e[F.blink], 0.75 * k);
  }
}

/**
 * The pose a motion asks for, written into `out`. `look.side` is -1 … 1
 * (pointer to the screen left … right of the body) and `look.height` the
 * pointer's angle above the shoulder, both from the body's last frame.
 */
export function targetPose(
  m: Motion, look: { side: number; height: number }, P: Proportions = DEFAULT_PROPORTIONS, out = new PoseTarget(),
): PoseTarget {
  const p = out;
  p.reset();
  switch (m.base) {
    case "walk":
      walk(p, m, P);
      break;
    case "sit":
      sit(p, m, P);
      break;
    case "floorSit":
      floorSit(p, m, P);
      break;
    case "air":
      air(p, m);
      break;
    case "dangle":
      dangle(p, m);
      break;
    case "peek":
      peek(p, m);
      break;
    default:
      stand(p, m);
      break;
  }
  if (m.base === "stand" || m.base === "walk" || m.base === "peek") crouch(p, m.crouch);
  gesture(p, m, look, P);
  mood(p, m);
  if (p.soft) idleFace(p, m);
  if (PERSONA.has(m.gesture)) personaFace(p, m, look);
  if (MEAL.has(m.gesture)) mealFace(p, m);
  if (MOVES.has(m.gesture)) moveFace(p, m);
  p.yaw = m.facing;
  // Knees up is seen from the side, never straight on.
  if (m.base === "floorSit") p.yaw = (Math.sign(m.facing) || 1) * Math.max(0.95, Math.abs(m.facing));
  return p;
}
