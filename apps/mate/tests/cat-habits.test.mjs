// Kuro's habits (0.1.62), from what the user asked for: "just make the cat
// lovely like a normal cat, playful things like that". The planner
// (src/cat/habits.ts) on its own, seeded, the brain driving her through
// her habits on a fake desktop, and her meal poses (lap, nibble).

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { world as W } from "./support/load.mjs";

// The planner and her poses, bundled with the esbuild that ships with vite (as support/load.mjs does for the world).
const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");
async function load(path) {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL(path, import.meta.url))],
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    write: false,
    logLevel: "silent",
  });
  return import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
}
/** @type {typeof import("../src/cat/habits.ts")} */
const C = await load("../src/cat/habits.ts");
/** @type {typeof import("../src/cat/pose.ts")} */
const P = await load("../src/cat/pose.ts");
const { HABITS, PLAY, LIVELY, PLAY_REACH, PAW_REACH, POUNCE_ROOM, catState, nextHabit, urgent } = C;

const { World, Group, FakeLife, screen } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];

/** A seeded random source (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A state with anything going on, drawn from `r` (overrides on top). */
function anyState(r, over = {}) {
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  return {
    ...catState(),
    pose: pick(["stand", "sit", "rest"]),
    room: 1 + r() * 30,
    pointerDist: pick([Infinity, r() * 0.3, r() * 1.2, r() * 4]),
    pointerStill: r() * 10,
    quickAgo: pick([Infinity, r() * 2, r() * 20]),
    pettedAgo: pick([Infinity, r() * 12]),
    gentle: r() < 0.5,
    wokeAgo: pick([Infinity, r() * 60]),
    stretched: r() < 0.5,
    napIn: pick([Infinity, r() * 80]),
    womanNear: r() < 0.3,
    play: r() < 0.5,
    activity: r(),
    typing: r() < 0.15,
    quiet: r() < 0.15,
    last: pick(["none", ...HABITS, "tilt", "chin"]),
    playedAgo: pick([Infinity, r() * 30]),
    ahead: pick([Infinity, r() * 0.6, r() * 3]),
    ...over,
  };
}

// ------------------------------------------------------------------ the planner

test("planner: nothing at all while the user types", () => {
  const r = rng(1);
  for (let i = 0; i < 2000; i++) {
    const s = anyState(r, { typing: true });
    const p = nextHabit(s, r);
    assert.equal(p.gesture, null, `typing, yet ${p.gesture}`);
    assert.ok(p.pause > 0);
    assert.equal(urgent(s), false);
  }
});

test("planner: no playing unless the play setting is on", () => {
  const r = rng(2);
  for (let i = 0; i < 5000; i++) {
    const s = anyState(r, { play: false });
    const p = nextHabit(s, r);
    assert.ok(!PLAY.includes(p.gesture), `play off, yet ${p.gesture}`);
    assert.equal(urgent(s), false);
  }
});

