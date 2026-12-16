import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { World, screen } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];

async function onWindow(opts = {}) {
  const w = new World({ screens: ONE(), windows: [{ id: 5, x: 300, y: 600, w: 900, h: 380 }], ...opts });
  await w.start({ screen: 0, across: 0.8 });
  await w.settle();
  await w.carryTo(750, 600, -0.2);
  await w.settle();
  assert.equal(w.desktop.following, 5);
  w.brain.suggest("sit");
  await w.tick();
  return w;
}

test("rides the window she sits on as it moves, inside its edges", async () => {
  const w = await onWindow();
  assert.equal(w.mode, "sit");
  const start = { ...w.pos };
  const win = w.window(5);
  for (let i = 0; i < 40; i++) {
    w.moveWindow(5, 6, -3);
    await w.tick();
    assert.equal(w.pos.y, win.y);
    assert.ok(w.pos.x >= win.x && w.pos.x <= win.x + win.w, `x ${w.pos.x} on ${win.x}…${win.x + win.w}`);
  }
  assert.ok(Math.abs(w.pos.x - (start.x + 240)) < 1, `moved with it (${w.pos.x - start.x})`);
  assert.equal(w.pos.y, start.y - 120);
  assert.equal(w.mode, "sit", "keeps sitting");
  assert.ok(w.body.carried.x !== 0, "the body feels the ride");
  w.assertClean();
});

test("a window shrinking under her keeps her on it", async () => {
  const w = await onWindow();
  const x = w.pos.x;
  w.resizeWindow(5, 300, x - 200);
  await w.tick();
  assert.equal(w.support.kind, "ledge");
  assert.ok(w.pos.x <= x - 200 && w.pos.x >= 300, `clamped to ${w.pos.x}`);
  // Resizing the other side does not drag her along.
  const now = w.pos.x;
  w.resizeWindow(5, 100, x - 200);
  await w.tick();
  assert.ok(Math.abs(w.pos.x - now) < 1, `stays at ${now} (now ${w.pos.x})`);
  w.assertClean();
});

test("a window covering part of the ledge does not drag her", async () => {
  const w = await onWindow();
  const x = w.pos.x;
  w.desktop.windows.unshift({ id: 9, x: 0, y: 400, w: 450, h: 400 });
  // Whether the bridge reports the whole edge or only the visible piece, she stays.
  w.reportLedge();
  await w.tick();
  assert.ok(Math.abs(w.pos.x - x) < 1, `stays at ${x} (now ${w.pos.x})`);
  w.reportPiece();
  await w.tick();
  assert.ok(Math.abs(w.pos.x - x) < 1, `stays at ${x} with a piece (now ${w.pos.x})`);
  w.assertClean();
});

for (const side of ["left", "right"]) {
  test(`rides a window partly covered on the ${side} by one in front`, async () => {
    // The surfaces list only the uncovered piece; the window's own reports carry its whole edge.
    const cover = side === "left" ? { id: 9, x: 0, y: 400, w: 600, h: 400 } : { id: 9, x: 1000, y: 380, w: 700, h: 420 };
    const w = new World({ screens: ONE(), windows: [cover, { id: 5, x: 300, y: 600, w: 900, h: 380 }] });
    await w.start({ screen: 0, across: 0.8 });
    await w.settle();
    await w.carryTo(800, 600, 0.1);
    await w.settle();
    assert.equal(w.desktop.following, 5);
    w.brain.suggest("sit");
    await w.tick();
    const start = { ...w.pos };
    const step = side === "left" ? 30 : -30;
    for (let i = 1; i <= 8; i++) {
      w.moveWindow(5, step, -5);
      await w.tick();
      assert.ok(Math.abs(w.pos.x - (start.x + step * i)) < 1, `move ${i}: x ${w.pos.x.toFixed(1)}, expected ${start.x + step * i}`);
      assert.equal(w.pos.y, start.y - 5 * i);
    }
    // Resizing from the far edge does not carry her.
    const x = w.pos.x;
    const win = w.window(5);
    w.resizeWindow(5, win.x - 100, win.x + win.w);
    await w.tick();
    assert.ok(Math.abs(w.pos.x - x) < 1);
    w.assertClean();
  });
}

test("a window narrowed to a sliver drops her", async () => {
  const w = await onWindow();
  w.resizeWindow(5, w.pos.x - 10, w.pos.x + 10);
  await w.tick();
  await w.settle();
  assert.equal(w.support.kind, "floor");
  w.assertClean();
});

for (const how of ["close", "minimize"]) {
  test(`the window going away (${how}) drops her to what is below`, async () => {
    const w = await onWindow();
    w.desktop.windows.push({ id: 6, x: 200, y: 850, w: 1200, h: 150 });
    if (how === "close") w.closeWindow(5);
    else {
      w.window(5).minimized = true;
      w.reportLedge();
    }
    assert.equal(w.desktop.following, null, "stops following");
    await w.tick();
    assert.equal(w.mode, "air");
    await w.settle();
    // Surfaces may not have caught up with the new window yet; either is right.
    assert.ok(w.pos.y === 850 || w.pos.y === 1032, `landed at ${w.pos.y}`);
    if (w.pos.y === 850) assert.equal(w.desktop.following, 6);
    w.assertClean();
  });
}

test("walking on a moving window keeps her walk relative to it", async () => {
  const w = await onWindow();
  w.brain.suggest("walk");
  await w.until(() => w.mode === "walk", 2, "walking");
  for (let i = 0; i < 30 && w.mode === "walk"; i++) {
    w.moveWindow(5, -8, 0);
    await w.tick();
    const win = w.window(5);
    assert.ok(w.pos.x >= win.x && w.pos.x <= win.x + win.w);
  }
  w.assertClean();
});

test("while full screen hides her, her window going away is remembered", async () => {
  const w = await onWindow();
  w.desktop.emit("fullscreen", true);
  await w.tick();
  assert.ok(w.brain.hidden);
  w.closeWindow(5);
  await w.run(1);
  assert.ok(w.brain.hidden, "still hidden");
  assert.deepEqual(w.desktop.shows, [false]);
  w.desktop.emit("fullscreen", false);
  assert.deepEqual(w.desktop.shows, [false, true]);
  await w.settle();
  assert.equal(w.pos.y, 1032, "fell to the floor when shown again");
  w.assertClean();
});

test("follow() is called once per ledge, not every frame", async () => {
  const w = await onWindow();
  const n = w.desktop.follows.length;
  for (let i = 0; i < 20; i++) {
    w.moveWindow(5, 2, 0);
    await w.tick();
  }
  assert.equal(w.desktop.follows.length, n);
  w.assertClean();
});
