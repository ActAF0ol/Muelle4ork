// 0.1.63, palms that meet: in pat-a-cake and high fives two women's hands
// touch. Each is drawn in her own window, so both windows reach for one spot
// on the screen (social.ts `palmsMeet`, as Motion.contact), whatever their
// sizes; the pose puts the palms there on the contact beats, and the body's
// two-bone IK (vrm/reach.ts) lands the palm on it. Kuro plays as before.

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { world as W } from "./support/load.mjs";

const { Group, screen, social } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];

// The pose and the IK are plain TypeScript (no three.js): bundled like the test world.
const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");
const bundled = await build({
  stdin: {
    contents: [
      'export { targetPose, PoseTarget } from "./src/vrm/poses.ts";',
      'export { twoBone, wristFor, thumbFor } from "./src/vrm/reach.ts";',
      'export { restingMotion, DANCE_BPM, HIGH_FIVE_SLAP } from "./src/types.ts";',
    ].join("\n"),
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  write: false,
  logLevel: "silent",
});
const P = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

/** Two companions on one floor, each with her own settings (`own[i]`, e.g. her size), the pointer out of the way. */
async function group(kinds = ["vrm", "vrm"], own = [], seed = 7) {
  const g = new Group({
    screens: ONE(),
    members: kinds.map((kind, i) => ({ kind, settings: own[i] })),
    settings: { play: false, hop: false },
    seed,
  });
  await g.start(kinds.map((_, i) => ({ screen: 0, across: 0.3 + 0.4 * i })));
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1.5);
  return g;
}

/** Motion.contact on screen (it is in window CSS pixels, like `look`). */
const onScreen = (w) => {
  const c = w.motion.contact;
  return c && { x: w.box.x + c.x * w.in.scale, y: w.box.y + c.y * w.in.scale, size: c.size * w.in.scale };
};

for (const [label, own] of [
  ["the same size", []],
  ["different sizes", [{ size: 0.3 }, { size: 0.42 }]],
]) {
  test(`pat-a-cake and the high five, ${label}: both windows reach for the same spot`, async () => {
    const g = await group(["vrm", "vrm"], own);
    const { a, b } = g;
    if (own.length) assert.ok(b.H > a.H * 1.3, `heights ${a.H} and ${b.H}`);
    assert.ok(a.brain.play("pattyCake"), "she asks");
    await g.until(() => a.motion.gesture === "pattyCake" && b.motion.gesture === "pattyCake", 20, "both playing");
    const short = Math.min(a.H, b.H);
    const floor = a.pos.y;
    let pat = null;
    for (let i = 0; i < 90; i++) {
      await g.tick();
      if (a.motion.gesture !== "pattyCake") break;
      const ca = onScreen(a);
      const cb = onScreen(b);
      assert.ok(ca && cb, "a spot in both windows");
      assert.ok(Math.abs(ca.x - cb.x) < 0.5 && Math.abs(ca.y - cb.y) < 0.5, `the same spot (${ca.x},${ca.y} and ${cb.x},${cb.y})`);
      assert.ok(Math.abs(ca.size - short) < 0.5 && Math.abs(cb.size - short) < 0.5, "sized by the shorter one");
      pat = ca;
    }
    assert.ok(pat, "pat-a-cake went on");
    // Between them, each reaching as far for her own size; about the shorter one's chest.
    assert.ok(a.pos.x < pat.x && pat.x < b.pos.x, "between them");
    const ra = (pat.x - a.pos.x) / a.H;
    const rb = (b.pos.x - pat.x) / b.H;
    assert.ok(Math.abs(ra - rb) < 0.01 && ra > 0.15 && ra < 0.25, `each reaches ${ra.toFixed(3)} and ${rb.toFixed(3)} of her height`);
    const up = (floor - pat.y) / short;
    assert.ok(up > 0.6 && up < 0.9, `at ${up.toFixed(2)} of the shorter one's height`);
    await g.until(() => a.motion.gesture === "highFive" && b.motion.gesture === "highFive", 15, "the high five");
    await g.tick();
    const fa = onScreen(a);
    const fb = onScreen(b);
    assert.ok(fa && fb && Math.abs(fa.x - fb.x) < 0.5 && Math.abs(fa.y - fb.y) < 0.5, "the same spot for the high five");
    assert.ok(Math.abs(fa.x - pat.x) < 1 && fa.y < pat.y - 0.05 * short, "higher up, in the same place across");
    await g.until(() => !a.in.social.session && !b.in.social.session, 10, "the end");
    await g.tick();
    assert.ok(!a.motion.contact && !b.motion.contact, "no spot after the game");
    g.assertClean();
  });
}

test("with Kuro: no spot, the woman's hands go to him as before", async () => {
  const g = await group(["vrm", "cat"]);
  const [a, k] = g.worlds;
  assert.ok(a.brain.play("pattyCake"), "she asks");
  await g.until(() => a.motion.gesture === "pattyCake", 20, "playing");
  for (let i = 0; i < 30; i++) {
    await g.tick();
    assert.ok(!a.motion.contact && !k.motion.contact);
  }
  // Both turned to each other as before 0.1.63 (FACE_PARTNER), Kuro too: not the women's wider turn.
  await g.run(0.6);
  assert.equal(k.motion.gesture, "pattyCake");
  for (const [w, who] of [[a, "she"], [k, "Kuro"]]) {
    const turn = Math.abs(w.motion.facing);
    assert.ok(turn > 0.55 && turn < 0.8, `${who} turns ${w.motion.facing.toFixed(2)}`);
  }
  g.assertClean();
});