test("planner: pounces and bats only at a pointer near and quick, and does so when it is", () => {
  const r = rng(3);
  for (let i = 0; i < 5000; i++) {
    const s = anyState(r);
    const p = nextHabit(s, r);
    if (p.gesture === "pounce" || p.gesture === "bat") {
      assert.ok(s.play && s.quickAgo < 1.2 && s.pointerDist < PLAY_REACH, `${p.gesture} at a pointer ${s.pointerDist.toFixed(2)} H away, ${s.quickAgo.toFixed(1)} s after a quick pass`);
      assert.equal(p.at, "pointer");
    }
    if (p.gesture === "pounce") assert.ok(s.ahead >= POUNCE_ROOM, `a pounce with ${s.ahead.toFixed(2)} H of support ahead`);
  }
  // A pointer flicking by close to her: play, aimed at it; batted at mostly when within paw's reach.
  const seen = { pounce: 0, bat: 0 };
  let batClose = 0;
  for (let i = 0; i < 400; i++) {
    const close = i % 2 === 0;
    const s = { ...catState(), quickAgo: 0.2, pointerDist: close ? PAW_REACH * 0.6 : 0.7, pointerStill: 0.1, last: "groom" };
    assert.ok(urgent(s), "worth reacting to at once");
    const p = nextHabit(s, r);
    assert.ok(p.gesture === "pounce" || p.gesture === "bat", `${p.gesture}`);
    seen[p.gesture] += 1;
    if (close && p.gesture === "bat") batClose += 1;
    assert.ok(p.seconds >= 2.5 && p.seconds <= 5.5, `${p.gesture} for ${p.seconds}`);
  }
  assert.ok(seen.pounce > 50 && seen.bat > 50, `${JSON.stringify(seen)}`);
  assert.ok(batClose > 120, `bats ${batClose}/200 at a pointer within reach`);
  // A burst, then a rest: not again right away.
  const after = { ...catState(), quickAgo: 0.2, pointerDist: 0.5, playedAgo: 1.5, last: "pounce" };
  for (let i = 0; i < 200; i++) assert.ok(!PLAY.includes(nextHabit(after, r).gesture));
  // Mid-pounce (her play not over yet): no interrupting it with another.
  assert.equal(urgent({ ...after, playedAgo: -1.2 }), false);
});

test("planner: never a pounce off the end of a window or the screen: a bat, or she just watches", () => {
  const r = rng(13);
  const seen = { bat: 0, none: 0 };
  for (let i = 0; i < 600; i++) {
    const last = ["groom", "bat", "pounce", "none"][i % 4];
    const s = { ...catState(), quickAgo: 0.2, pointerDist: r() * 0.85, pointerStill: 0.1, last, ahead: r() * POUNCE_ROOM * 0.999 };
    const p = nextHabit(s, r);
    assert.notEqual(p.gesture, "pounce", `${s.ahead.toFixed(2)} H of support ahead`);
    if (p.gesture === "bat") {
      seen.bat++;
      assert.notEqual(last, "bat", "not twice running");
    } else {
      assert.equal(p.gesture, null);
      seen.none++;
    }
  }
  assert.ok(seen.bat > 300 && seen.none > 100, JSON.stringify(seen));
  // With room enough she does pounce.
  let pounces = 0;
  for (let i = 0; i < 200; i++) if (nextHabit({ ...catState(), quickAgo: 0.2, pointerDist: 0.7, pointerStill: 0.1, last: "groom", ahead: POUNCE_ROOM }, r).gesture === "pounce") pounces++;
  assert.ok(pounces > 100, `${pounces}/200 pounces with room`);
});

test("planner: kneads before a nap, then settles into a loaf", () => {
  const r = rng(4);
  for (const pose of ["stand", "sit", "rest"]) {
    const s = { ...catState(), pose, napIn: 30, room: 20 };
    assert.equal(nextHabit(s, r).gesture, "knead");
    assert.equal(nextHabit({ ...s, last: "knead" }, r).gesture, "loaf");
  }
  // Far from a nap, kneading is only now and then.
  let knead = 0;
  for (let i = 0; i < 2000; i++) if (nextHabit({ ...catState(), pose: "stand", room: 20 }, r).gesture === "knead") knead++;
  assert.ok(knead < 200, `${knead}/2000 kneads with no nap coming`);
});

test("planner: a big stretch after waking", () => {
  const r = rng(5);
  for (const pose of ["stand", "sit", "rest"]) {
    assert.equal(nextHabit({ ...catState(), pose, wokeAgo: 2, stretched: false, room: 12 }, r).gesture, "catStretch");
  }
  // Already stretched (the brain's waking stretch): a wash, often.
  let groom = 0;
  for (let i = 0; i < 400; i++) if (nextHabit({ ...catState(), wokeAgo: 4, stretched: true, room: 12 }, r).gesture === "groom") groom++;
  assert.ok(groom > 150, `${groom}/400 washes after a nap`);
});

