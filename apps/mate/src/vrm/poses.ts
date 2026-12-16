// Procedural poses for a VRM humanoid. Angles are radians on the normalized
// rig, in VRM 1.0 terms: the model faces +Z, its left side is +X.
//
//   upper arms  z: left < 0 / right > 0 lowers the arm; x < 0 swings it forward
//   lower arms  y: left < 0 / right > 0 bends the elbow forward
//   upper legs  x < 0 lifts the thigh forward; z: left > 0 / right < 0 spreads
//   lower legs  x > 0 bends the knee
//   feet        x > 0 points the toes down
//   spine/head  x > 0 leans or nods forward; head y > 0 turns toward screen right;
//               z > 0 tilts toward screen left

import type { Motion } from "../types";

export type Euler3 = [number, number, number];

/** What rests on the window's anchor point. `floor` is whichever of seat or soles is lower. */
export type Anchor = "feet" | "seat" | "grip" | "floor";

export interface PoseTarget {
  bones: Map<string, Euler3>;
  /**
   * Directions for arm bones, in body space (x toward the model's left, y up,
   * z forward). An aimed upper arm points along its vector; an aimed lower arm
   * points along its own, whatever the upper arm does.
   */
  aims: Map<string, Euler3>;
  /** 0 open … 1 fist. */
  curl: number;
  /** Hips offset in units of the character's height. */
  hips: Euler3;
  anchor: Anchor;
  /** Whole-body turn about the vertical axis. */
  yaw: number;
  /** Whole-body roll about the grip (dangling). */
  roll: number;
  /** How quickly the body follows this pose (per second). */
  follow: number;
  expressions: Map<string, number>;
  /** 0 … 1, how much the head turns toward the look target. */
  headTrack: number;
}

const TAU = Math.PI * 2;

function pose(): PoseTarget {
  return {
    bones: new Map(),
    aims: new Map(),
    curl: 0.35,
    hips: [0, 0, 0],
    anchor: "feet",
    yaw: 0,
    roll: 0,
    follow: 9,
    expressions: new Map(),
    headTrack: 0.55,
  };
}

function set(p: PoseTarget, bone: string, x: number, y: number, z: number): void {
  p.bones.set(bone, [x, y, z]);
  p.aims.delete(bone);
}

/** Points an arm bone along a body-space direction (see `aims`). */
function aim(p: PoseTarget, bone: string, x: number, y: number, z: number): void {
  const n = Math.hypot(x, y, z) || 1;
  p.aims.set(bone, [x / n, y / n, z / n]);
  p.bones.delete(bone);
}

/** Aims both arms, mirrored: vectors are given for the left arm. */
function aimArms(p: PoseTarget, upper: Euler3, lower: Euler3): void {
  aim(p, "leftUpperArm", upper[0], upper[1], upper[2]);
  aim(p, "rightUpperArm", -upper[0], upper[1], upper[2]);
  aim(p, "leftLowerArm", lower[0], lower[1], lower[2]);
  aim(p, "rightLowerArm", -lower[0], lower[1], lower[2]);
}

function add(p: PoseTarget, bone: string, x: number, y: number, z: number): void {
  const now = p.bones.get(bone) ?? [0, 0, 0];
  p.bones.set(bone, [now[0] + x, now[1] + y, now[2] + z]);
}

/** Arms hanging relaxed, mirrored. `lift` raises both, `forward` swings them. */
function arms(p: PoseTarget, down: number, forward: number, elbow: number): void {
  set(p, "leftUpperArm", forward, 0, -down);
  set(p, "rightUpperArm", forward, 0, down);
  set(p, "leftLowerArm", 0, -elbow, 0);
  set(p, "rightLowerArm", 0, elbow, 0);
  set(p, "leftHand", 0, 0, -0.08);
  set(p, "rightHand", 0, 0, 0.08);
}

function legs(p: PoseTarget, thighL: number, thighR: number, kneeL: number, kneeR: number, spread = 0.03): void {
  set(p, "leftUpperLeg", thighL, 0, spread);
  set(p, "rightUpperLeg", thighR, 0, -spread);
  set(p, "leftLowerLeg", kneeL, 0, 0);
  set(p, "rightLowerLeg", kneeR, 0, 0);
  // Keep the soles roughly level whatever the thigh and knee do.
  set(p, "leftFoot", -(thighL + kneeL) * 0.85, 0, -spread);
  set(p, "rightFoot", -(thighR + kneeR) * 0.85, 0, spread);
}

