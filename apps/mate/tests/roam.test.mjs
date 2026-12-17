import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { World, screen } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];

/**
 * A desktop as people have it (front first): a chat and a file window low
 * enough to stand on, an editor whose top is so high her head would be off
 * the screen, and a browser covering nearly everything (not maximized).
 * Before 0.1.59 she never hopped up onto anything here: the chat and file
 * windows were out of reach from the floor, and a hop down from the editor
 * onto the file window landed her right back on the editor.
 */
const DESK = () => [
  { id: 4, x: 1380, y: 420, w: 480, h: 560 },
  { id: 3, x: 120, y: 380, w: 900, h: 600 },
  { id: 2, x: 300, y: 160, w: 1300, h: 820 },
  { id: 1, x: 0, y: 28, w: 1920, h: 1004 },
];

/** Runs a while, counting walks, hops and the supports she stood on. */
async function watch(w, seconds, each) {
  const stats = { walks: 0, hops: 0, visited: new Set(), screens: [], tucked: 0 };
  let was = w.mode;
  await w.run(seconds, (t) => {
    each?.(t);
    if (w.mode === "walk" && was !== "walk") stats.walks++;
    if (w.mode === "air" && was === "crouch") stats.hops++;
    if (w.mode === "tucked") stats.tucked++;
    was = w.mode;
    if (w.support) {
      stats.visited.add(w.support.kind === "ledge" ? w.support.window : "floor");
      const i = w.desktop.screens.findIndex((s) => w.pos.x >= s.bounds.left && w.pos.x < s.bounds.right && w.pos.y >= s.bounds.top && w.pos.y <= s.bounds.bottom);
      if (i >= 0 && stats.screens[stats.screens.length - 1] !== i) stats.screens.push(i);
    }
  });
  return stats;
}

// ------------------------------------------------------------------ hopping

test("on a real-looking desktop with hop on she hops between the windows instead of just standing", async () => {
  const w = new World({ screens: ONE(), windows: DESK(), settings: { play: false }, seed: 5 });
  await w.start({ screen: 0, across: 0.5 });
  await w.settle();
  const s = await watch(w, 600);
  const windows = [...s.visited].filter((v) => v !== "floor");
  assert.ok(s.hops >= 6, `${s.hops} hops in 10 minutes`);
  assert.ok(windows.includes(3) && windows.includes(4), `stood on ${[...s.visited]}`);
  assert.ok(s.walks >= 10, `${s.walks} walks in 10 minutes`);
  w.assertClean();
});

test("a hop down onto a window below lands on it, not back on the window she left", async () => {
  const w = new World({ screens: ONE(), windows: DESK(), settings: { play: false, hop: false }, seed: 2 });
  await w.start({ screen: 0, across: 0.5 });
  await w.settle();
  // She dropped in onto the editor (top 160); over the file window (top 380, below it).
  assert.equal(w.desktop.following, 2);
  let planned = false;
  for (let i = 0; i < 60 && !planned; i++) {
    w.brain.suggest("hop");
    planned = w.in.plan.some((p) => p.kind === "jump" && p.ledge?.window === 3);
    if (!planned) await w.run(0.2);
  }
  assert.ok(planned, "planned a hop to the file window");
  await w.until(() => w.mode === "land", 12, "landing");
  assert.equal(w.desktop.following, 3, "on the file window");
  assert.equal(w.pos.y, 380);
  w.assertClean();
});

test("from the floor she can hop up onto any window she fits under", async () => {
  const w = new World({ screens: ONE(), windows: [{ id: 3, x: 300, y: 400, w: 900, h: 600 }], settings: { play: false, hop: false } });
  await w.start({ screen: 0, across: 0.85 });
  await w.settle();
  assert.equal(w.support.kind, "floor");
  // 632 px up: 1.75 of her heights, out of reach before 0.1.59.
  w.brain.suggest("hop");
  assert.ok(w.in.plan.some((p) => p.kind === "jump" && p.ledge?.window === 3), "plans the hop up");
  await w.until(() => w.mode === "land", 12, "landing");
  assert.equal(w.desktop.following, 3);
  w.assertClean();
});

// ------------------------------------------------------------------ tucking

