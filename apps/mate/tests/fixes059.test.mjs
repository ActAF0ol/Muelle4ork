import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { World, screen } = W;

test("a click on her while she walks to another monitor ends the trip where she is", async () => {
  const screens = [screen(0, 0, 1920, 1080), screen(0, 1080, 1920, 1080)];
  const w = new World({ screens, settings: { play: false, hop: false, travel: 0 } });
  await w.start({ screen: 0, across: 0.5 });
  await w.settle();
  w.cursor(20, 60, 0);
  await w.run(0.5);
  w.brain.suggest("stand");
  await w.run(0.2);
  assert.ok(w.brain.planTravel(), "a trip is planned (stacked monitors: out at one edge, in at the other)");
  w.in.ideaIn = 0;
  await w.run(0.5);
  assert.equal(w.mode, "walk");
  await w.click();
  await w.tick();
  assert.deepEqual(w.in.plan, [], "the startled hop drops the rest of the trip");
  let lastX = w.pos.x;
  let lastY = w.pos.y;
  const jumps = [];
  await w.run(6, () => {
    if (Math.abs(w.pos.x - lastX) > w.H || Math.abs(w.pos.y - lastY) > w.H) jumps.push([lastX, lastY, w.pos.x, w.pos.y]);
    lastX = w.pos.x;
    lastY = w.pos.y;
  });
  assert.deepEqual(jumps, [], "she doesn't pop over to the other monitor from mid-screen");
  assert.ok(w.pos.y < 1080, "she stays on her own monitor");
});

test("asked to nap while tucked away, she comes out first and naps fully on screen", async () => {
  const w = new World({ screens: [screen(0, 0, 1920, 1080)], settings: { play: false, hop: false } });
  await w.start({ screen: 0, across: 0.5 });
  await w.settle();
  w.cursor(20, 60, 0);
  w.desktop.emit("command", "tuck");
  await w.until(() => w.mode === "tucked", 20, "tucked");
  w.desktop.emit("command", "nap");
  await w.until(() => w.mode === "nap", 20, "napping after coming out");
  const half = w.H * 0.3;
  assert.ok(w.pos.x < 1920 - half && w.pos.x > half, `she naps on screen (x=${w.pos.x})`);
  // Ten minutes of mouse and typing don't end a nap she was asked for.
  await w.run(600, (t) => {
    if (Math.floor(t * 30) % 30 === 0) w.desktop.emit("idle", 0.3);
    w.cursor(500 + ((t * 100) % 800), 400, 0);
  });
  assert.equal(w.mode, "nap");
});

test("travel doesn't make her lazier when no other monitor has a floor", async () => {
  const walksAt = async (travel) => {
    let walks = 0;
    for (const seed of [1, 2]) {
      // The monitor above has no floor of its own (its bottom meets the one below).
      const scr = [screen(0, 0, 1920, 1080, 1, { bottom: 1080 }), screen(0, 1080, 1920, 1080, 1)];
      const w = new World({ screens: scr, seed, settings: { travel, play: false, hop: false } });
      await w.start({ screen: 1, across: 0.5 });
      await w.settle();
      w.cursor(20, 1200, 0);
      let was = w.mode;
      await w.run(600, (t) => {
        if (Math.floor(t * 30) % 30 === 0) w.desktop.emit("idle", 0.5);
        if (w.mode === "walk" && was !== "walk") walks++;
        was = w.mode;
      });
    }
    return walks;
  };
  const still = await walksAt(0);
  const roams = await walksAt(1);
  assert.ok(roams >= still * 0.9, `travel 1 walks ${roams}, travel 0 walks ${still}`);
});

test("a settled nap lets the page draw fewer frames, and waking brings them back", async () => {
  const w = new World({ screens: [screen(0, 0, 1920, 1080)], settings: { play: false, hop: false } });
  await w.start({ screen: 0, across: 0.5 });
  await w.settle();
  w.cursor(20, 60, 0);
  assert.equal(w.brain.dozing, false);
  w.desktop.emit("command", "nap");
  await w.until(() => w.mode === "nap", 20, "napping");
  assert.equal(w.brain.dozing, false, "still lying down");
  await w.run(3);
  assert.equal(w.brain.dozing, true);
  await w.click();
  await w.tick();
  assert.equal(w.brain.dozing, false, "awake again");
});