test("planner: petted, she washes; gentle strokes sometimes get her rolling over for more", () => {
  const r = rng(6);
  const count = (over) => {
    const n = {};
    for (let i = 0; i < 1000; i++) {
      const g = nextHabit({ ...catState(), pose: "sit", pettedAgo: 3, room: 12, ...over }, r).gesture ?? "none";
      n[g] = (n[g] ?? 0) + 1;
    }
    return n;
  };
  const gentle = count({ gentle: true });
  const rough = count({ gentle: false });
  assert.ok(gentle.rollOver > 200 && gentle.rollOver < 500, `gentle: ${JSON.stringify(gentle)}`);
  assert.ok(gentle.groom > 300, `gentle: ${JSON.stringify(gentle)}`);
  assert.ok(!rough.rollOver, `rough: ${JSON.stringify(rough)}`);
  assert.ok(rough.groom > 600, `rough: ${JSON.stringify(rough)}`);
});

test("planner: a head bump for a friend beside her, slow blinks for a pointer resting near", () => {
  const r = rng(7);
  let bump = 0;
  let blink = 0;
  for (let i = 0; i < 1000; i++) {
    const p = nextHabit({ ...catState(), womanNear: true, room: 12 }, r);
    if (p.gesture === "headBump") {
      bump++;
      assert.equal(p.at, "woman");
    }
    const q = nextHabit({ ...catState(), pointerDist: 0.8, pointerStill: 3, room: 12 }, r);
    if (q.gesture === "slowBlink") blink++;
  }
  assert.ok(bump > 250, `${bump}/1000 head bumps`);
  assert.ok(blink > 450, `${blink}/1000 slow blinks`);
  // Without a friend, never toward one.
  for (let i = 0; i < 1000; i++) assert.notEqual(nextHabit({ ...catState(), room: 12 }, r).at, "woman");
});

test("planner: mostly calm, with some rest between and no habit twice in a row", () => {
  for (const activity of [0, 0.5, 1]) {
    const r = rng(8 + activity * 10);
    let last = "none";
    let lively = 0;
    let rest = 0;
    let busy = 0;
    let idle = 0;
    const names = new Set();
    const N = 3000;
    for (let i = 0; i < N; i++) {
      const pose = ["stand", "sit", "rest"][i % 3];
      const p = nextHabit({ ...catState(), pose, activity, room: 20, last }, r);
      idle += p.pause;
      if (!p.gesture) {
        rest++;
        continue;
      }
      assert.notEqual(p.gesture, last, `${p.gesture} twice in a row`);
      names.add(p.gesture);
      if (LIVELY.includes(p.gesture)) lively++;
      busy += p.seconds;
      last = p.gesture;
    }
    assert.ok(lively < N * 0.12, `activity ${activity}: ${lively}/${N} lively`);
    assert.ok(rest > N * 0.15, `activity ${activity}: rests ${rest}/${N}`);
    assert.ok(names.size >= 8, `activity ${activity}: ${[...names]}`);
    assert.ok(idle > busy * 0.12, `activity ${activity}: little rest (${idle.toFixed(0)} s of ${busy.toFixed(0)} s)`);
  }
  // The lively slider: lazy rests longer between habits than wild.
  const mean = (activity) => {
    const r = rng(99);
    let sum = 0;
    for (let i = 0; i < 2000; i++) sum += nextHabit({ ...catState(), activity, room: 20 }, r).pause;
    return sum / 2000;
  };
  assert.ok(mean(0) > 2 * mean(1), `lazy ${mean(0).toFixed(1)} s, wild ${mean(1).toFixed(1)} s`);
});

test("planner: a meeting or video in front gets nothing lively; every pick fits her room", () => {
  const r = rng(9);
  for (let i = 0; i < 5000; i++) {
    const s = anyState(r);
    const p = nextHabit(s, r);
    if (s.quiet) assert.ok(!LIVELY.includes(p.gesture), `quiet, yet ${p.gesture}`);
    // Play alone doesn't wait for room (the brain holds her plans for it).
    if (p.gesture && p.at !== "pointer") {
      assert.ok(p.seconds <= s.room - 0.29, `${p.gesture} for ${p.seconds.toFixed(1)} s with ${s.room.toFixed(1)} s of room`);
      assert.ok(p.seconds >= 1.5, `${p.gesture} for ${p.seconds.toFixed(1)} s`);
    }
  }
});