test("a maximized window no longer tucks her by default: she stays out at the bottom doing her idles", async () => {
  const w = new World({ screens: ONE(), settings: { play: false } });
  await w.start({ screen: 0, across: 0.4 });
  await w.settle();
  w.desktop.emit("maximized", true);
  let gestures = 0;
  let last = "none";
  const s = await watch(w, 180, () => {
    const g = w.body.motion?.gesture ?? "none";
    if (g !== last && g !== "none") gestures++;
    last = g;
  });
  assert.equal(s.tucked, 0, "never tucked");
  assert.deepEqual([...s.visited], ["floor"], "on the floor at the bottom of the screen");
  assert.ok(gestures >= 10, `${gestures} idle gestures in 3 minutes`);
  w.assertClean();
});

test("with tuckWhenMaximized on, a maximized window still tucks her", async () => {
  const w = new World({ screens: ONE(), settings: { play: false, tuckWhenMaximized: true } });
  await w.start({ screen: 0, across: 0.4 });
  await w.settle();
  w.desktop.emit("maximized", true);
  await w.until(() => w.mode === "tucked", 12, "tucked");
  await w.run(30);
  assert.equal(w.mode, "tucked");
  w.desktop.emit("maximized", false);
  await w.tick();
  assert.notEqual(w.mode, "tucked");
  w.assertClean();
});

test("the tuck command still tucks her (default settings), and she stays until told to return", async () => {
  const w = new World({ screens: ONE(), settings: { play: false } });
  await w.start({ screen: 0, across: 0.6 });
  await w.settle();
  w.desktop.emit("maximized", true);
  w.desktop.emit("command", "tuck");
  await w.until(() => w.mode === "tucked", 12, "tucked");
  assert.equal(w.motion.base, "peek");
  w.desktop.emit("maximized", false);
  await w.run(30);
  assert.equal(w.mode, "tucked", "a tuck she was asked for stays");
  w.desktop.emit("command", "return");
  await w.tick();
  assert.notEqual(w.mode, "tucked");
  w.assertClean();
});

test("a full-screen app still hides her", async () => {
  const w = new World({ screens: ONE(), settings: { play: false } });
  await w.start();
  await w.settle();
  w.desktop.emit("fullscreen", true);
  assert.ok(w.brain.hidden);
  const places = w.desktop.places.length;
  await w.run(60, (t) => w.cursor(300 + (t * 50) % 1000, 400, 0));
  assert.equal(w.desktop.places.length, places);
  w.desktop.emit("fullscreen", false);
  assert.ok(!w.brain.hidden);
  w.assertClean();
});

// ------------------------------------------------------------------ activity

test("activity: lazy moves least, wild most, the middle in between", async () => {
  const results = [];
  for (const activity of [0, 0.5, 1]) {
    const w = new World({ screens: ONE(), windows: DESK(), settings: { play: false, activity }, seed: 5 });
    await w.start({ screen: 0, across: 0.5 });
    await w.settle();
    const s = await watch(w, 3600);
    results.push({ activity, moves: s.walks + s.hops, hops: s.hops });
    w.assertClean();
  }
  const [lazy, mid, wild] = results;
  const text = JSON.stringify(results);
  assert.ok(lazy.moves < mid.moves && mid.moves < wild.moves, text);
  assert.ok(lazy.hops < mid.hops && mid.hops < wild.hops, text);
  assert.ok(lazy.moves < 60, `lazy is lazy: ${text}`);
  assert.ok(mid.moves >= 100 && mid.moves <= 400, `the middle is lively, not hyper: ${text}`);
  assert.ok(wild.moves >= mid.moves * 2, `wild is wild: ${text}`);
});

test("activity: lazy lounges far more than wild", async () => {
  const seated = [];
  for (const activity of [0, 1]) {
    const w = new World({ screens: ONE(), windows: DESK(), settings: { play: false, activity }, seed: 9 });
    await w.start({ screen: 0, across: 0.5 });
    await w.settle();
    let n = 0;
    await w.run(1800, () => {
      if (w.mode === "sit" || w.mode === "rest") n++;
    });
    seated.push(n / 30 / 1800);
  }
  assert.ok(seated[0] > 0.6 && seated[0] > seated[1] * 2, `seated share ${seated.map((x) => x.toFixed(2))}`);
});

// ------------------------------------------------------------------ travel

