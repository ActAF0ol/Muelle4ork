import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { World, screen } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];

async function standing(opts = {}) {
  const w = new World({ screens: ONE(), ...opts });
  await w.start({ screen: 0, across: 0.5 });
  await w.settle();
  // Stand still: nothing planned for a while.
  w.brain.suggest("stand");
  w.cursor(200, 200, 0);
  await w.run(0.5);
  return w;
}

// ------------------------------------------------------------------ pats

test("rubbing her head back and forth is a pat: happy, hearts", async () => {
  const w = await standing();
  const h = w.head();
  w.cursor(h.x, h.y - h.r * 0.5);
  await w.tick();
  let pat = 0;
  let happy = 0;
  const hearts = [];
  await w.run(2.5, (t) => {
    const hh = w.head();
    w.cursor(hh.x + Math.sin(t * Math.PI * 2 * 2.4) * hh.r * 0.85, hh.y - hh.r * 0.5);
    if (w.body.motion.gesture === "pat") pat++;
    if (w.body.motion.mood === "happy") happy++;
    if (hearts.length === 0 || hearts[hearts.length - 1].n !== w.fx.hearts) hearts.push({ t, n: w.fx.hearts });
  });
  assert.ok(pat > 20, `pat frames ${pat}`);
  assert.ok(happy > 20, `happy frames ${happy}`);
  assert.ok(w.fx.hearts >= 4 && w.fx.hearts <= 9, `${w.fx.hearts} hearts`);
  for (let i = 2; i < hearts.length; i++) assert.ok(hearts[i].t - hearts[i - 1].t > 0.2, "hearts come at intervals");
  // Stop: the pat ends.
  w.cursor(200, 200);
  await w.run(2);
  assert.notEqual(w.motion.gesture, "pat");
  w.assertClean();
});

test("a single pass over her head is not a pat", async () => {
  const w = await standing();
  const h = w.head();
  for (const dir of [1, -1]) {
    for (let i = -10; i <= 10; i++) {
      w.cursor(h.x + dir * i * h.r * 0.25, h.y - h.r * 0.3);
      await w.tick();
      assert.notEqual(w.motion.gesture, "pat");
    }
    w.cursor(200, 200);
    await w.run(2);
  }
  assert.equal(w.fx.hearts, 0);
  w.assertClean();
});

// ------------------------------------------------------------------ clicks

test("a click startles her: surprised, a bang and a little hop", async () => {
  const w = await standing();
  await w.click();
  await w.tick();
  assert.equal(w.fx.bangs, 1);
  assert.equal(w.motion.mood, "surprised");
  assert.equal(w.mode, "air", "hops");
  await w.settle();
  w.assertClean();
});

test("more clicks make her angry, then shy, then she walks away", async () => {
  const w = await standing();
  const moods = [];
  for (let i = 0; i < 5; i++) {
    const at = w.chest();
    await w.click(at);
    await w.tick();
    moods.push(w.motion.mood);
    if (i === 4) break;
    await w.run(0.45);
  }
  assert.deepEqual(moods.slice(0, 2), ["surprised", "surprised"]);
  assert.deepEqual(moods.slice(2, 4), ["angry", "angry"]);
  assert.equal(w.motion.gesture, "shy");
  const from = w.pos.x;
  const cursorX = w.cursorAt.x;
  await w.until(() => w.mode === "walk", 6, "walking away");
  await w.until(() => w.mode !== "walk", 6, "walk done");
  assert.ok(Math.abs(w.pos.x - cursorX) > Math.abs(from - cursorX) + w.H * 0.5, "away from the pointer");
  w.assertClean();
});