// ------------------------------------------------------------------ meals

/** A DOM stand-in good enough to build and run the real CatBody (every property a callable proxy). */
function domStub() {
  const store = new Map();
  return new Proxy(function () {}, {
    get(_t, key) {
      if (key === Symbol.toPrimitive) return () => 0;
      if (key === "then") return undefined;
      if (!store.has(key)) store.set(key, domStub());
      return store.get(key);
    },
    set(_t, key, value) {
      store.set(key, value);
      return true;
    },
    apply: () => domStub(),
    construct: () => domStub(),
  });
}

test("body: a new gesture starting mid-habit blends her out of it, no snapping (rolled over, stretching, pouncing)", async () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, "document");
  globalThis.document = domStub();
  try {
    /** @type {typeof import("../src/cat/body.ts")} */
    const Bd = await load("../src/cat/body.ts");
    const character = 380;
    const catHeight = 0.4 * character; // CAT_SHARE
    // Her head's largest move in one frame, before and right after `to` interrupts `from` at `at` s.
    const across = (base, from, at, to, facing = 0) => {
      const body = new Bd.CatBody(3);
      assert.equal(body.hands(), null, "no hands before the first frame");
      body.layout({ width: 300, height: 400, character, anchor: { x: 150, y: 300 } }, 1);
      const m = { base, walkPhase: 0, airLift: 0, crouch: 0, swing: 0, facing, look: null, gesture: "none", gestureTime: 0, variant: 0, mood: "neutral", eyesClosed: false, time: 0 };
      const dt = 1 / 30;
      const step = (g, gt) => {
        m.time += dt;
        m.gesture = g;
        m.gestureTime = gt;
        body.update(dt, m);
      };
      for (let i = 0; i < 60; i++) step("none", i * dt);
      let prev = { ...body.head() };
      let jump = 0;
      const frames = Math.round(at * 30);
      for (let i = 0; i < frames + 20; i++) {
        const into = i >= frames;
        step(into ? to : from, (into ? i - frames : i) * dt);
        const h = body.head();
        if (into) jump = Math.max(jump, Math.hypot(h.x - prev.x, h.y - prev.y));
        prev = { ...h };
      }
      const hands = body.hands();
      for (const v of [hands.left, hands.right, hands.mouth]) assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y));
      return jump;
    };
    const cases = [
      ["floorSit", "rollOver", 2.5, "pat"], // petting her belly
      ["stand", "rollOver", 2.0, "groom"],
      ["stand", "catStretch", 1.5, "slowBlink"], // deep in the bow
      ["stand", "pounce", 1.3, "groom", 0.45], // in the air
      ["stand", "pounce", 1.75, "bat", 0.45], // pinning it
      ["stand", "lap", 1.2, "pat"],
    ];
    for (const c of cases) {
      const jump = across(...c);
      // Snapping moved her head 40–47 px of a 152 px cat in one frame; easing out moves it a few.
      assert.ok(jump < 0.1 * catHeight, `${c.slice(0, 4).join(" → ")}: her head jumps ${jump.toFixed(1)} px in a frame`);
    }
  } finally {
    if (had) Object.defineProperty(globalThis, "document", had);
    else delete globalThis.document;
  }
});