test("one more than twice the other's height: no spot (their hands can't meet), spaced as before", async () => {
  const g = await group(["vrm", "vrm"], [{ size: 0.2 }, { size: 0.5 }]);
  const { a, b } = g;
  assert.ok(b.H > 2 * a.H, `heights ${a.H} and ${b.H}`);
  assert.ok(a.brain.play("pattyCake"), "she asks");
  await g.until(() => a.motion.gesture === "pattyCake" && b.motion.gesture === "pattyCake", 25, "both playing");
  const meet = a.in.social.session.meet;
  assert.ok(Math.abs(meet.x1 - meet.x0) >= 0.5 * b.H, "spaced for the taller one");
  for (let i = 0; i < 30; i++) {
    await g.tick();
    assert.ok(!a.motion.contact && !b.motion.contact);
  }
  g.assertClean();
});

test("palmsMeet: the same spot from either side, split by height, none without heights", () => {
  const meet = { on: "floor", screen: 0, window: 0, y: 900, x0: 500, x1: 650 };
  const c = social.palmsMeet(meet, 360, 360);
  assert.deepEqual({ ...c }, { x: 575, y: 900 - 0.7 * 360, size: 360 });
  // Mirrored: the invited one on the left.
  const m = social.palmsMeet({ ...meet, x0: 650, x1: 500 }, 360, 360);
  assert.equal(m.x, 575);
  // Different sizes: the taller one reaches further; a little higher than the shorter one alone would.
  const d = social.palmsMeet(meet, 300, 450);
  assert.ok(Math.abs((d.x - 500) / 300 - (650 - d.x) / 450) < 1e-9);
  assert.equal(d.size, 300);
  assert.ok(900 - d.y > 0.7 * 300 && 900 - d.y < 0.7 * 450);
  // A high five meets higher.
  assert.ok(social.palmsMeet(meet, 300, 450, true).y < d.y);
  // Written into the given object.
  const out = { x: 0, y: 0, size: 0 };
  assert.equal(social.palmsMeet(meet, 300, 450, false, out), out);
  assert.equal(social.palmsMeet(meet, 0, 450), null);
  assert.equal(social.palmsMeet(meet, 200, 450), null, "more than PALMS_RATIO apart");
  assert.equal(social.palmsMeet({ ...meet, x1: NaN }, 300, 300), null);
});

/** Where the two bones end, from the root. */
function ends(out, a, b) {
  const e = [out[0] * a, out[1] * a, out[2] * a];
  return { e, w: [e[0] + out[3] * b, e[1] + out[4] * b, e[2] + out[5] * b] };
}
const len = (v) => Math.hypot(v[0], v[1], v[2]);

test("two-bone IK: the end lands on a reachable point, the elbow toward the pole", () => {
  const out = new Float64Array(6);
  const a = 0.13;
  const b = 0.125;
  const pole = [0.3, -1, -0.2];
  for (const t of [
    [0.15, 0.05, 0.1],
    [0.2, -0.05, 0.02],
    [0.05, 0.12, 0.14],
    [-0.1, -0.15, 0.05],
    [0.0, 0.0, 0.2],
  ]) {
    assert.equal(P.twoBone(t[0], t[1], t[2], a, b, pole[0], pole[1], pole[2], out), true, `reaches ${t}`);
    assert.ok(Math.abs(len(out.subarray(0, 3)) - 1) < 1e-9 && Math.abs(len(out.subarray(3, 6)) - 1) < 1e-9, "unit bones");
    const { e, w } = ends(out, a, b);
    assert.ok(Math.hypot(w[0] - t[0], w[1] - t[1], w[2] - t[2]) < 1e-6, `lands on ${t}`);
    // The elbow is off the line toward the pole.
    const d = len(t);
    const u = t.map((x) => x / d);
    const along = e[0] * u[0] + e[1] * u[1] + e[2] * u[2];
    const off = e.map((x, i) => x - along * u[i]);
    assert.ok(off[0] * pole[0] + off[1] * pole[1] + off[2] * pole[2] > 0, "elbow toward the pole");
  }
});

