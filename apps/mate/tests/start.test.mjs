import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { World, screen } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];

test("drops in from the top and lands on the floor", async () => {
  const w = new World({ screens: ONE() });
  await w.start();
  assert.equal(w.mode, "air");
  assert.equal(w.pos.y, 28, "starts at the top of the work area");
  await w.tick();
  assert.equal(w.motion.base, "air");
  await w.settle(4);
  assert.equal(w.pos.y, 1032, "feet on the work area's bottom");
  assert.equal(w.support.kind, "floor");
  assert.ok(w.pos.x > 0 && w.pos.x < 1920);
  assert.deepEqual(w.desktop.follows, [], "nothing followed on the floor");
  w.assertClean();
});

test("drops in onto a window below and rides it", async () => {
  const w = new World({ screens: ONE(), windows: [{ id: 7, x: 900, y: 520, w: 700, h: 400 }] });
  await w.start();
  await w.settle(4);
  assert.equal(w.pos.y, 520);
  assert.equal(w.support.kind, "ledge");
  assert.equal(w.desktop.following, 7);
  assert.equal(w.desktop.followAt, 520);
  w.assertClean();
});

test("the window is placed in whole pixels and not re-placed while still", async () => {
  const w = new World({ screens: ONE() });
  await w.start();
  await w.calmDown();
  const n = w.desktop.places.length;
  assert.ok(n > 0);
  await w.run(5);
  assert.equal(w.desktop.places.length, n, "no place() calls while sitting still");
  const [x, y, width, height] = w.desktop.lastPlace;
  assert.ok([x, y, width, height].every(Number.isInteger));
  assert.equal(height, Math.round(w.H * 2.15));
  w.assertClean();
});

test("odd frame times and odd saved places never make NaN", async () => {
  for (const saved of [null, { screen: 5, across: 0.5 }, { screen: -1, across: 2 }, { screen: 0, across: Number.NaN }]) {
    const w = new World({ screens: ONE() });
    await w.start(saved);
    for (const dt of [0, 1 / 30, 0, 1 / 60, 0.5, 1e-6, 1 / 30]) await w.tick(dt);
    // A drag with a zero-length frame in it.
    await w.settle(4);
    const c = w.chest();
    w.down(c.x, c.y);
    w.cursor(c.x + 40, c.y - 40);
    await w.tick(0);
    await w.tick(1 / 30);
    await w.tick(0);
    w.up();
    await w.run(2);
    assert.ok(w.pos.x >= 0 && w.pos.x <= 1920, `x ${w.pos.x} with saved ${JSON.stringify(saved)}`);
    w.assertClean();
  }
});

test("a dropped surfaces call keeps her working", async () => {
  const w = new World({ screens: ONE() });
  w.desktop.failSurfaces = true;
  await w.start();
  await w.settle(4);
  w.desktop.failSurfaces = false;
  await w.run(4);
  assert.ok(w.desktop.surfaceCalls >= 2, "asks again later");
  w.assertClean();
});

test("a bad screen list from the bridge does not break her", async () => {
  const w = new World({ screens: ONE() });
  await w.start();
  await w.settle(4);
  const good = w.desktop.screens;
  w.desktop.screens = [];
  await w.run(4);
  w.desktop.screens = [screen(0, 0, 1920, 0)];
  await w.run(4);
  w.desktop.screens = good;
  await w.run(4);
  assert.ok(w.H > 100, `size kept (${w.H})`);
  assert.equal(w.pos.y, 1032);
  w.assertClean();
});

test("several companions start spread out", async () => {
  const xs = [];
  for (let index = 0; index < 4; index++) {
    const w = new World({ screens: ONE(), index });
    await w.start();
    await w.tick();
    xs.push(w.pos.x);
  }
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] >= xs[i - 1], `spread ${xs}`);
  assert.ok(xs.every((x) => x > 0 && x < 1920));
});

test("state the bridge replays before start(): full screen up", async () => {
  const w = new World({ screens: ONE(), replay: { fullscreen: [true], maximized: [false], idle: [12] } });
  assert.ok(w.brain.hidden, "hidden from the start");
  assert.deepEqual(w.desktop.shows, [false]);
  await w.start();
  await w.run(2);
  assert.ok(w.brain.hidden, "start() does not show her behind a full-screen app");
  assert.equal(w.desktop.places.length, 0);
  w.desktop.emit("fullscreen", false);
  assert.deepEqual(w.desktop.shows, [false, true]);
  await w.settle(5);
  assert.equal(w.pos.y, 1032, "dropped in once shown");
  w.assertClean();
});

test("state the bridge replays before start(): a maximized window, settings, a menu command", async () => {
  // Tucking for a maximized window is off by default from 0.1.59: this one turns it on.
  const settings = { ...W.DEFAULT_SETTINGS, size: 0.25, tuckWhenMaximized: true };
  const w = new World({
    screens: ONE(),
    replay: { settings: [settings], maximized: [true], command: ["tuck"], cursor: [{ x: 10, y: 10 }, 0] },
  });
  await w.start();
  assert.equal(w.H, Math.round(1004 * 0.25), "the replayed size");
  await w.until(() => w.mode === "tucked", 15, "tucked for the maximized window");
  w.desktop.emit("maximized", false);
  await w.tick();
  assert.notEqual(w.mode, "tucked");
  w.assertClean();
});

test("at 60 frames a second: drop onto a window, pat, play", async () => {
  const dt = 1 / 60;
  const w = new World({ screens: ONE(), windows: [{ id: 3, x: 200, y: 560, w: 900, h: 420 }], settings: { frameRate: 60 } });
  await w.start({ screen: 0, across: 0.8 });
  await w.run(4, undefined, dt);
  assert.equal(w.pos.y, 1032);
  await w.carryTo(600, 560, 0.2);
  await w.run(1.5, undefined, dt);
  assert.equal(w.desktop.following, 3);
  assert.equal(w.mode, "sit");
  let pat = 0;
  await w.run(2.5, (t) => {
    const h = w.head();
    w.cursor(h.x + Math.sin(t * Math.PI * 2 * 2.4) * h.r * 0.85, h.y - h.r * 0.5);
    if (w.body.motion.gesture === "pat") pat++;
  }, dt);
  assert.ok(pat > 40 && w.fx.hearts >= 4, `pat ${pat}, hearts ${w.fx.hearts}`);
  w.cursor(1500, 200);
  await w.run(2, undefined, dt);
  let chased = 0;
  await w.run(5, (t) => {
    const c = w.chest();
    w.cursor(c.x + Math.sin(t * 5.5) * w.H * 0.9, c.y + w.H * 0.1);
    if (w.mode === "walk" && w.in.walkFast) chased++;
  }, dt);
  assert.ok(chased > 20, `chased ${chased} frames`);
  w.assertClean();
});