test("pose: at a meal she laps from the saucer at her paws, and nibbles a treat held under her chin", () => {
  const { POSES, POSE_SIZE, GESTURES, G, gestures, known, HX, HY, SQUISH, LEGS, LEG_SIZE, FN, FF, PX, PY, LAP_CYCLE, NIBBLE_CYCLE, lapUp, nibbleUp } = P;
  const { faceTarget, FACE_SIZE, F_HAPPY, F_OPEN, F_OPEN_M } = P;
  assert.ok(known("lap") && known("nibble"));
  // The planner never serves them on its own: the meal does.
  assert.ok(!HABITS.includes("lap") && !HABITS.includes("nibble"));
  const ctx = { t: 1, phase: 0, lift: 0, turn: 0, sleep: 0, swingVel: 0, gt: 0, ledge: 0 };
  const base = new Float64Array(POSE_SIZE);
  POSES.stand(base, ctx);
  const at = (g, gt) => {
    const o = Float64Array.from(base);
    const w = new Float64Array(GESTURES.length);
    w[G[g]] = 1;
    gestures(o, w, gt, gt, NaN, NaN, 0, 0);
    return o;
  };
  const paw = (o, i) => ({ x: o[LEGS + i * LEG_SIZE + PX], y: o[LEGS + i * LEG_SIZE + PY] });
  // The mouth (head units 0, 38) in cat units, the head upright enough.
  const mouthY = (o) => o[HY] + 38 * o[SQUISH];
  let ups = 0;
  for (let gt = 0.2; gt < 2 * LAP_CYCLE; gt += 0.05) {
    const o = at("lap", gt);
    const up = lapUp(gt);
    const n = paw(o, FN);
    const f = paw(o, FF);
    // Paws on the floor (y 0 is the floor), a little apart, the saucer between and in front of them.
    assert.ok(Math.abs(n.y + 9) < 1.5 && Math.abs(f.y + 9) < 1.5, `paws at ${n.y.toFixed(1)}, ${f.y.toFixed(1)}`);
    assert.ok(n.x - f.x > 50 && n.x - f.x < 75, `paws ${(n.x - f.x).toFixed(0)} apart`);
    if (up < 0.05) assert.ok(mouthY(o) > -45, `lapping, her mouth is ${(-mouthY(o)).toFixed(0)} above the floor`);
    if (up > 0.95) {
      ups++;
      assert.ok(mouthY(o) < -70 && o[HY] > base[HY], "looking up from it, still bent to it");
    }
    // A loop.
    assert.ok(Math.abs(at("lap", gt + LAP_CYCLE)[HY] - o[HY]) < 1e-6);
  }
  assert.ok(ups > 5, "looks up now and then");
  for (let gt = 0.2; gt < 2 * NIBBLE_CYCLE; gt += 0.05) {
    const o = at("nibble", gt);
    const n = paw(o, FN);
    const f = paw(o, FF);
    const mid = { x: (n.x + f.x) / 2, y: (n.y + f.y) / 2 };
    // Both paws together round the treat, just under her mouth.
    assert.ok(n.x - f.x > 15 && n.x - f.x < 40, `paws ${(n.x - f.x).toFixed(0)} apart`);
    assert.ok(Math.abs(mid.x - o[HX]) < 20, "in front of her");
    const below = mid.y - mouthY(o);
    assert.ok(below > 10 && below < 50, `treat ${below.toFixed(0)} below her mouth`);
    assert.ok(Math.abs(at("nibble", gt + NIBBLE_CYCLE)[HY] - o[HY]) < 1e-6);
  }
  // Faces: eyes shut in delight while lapping, open looking up; a happy squint chewing.
  const face = new Float64Array(FACE_SIZE);
  faceTarget(face, "neutral", "lap", 1.2, false, 0);
  assert.equal(face[F_HAPPY], 1);
  assert.ok(face[F_OPEN_M] > 0.2, "her tongue out");
  const lookUp = [...Array(100).keys()].map((i) => i * 0.052).find((gt) => lapUp(gt) > 0.99);
  faceTarget(face, "neutral", "lap", lookUp, false, 0);
  assert.equal(face[F_OPEN], 1);
  for (const gt of [0.5, 1.5, nibbleUp(3.3) > 0.9 ? 3.3 : 3.2]) {
    faceTarget(face, "neutral", "nibble", gt, false, 0);
    assert.equal(face[F_HAPPY], 1);
  }
});

// ------------------------------------------------------------------ the brain