function breathe(p: PoseTarget, t: number, depth = 1): void {
  const b = Math.sin((t * TAU) / 3.8) * depth;
  add(p, "spine", 0.012 * b, 0, 0);
  add(p, "chest", -0.02 * b, 0, 0);
  add(p, "upperChest", -0.012 * b, 0, 0);
  add(p, "leftShoulder", 0, 0, 0.018 * b);
  add(p, "rightShoulder", 0, 0, -0.018 * b);
}

function stand(p: PoseTarget, m: Motion): void {
  const t = m.time;
  // A slow weight shift from foot to foot, with the head drifting a little.
  const shift = Math.sin((t * TAU) / 7.5);
  const drift = Math.sin((t * TAU) / 11 + 1.3);
  arms(p, 1.36 + 0.02 * Math.sin((t * TAU) / 3.8), -0.08, 0.3);
  legs(p, -0.02 - 0.03 * shift, -0.02 + 0.03 * shift, 0.05 + 0.05 * Math.max(0, shift), 0.05 + 0.05 * Math.max(0, -shift));
  p.hips = [0.006 * shift, 0, 0];
  set(p, "hips", 0, 0.03 * drift, -0.025 * shift);
  set(p, "spine", 0.02, -0.02 * drift, 0.02 * shift);
  set(p, "neck", 0, 0, 0);
  set(p, "head", 0.03, 0.06 * drift, 0.015 * shift);
  breathe(p, t);
}

function walk(p: PoseTarget, m: Motion): void {
  const φ = m.walkPhase;
  const s = Math.sin(φ);
  const c = Math.cos(φ);
  const swing = 0.42;
  // Knee bends while that leg swings forward, straightens as it lands.
  const kneeL = 0.12 + 0.62 * Math.max(0, Math.sin(φ + 1.2));
  const kneeR = 0.12 + 0.62 * Math.max(0, Math.sin(φ + 1.2 + Math.PI));
  legs(p, -swing * s - 0.05, swing * s - 0.05, kneeL, kneeR);
  arms(p, 1.3, 0, 0.35);
  add(p, "leftUpperArm", 0.34 * s, 0, 0);
  add(p, "rightUpperArm", -0.34 * s, 0, 0);
  p.hips = [0, 0.008 * Math.cos(2 * φ), 0];
  set(p, "hips", 0, 0.1 * s, 0.03 * c);
  set(p, "spine", 0.06, -0.12 * s, 0);
  set(p, "head", 0.02, 0.05 * s, 0);
  breathe(p, m.time, 0.5);
  p.follow = 14;
}

function sit(p: PoseTarget, m: Motion): void {
  const t = m.time;
  // Legs kick idly over the edge, out of step with each other.
  const kick = Math.sin(t * 2.1);
  // Knees together (skirts), lower legs kicking a little apart.
  legs(p, -1.52, -1.52, 1.38 + 0.22 * kick, 1.38 - 0.22 * kick, 0.015);
  set(p, "leftFoot", -0.15, 0, 0.04);
  set(p, "rightFoot", -0.15, 0, -0.04);
  // Hands resting on the lap.
  aimArms(p, [0.22, -0.82, 0.53], [-0.2, -0.32, 0.93]);
  p.curl = 0.4;
  set(p, "hips", 0, 0, 0);
  set(p, "spine", 0.1, 0, 0);
  set(p, "chest", 0.04, 0, 0);
  set(p, "head", 0.1, 0.05 * Math.sin((t * TAU) / 9), 0.05 * Math.sin((t * TAU) / 13));
  breathe(p, t);
  p.anchor = "seat";
  p.follow = 7;
}

function floorSit(p: PoseTarget, m: Motion): void {
  const t = m.time;
  // Knees up, arms around them, head resting forward.
  legs(p, -2.25, -2.25, 2.75, 2.75, 0.02);
  set(p, "leftFoot", 0.35, 0, 0);
  set(p, "rightFoot", 0.35, 0, 0);
  aimArms(p, [0.28, -0.5, 0.82], [-0.72, 0.12, 0.68]);
  p.curl = 0.5;
  set(p, "spine", 0.32, 0, 0);
  set(p, "chest", 0.12, 0, 0);
  set(p, "head", m.eyesClosed ? 0.42 : 0.12, 0, m.eyesClosed ? 0.18 : 0);
  breathe(p, t, m.eyesClosed ? 1.6 : 1);
  p.anchor = "floor";
  p.follow = 5;
  p.headTrack = m.eyesClosed ? 0 : 0.4;
}

