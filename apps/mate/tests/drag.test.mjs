import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { World, screen } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];
const WIN = () => [{ id: 3, x: 200, y: 560, w: 900, h: 420 }];

test("a press and a small move is not a pick-up; a longer one is", async () => {
  const w = new World({ screens: ONE() });
  await w.start();
  await w.calmDown();
  const c = w.chest();
  w.cursor(c.x, c.y, 0);
  await w.tick();
  w.down(c.x, c.y);
  assert.ok(w.brain.holding, "the pointer stays caught while pressed");
  w.cursor(c.x + 4, c.y - 2, 1);
  await w.tick();
  assert.notEqual(w.mode, "held");
  w.cursor(c.x + 9, c.y - 6, 1);
  await w.tick();
  assert.equal(w.mode, "held");
  assert.equal(w.motion.base, "dangle");
  assert.equal(w.support, null);
  assert.ok(w.brain.holding);
  w.up();
  await w.tick();
  assert.notEqual(w.mode, "held");
  assert.ok(!w.brain.holding, "released");
  await w.settle();
  w.assertClean();
});

test("the dangle swings with the pointer and stays bounded", async () => {
  const w = new World({ screens: ONE() });
  await w.start();
  await w.settle();
  await w.grab();
  await w.drag(400, 500);
  await w.run(2.5);
  assert.ok(Math.abs(w.motion.swing) < 0.05, `at rest ${w.motion.swing}`);
  // A quick move right: the feet trail to the left.
  let min = 0;
  let max = 0;
  const watch = () => {
    min = Math.min(min, w.motion.swing);
    max = Math.max(max, w.motion.swing);
  };
  for (let i = 0; i < 9; i++) {
    w.cursor(w.cursorAt.x + 50, 500, 1);
    await w.tick();
    watch();
  }
  await w.run(1, watch);
  assert.ok(min < -0.15, `swings back when pulled right (min ${min.toFixed(3)})`);
  assert.ok(max > 0.02, `and swings through (max ${max.toFixed(3)})`);
  // Shaking hard never flips her over.
  for (let i = 0; i < 90; i++) {
    w.cursor(800 + (i % 2 ? 260 : -260), 500 + (i % 3) * 40, 1);
    await w.tick();
    assert.ok(Math.abs(w.motion.swing) <= 1.15, `swing ${w.motion.swing}`);
  }
  // Uneven pointer reports (two in one frame, none in the next) do not jitter it.
  await w.run(2);
  let jitter = 0;
  let last = w.motion.swing;
  for (let i = 0; i < 60; i++) {
    if (i % 2 === 0) w.cursor(w.cursorAt.x + 20, 500, 1);
    await w.tick();
    jitter = Math.max(jitter, Math.abs(w.motion.swing - last));
    last = w.motion.swing;
  }
  assert.ok(jitter < 0.08, `jitter ${jitter.toFixed(3)} per frame`);
  w.up();
  await w.settle();
  w.assertClean();
});

test("let go above a window: lands on it and follows it", async () => {
  const w = new World({ screens: ONE(), windows: WIN() });
  await w.start({ screen: 0, across: 0.8 });
  await w.settle();
  await w.carryTo(600, 560, -0.3);
  await w.settle();
  assert.equal(w.support.kind, "ledge");
  assert.equal(w.pos.y, 560);
  assert.equal(w.desktop.following, 3);
  assert.equal(w.desktop.followAt, 560);
  w.assertClean();
});

for (const below of [0.05, 0.25]) {
  test(`let go with the feet ${below}·H inside a window's top: lands on that window`, async () => {
    const w = new World({ screens: ONE(), windows: WIN() });
    await w.start({ screen: 0, across: 0.8 });
    await w.settle();
    await w.carryTo(600, 560, below);
    await w.tick();
    await w.settle();
    assert.equal(w.support?.kind, "ledge", `on ${JSON.stringify(w.support)}`);
    assert.equal(w.pos.y, 560);
    assert.equal(w.desktop.following, 3);
    // A gentle drop sits her on the edge, legs over the side.
    assert.equal(w.mode, "sit");
    assert.equal(w.motion.base, "sit");
    w.assertClean();
  });
}

