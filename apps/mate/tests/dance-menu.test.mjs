import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { Group, screen, DANCES } = W;

/** A repeatable random stream. */
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/**
 * Three of them out with all sorts going on (the others inviting her, the
 * user typing near her, windows moving, the menu's other choices, clicks),
 * then "Dance" from the menu at a random moment: she dances within 1.5 s,
 * and keeps dancing, unless she is held or put away.
 */
async function trial(seed) {
  const r = rng(seed * 7919);
  const two = r() < 0.4;
  const screens = two ? [screen(0, 0, 1920, 1080), screen(1920, 0, 1920, 1080)] : [screen(0, 0, 1920, 1080)];
  const windows = [
    { id: 11, x: 200 + Math.floor(r() * 600), y: 400 + Math.floor(r() * 300), w: 300 + Math.floor(r() * 500), h: 300, title: "A" },
    { id: 12, x: 900 + Math.floor(r() * 600), y: 500 + Math.floor(r() * 300), w: 160 + Math.floor(r() * 300), h: 250, title: "B" },
  ];
  const g = new Group({ screens, windows, members: [{}, {}, { kind: "cat" }], settings: { hop: true, activity: r(), travel: two ? 1 : 0, play: r() < 0.5 }, seed });
  await g.start([0, 1, 2].map(() => ({ screen: 0, across: 0.2 + r() * 0.6 })));
  await g.settle();
  const { a, b, c } = g;
  for (const w of g.worlds) w.cursor(20, 60, 0);
  let typing = false;
  const chaos = (quiet) => {
    if (r() < 0.01) (r() < 0.5 ? b : c).brain.play(r() < 0.5 ? undefined : "pattyCake", false);
    if (r() < 0.01) b.brain.inviteTo(b.brain.peer(0), "pattyCake", false);
    if (r() < 0.005) {
      typing = !typing;
      const zone = typing ? { left: Math.round(a.pos.x - 300 + r() * 300), top: 700, right: Math.round(a.pos.x + r() * 400), bottom: 1040 } : null;
      for (const w of g.worlds) w.typing(zone);
    }
    if (r() < 0.006) {
      const id = r() < 0.5 ? 11 : 12;
      const dx = Math.round((r() - 0.5) * 200);
      for (const w of g.worlds) for (const fw of w.desktop.windows) if (fw.id === id) fw.x += dx;
    }
    if (r() < 0.02) for (const w of g.worlds) w.desktop.emit("idle", r() < 0.9 ? 0.3 : 400);
    if (!quiet && r() < 0.004) a.desktop.emit("command", ["nap", "tuck", "play", "chat", "return", "wake", "time"][Math.floor(r() * 7)]);
    if (r() < 0.003) void a.click();
  };
  await g.run(3 + r() * 22, () => chaos(false));
  const id = r() < 0.3 ? "dance" : `dance:${DANCES[Math.floor(r() * DANCES.length)]}`;
  const was = `${a.mode}${a.in.plan.length ? ` with a plan (${a.in.plan.map((s) => s.kind)})` : ""}`;
  a.desktop.emit("command", id);
  let started = -1;
  let away = false;
  await g.run(1.5, (t) => {
    chaos(true);
    if (a.mode === "held" || a.mode === "hidden") away = true;
    if (started < 0 && DANCES.includes(a.motion.gesture)) started = t;
  });
  if (away) return null;
  if (started < 0) return `seed ${seed} (${id}, ${was}): not dancing after 1.5 s (${a.mode}, ${a.motion.gesture})`;
  let dropped = "";
  await g.run(3, () => {
    chaos(true);
    if (!dropped && !a.in.danceName) dropped = `${a.mode} ${a.motion.gesture}`;
  });
  return dropped ? `seed ${seed} (${id}, ${was}): stopped dancing (${dropped})` : null;
}

test("Dance from the menu: at any moment, whatever is going on, she dances within 1.5 s and keeps dancing", async () => {
  const fails = [];
  for (let seed = 1; seed <= 30; seed++) {
    const f = await trial(seed);
    if (f) fails.push(f);
  }
  assert.deepEqual(fails, []);
});

/** Two of them on one floor, the pointer out of the way. */
async function pair(opts = {}) {
  const g = new Group({ screens: [screen(0, 0, 1920, 1080)], windows: opts.windows, members: [{}, {}], settings: { hop: false, play: false, ...opts.settings }, seed: opts.seed ?? 5 });
  await g.start([{ screen: 0, across: 0.35 }, { screen: 0, across: 0.65 }]);
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1);
  return g;
}

test("a peer's invite while she dances (or is about to) is declined, and her dance goes on", async () => {
  const g = await pair();
  const { a, b } = g;
  a.desktop.emit("command", "dance:danceIdol");
  // The invite comes the same moment.
  b.brain.inviteTo(b.brain.peer(0), "pattyCake", true);
  await g.run(1.5);
  assert.equal(a.motion.gesture, "danceIdol");
  assert.equal(a.in.social.session, null);
  assert.equal(b.in.social.session, null, "declined");
  await g.run(2);
  b.brain.inviteTo(b.brain.peer(0), "pattyCake", true);
  await g.run(1);
  assert.equal(a.motion.gesture, "danceIdol");
  assert.equal(a.in.social.session, null);
  g.assertClean();
});