function air(p: PoseTarget, m: Motion): void {
  const rising = Math.max(0, -m.airLift);
  const falling = Math.max(0, m.airLift);
  // Tucked going up, arms flung up and legs reaching down on the way down.
  legs(p, -0.55 * rising - 0.15 * falling, -0.35 * rising - 0.25 * falling, 0.9 * rising + 0.25, 0.7 * rising + 0.35);
  // Arms out for balance going up, flung overhead coming down.
  const up = -0.35 + 1.05 * falling + 0.2 * rising;
  aimArms(p, [Math.cos(up), Math.sin(up), 0.25], [Math.cos(up + 0.35), Math.sin(up + 0.35), 0.3]);
  p.curl = 0.15;
  set(p, "spine", 0.08 * rising - 0.06 * falling, 0, 0);
  set(p, "head", -0.05 * falling, 0, 0);
  p.follow = 12;
}

function dangle(p: PoseTarget, m: Motion): void {
  const t = m.time;
  // Feet trail the swing; legs kick a little out of step.
  const kick = Math.sin(t * 5.2);
  legs(p, -0.18 + 0.12 * kick, -0.1 - 0.12 * kick, 0.35 + 0.2 * Math.max(0, kick), 0.35 + 0.2 * Math.max(0, -kick));
  aimArms(p, [0.78, -0.42, 0.32], [0.55, -0.05, 0.75]);
  p.curl = 0.2;
  set(p, "leftShoulder", 0, 0, 0.12);
  set(p, "rightShoulder", 0, 0, -0.12);
  set(p, "spine", -0.04, 0, 0);
  set(p, "head", 0.04, 0, -0.35 * m.swing);
  p.anchor = "grip";
  p.roll = m.swing;
  p.follow = 16;
}

function peek(p: PoseTarget, m: Motion): void {
  stand(p, m);
  // Lean in from the edge the body is turned away from.
  const lean = Math.sign(m.facing) || 1;
  set(p, "spine", 0.04, 0, -0.16 * lean);
  set(p, "chest", 0, 0, -0.1 * lean);
  set(p, "head", 0.06, 0, -0.22 * lean);
  p.follow = 6;
}

function crouch(p: PoseTarget, amount: number): void {
  if (amount <= 0) return;
  const thigh = -1.05 * amount;
  const knee = 1.9 * amount;
  legs(p, thigh, thigh, knee, knee, 0.06);
  add(p, "spine", 0.35 * amount, 0, 0);
  add(p, "leftUpperArm", -0.35 * amount, 0, 0.25 * amount);
  add(p, "rightUpperArm", -0.35 * amount, 0, -0.25 * amount);
}

