import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { World, screen } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];

test("with hop on she hops between ledges she can reach", async () => {
  const windows = [
    { id: 1, x: 150, y: 640, w: 650, h: 360 },
    { id: 2, x: 950, y: 560, w: 700, h: 440 },
  ];
  const w = new World({ screens: ONE(), windows, settings: { play: false }, seed: 11 });
  await w.start({ screen: 0, across: 0.65 });
  await w.settle();
  assert.equal(w.desktop.following, 2);
  const visited = new Set([w.desktop.following]);
  let hops = 0;
  let was = w.mode;
  // Of her own accord she hops now and then: within a few minutes she has been on both.
  await w.until(
    () => {
      if (w.mode === "air" && was === "crouch") hops++;
      was = w.mode;
      if (w.support) visited.add(w.support.kind === "ledge" ? w.support.window : "floor");
      return visited.has(1) && visited.has(2) && hops >= 2;
    },
    600,
    "hops to both windows",
  );
  w.assertClean();
});

test("with hop off she stays on her window", async () => {
  const windows = [
    { id: 1, x: 150, y: 640, w: 650, h: 360 },
    { id: 2, x: 950, y: 560, w: 700, h: 440 },
  ];
  const w = new World({ screens: ONE(), windows, settings: { hop: false, play: false } });
  await w.start({ screen: 0, across: 0.65 });
  await w.settle();
  await w.run(240);
  assert.equal(w.desktop.following, 2);
  w.assertClean();
});

test("does not pick ledges out of reach or at the very top of the screen", async () => {
  const windows = [
    { id: 1, x: 100, y: 28, w: 1700, h: 200 }, // touching the top: her head would be off screen
    { id: 2, x: 700, y: 80, w: 500, h: 300 }, // far too high to jump to from the floor
  ];
  const w = new World({ screens: ONE(), windows, settings: { play: false } });
  await w.start({ screen: 0, across: 0.3 });
  // Dropping in from the top must not stop on the top window either.
  await w.settle();
  assert.equal(w.pos.y, 1032);
  for (let i = 0; i < 30; i++) {
    w.brain.suggest("hop");
    await w.run(3);
    assert.equal(w.desktop.following, null, "stays on the floor");
  }
  w.assertClean();
});

test("a hop target that vanishes before the jump is not jumped to", async () => {
  for (const change of ["close", "minimize", "move"]) {
    const windows = [
      { id: 1, x: 150, y: 640, w: 650, h: 360 },
      { id: 2, x: 950, y: 560, w: 700, h: 440 },
    ];
    const w = new World({ screens: ONE(), windows, settings: { play: false, hop: false } });
    await w.start({ screen: 0, across: 0.65 });
    await w.settle();
    assert.equal(w.desktop.following, 2);
    // Ask until she plans the hop to window 1 (not down to the floor).
    let planned = false;
    for (let i = 0; i < 40 && !planned; i++) {
      w.brain.suggest("hop");
      planned = w.in.plan.some((s) => s.kind === "jump" && s.ledge?.window === 1);
      if (!planned) await w.run(0.5);
    }
    assert.ok(planned, "planned a hop to window 1");
    if (change === "close") w.desktop.windows = w.desktop.windows.filter((x) => x.id !== 1);
    else if (change === "minimize") w.window(1).minimized = true;
    else w.window(1).x -= 400;
    await w.until(() => w.mode === "crouch" || w.mode === "air" || w.in.plan.length === 0, 8, "the jump");
    await w.run(4);
    await w.settle(6);
    const following = w.desktop.following;
    const alive = following === null || w.desktop.ledges().some((l) => l.window === following);
    assert.ok(alive, `${change}: follows window ${following} that is gone`);
    if (w.support.kind === "ledge") {
      const l = w.desktop.ledges().find((x) => x.window === w.support.window);
      assert.equal(w.pos.y, l.top, `${change}: standing on the real ledge`);
      assert.ok(w.pos.x >= l.left && w.pos.x <= l.right, `${change}: inside it`);
    }
    w.assertClean();
  }
});

test("a hop never strands her on a ledge that the surfaces no longer have", async () => {
  const windows = [
    { id: 1, x: 150, y: 640, w: 650, h: 360 },
    { id: 2, x: 950, y: 560, w: 700, h: 440 },
    { id: 3, x: 600, y: 300, w: 500, h: 200 },
  ];
  const w = new World({ screens: ONE(), windows, settings: { play: false }, seed: 3 });
  await w.start({ screen: 0, across: 0.65 });
  await w.settle();
  // Windows come and go faster than she refreshes.
  for (let round = 0; round < 40; round++) {
    await w.run(3);
    const id = 1 + (round % 3);
    const win = w.desktop.windows.find((x) => x.id === id);
    if (win) win.minimized = !win.minimized;
    w.reportLedge();
    await w.run(0.5);
    const following = w.desktop.following;
    if (following !== null && w.mode !== "air") {
      assert.ok(
        w.desktop.ledges().some((l) => l.window === following),
        `round ${round}: follows hidden window ${following}`,
      );
    }
  }
  w.assertClean();
});
