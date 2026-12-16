import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { World, screen } = W;

// A 1440p monitor at 150% and a 1080p one at 100% to its right, lower down.
const DUAL = () => [screen(0, 0, 2560, 1440, 1.5), screen(2560, 200, 1920, 1080, 1)];
// A 4K monitor at 200% above and left of the main one (negative coordinates),
// the main 1080p at 100%, and a small 125% monitor on the right.
const TRIPLE = () => [screen(0, 0, 1920, 1080, 1), screen(-3840, -1000, 3840, 2160, 2), screen(1920, 100, 1600, 900, 1.25)];
const sizeOn = (s, share = 0.36) => Math.round((s.work.bottom - s.work.top) * share);

test("a throw to the next monitor lands on that monitor's floor and resizes her", async () => {
  const w = new World({ screens: DUAL() });
  const [A, B] = w.desktop.screens;
  await w.start({ screen: 0, across: 0.8 });
  await w.settle();
  assert.equal(w.pos.y, A.work.bottom);
  assert.equal(w.H, sizeOn(A));
  assert.equal(w.body.ratio, 1.5);
  await w.grab();
  await w.drag(2450, 1000);
  await w.fling(2500, -900);
  await w.settle(6);
  assert.equal(w.support.kind, "floor");
  assert.equal(w.pos.y, B.work.bottom, "on the right monitor's floor");
  assert.ok(w.pos.x > B.bounds.left && w.pos.x < B.bounds.right);
  assert.equal(w.H, sizeOn(B), "size follows the monitor's height");
  assert.equal(w.body.ratio, 1, "and its scale");
  const [, , width, height] = w.desktop.lastPlace;
  assert.equal(width, Math.round(sizeOn(B) * 0.95));
  assert.equal(height, Math.round(sizeOn(B) * 2.15));
  // And back.
  await w.grab();
  await w.drag(2700, 900);
  await w.fling(-2500, -900);
  await w.settle(6);
  assert.equal(w.pos.y, A.work.bottom);
  assert.equal(w.H, sizeOn(A));
  assert.equal(w.body.ratio, 1.5);
  w.assertClean();
});

test("walls at the outer edges of the virtual desktop hold, with negative coordinates", async () => {
  const w = new World({ screens: TRIPLE() });
  const [P, L, R] = w.desktop.screens;
  await w.start({ screen: 1, across: 0.1 });
  await w.settle();
  assert.equal(w.pos.y, L.work.bottom, "on the upper-left monitor's floor");
  assert.equal(w.H, sizeOn(L));
  assert.equal(w.body.ratio, 2);
  await w.grab();
  await w.drag(L.bounds.left + 300, 300);
  await w.fling(-6000, -2000);
  await w.settle(6);
  assert.ok(w.pos.x >= L.bounds.left, `x ${w.pos.x}`);
  assert.equal(w.pos.y, L.work.bottom);
  // Over to the right monitor and against its right side.
  await w.grab();
  await w.drag(R.bounds.right - 200, R.work.bottom - 400, 1.2);
  await w.fling(6000, -1500);
  await w.settle(6);
  assert.ok(w.pos.x <= R.bounds.right, `x ${w.pos.x}`);
  assert.equal(w.pos.y, R.work.bottom);
  assert.equal(w.H, sizeOn(R));
  assert.equal(w.body.ratio, 1.25);
  void P;
  w.assertClean();
});

test("a high throw stops at the top of the screen", async () => {
  const w = new World({ screens: [screen(0, 0, 1920, 1080)] });
  await w.start();
  await w.settle();
  await w.grab();
  await w.drag(900, 40);
  await w.run(0.5);
  let top = Infinity;
  w.cursor(900, 30, 1);
  await w.tick();
  w.cursor(900, 10, 1);
  await w.tick();
  w.up();
  const feetAtRelease = w.pos.y;
  await w.until(
    () => {
      top = Math.min(top, w.pos.y);
      return w.support !== null;
    },
    6,
    "landing",
  );
  assert.ok(top >= Math.min(feetAtRelease, w.H * 0.45), `feet reached ${top.toFixed(0)}`);
  w.assertClean();
});