test("two-bone IK: out of reach the arm points straight at it; awkward cases stay finite", () => {
  const out = new Float64Array(6);
  assert.equal(P.twoBone(0.3, 0.2, 0.1, 0.13, 0.125, 0, -1, 0, out), false);
  const d = Math.hypot(0.3, 0.2, 0.1);
  const u = [0.3 / d, 0.2 / d, 0.1 / d];
  for (let i = 0; i < 3; i++) {
    assert.ok(Math.abs(out[i] - u[i]) < 1e-12 && Math.abs(out[3 + i] - u[i]) < 1e-12, "straight toward the point");
  }
  // Right at full length: lands (straight).
  assert.equal(P.twoBone(0.255, 0, 0, 0.13, 0.125, 0, -1, 0, out), true);
  // Nearer than the bones allow: folds as far as it can.
  assert.equal(P.twoBone(0.001, 0, 0, 0.13, 0.1, 0, -1, 0, out), false);
  // The pole along the reach, or on the shoulder itself.
  P.twoBone(0, -0.2, 0, 0.13, 0.125, 0, -1, 0, out);
  P.twoBone(0, 0, 0, 0.13, 0.125, 0, -1, 0, out);
  P.twoBone(0, 0.2, 0, 0.13, 0.125, 0, 1, 0, out);
  assert.ok(out.every(Number.isFinite));
  const { w } = ends(out, 0.13, 0.125);
  assert.ok(Math.hypot(w[0], w[1] - 0.2, w[2]) < 1e-6, "still lands with the pole along the reach");
});

test("wristFor and thumbFor: the palm's middle on the point, facing as asked, the thumb up for a palm facing right", () => {
  const o = new Float64Array(9);
  P.wristFor(1, 2, 3, 2, 0, 0.2, 0.1, 1, 0, 0.03, 0.01, o);
  const n = o.subarray(3, 6);
  const f = o.subarray(6, 9);
  assert.ok(Math.abs(len(n) - 1) < 1e-12 && Math.abs(len(f) - 1) < 1e-12);
  assert.ok(Math.abs(n[0] * f[0] + n[1] * f[1] + n[2] * f[2]) < 1e-12, "fingers across the palm");
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(o[i] + n[i] * 0.01 + f[i] * 0.03 - [1, 2, 3][i]) < 1e-12);
  // Fingers along the facing: up instead.
  P.wristFor(0, 0, 0, 1, 0, 0, 1, 0, 0, 0.03, 0.01, o);
  assert.ok(o.every(Number.isFinite) && Math.abs(o[7] - 1) < 1e-9);
  // Her left hand, palm to screen right, fingers up: thumb toward the viewer; her right hand mirrors it.
  const t = new Float64Array(3);
  P.thumbFor(0, 1, 0, 0, 0, 1, 0, t);
  assert.deepEqual([...t], [0, 0, 1]);
  P.thumbFor(1, -1, 0, 0, 0, 1, 0, t);
  assert.deepEqual([...t].map((x) => x + 0), [0, 0, 1]);
});

test("the pose: palms on the spot on beats 2, 4, 6 and 8 and at the slap, the beat timing unchanged", () => {
  const BPS = P.DANCE_BPM / 60;
  assert.equal(P.DANCE_BPM, 116, "pat-a-cake's tempo");
  const m = P.restingMotion();
  m.gesture = "pattyCake";
  m.facing = 0.9;
  m.look = { x: 300, y: 80 };
  m.contact = { x: 260, y: 200, size: 400 };
  const look = { side: 1, height: 0 };
  const p = new P.PoseTarget();
  const touch = (t) => {
    m.gestureTime = t;
    P.targetPose(m, look, undefined, p);
    return [p.arms[0].touch, p.arms[1].touch];
  };
  // Beat 1 (t = 0), 3, 5, 7: her own clap. 2: both palms; 4: right across; 6: left across; 8: both.
  const expect = [
    [0, 0],
    [1, 1],
    [0, 0],
    [0, 1],
    [0, 0],
    [1, 0],
    [0, 0],
    [1, 1],
  ];
  for (let beat = 0; beat < 16; beat++) {
    const t = beat / BPS + 0.05;
    assert.deepEqual(touch(t), expect[beat % 8], `beat ${beat + 1}`);
    for (const side of [0, 1]) {
      const a = p.arms[side];
      if (a.touch > 0) {
        assert.ok(Math.abs(a.touchX - 260) <= 0.05 * 400 && Math.abs(a.touchY - 200) <= 0.05 * 400, "at the spot");
        assert.ok(a.palm[0] > 0.9, "the palm faces her partner (on screen right)");
        assert.ok(a.palmFingers[1] > 0.9, "fingers up");
      }
    }
  }
  // The hands leave a contact and travel to the next between 0.3 and 0.9 of a beat, as before.
  assert.deepEqual(touch(1.2 / BPS), [1, 1]);
  assert.deepEqual(touch(1.95 / BPS), [0, 0]);
  // Without a spot (Kuro), nothing touches.
  m.contact = null;
  for (let beat = 0; beat < 8; beat++) assert.deepEqual(touch(beat / BPS + 0.05), [0, 0]);

  m.gesture = "highFive";
  m.contact = { x: 260, y: 150, size: 400 };
  const S = P.HIGH_FIVE_SLAP;
  assert.equal(S, 0.6, "the slap's time");
  const [hl, hr] = touch(S);
  assert.ok(hl === 1 && hr === 0, "her hand on her partner's side, on the spot at the slap");
  assert.ok(p.arms[0].touchX === 260 && p.arms[0].touchY === 150);
  assert.deepEqual(touch(0.2), [0, 0], "not before the swing");
  assert.deepEqual(touch(1.2), [0, 0], "nor after the bounce");
});