/** Records each gesture as it starts: name, base, when, how long. */
function recorder(w) {
  const seen = [];
  let current = null;
  return {
    seen,
    step() {
      const m = w.body.motion;
      if (!m) return;
      if (current && m.gesture !== current.gesture) {
        current.seconds = w.in.time - current.at;
        current = null;
      }
      if (!current && m.gesture !== "none") {
        current = { gesture: m.gesture, base: m.base, at: w.in.time, seconds: 0, look: m.look && { ...m.look } };
        seen.push(current);
      }
    },
  };
}

async function kuro(opts = {}) {
  const w = new World({ screens: ONE(), kind: "cat", seed: opts.seed ?? 5, windows: opts.windows ?? [], settings: { hop: false, play: false, social: false, ...opts.settings } });
  await w.start(opts.saved ?? { screen: 0, across: 0.5 });
  await w.settle();
  w.cursor(20, 60, 0);
  await w.run(0.5);
  return w;
}

/** Keeps her in one pose (asking again when she gets up), recording. */
async function hold(w, action, seconds, rec = recorder(w), each) {
  w.brain.suggest(action);
  await w.run(seconds, (t) => {
    rec.step();
    each?.(t);
    if (action === "sit" && w.mode !== "sit" && w.mode !== "rest") w.brain.suggest("sit");
    if (action === "rest" && w.mode !== "rest") w.brain.suggest("rest");
    if (action === "stand" && w.mode !== "idle") w.brain.suggest("stand");
  });
  return rec.seen;
}

// What a calm cat may show: her habits, the curious old ones, the brain's own stretch, reaching for a still pointer.
const CALM = new Set([...HABITS, "tilt", "search", "chin", "kick", "yawn", "stretch", "reach"]);

test("brain: Kuro left alone does cat things, calmly, on the floor and on a window", async () => {
  const cases = [
    { action: "stand", base: "stand", windows: [] },
    { action: "rest", base: "floorSit", windows: [] },
    { action: "sit", base: "sit", windows: [{ id: 3, x: 400, y: 600, w: 1100, h: 400 }] },
  ];
  for (const c of cases) {
    const w = await kuro({ windows: c.windows });
    if (c.windows.length) {
      await w.carryTo(900, 600, -0.2);
      await w.settle();
      assert.equal(w.support.kind, "ledge");
      w.cursor(20, 60, 0);
      await w.run(4);
    }
    const seen = (await hold(w, c.action, 300)).filter((g) => g.base === c.base);
    const names = seen.map((g) => g.gesture);
    const habits = new Set(names.filter((g) => HABITS.includes(g)));
    assert.ok(seen.length >= 10, `${c.base}: only ${seen.length} in 5 minutes`);
    // Standing about leaves her little time before she moves on: washing and blinking mostly.
    assert.ok(habits.size >= (c.base === "stand" ? 2 : 3), `${c.base}: ${names}`);
    for (const g of names) assert.ok(CALM.has(g), `${c.base}: ${g} for a cat`);
    for (const g of names) assert.ok(!PLAY.includes(g), `${c.base}: ${g} with play off`);
    let busy = 0;
    for (const g of seen) busy += g.seconds;
    assert.ok(busy < 300 * 0.85, `${c.base}: never a pause (${busy.toFixed(0)} s busy)`);
    if (c.base === "sit") assert.ok(names.includes("loaf"), `loafs on a window: ${names}`);
    w.assertClean();
  }
});