test("typing right over her doesn't stop a dance asked from the menu; tucked away from typing, she comes out for it", async () => {
  const g = await pair();
  const { a } = g;
  a.desktop.emit("command", "dance:danceRobot");
  await g.run(0.5);
  const zone = { left: Math.round(a.pos.x - 300), top: 700, right: Math.round(a.pos.x + 300), bottom: 1040 };
  for (const w of g.worlds) w.typing(zone);
  await g.run(3);
  assert.equal(a.motion.gesture, "danceRobot");
  // Typing all over the floor: once the dance is over she tucks away.
  for (const w of g.worlds) w.typing({ left: 0, top: 800, right: 1820, bottom: 1040 });
  await g.until(() => a.mode === "tucked", 25, "tucked away from the typing");
  a.desktop.emit("command", "dance:danceStep");
  await g.until(() => a.motion.gesture === "danceStep", 1.5, "dancing");
  g.assertClean();
});

test("about to hop, or on her way somewhere: the menu's dance starts at once", async () => {
  const g = await pair({ settings: { hop: true } });
  const { a } = g;
  // A plan of her own, mid-way.
  a.in.plan = [{ kind: "walk", x: a.pos.x + 600 }, { kind: "walk", x: a.pos.x - 200 }];
  a.in.ideaIn = 0;
  await g.run(0.3);
  a.desktop.emit("command", "dance:danceWave");
  await g.until(() => a.motion.gesture === "danceWave", 1.5, "dancing");
  await g.run(2);
  assert.equal(a.motion.gesture, "danceWave");
  g.assertClean();
});

test("Dance from the menu while tucked away: she walks all the way in first, then dances on screen", async () => {
  for (const seed of [1002, 5, 77]) {
    const g = new Group({ screens: [screen(0, 0, 1920, 1080)], windows: [{ id: 5, x: 300, y: 600, w: 900, h: 380 }], members: [{}, {}], settings: { hop: false, play: false, social: true }, seed });
    await g.start([{ screen: 0, across: 0.75 }, { screen: 0, across: 0.2 }]);
    await g.settle();
    for (const w of g.worlds) w.cursor(20, 60, 0);
    await g.run(1.5);
    const { a } = g;
    a.desktop.emit("command", "tuck");
    await g.until(() => a.mode === "tucked", 15, "tucked");
    await g.run(2);
    a.desktop.emit("command", `dance:${DANCES[0]}`);
    await g.until(() => a.in.danceName !== null, 4, "dancing");
    const edge = Math.min(a.pos.x - 0, 1920 - a.pos.x);
    assert.ok(edge >= a.H * 0.8, `dancing ${edge.toFixed(0)} px from the edge (H ${a.H.toFixed(0)}), seed ${seed}`);
    g.assertClean();
  }
});

test("Play together picked in the air, then Dance before she lands: she dances once down, and no game takes its place", async () => {
  for (const seed of [1, 2, 3]) {
    const g = new Group({ screens: [screen(0, 0, 1920, 1080)], members: [{}, {}], settings: { hop: false, play: false, social: true }, seed });
    await g.start([{ screen: 0, across: 0.7 }, { screen: 0, across: 0.3 }]);
    await g.settle();
    for (const w of g.worlds) w.cursor(20, 60, 0);
    await g.run(1.5);
    const { a } = g;
    await a.carryTo(1300, 1040, -1.5);
    for (const w of g.worlds) w.cursor(20, 60, 0);
    assert.equal(a.mode, "air", "set-up: falling");
    a.desktop.emit("command", "play:1:pattyCake");
    await g.tick();
    a.desktop.emit("command", `dance:${DANCES[1]}`);
    let danced = 0;
    let game = null;
    await g.run(4, () => {
      if (a.in.danceName) danced++;
      game = game ?? a.in.social.session?.game ?? null;
    });
    assert.ok(danced > 60, `${danced} frames dancing, seed ${seed}`);
    assert.equal(game, null, "no game");
    g.assertClean();
  }
});

test("a dance asked with nothing under her (her window just went) is off, and nothing waits for it", async () => {
  const g = new Group({ screens: [screen(0, 0, 1920, 1080)], members: [{}, {}], settings: { hop: false, play: false, social: true }, seed: 4 });
  await g.start([{ screen: 0, across: 0.7 }, { screen: 0, across: 0.3 }]);
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1.5);
  const { a } = g;
  a.brain.suggest("stand");
  await g.tick();
  a.in.support = null;
  a.desktop.emit("command", `dance:${DANCES[0]}`);
  assert.equal(a.in.danceName, null);
  assert.equal(a.in.danceAsked, false, "nothing asked left over");
  assert.equal(a.in.pendingDance, null);
  await g.settle();
  g.assertClean();
});