test("no flying through the gap beside a monitor that sits lower", async () => {
  const w = new World({ screens: [screen(0, 0, 1920, 1080), screen(1920, 400, 1920, 1080)] });
  const [A, B] = w.desktop.screens;
  await w.start({ screen: 1, across: 0.1 });
  await w.settle();
  assert.equal(w.pos.y, B.work.bottom);
  // Low and to the left: below the left monitor's bottom there is nothing.
  await w.grab();
  await w.drag(2050, 1150);
  await w.fling(-5000, 0, 0.15);
  await w.settle(6);
  assert.equal(w.pos.y, B.work.bottom, "stays on the lower monitor");
  // High on the left monitor, thrown right: above the right monitor there is nothing either.
  await w.grab();
  await w.drag(1700, 120, 1);
  await w.fling(5000, 0, 0.15);
  await w.settle(6);
  assert.ok(w.pos.y === A.work.bottom || w.pos.y === B.work.bottom);
  w.assertClean();
});

test("falls through to the monitor below when there is no taskbar between them", async () => {
  const top = screen(0, -1080, 1920, 1080, 1, { bottom: 0 });
  const main = screen(0, 0, 1920, 1080);
  const w = new World({ screens: [main, top] });
  await w.start({ screen: 1, across: 0.5 });
  await w.settle(6);
  assert.equal(w.pos.y, main.work.bottom, "lands on the lower monitor's taskbar");
  w.assertClean();
});

test("lands on the upper monitor's taskbar when it has one", async () => {
  const top = screen(0, -1080, 1920, 1080);
  const main = screen(0, 0, 1920, 1080);
  const w = new World({ screens: [main, top] });
  await w.start({ screen: 1, across: 0.5 });
  await w.settle(6);
  assert.equal(w.pos.y, top.work.bottom);
  w.assertClean();
});

test("dragging her onto a monitor with another scale resizes her in the hand", async () => {
  const w = new World({ screens: TRIPLE() });
  const [P, , R] = w.desktop.screens;
  await w.start({ screen: 0, across: 0.7 });
  await w.settle();
  assert.equal(w.body.ratio, 1);
  await w.grab();
  await w.drag(R.bounds.left + 500, R.work.top + 300, 1);
  await w.run(0.3);
  assert.equal(w.mode, "held");
  assert.equal(w.body.ratio, 1.25);
  assert.equal(w.H, sizeOn(R));
  void P;
  w.assertClean();
});

test("a monitor going away brings her back to one that is there", async () => {
  const w = new World({ screens: DUAL() });
  const [A, B] = w.desktop.screens;
  await w.start({ screen: 1, across: 0.5 });
  await w.settle();
  assert.equal(w.pos.y, B.work.bottom);
  w.desktop.screens = [A];
  await w.run(8);
  assert.ok(w.pos.x >= A.bounds.left && w.pos.x <= A.bounds.right, `x ${w.pos.x}`);
  assert.equal(w.pos.y, A.work.bottom);
  assert.equal(w.H, sizeOn(A));
  w.assertClean();
});

test("the floor follows the Dock growing and a taskbar hiding", async () => {
  const w = new World({ screens: [screen(0, 0, 1920, 1080)] });
  await w.start();
  await w.calmDown();
  w.desktop.screens = [screen(0, 0, 1920, 1080, 1, { bottom: 960 })];
  await w.run(4);
  assert.equal(w.pos.y, 960, "steps up onto the taller Dock");
  w.desktop.screens = [screen(0, 0, 1920, 1080, 1, { bottom: 1080 })];
  await w.run(4);
  assert.equal(w.pos.y, 1080, "falls to the lower floor");
  w.assertClean();
});