test("brain: a quick pointer near her gets pounced at or batted while play is on, never with play off", async () => {
  for (const play of [true, false]) {
    const w = await kuro({ settings: { play, activity: 0.5 } });
    w.brain.suggest("rest");
    await w.run(6);
    const rec = recorder(w);
    let played = 0;
    for (let pass = 0; pass < 4; pass++) {
      // The pointer flicks past her, low and close, once (one way: back and
      // forth would be teasing her into a chase), then rests far away.
      const y = w.pos.y - w.H * 0.15;
      const x0 = w.pos.x - w.H * 0.8;
      w.cursor(x0, y);
      await w.run(1.5, () => rec.step());
      await w.run(0.4, (t) => w.cursor(x0 + (t / 0.4) * w.H * 1.6, y));
      w.cursor(1900, 60);
      await w.run(9, () => {
        rec.step();
        if (w.mode !== "rest") w.brain.suggest("rest");
      });
    }
    played = rec.seen.filter((g) => g.gesture === "pounce" || g.gesture === "bat");
    if (play) {
      assert.ok(played.length >= 2, `played ${played.length} times: ${rec.seen.map((g) => g.gesture)}`);
      assert.ok(played.every((g) => g.look), "looking at the pointer");
    } else assert.equal(played.length, 0, `${rec.seen.map((g) => g.gesture)}`);
    w.assertClean();
  }
});

test("brain: a pounce never starts with too little support left: at the screen's end she bats instead", async () => {
  // Quick flicks of the pointer beside her, `side` -1 left (into the screen) or +1 right (past its end).
  const flicks = async (w, side, rec) => {
    for (let pass = 0; pass < 5; pass++) {
      const x = side > 0 ? 1915 : w.pos.x - w.H * 0.6;
      const top = w.pos.y - w.H * 0.55;
      w.cursor(x, top);
      await w.run(1, () => rec.step());
      await w.run(0.3, (t) => w.cursor(x, top + (t / 0.3) * w.H * 0.5));
      w.cursor(x, w.pos.y - w.H * 1.5);
      await w.run(1.2, () => rec.step());
      w.cursor(20, 60);
      await w.run(8, () => {
        rec.step();
        if (w.mode !== "rest") w.brain.suggest("rest");
      });
    }
    return rec.seen;
  };
  for (const side of [1, -1]) {
    const w = await kuro({ saved: { screen: 0, across: 1 }, settings: { play: true, activity: 0.5 } });
    w.brain.suggest("rest");
    await w.run(6);
    const room = (1920 - w.pos.x) / w.H;
    assert.ok(room < POUNCE_ROOM, `she sits ${room.toFixed(2)} H from the screen's end`);
    const seen = await flicks(w, side, recorder(w));
    const names = seen.map((g) => g.gesture);
    const pounces = names.filter((g) => g === "pounce").length;
    if (side > 0) {
      assert.equal(pounces, 0, `pounced past the screen's end: ${names}`);
      assert.ok(names.includes("bat"), `bats at it instead: ${names}`);
    } else assert.ok(pounces >= 1, `pounces into the screen: ${names}`);
    w.assertClean();
  }
});

test("brain: while the user types she keeps still, and a lively habit stops", async () => {
  const w = await kuro({ settings: { play: true } });
  w.brain.suggest("stand");
  await w.run(6);
  // Typing far away from her (no reason to move).
  const zone = { left: 40, top: 100, right: 400, bottom: 140 };
  const rec = recorder(w);
  const feed = (t) => {
    if (Math.round(t * 30) % 15 === 0) w.typing(zone);
  };
  // What she was already doing may finish (a calm one) or stops (a lively one); nothing new starts.
  rec.step();
  const from = w.in.time;
  w.typing(zone);
  await w.run(90, (t) => {
    feed(t);
    rec.step();
    if (w.mode !== "idle" && w.mode !== "rest") w.brain.suggest("stand");
  });
  const begun = rec.seen.filter((g) => g.at > from);
  const started = begun.filter((g) => CALM.has(g.gesture) && g.gesture !== "reach" && g.gesture !== "stretch");
  for (const g of rec.seen) if (g.at <= from && LIVELY.includes(g.gesture)) assert.ok(g.seconds > 0 && g.seconds < 0.5, `${g.gesture} went on ${g.seconds} s`);
  assert.equal(started.length, 0, `while typing: ${started.map((g) => g.gesture)}`);
  w.typing(null);
  await w.run(2);
  // Rolling over when the typing starts: she stops.
  w.in.gestureName = "rollOver";
  w.in.gestureAt = w.in.time;
  w.in.gestureUntil = w.in.time + 6;
  w.in.ambient = true;
  w.typing(zone);
  await w.run(0.3, feed);
  assert.notEqual(w.motion.gesture, "rollOver");
  w.assertClean();
});