test("held still over a window, she looks down at where she would land", async () => {
  const w = new World({ screens: ONE(), windows: WIN() });
  await w.start({ screen: 0, across: 0.8 });
  await w.settle();
  await w.grab();
  await w.drag(600, 560 - w.H * 1.1);
  await w.run(0.6);
  const look = w.motion.look;
  assert.ok(look, "looking somewhere");
  const y = w.brain.window.y + look.y * w.in.scale;
  assert.ok(Math.abs(y - 560) < 2, `looks at the window's top (${y.toFixed(0)})`);
  // Moving, she looks at the pointer again.
  w.cursor(w.cursorAt.x + 40, w.cursorAt.y, 1);
  await w.tick();
  const y2 = w.brain.window.y + w.motion.look.y * w.in.scale;
  assert.ok(Math.abs(y2 - w.cursorAt.y) < 2);
  w.up();
  await w.settle();
  w.assertClean();
});

test("let go with the feet half her height inside a window: falls to the floor", async () => {
  const w = new World({ screens: ONE(), windows: WIN() });
  await w.start({ screen: 0, across: 0.8 });
  await w.settle();
  await w.carryTo(600, 560, 0.5);
  await w.settle();
  assert.equal(w.support.kind, "floor");
  assert.equal(w.pos.y, 1032);
  assert.equal(w.desktop.following, null);
  w.assertClean();
});

test("let go beside a window: falls past it", async () => {
  const w = new World({ screens: ONE(), windows: WIN() });
  await w.start({ screen: 0, across: 0.8 });
  await w.settle();
  await w.carryTo(1500, 560, 0.1);
  await w.settle();
  assert.equal(w.pos.y, 1032);
  w.assertClean();
});

test("a button-up seen only by the cursor feed also drops her", async () => {
  const w = new World({ screens: ONE(), windows: WIN() });
  await w.start({ screen: 0, across: 0.8 });
  await w.settle();
  await w.carryTo(600, 560, -0.2, { release: "feed" });
  await w.tick();
  assert.notEqual(w.mode, "held");
  assert.ok(!w.brain.holding);
  await w.settle();
  assert.equal(w.desktop.following, 3);
  // The late pointerup from the window does not count as a click.
  const bangs = w.fx.bangs;
  w.brain.pointerUp({ ...w.cursorAt });
  await w.tick();
  assert.equal(w.fx.bangs, bangs);
  w.assertClean();
});

test("a press released elsewhere (only the feed saw it) is forgotten", async () => {
  const w = new World({ screens: ONE() });
  await w.start();
  await w.calmDown();
  const c = w.chest();
  w.cursor(c.x, c.y, 0);
  w.down(c.x, c.y);
  await w.run(0.6);
  w.cursor(c.x + 2, c.y, 0);
  await w.tick();
  assert.ok(!w.brain.holding, "does not keep catching the pointer");
  w.assertClean();
});

test("a throw is capped", async () => {
  const w = new World({ screens: ONE() });
  await w.start();
  await w.settle();
  await w.grab();
  await w.drag(900, 500);
  await w.fling(30000, -30000, 0.067);
  await w.tick();
  const v = w.in.vel;
  assert.ok(Math.abs(v.x) <= 4 * w.H + 1 && Math.abs(v.y) <= 4 * w.H + 1, `vel ${v.x}, ${v.y}`);
  await w.settle(8);
  w.assertClean();
});

test("a right click opens the menu and does not pick her up", async () => {
  const w = new World({ screens: ONE() });
  await w.start();
  await w.calmDown();
  const c = w.chest();
  w.brain.pointerDown(c, 2);
  w.cursor(c.x + 30, c.y + 30, 2);
  await w.tick();
  assert.equal(w.desktop.menus.length, 1);
  assert.notEqual(w.mode, "held");
  assert.ok(!w.brain.holding);
  w.assertClean();
});
