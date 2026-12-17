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

import type { Gesture, Motion } from "../types";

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
}

export const DEFAULT_PROPORTIONS: Proportions = { thigh: 0.23, shin: 0.23, sole: 0.045, seatDrop: 0.05, head: 0.15, toe: 0.07 };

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
  /** ARM_REACH: which way the elbow points (body space). */
  readonly pole = new Float64Array(3);
  /** Forearm roll in radians; positive turns the palm down (pronation). */
  twist = 0;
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

  reset(): void {
    this.rot.fill(0);
    this.has.fill(0);
    for (const a of this.arms) {
      a.mode = ARM_ROTATE;
      a.twist = 0;
    }
    this.curl.fill(0.35);
    this.digits.fill(NaN);
    this.spread.fill(0);
    this.hips.fill(0);
    this.anchor = "feet";
    this.yaw = 0;
    this.roll = 0;
    this.follow = 9;
    this.face.fill(0);
    this.headTrack = 0.55;
    this.soft = false;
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
 */
function reachArm(
  p: PoseTarget, side: 0 | 1, landmark: BoneName,
  ox: number, oy: number, oz: number, px: number, py: number, pz: number, twist = 0,
): void {
  const a = p.arms[side];
  const m = side === 0 ? 1 : -1;
  a.mode = ARM_REACH;
  a.landmark = side === 0 ? landmark : MIRROR[landmark];
  a.offset[0] = m * ox;
  a.offset[1] = oy;
  a.offset[2] = oz;
  put(a.pole, m * px, py, pz);
  a.twist = twist;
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
  p.hips[0] = 0.008 * shift;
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
  p.yaw = m.facing;
  // Knees up is seen from the side, never straight on.
  if (m.base === "floorSit") p.yaw = (Math.sign(m.facing) || 1) * Math.max(0.95, Math.abs(m.facing));
  return p;
}