const SIDE = () => [screen(0, 0, 1920, 1080), screen(1920, 0, 1920, 1080)];
// A 1440p monitor at 150% and a 1080p one to its right, lower down: the floors differ.
const DUAL = () => [screen(0, 0, 2560, 1440, 1.5), screen(2560, 200, 1920, 1080, 1)];
// Not side by side: one above the other, and two with a gap between.
const STACK = () => [screen(0, 0, 1920, 1080), screen(0, -1080, 1920, 1080)];
const GAP = () => [screen(0, 0, 1920, 1080), screen(2500, 0, 1920, 1080)];

test("travel 0 never takes her to another monitor on her own; travel 1 roams", async () => {
  for (const layout of [SIDE, DUAL, STACK]) {
    const still = new World({ screens: layout(), settings: { play: false, travel: 0 }, seed: 4 });
    await still.start({ screen: 0, across: 0.5 });
    await still.settle();
    const s0 = await watch(still, 3600);
    assert.deepEqual(s0.screens, [0], `travel 0 went ${s0.screens}`);
    still.assertClean();

    const roam = new World({ screens: layout(), settings: { play: false, travel: 1 }, seed: 4 });
    await roam.start({ screen: 0, across: 0.5 });
    await roam.settle();
    const s1 = await watch(roam, 3600);
    assert.ok(s1.screens.length >= 20, `travel 1 changed monitor only ${s1.screens.length - 1} times`);
    roam.assertClean();
  }
});

test("travel: more of it means more trips", async () => {
  const trips = [];
  for (const travel of [0.15, 0.4, 1]) {
    const w = new World({ screens: SIDE(), settings: { play: false, travel }, seed: 6 });
    await w.start({ screen: 0, across: 0.5 });
    await w.settle();
    trips.push((await watch(w, 3600)).screens.length - 1);
  }
  assert.ok(trips[0] < trips[1] && trips[1] < trips[2], `${trips}`);
});

test("to the next monitor: walks over a shared floor, hops to a higher or lower one, pops over when apart", async () => {
  const cases = [
    { name: "side by side", layout: SIDE, way: "walk" },
    { name: "floors differ", layout: DUAL, way: "hop" },
    { name: "stacked", layout: STACK, way: "pop" },
    { name: "apart", layout: GAP, way: "pop" },
  ];
  for (const c of cases) {
    const w = new World({ screens: c.layout(), settings: { play: false, travel: 1 }, seed: 8 });
    await w.start({ screen: 0, across: 0.5 });
    await w.settle();
    const ways = new Set();
    let from = 0;
    let px = w.pos.x;
    let py = w.pos.y;
    let flying = false;
    await w.run(1200, () => {
      if (w.mode === "air" || w.mode === "crouch") flying = true;
      const i = w.desktop.screens.findIndex((s) => w.pos.x >= s.bounds.left && w.pos.x < s.bounds.right && w.pos.y >= s.bounds.top && w.pos.y <= s.bounds.bottom);
      if (i >= 0 && i !== from && w.support) {
        const jump = Math.hypot(w.pos.x - px, w.pos.y - py) > w.H * 0.5;
        ways.add(jump ? "pop" : flying ? "hop" : "walk");
        from = i;
      }
      if (w.support && w.mode !== "air") flying = false;
      px = w.pos.x;
      py = w.pos.y;
    });
    assert.deepEqual([...ways], [c.way], `${c.name}: went by ${[...ways]}`);
    w.assertClean();
  }
});

test("walking over to the next monitor her size follows it, without a jump", async () => {
  // Same floor height, the right monitor at 150% and taller.
  const screens = [screen(0, 0, 1920, 1080, 1), screen(1920, 0, 2880, 1620, 1.5, { bottom: 1032 })];
  const w = new World({ screens, settings: { play: false, travel: 1 }, seed: 3 });
  await w.start({ screen: 0, across: 0.5 });
  await w.settle();
  const sizes = new Set([w.H]);
  let px = w.pos.x;
  let worst = 0;
  await w.run(900, () => {
    if (w.mode === "walk") worst = Math.max(worst, Math.abs(w.pos.x - px));
    sizes.add(w.H);
    px = w.pos.x;
  });
  assert.ok(sizes.size >= 2, `one size only: ${[...sizes]}`);
  assert.ok(worst < w.H * 0.1, `a jump of ${worst.toFixed(1)} px while walking`);
  assert.equal(w.body.ratio, w.pos.x >= 1920 ? 1.5 : 1, "the scale of the monitor she is on");
  w.assertClean();
});