test("brain: she kneads before dozing off, and stretches when she wakes", async () => {
  const w = await kuro({ settings: { napMinutes: 1, activity: 0.5 } });
  const rec = recorder(w);
  w.brain.suggest("rest");
  // The user goes away: idle reports once a second.
  let s = 0;
  await w.run(80, (t) => {
    if (t >= s - 10) {
      w.desktop.emit("idle", 10 + s);
      s += 1;
    }
    rec.step();
    if (w.mode !== "rest" && w.mode !== "nap") w.brain.suggest("rest");
  });
  assert.equal(w.mode, "nap", `${rec.seen.map((g) => g.gesture)}`);
  const knead = rec.seen.findIndex((g) => g.gesture === "knead");
  const yawn = rec.seen.findIndex((g) => g.gesture === "yawn");
  assert.ok(knead >= 0, `kneaded first: ${rec.seen.map((g) => g.gesture)}`);
  assert.ok(yawn < 0 || knead < yawn, `knead before the yawn: ${rec.seen.map((g) => g.gesture)}`);
  // The user is back: up with a stretch.
  w.desktop.emit("idle", 0);
  await w.run(1.5, () => rec.step());
  assert.notEqual(w.mode, "nap");
  assert.ok(rec.seen.slice(-2).some((g) => g.gesture === "stretch" || g.gesture === "catStretch"), `${rec.seen.slice(-3).map((g) => g.gesture)}`);
  w.assertClean();
});

test("brain: petted, she washes or rolls over for more", async () => {
  const w = await kuro({ settings: { activity: 0.5 } });
  w.brain.suggest("sit");
  await w.run(5);
  const rec = recorder(w);
  let after = 0;
  for (let round = 0; round < 6; round++) {
    // Gentle pats: slow strokes back and forth over her head.
    const h = w.head();
    await w.run(2.4, (t) => w.cursor(h.x + Math.sin(t * 5) * h.r * 1.1, h.y));
    w.cursor(20, 60);
    const from = rec.seen.length;
    await w.run(9, () => {
      rec.step();
      if (w.mode !== "sit" && w.mode !== "rest") w.brain.suggest("sit");
    });
    const next = rec.seen.slice(from).find((g) => g.gesture !== "pat");
    if (next && (next.gesture === "groom" || next.gesture === "rollOver")) after++;
  }
  assert.ok(rec.seen.some((g) => g.gesture === "pat"), "patted");
  assert.ok(after >= 3, `washed or rolled over after ${after}/6 pettings: ${rec.seen.map((g) => g.gesture)}`);
  w.assertClean();
});

test("brain: head bumps for a friend right beside her", async () => {
  const quietLife = () => new FakeLife();
  const g = new Group({
    screens: ONE(),
    members: [
      { kind: "cat", life: quietLife(), settings: { activity: 0.3 } },
      { kind: "vrm", life: quietLife() },
    ],
    settings: { hop: false, play: false, social: true },
    seed: 21,
  });
  await g.start([{ screen: 0, across: 0.5 }, { screen: 0, across: 0.5 }]);
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  const [cat, her] = g.worlds;
  const rec = recorder(cat);
  await g.run(120, () => {
    // Both stay put, side by side.
    if (cat.mode !== "idle") cat.brain.suggest("stand");
    if (her.mode !== "idle") her.brain.suggest("stand");
    if (Math.abs(cat.pos.x - her.pos.x) > her.H * 0.3) her.in.pos.x = cat.pos.x + her.H * 0.25;
    rec.step();
  });
  const bumps = rec.seen.filter((x) => x.gesture === "headBump");
  assert.ok(bumps.length >= 1, `${rec.seen.map((x) => x.gesture)}`);
  for (const b of bumps) assert.ok(b.look, "looking at her");
  g.assertClean?.();
});
