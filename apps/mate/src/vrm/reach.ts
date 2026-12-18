// Reaching a point with an arm (0.1.63): two-bone IK for the upper arm and
// forearm, and where the wrist must go for the palm to land on a point.
// Plain numbers, no three.js, so it runs anywhere (the tests run it in node).
//
// Used for hands that touch another companion's: pat-a-cake and high fives.
// Two windows draw two bodies, so both reach for one point on the screen
// that they agree on (see social.ts `palmsMeet`); each body turns it into
// her own space and solves her arm for it here.

/** Scratch for the solver; never held across calls. */
const N = new Float64Array(3);

function normalize(o: Float64Array, i = 0): number {
  const n = Math.hypot(o[i], o[i + 1], o[i + 2]);
  if (n > 1e-12) {
    o[i] /= n;
    o[i + 1] /= n;
    o[i + 2] /= n;
  }
  return n;
}

/**
 * Two-bone IK. From the root (shoulder) to the target `d` (dx, dy, dz),
 * with bone lengths `a` (upper arm) and `b` (forearm), the elbow bending
 * toward the pole (px, py, pz: down and out for an arm, kept perpendicular
 * to the reach). Writes the upper bone's unit direction into out[0..2] and
 * the lower bone's into out[3..5]. Returns true when the end lands on the
 * target; out of reach the arm points straight at it (false), and closer
 * than |a - b| the elbow folds as far as it can (false).
 */
export function twoBone(
  dx: number, dy: number, dz: number, a: number, b: number,
  px: number, py: number, pz: number, out: Float64Array,
): boolean {
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-9) {
    // On the shoulder itself: hang the arm down the pole, the forearm folded back up.
    out[0] = 0;
    out[1] = -1;
    out[2] = 0;
    out[3] = 0;
    out[4] = 1;
    out[5] = 0;
    return false;
  }
  const ux = dx / dist;
  const uy = dy / dist;
  const uz = dz / dist;
  if (dist >= a + b) {
    // Out of reach: straight toward the point.
    out[0] = out[3] = ux;
    out[1] = out[4] = uy;
    out[2] = out[5] = uz;
    return dist <= (a + b) * (1 + 1e-9);
  }
  const near = Math.abs(a - b);
  const d = Math.max(near + 1e-6, dist);
  const cosA = Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d)));
  const sinA = Math.sqrt(1 - cosA * cosA);
  // The pole, without its part along the reach; straight down (then back) when it is along it.
  N[0] = px;
  N[1] = py;
  N[2] = pz;
  let k = N[0] * ux + N[1] * uy + N[2] * uz;
  N[0] -= k * ux;
  N[1] -= k * uy;
  N[2] -= k * uz;
  if (N[0] * N[0] + N[1] * N[1] + N[2] * N[2] < 1e-10) {
    N[0] = 0;
    N[1] = -1;
    N[2] = 0;
    k = -uy;
    N[0] -= k * ux;
    N[1] -= k * uy;
    N[2] -= k * uz;
    if (N[0] * N[0] + N[1] * N[1] + N[2] * N[2] < 1e-10) {
      N[0] = 0;
      N[1] = 0;
      N[2] = -1;
      k = -uz;
      N[0] -= k * ux;
      N[1] -= k * uy;
      N[2] -= k * uz;
    }
  }
  normalize(N);
  out[0] = ux * cosA + N[0] * sinA;
  out[1] = uy * cosA + N[1] * sinA;
  out[2] = uz * cosA + N[2] * sinA;
  // Elbow to the target (or as near as the fold allows).
  out[3] = ux * d - a * out[0];
  out[4] = uy * d - a * out[1];
  out[5] = uz * d - a * out[2];
  normalize(out, 3);
  return dist >= near;
}

/**
 * Where the wrist goes so the middle of the palm lands on (x, y, z): the
 * palm facing `n` (nx, ny, nz), the fingers about along `f` (fx, fy, fz,
 * made perpendicular to the palm's facing). The palm's middle lies `along`
 * up the fingers from the wrist and `out` in front of it (half the hand's
 * thickness). Writes the wrist into out[0..2], the palm's facing into
 * out[3..5] and the fingers' way into out[6..8], both unit length.
 */
export function wristFor(
  x: number, y: number, z: number, nx: number, ny: number, nz: number,
  fx: number, fy: number, fz: number, along: number, out: number, o: Float64Array,
): void {
  o[3] = nx;
  o[4] = ny;
  o[5] = nz;
  if (normalize(o, 3) < 1e-12) {
    o[3] = 1;
    o[4] = 0;
    o[5] = 0;
  }
  const k = fx * o[3] + fy * o[4] + fz * o[5];
  o[6] = fx - k * o[3];
  o[7] = fy - k * o[4];
  o[8] = fz - k * o[5];
  if (normalize(o, 6) < 1e-9) {
    // Fingers along the facing: up instead (or forward, facing up or down).
    const up = Math.abs(o[4]) < 0.9;
    o[6] = up ? -o[4] * o[3] : -o[5] * o[3];
    o[7] = up ? 1 - o[4] * o[4] : -o[5] * o[4];
    o[8] = up ? -o[4] * o[5] : 1 - o[5] * o[5];
    normalize(o, 6);
  }
  o[0] = x - o[3] * out - o[6] * along;
  o[1] = y - o[4] * out - o[7] * along;
  o[2] = z - o[5] * out - o[8] * along;
}

/**
 * The thumb side of an open hand whose palm faces `n` with its fingers
 * along `f` (both unit and perpendicular): what `ArmGoal.holdDir` asks for to
 * turn the hand so (the body's hand rig: at rest the left hand's fingers
 * point out of her left side, its thumb forward and its palm down; the
 * right hand mirrors it). `side` 0 her left hand, 1 her right.
 */
export function thumbFor(side: 0 | 1, nx: number, ny: number, nz: number, fx: number, fy: number, fz: number, o: Float64Array, i = 0): void {
  const s = side === 0 ? 1 : -1;
  o[i] = s * (ny * fz - nz * fy);
  o[i + 1] = s * (nz * fx - nx * fz);
  o[i + 2] = s * (nx * fy - ny * fx);
}