function gesture(p: PoseTarget, m: Motion, look: { side: number; height: number }): void {
  const g = m.gesture;
  const t = m.gestureTime;
  if (g === "none") return;
  const ease = Math.min(1, t / 0.25);
  if (g === "wave") {
    // Right hand up beside the head, forearm swaying side to side.
    const sway = Math.sin(t * 9) * 0.38;
    aim(p, "rightUpperArm", -0.9, -0.15 - 0.6 * (1 - ease), 0.32);
    aim(p, "rightLowerArm", -0.25 + sway, 0.95 * ease - 0.6 * (1 - ease), 0.25);
    set(p, "rightHand", 0, 0, 0);
    p.curl = 0.12;
    add(p, "head", 0, 0, -0.06 * ease);
  } else if (g === "pat") {
    // Shoulders up, head leaning into the hand, hands together at the chest.
    aimArms(p, [0.3, -0.88, 0.36], [-0.68, 0.5, 0.54]);
    p.curl = 0.6;
    set(p, "leftShoulder", 0, 0, 0.12);
    set(p, "rightShoulder", 0, 0, -0.12);
    add(p, "head", 0.08, 0, -0.18 * look.side + 0.05 * Math.sin(t * 3.4));
    add(p, "spine", 0.04, 0, 0.04 * Math.sin(t * 3.4));
    p.headTrack = 0.15;
  } else if (g === "reach") {
    // The arm on the pointer's side points at it, fingers wiggling.
    const angle = Math.max(-0.9, Math.min(1.2, look.height)) * ease - 1.1 * (1 - ease);
    const side = look.side >= 0 ? 1 : -1;
    const dir: Euler3 = [Math.cos(angle) * side, Math.sin(angle), 0.5];
    const arm = side > 0 ? "left" : "right";
    aim(p, `${arm}UpperArm`, dir[0], dir[1], dir[2]);
    aim(p, `${arm}LowerArm`, dir[0], dir[1] + 0.08 * Math.sin(t * 6), dir[2]);
    p.curl = 0.15 + 0.1 * Math.sin(t * 8);
    add(p, "spine", 0, 0, -0.08 * look.side);
  } else if (g === "shy") {
    // Hands to the cheeks, head down.
    aimArms(p, [0.22, -0.72, 0.66], [-0.32, 0.9, 0.3]);
    p.curl = 0.3;
    add(p, "head", 0.22, 0, 0.08 * Math.sin(t * 2.5));
    add(p, "spine", 0.08, 0, 0);
    p.headTrack = 0;
  } else if (g === "stretch") {
    // Both arms up, leaning back, then letting go.
    const k = t < 1.6 ? Math.min(1, t / 0.5) : Math.max(0, 1 - (t - 1.6) / 0.6);
    aimArms(p, [0.3 * k + 0.25 * (1 - k), 0.95 * k - 0.95 * (1 - k), 0.08], [0.12 * k + 0.2 * (1 - k), k - (1 - k), 0.1]);
    p.curl = 0.1;
    add(p, "spine", -0.14 * k, 0, 0);
    add(p, "head", -0.18 * k, 0, 0);
    p.headTrack = 0;
  } else if (g === "cheer") {
    const bounce = Math.abs(Math.sin(t * 7));
    aimArms(p, [0.62, 0.55 + 0.25 * bounce, 0.35], [0.3, 0.95, 0.2]);
    p.curl = 0.8;
  } else if (g === "talk") {
    // One hand raised as if pointing something out.
    aim(p, "leftUpperArm", 0.42, -0.85, 0.32);
    aim(p, "leftLowerArm", 0.12, 0.72, 0.68);
    p.curl = 0.25;
    add(p, "head", 0, 0, 0.05 * Math.sin(t * 2.2));
  }
}

function moodExpressions(p: PoseTarget, m: Motion): void {
  const e = p.expressions;
  switch (m.mood) {
    case "happy":
      e.set("happy", 1);
      break;
    case "relaxed":
      e.set("relaxed", 0.8);
      break;
    case "surprised":
      e.set("surprised", 1);
      break;
    case "angry":
      e.set("angry", 0.85);
      break;
    case "sad":
      e.set("sad", 0.8);
      break;
    case "sleepy":
      e.set("relaxed", 0.5);
      break;
    default:
      break;
  }
  if (m.gesture === "talk") {
    // Mouth shapes cycling as she speaks.
    const k = m.gestureTime * 9;
    e.set("aa", Math.max(0, Math.sin(k)) * 0.6);
    e.set("oh", Math.max(0, Math.sin(k * 0.7 + 1)) * 0.3);
  }
  if (m.gesture === "stretch" && m.gestureTime < 1.8) {
    e.set("aa", 0.7 * Math.min(1, m.gestureTime / 0.6));
  }
}

/**
 * The pose a motion asks for. `look.side` is -1 … 1 (pointer to the screen
 * left … right of the body) and `look.height` the pointer's angle above the
 * shoulder, both from the body's last frame.
 */
export function targetPose(m: Motion, look: { side: number; height: number }): PoseTarget {
  const p = pose();
  switch (m.base) {
    case "walk":
      walk(p, m);
      break;
    case "sit":
      sit(p, m);
      break;
    case "floorSit":
      floorSit(p, m);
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
  if (m.base === "stand" || m.base === "walk") crouch(p, m.crouch);
  gesture(p, m, look);
  moodExpressions(p, m);
  p.yaw = m.facing;
  // Knees up is seen from the side, never straight on.
  if (m.base === "floorSit") p.yaw = (Math.sign(m.facing) || 1) * Math.max(0.95, Math.abs(m.facing));
  return p;
}