test("a double click shows the time; a click on the bubble closes it", async () => {
  const w = await standing();
  w.brain.suggest("sit");
  await w.run(0.3);
  await w.click();
  await w.run(0.1);
  await w.click();
  await w.tick();
  assert.ok(w.fx.bubble_, "bubble shown");
  assert.match(w.fx.bubble_.text, /\d/);
  assert.equal(w.motion.gesture, "talk");
  await w.run(1);
  await w.click();
  await w.tick();
  assert.equal(w.fx.bubble_, null, "closed");
  // The bubble goes away by itself too.
  await w.run(1);
  await w.click();
  await w.run(0.1);
  await w.click();
  await w.tick();
  assert.ok(w.fx.bubble_);
  await w.run(6);
  assert.equal(w.fx.bubble_, null);
  w.assertClean();
});

// ------------------------------------------------------------------ play

/** Wiggles the pointer around her chest like someone teasing a cat. */
function wiggle(w, amp = 0.9, freq = 5.5) {
  let cx = null;
  return (t) => {
    const c = w.chest();
    cx = cx === null ? c.x : cx + (c.x - cx) * 0.03;
    w.cursor(cx + Math.sin(t * freq) * w.H * amp, c.y + w.H * 0.1);
  };
}

test("a fast pointer near her starts a chase inside her support; she tires and sits", async () => {
  const w = await standing();
  const s = w.support;
  let chased = 0;
  const go = wiggle(w);
  const tired = await w.until(
    () => {
      if (w.mode === "walk" && w.in.walkFast) chased++;
      assert.ok(w.pos.x >= s.left - 1 && w.pos.x <= s.right + 1);
      return w.mode === "rest";
    },
    14,
    "tired",
    go,
  );
  assert.ok(chased > 10, `chased ${chased} frames`);
  assert.ok(tired > 6 && tired < 11, `tired after ${tired.toFixed(1)}s`);
  // Cooldown: more teasing does not start another chase for a while.
  let again = false;
  await w.run(12, (t) => {
    go(t + 20);
    if (w.mode === "walk" && w.in.walkFast) again = true;
  });
  assert.ok(!again, "rests during the cooldown");
  w.assertClean();
});

test("she gets up from sitting to play", async () => {
  const w = await standing();
  w.brain.suggest("sit");
  await w.run(0.5);
  assert.equal(w.mode, "rest");
  await w.until(() => w.mode === "walk" || w.mode === "idle", 4, "up to play", wiggle(w));
  w.assertClean();
});

test("a slow pointer does not start a chase", async () => {
  const w = await standing();
  let chased = false;
  await w.run(8, (t) => {
    const c = w.chest();
    w.cursor(c.x + Math.sin(t * 0.8) * w.H * 0.8, c.y);
    if (w.in.excitement > 0.6 || (w.mode === "walk" && w.in.walkFast)) chased = true;
  });
  assert.ok(!chased);
  w.assertClean();
});

test("one fast sweep past her, then a still pointer, is not play", async () => {
  const w = await standing();
  const y = w.chest().y;
  for (let i = 0; i <= 10; i++) {
    w.cursor(w.pos.x - w.H * 1.8 + i * w.H * 0.3, y);
    await w.tick();
  }
  let chased = false;
  await w.run(4, () => {
    if (w.in.excitement > 0.6 || (w.mode === "walk" && w.in.walkFast)) chased = true;
  });
  assert.ok(!chased, `excitement ${w.in.excitement}`);
  assert.ok(Math.hypot(w.in.cursorVel.x, w.in.cursorVel.y) < 1, "the pointer's speed decays once it stops");
  w.assertClean();
});

test("play off: no chase", async () => {
  const w = await standing({ settings: { play: false } });
  let chased = false;
  await w.run(6, (t) => {
    wiggle(w)(t);
    if (w.mode === "walk" && w.in.walkFast) chased = true;
  });
  assert.ok(!chased);
  w.assertClean();
});

test("a still pointer resting on her is not hit-tested every frame", async () => {
  const w = await standing();
  let tests = 0;
  const hit = w.body.hit.bind(w.body);
  w.body.hit = (p) => {
    tests++;
    return hit(p);
  };
  const c = w.chest();
  w.cursor(c.x, c.y);
  await w.run(3);
  assert.ok(tests < 10, `${tests} hit tests in 3 s`);
  w.assertClean();
});
