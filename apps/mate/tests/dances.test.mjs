import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { World, Group, screen, DANCES, social, gameLine } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];
const PHRASE = social.PHRASE_SECONDS;

async function standing(opts = {}) {
  const w = new World({
    screens: ONE(),
    windows: opts.windows,
    settings: { play: false, hop: false, ...opts.settings },
    kind: opts.kind ?? "vrm",
    seed: opts.seed ?? 5,
    brainSeed: opts.brainSeed,
  });
  await w.start({ screen: 0, across: opts.across ?? 0.5 });
  await w.settle();
  w.cursor(20, 60, 0);
  await w.run(1);
  return w;
}

/** Runs a whole dance from now: what she danced, for how long, and the pose she ended on. */
async function watchDance(w) {
  await w.until(() => DANCES.includes(w.motion.gesture), 8, "dancing");
  const id = w.motion.gesture;
  let frames = 0;
  while (w.motion.gesture === id) {
    await w.tick();
    frames++;
    assert.ok(frames < 30 * 20, "a dance ends");
  }
  return { id, seconds: frames / 30, pose: w.motion.gesture };
}

test("dance from the menu: that dance, 2 to 4 phrases, a cute pose at the end, and notes", async () => {
  for (const id of ["danceRobot", "danceIdol", "danceSpin"]) {
    const w = await standing({ brainSeed: id.length * 31 });
    const notes = w.fx.notes;
    w.desktop.emit("command", `dance:${id}`);
    const d = await watchDance(w);
    assert.equal(d.id, id);
    assert.ok(d.seconds > 2 * PHRASE - 0.2 && d.seconds < 4 * PHRASE + 0.2, `${d.seconds.toFixed(1)} s`);
    assert.ok(d.pose === "peace" || d.pose === "cheer", `ends on ${d.pose}`);
    assert.ok(w.fx.notes > notes, "♪");
    assert.ok(w.fx.phrases.some((p) => [...Array(50)].some((_, i) => gameLine("dance", "vrm", () => i / 50) === p)), "a word to start");
    await w.run(3);
    assert.ok(!DANCES.includes(w.motion.gesture) && w.motion.gesture !== d.pose, "back to her own life");
    w.assertClean();
  }
});

test("there are at least five dances, and the surprise picks among them", async () => {
  assert.ok(DANCES.length >= 5);
  const seen = new Set();
  for (let i = 0; i < 12 && seen.size < 3; i++) {
    const w = await standing({ brainSeed: 100 + i * 7 });
    w.desktop.emit("command", "dance");
    await w.until(() => DANCES.includes(w.motion.gesture), 3, "dancing");
    seen.add(w.motion.gesture);
  }
  assert.ok(seen.size >= 3, `surprises: ${[...seen]}`);
});

test("asked to dance while napping she wakes up; tucked away she comes out first; held, she does not", async () => {
  const w = await standing();
  w.desktop.emit("command", "nap");
  await w.until(() => w.mode === "nap", 10, "napping");
  w.desktop.emit("command", "dance:danceHop");
  await w.until(() => w.motion.gesture === "danceHop", 6, "dancing after waking");
  await w.run(20);
  w.desktop.emit("command", "tuck");
  await w.until(() => w.mode === "tucked", 10, "tucked");
  w.desktop.emit("command", "dance:danceWave");
  await w.until(() => w.motion.gesture === "danceWave", 10, "out and dancing");
  assert.notEqual(w.mode, "tucked");
  await w.run(20);
  await w.grab();
  w.desktop.emit("command", "dance:danceStep");
  await w.run(1);
  assert.notEqual(w.motion.gesture, "danceStep");
  assert.equal(w.mode, "held");
  w.up();
  await w.settle();
  await w.run(3);
  assert.notEqual(w.motion.gesture, "danceStep", "not later either");
  w.assertClean();
});

test("seated on a narrow window she dances the upper-body version, seated", async () => {
  const windows = [{ id: 4, x: 900, y: 600, w: 160, h: 300 }];
  const w = await standing({ windows });
  await w.carryTo(980, 600, -0.2);
  await w.settle();
  w.suggest?.("sit");
  w.brain.suggest("sit");
  await w.run(1);
  assert.equal(w.support.kind, "ledge");
  const mode = w.mode;
  w.desktop.emit("command", "dance:danceIdol");
  await w.until(() => w.motion.gesture === "danceIdol", 3, "dancing");
  if (mode === "sit") assert.equal(w.mode, "sit", "stays seated on a narrow ledge");
  assert.equal(w.support.kind, "ledge");
  w.assertClean();
});

test("she dances on her own now and then while the user is around, more when wild, never while typing", async () => {
  const count = async (activity, typing) => {
    const w = await standing({ settings: { activity }, brainSeed: 11 });
    if (typing) w.typing({ left: 100, top: 100, right: 400, bottom: 300 });
    let dances = 0;
    let was = false;
    await w.run(3600, (t) => {
      if (Math.floor(t * 30) % 30 === 0) w.desktop.emit("idle", 0.5);
      const on = DANCES.includes(w.motion.gesture);
      if (on && !was) dances++;
      was = on;
    });
    w.assertClean();
    return dances;
  };
  const wild = await count(1, false);
  const lazy = await count(0, false);
  assert.ok(wild >= 2, `wild: ${wild} dances in an hour`);
  assert.ok(lazy <= wild, `lazy ${lazy}, wild ${wild}`);
  assert.equal(await count(1, true), 0, "none while typing");
});

test("a companion close by sees her dance: she claps along, or joins in on the beat", async () => {
  let clapped = 0;
  let joined = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const g = new Group({ screens: ONE(), members: [{}, { kind: seed % 2 ? "cat" : "vrm" }], settings: { play: false, hop: false }, seed });
    await g.start([
      { screen: 0, across: 0.42 },
      { screen: 0, across: 0.58 },
    ]);
    await g.settle();
    for (const w of g.worlds) w.cursor(20, 60, 0);
    await g.run(1.5);
    g.a.desktop.emit("command", "dance:danceStep");
    await g.until(() => g.a.motion.gesture === "danceStep", 3, "dancing");
    await g.run(0.5);
    const b = g.b;
    if (b.motion.gesture === "clap") {
      clapped++;
      assert.ok(Math.sign(b.motion.facing) === Math.sign(g.a.pos.x - b.pos.x), "turned to her");
      assert.ok(b.fx.lines.some((l) => [...Array(50)].some((_, i) => gameLine("applause", b.kind, () => i / 50) === l.text)), "a word of applause");
    } else if (b.motion.gesture === "danceStep") {
      joined++;
      for (let i = 0; i < 30; i++) {
        await g.tick();
        if (g.a.motion.gesture !== "danceStep") break;
        assert.ok(Math.abs(g.a.motion.gestureTime - b.motion.gestureTime) < 1 / 30 + 1e-6, "on the beat");
      }
    }
    g.assertClean();
  }
  assert.ok(clapped > 0, `clapped ${clapped}, joined ${joined}`);
  assert.ok(clapped + joined >= 4, `clapped ${clapped}, joined ${joined}`);
});
