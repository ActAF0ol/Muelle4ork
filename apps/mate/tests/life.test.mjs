import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";
import { life as L } from "./support/life-load.mjs";

const { World, screen } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];

// The idle gestures by where she is (brain.ts), what the pointer coming near
// adds, and the curious ones any calm pose may show.
const STAND = ["sway", "bounce", "heart", "peace", "tilt", "search"];
const EDGE = ["kick", "chin", "sway", "tilt"];
const FLOOR = ["chin", "hug", "sway"];
const NEAR = ["waveBoth", "fingerHeart", "peace"];
const CURIOUS = ["tilt", "search"];

/** Records each gesture as it starts: name, base, when, and how long it stayed on. */
function recorder(w) {
  const seen = [];
  // One already on when recording starts is not counted.
  let current = w.body.motion && w.body.motion.gesture !== "none" ? { gesture: w.body.motion.gesture, at: w.in.time } : null;
  return {
    seen,
    step() {
      const m = w.body.motion;
      if (!m) return;
      if (current && m.gesture !== current.gesture) {
        current.seconds = w.in.time - current.at;
        current = null;
      }
      if (!current && m.gesture !== "none") {
        current = { gesture: m.gesture, base: m.base, at: w.in.time, mood: m.mood, seconds: 0 };
        seen.push(current);
      }
    },
  };
}

async function standing(opts = {}) {
  const w = new World({ screens: ONE(), kind: "vrm", ...opts, settings: { play: false, hop: false, ...opts.settings } });
  await w.start(opts.saved ?? { screen: 0, across: 0.5 });
  await w.settle();
  // The pointer far away and still.
  w.cursor(20, 60, 0);
  await w.run(0.3);
  return w;
}

/** Keeps her in one pose (asking again whenever she gets up) for a while, recording gestures. */
async function holdPose(w, action, seconds) {
  const rec = recorder(w);
  w.brain.suggest(action);
  await w.run(seconds, () => {
    rec.step();
    if (action === "sit" && w.mode !== "sit" && w.mode !== "rest") w.brain.suggest("sit");
    if (action === "rest" && w.mode !== "rest") w.brain.suggest("rest");
    if (action === "stand" && w.mode !== "idle") w.brain.suggest("stand");
  });
  return rec.seen;
}

// ------------------------------------------------------------------ idle life

test("calm, she keeps doing little gestures: varied, never twice in a row, fitting her pose", async () => {
  // Standing on the floor, sitting on a window's edge, sitting on the floor.
  const cases = [
    { action: "stand", base: "stand", allowed: [...STAND, "stretch"], windows: [] },
    { action: "sit", base: "sit", allowed: [...EDGE, ...CURIOUS], windows: [{ id: 3, x: 400, y: 600, w: 1100, h: 400 }] },
    { action: "rest", base: "floorSit", allowed: [...FLOOR, ...CURIOUS], windows: [] },
  ];
  for (const c of cases) {
    const w = await standing({ windows: c.windows, settings: { activity: 0.5 } });
    if (c.windows.length) {
      await w.carryTo(900, 600, -0.2);
      await w.settle();
      assert.equal(w.support.kind, "ledge");
      // The pointer that carried her goes away.
      w.cursor(20, 60, 0);
      await w.run(5);
    }
    const seen = (await holdPose(w, c.action, 240)).filter((g) => g.base === c.base);
    const names = seen.map((g) => g.gesture);
    assert.ok(seen.length >= 15, `${c.base}: only ${seen.length} gestures in 4 minutes`);
    assert.ok(new Set(names).size >= 3, `${c.base}: little variety ${names}`);
    for (const g of names) assert.ok(c.allowed.includes(g), `${c.base}: ${g} does not fit`);
    for (let i = 1; i < names.length; i++) assert.notEqual(names[i], names[i - 1], `${c.base}: ${names[i]} twice in a row`);
    // Each plays a few seconds, with pauses between (she breathes and looks around).
    for (const g of seen.slice(0, -1)) assert.ok(g.seconds >= 1.5 && g.seconds <= 7.5, `${c.base}: ${g.gesture} for ${g.seconds.toFixed(1)}s`);
    let busy = 0;
    for (const g of seen) busy += g.seconds;
    assert.ok(busy < 240 * 0.8, `${c.base}: no pauses (${busy.toFixed(0)}s of gestures)`);
    // Happy and relaxed mostly.
    const warm = seen.filter((g) => g.mood === "happy" || g.mood === "relaxed").length;
    assert.ok(warm >= seen.length * 0.6, `${c.base}: ${warm}/${seen.length} warm faces`);
    w.assertClean();
  }
});

test("the pointer coming near gets a greeting aimed at it: waveBoth, fingerHeart or peace, happy", async () => {
  const w = await standing();
  w.brain.suggest("stand");
  await w.run(2);
  const rec = recorder(w);
  // The pointer comes over and hovers beside her, moving a little.
  const h = w.head();
  await w.run(1.5, (t) => {
    w.cursor(h.x + w.H * 0.9 + Math.sin(t * 3) * 20, h.y + w.H * 0.3);
    rec.step();
  });
  const greeting = rec.seen[0];
  assert.ok(greeting, "greets the pointer");
  assert.ok(NEAR.includes(greeting.gesture), greeting.gesture);
  assert.equal(greeting.mood, "happy");
  const look = w.motion.look;
  assert.ok(look, "looks at the pointer");
  const x = w.brain.window.x + look.x * w.in.scale;
  assert.ok(Math.abs(x - w.cursorAt.x) < 2, `looks at the pointer (${x.toFixed(0)} vs ${w.cursorAt.x.toFixed(0)})`);
  w.assertClean();
});

test("hearts for the loving gestures come sparingly", async () => {
  const w = await standing({ settings: { activity: 1 } });
  const times = [];
  let hearts = 0;
  await w.run(600, () => {
    if (w.mode !== "idle" && w.mode !== "rest") w.brain.suggest("stand");
    if (w.fx.hearts !== hearts) {
      hearts = w.fx.hearts;
      times.push(w.in.time);
    }
  });
  assert.ok(hearts >= 2, `${hearts} hearts in 10 minutes`);
  assert.ok(hearts <= 600 / 20, `${hearts} hearts in 10 minutes`);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 20, "at least 20 s apart");
  w.assertClean();
});

test("she yawns before dozing off", async () => {
  const w = await standing({ settings: { napMinutes: 1 } });
  const rec = recorder(w);
  for (let s = 50; s < 64; s++) {
    w.desktop.emit("idle", s);
    await w.run(1, () => rec.step());
    if (w.mode === "nap") break;
  }
  assert.equal(w.mode, "nap");
  const yawn = rec.seen.find((g) => g.gesture === "yawn");
  assert.ok(yawn, `yawned first: ${rec.seen.map((g) => g.gesture)}`);
  assert.equal(yawn.mood, "sleepy");
  w.assertClean();
});

// ------------------------------------------------------------------ curiosity

/** The screen point she looks at, or null. */
function looking(w) {
  const l = w.motion.look;
  if (!l) return null;
  const win = w.brain.window;
  return { x: win.x + l.x * w.in.scale, y: win.y + l.y * w.in.scale };
}

test("a window that appears gets looked at, with a curious tilt", async () => {
  const w = await standing({ saved: { screen: 0, across: 0.75 } });
  w.brain.suggest("sit");
  await w.run(6);
  const rec = recorder(w);
  w.desktop.windows.unshift({ id: 8, x: 150, y: 420, w: 600, h: 400 });
  let looked = false;
  await w.run(5, () => {
    rec.step();
    const at = looking(w);
    if (at && at.x >= 150 && at.x <= 750 && Math.abs(at.y - 420) < w.H * 0.2) looked = true;
  });
  assert.ok(looked, "looked at the new window's top");
  assert.ok(rec.seen.some((g) => g.gesture === "tilt"), `tilted: ${rec.seen.map((g) => g.gesture)}`);
  assert.ok(w.fx.wonders >= 1, "a little ?");
  w.assertClean();
});

test("she looks around: the target changes often, never stares at one thing", async () => {
  const w = await standing();
  w.brain.suggest("sit");
  const targets = [];
  let last = "start";
  let longest = 0;
  let since = 0;
  await w.run(90, () => {
    if (w.mode !== "rest") w.brain.suggest("sit");
    const at = looking(w);
    const key = at ? `${Math.round(at.x)},${Math.round(at.y)}` : "ahead";
    if (key !== last) {
      targets.push(key);
      longest = Math.max(longest, w.in.time - since);
      since = w.in.time;
      last = key;
    }
  });
  assert.ok(targets.length >= 25, `${targets.length} changes of gaze in 90 s`);
  assert.ok(new Set(targets).size >= 15, "many different places");
  assert.ok(targets.includes("ahead"), "sometimes just ahead");
  assert.ok(longest < 12, `stared ${longest.toFixed(1)}s at one place`);
  w.assertClean();
});

test("a fast pointer or a click far away catches her eye", async () => {
  const w = await standing({ saved: { screen: 0, across: 0.1 } });
  w.brain.suggest("sit");
  await w.run(3);
  let caught = 0;
  for (let k = 0; k < 6; k++) {
    // A quick sweep across the top right of the screen, then a click there.
    for (let i = 0; i <= 12; i++) {
      w.cursor(1000 + i * 70, 120, 0);
      await w.tick();
    }
    w.cursor(1840, 120, 1);
    await w.tick();
    w.cursor(1840, 120, 0);
    await w.run(0.5);
    const at = looking(w);
    if (at && Math.abs(at.x - 1840) < 2 && Math.abs(at.y - 120) < 2) caught++;
    await w.run(4);
  }
  assert.ok(caught >= 4, `looked at the pointer ${caught} of 6 times`);
  w.assertClean();
});

test("a window popping up right next to her startles her into a little hop", async () => {
  const w = await standing();
  w.brain.suggest("stand");
  await w.run(1);
  const bangs = w.fx.bangs;
  const x = w.pos.x;
  w.desktop.windows.unshift({ id: 9, x: Math.round(x + w.H * 0.4), y: 600, w: 700, h: 400 });
  let hopped = false;
  let surprised = false;
  await w.run(4, () => {
    if (w.mode === "air") hopped = true;
    if (w.body.motion.mood === "surprised") surprised = true;
  });
  assert.ok(hopped, "hops");
  assert.ok(surprised, "surprised");
  assert.ok(w.fx.bangs > bangs, "a !");
  w.assertClean();
});

test("now and then she goes over to a new window, or hops onto it", async () => {
  const w = await standing({ saved: { screen: 0, across: 0.2 }, settings: { activity: 1, hop: true } });
  let went = 0;
  for (let k = 0; k < 12 && went < 2; k++) {
    w.brain.suggest("stand");
    await w.run(3);
    const id = 20 + k;
    w.desktop.windows.unshift({ id, x: 1100, y: 640, w: 650, h: 360 });
    let meant = false;
    await w.run(10, () => {
      if (w.in.inspecting === id) meant = true;
    });
    const onIt = w.support?.kind === "ledge" && w.support.window === id;
    // She set out for it, and got onto it or right up to it.
    if (meant && (onIt || w.pos.x > 1100 - w.H * 0.6)) went++;
    // Back to the left for the next one.
    w.desktop.windows = w.desktop.windows.filter((x) => x.id !== id);
    w.reportLedge();
    await w.run(3);
    await w.settle(6);
    await w.carryTo(400, 1032, -0.3);
    await w.settle(6);
  }
  assert.ok(went >= 2, `went to look ${went} times`);
  w.assertClean();
});

// ------------------------------------------------------------------ phrases

test("little phrases are rare: a few minutes apart, only while the user is there, never hidden", async () => {
  const w = await standing({ windows: [{ id: 4, x: 900, y: 600, w: 700, h: 400 }], settings: { activity: 1 } });
  // Half an hour of someone working: the pointer moves every few seconds.
  let idle = 0;
  let t0 = 0;
  const said = [];
  let count = 0;
  await w.run(1800, (t) => {
    if (t - t0 >= 1) {
      t0 = t;
      idle = Math.floor(t) % 7 === 0 ? 0.3 : idle + 1;
      w.desktop.emit("idle", idle);
      if (idle < 1) w.cursor(100 + ((t * 37) % 1700), 100 + ((t * 13) % 800), 0);
    }
    if (w.fx.phrases.length !== count) {
      count = w.fx.phrases.length;
      said.push({ text: w.fx.phrases[count - 1], t: w.in.time });
    }
  });
  assert.ok(said.length >= 2, `${said.length} phrases in 30 minutes`);
  assert.ok(said.length <= 1800 / 180 + 1, `${said.length} phrases in 30 minutes`);
  for (let i = 1; i < said.length; i++) assert.ok(said[i].t - said[i - 1].t >= 30, "never back to back");
  const unprompted = said.filter((s) => s.text !== "Okaeri~!" && s.text !== "Meccha kawaii!");
  for (let i = 1; i < unprompted.length; i++) assert.ok(unprompted[i].t - unprompted[i - 1].t >= 180, "unprompted ones minutes apart");
  for (const s of said) assert.ok(s.text.length <= 16, `short: ${s.text}`);

  // Hidden behind a full-screen app for ten minutes of input: nothing.
  const before = w.fx.phrases.length;
  w.desktop.emit("fullscreen", true);
  await w.run(600, (t) => {
    if (Math.floor(t * 30) % 30 === 0) {
      w.cursor(200 + ((t * 41) % 1500), 300, 0);
      w.desktop.emit("idle", 0.3);
    }
  });
  assert.equal(w.fx.phrases.length, before, "nothing said while hidden");
  w.desktop.emit("fullscreen", false);
  await w.run(1);

  // Nobody at the computer: nothing either.
  const quiet = w.fx.phrases.length;
  for (let s = 30; s < 240; s++) {
    w.desktop.emit("idle", s);
    await w.run(1);
  }
  assert.equal(w.fx.phrases.length, quiet, "nothing said to an empty room");
  w.assertClean();
});

test("patted a lot: \"Meccha kawaii!\"", async () => {
  const w = await standing();
  w.brain.suggest("stand");
  await w.run(1);
  await w.run(5, (t) => {
    const h = w.head();
    w.cursor(h.x + Math.sin(t * Math.PI * 2 * 2.4) * h.r * 0.85, h.y - h.r * 0.5);
  });
  assert.ok(w.fx.phrases.includes("Meccha kawaii!"), `said ${w.fx.phrases}`);
  w.assertClean();
});

test("back after a while away: a happy wave or finger heart and \"Okaeri~!\" (Kuro: \"Okaeri nya~!\")", async () => {
  for (const [kind, words] of [["vrm", "Okaeri~!"], ["cat", "Okaeri nya~!"]]) {
    const w = await standing({ kind, settings: { napMinutes: 0 } });
    for (let s = 1; s < 90; s += 1) {
      w.desktop.emit("idle", s);
      await w.run(1);
    }
    const rec = recorder(w);
    w.desktop.emit("idle", 0.3);
    w.cursor(600, 500, 0);
    await w.run(1, () => rec.step());
    assert.ok(rec.seen.some((g) => g.gesture === "waveBoth" || g.gesture === "fingerHeart"), `${rec.seen.map((g) => g.gesture)}`);
    assert.equal(w.motion.mood, "happy");
    assert.deepEqual(w.fx.phrases, [words]);
    w.assertClean();
  }
});

// ------------------------------------------------------------------ naps

/** A mouse moving about and typing (idle resets), away from her head. */
async function busyUser(w, seconds) {
  await w.run(seconds, (t) => {
    if (Math.floor(t * 30) % 15 === 0) w.desktop.emit("idle", 0.2);
    // Around the screen, now and then close by.
    const near = Math.floor(t / 5) % 3 === 0;
    const x = near ? w.pos.x + w.H * 1.2 + Math.sin(t * 2) * 60 : 200 + ((t * 300) % 1500);
    w.cursor(x, near ? w.pos.y - w.H * 0.4 : 300 + Math.sin(t) * 200, 0);
  });
}

test("a nap she was asked for lasts through mouse moves and typing; a click wakes her", async () => {
  const w = await standing();
  w.desktop.emit("command", "nap");
  await w.tick();
  assert.equal(w.mode, "nap");
  await busyUser(w, 120);
  assert.equal(w.mode, "nap", "still asleep after two minutes of input");
  assert.ok(w.motion.eyesClosed);
  await w.click();
  await w.tick();
  assert.notEqual(w.mode, "nap");
  assert.equal(w.motion.gesture, "stretch");
  w.assertClean();
});

test("a nap she was asked for ends on purpose: a pat, picking her up, \"wake\", an alarm", async () => {
  for (const how of ["pat", "pick up", "wake", "alarm"]) {
    const w = await standing();
    w.desktop.emit("command", "nap");
    await w.tick();
    await busyUser(w, 20);
    assert.equal(w.mode, "nap", `${how}: asleep`);
    if (how === "pat") {
      await w.run(2.5, (t) => {
        const h = w.head();
        w.cursor(h.x + Math.sin(t * Math.PI * 2 * 2.4) * h.r * 0.85, h.y - h.r * 0.5);
      });
    } else if (how === "pick up") {
      await w.grab();
      w.up();
      await w.settle();
    } else if (how === "wake") {
      w.desktop.emit("command", "wake");
      await w.tick();
    } else {
      w.desktop.emit("alarm", { label: "Tea" });
      await w.tick();
    }
    assert.notEqual(w.mode, "nap", `${how} wakes her`);
    w.assertClean();
  }
});

test("a nap she was asked for ends by itself only after a long while", async () => {
  const w = await standing();
  w.desktop.emit("command", "nap");
  await w.tick();
  await w.run(29 * 60);
  assert.equal(w.mode, "nap", "asleep after 29 minutes");
  await w.run(32 * 60);
  assert.notEqual(w.mode, "nap", "up within an hour");
  w.assertClean();
});

test("a nap from idling still ends when the user is back, with a welcome back", async () => {
  const w = await standing({ settings: { napMinutes: 1 } });
  for (let s = 55; s < 70 && w.mode !== "nap"; s++) {
    w.desktop.emit("idle", s);
    await w.run(1);
  }
  assert.equal(w.mode, "nap");
  w.desktop.emit("idle", 0.3);
  w.cursor(600, 500, 0);
  await w.tick();
  assert.notEqual(w.mode, "nap", "wakes when the user is back");
  assert.equal(w.motion.gesture, "stretch");
  const rec = recorder(w);
  await w.run(4, () => rec.step());
  assert.ok(rec.seen.some((g) => g.gesture === "waveBoth" || g.gesture === "fingerHeart"), `${rec.seen.map((g) => g.gesture)}`);
  assert.ok(w.fx.phrases.includes("Okaeri~!"));
  w.assertClean();
});

// ------------------------------------------------------------------ life together (0.1.61)
// life.ts: what the companions out together would like to do with each other
// (games, chats, visits, reactions), paced for the whole group. Each one runs
// her own Life; `together` below plays the brains: it asks each Life once a
// second, carries out what she asks (when her partner is free) and reports
// back with `did`, as the brain does. Deterministic: every Life gets a seeded rand.

const { Life, PAIR_GAMES, pairOf, REACT_WINDOW } = L;

/** A small seeded generator (mulberry32). */
function seeded(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = ["Chloe", "Kuro", "Mia", "Yui"];
const GROUPS = { 2: ["vrm", "vrm"], 3: ["vrm", "cat", "vrm"], 4: ["vrm", "cat", "vrm", "vrm"] };
const HOUR = 3600;

/**
 * Runs `kinds.length` companions for `seconds` at 1 Hz. Games last 8–14 s and
 * chats 14–22 s (both busy); a visit walks her next to her partner (busy 5 s);
 * a reaction keeps her busy 3 s. A partner on another screen comes over for a
 * game or chat. `wander` moves a free one now and then on her screen, `roam`
 * to another screen. `held(t, i)` keeps one busy (picked up, asleep…);
 * `refuse` is the share of asks the brain can't carry out; `full` false calls
 * `did` with two arguments only; `stay` keeps everyone on her monitor (they
 * play across it).
 */
function together({
  kinds = GROUPS[2],
  screens,
  xs,
  seconds = HOUR,
  settings = {},
  seed = 1,
  userHere = () => true,
  typing = () => false,
  held = () => false,
  refuse = 0,
  wander = 1 / 150,
  roam = 0,
  nScreens = 3,
  full = true,
  stay = false,
} = {}) {
  const world = seeded(seed * 7919 + 13);
  const set = { social: true, playAmount: 0.5, talk: false, chattiness: 0.35, travel: 0.3, ...settings };
  const comps = kinds.map((kind, i) => ({
    index: i,
    kind,
    name: NAMES[i],
    life: new Life(i, kind, seeded(seed * 101 + i * 17 + 1)),
    status: {
      index: i,
      kind,
      name: NAMES[i],
      x: xs?.[i] ?? 300 + i * 450,
      y: 1040,
      height: kind === "cat" ? 160 : 400,
      screen: screens?.[i] ?? 0,
      on: "floor",
      window: 0,
      free: true,
      facing: 0,
    },
    busyUntil: -1,
  }));
  for (const c of comps) c.peers = comps.filter((o) => o !== c).map((o) => o.status);
  const did = (c, kind, now, other, game) => (full ? c.life.did(kind, now, other, game) : c.life.did(kind, now));
  const log = [];
  let here = 0;
  for (let t = 0; t < seconds; t++) {
    const present = userHere(t);
    if (present) here++;
    for (const c of comps) c.status.free = t >= c.busyUntil && !held(t, c.index);
    for (const c of comps) {
      const s = c.status;
      if (s.free && world() < wander) s.x = 100 + world() * 1700;
      if (s.free && roam && world() < roam) s.screen = (s.screen + 1 + Math.floor(world() * (nScreens - 1))) % nScreens;
      // The brains aren't in step: each asks at her own moment in the second.
      const now = t + c.index * 0.31;
      const self = { index: c.index, kind: c.kind, name: c.name, screen: s.screen, x: s.x, free: s.free };
      const intent = c.life.next({ now, wall: 0, self, peers: c.peers, settings: set, userHere: present, typing: typing(t), height: s.height });
      if (!intent) continue;
      const entry = { t, now, kind: intent.kind, from: c.index, with: intent.with ?? intent.about, game: intent.game, event: intent.event };
      entry.free = s.free;
      entry.here = present;
      entry.typing = typing(t);
      entry.done = false;
      log.push(entry);
      if (intent.kind === "react") {
        c.busyUntil = t + 3;
        s.free = false;
        entry.done = true;
        did(c, "react", now);
        continue;
      }
      const p = comps[intent.with];
      entry.cross = p.status.screen !== s.screen;
      entry.dx = Math.abs(p.status.x - s.x);
      entry.partnerFree = p.status.free;
      if (!p.status.free || !s.free || world() < refuse) continue;
      entry.done = true;
      if (intent.kind === "visit") {
        if (!stay) s.screen = p.status.screen;
        s.x = Math.min(1800, p.status.x + 250);
        c.busyUntil = t + 5;
        s.free = false;
        did(c, "visit", now, p.index);
        did(p, "visit", now + 0.1, c.index);
      } else {
        const seconds = intent.kind === "game" ? 8 + world() * 6 : 14 + world() * 8;
        if (entry.cross && !stay) {
          p.status.screen = s.screen;
          p.status.x = Math.min(1800, s.x + 200);
        }
        c.busyUntil = p.busyUntil = t + seconds;
        s.free = p.status.free = false;
        did(c, intent.kind, now, p.index, intent.game);
        did(p, intent.kind, now + 0.1, c.index, intent.game);
      }
    }
  }
  return { log, here, comps };
}

/** Mean seconds of the user being around between two `kind`s carried out, over several seeds. */
function meanGap(kind, opts, seeds = [1, 2, 3, 4, 5, 6]) {
  let count = 0;
  let here = 0;
  for (const seed of seeds) {
    const r = together({ ...opts, seed });
    count += r.log.filter((e) => e.kind === kind && e.done).length;
    here += r.here;
  }
  return count ? here / count : Infinity;
}

const MIN = 60;

test("life: games together follow 'How often they play' for the whole group, however many are out", () => {
  for (const n of [2, 3, 4]) {
    const kinds = GROUPS[n];
    const rare = meanGap("game", { kinds, seconds: 6 * HOUR, settings: { playAmount: 0 } });
    const half = meanGap("game", { kinds, seconds: 3 * HOUR, settings: { playAmount: 0.5 } });
    const often = meanGap("game", { kinds, seconds: 3 * HOUR, settings: { playAmount: 1 } });
    assert.ok(rare >= 13 * MIN && rare <= 22 * MIN, `${n} out, play 0: a game every ${(rare / MIN).toFixed(1)} min`);
    assert.ok(half >= 3 * MIN && half <= 6.5 * MIN, `${n} out, play 0.5: every ${(half / MIN).toFixed(1)} min`);
    assert.ok(often >= 45 && often <= 90, `${n} out, play 1: every ${often.toFixed(0)} s`);
  }
});

test("life: chats between them follow 'How chatty', and none with talk off", () => {
  for (const n of [2, 3, 4]) {
    const kinds = GROUPS[n];
    const quiet = meanGap("chat", { kinds, seconds: 8 * HOUR, settings: { talk: true, chattiness: 0 } });
    const half = meanGap("chat", { kinds, seconds: 3 * HOUR, settings: { talk: true, chattiness: 0.5 } });
    const chatty = meanGap("chat", { kinds, seconds: 3 * HOUR, settings: { talk: true, chattiness: 1 } });
    assert.ok(quiet >= 18 * MIN, `${n} out, chattiness 0: a chat every ${(quiet / MIN).toFixed(1)} min`);
    assert.ok(half >= 3.5 * MIN && half <= 7 * MIN, `${n} out, chattiness 0.5: every ${(half / MIN).toFixed(1)} min`);
    assert.ok(chatty >= 35 && chatty <= 90, `${n} out, chattiness 1: every ${chatty.toFixed(0)} s`);
    const r = together({ kinds, seconds: 2 * HOUR, settings: { talk: false, chattiness: 1 } });
    assert.equal(r.log.filter((e) => e.kind === "chat" || e.kind === "react").length, 0, "talk off: no chats or reactions");
  }
});

test("life: everything at full, games and chats both keep their pace", () => {
  for (const n of [2, 4]) {
    const opts = { kinds: GROUPS[n], seconds: 3 * HOUR, settings: { talk: true, chattiness: 1, playAmount: 1 } };
    const games = meanGap("game", opts);
    const chats = meanGap("chat", opts);
    assert.ok(games >= 40 && games <= 90, `${n} out: a game every ${games.toFixed(0)} s`);
    assert.ok(chats >= 35 && chats <= 90, `${n} out: a chat every ${chats.toFixed(0)} s`);
  }
});

test("life: she wanders over to someone now and then, more with more play, never constantly", () => {
  const kinds = GROUPS[4];
  const rare = meanGap("visit", { kinds, seconds: 6 * HOUR, settings: { playAmount: 0 } });
  const half = meanGap("visit", { kinds, seconds: 4 * HOUR, settings: { playAmount: 0.5 } });
  const often = meanGap("visit", { kinds, seconds: 4 * HOUR, settings: { playAmount: 1 } });
  assert.ok(often < half && half < rare, `visits every ${often.toFixed(0)} / ${half.toFixed(0)} / ${rare.toFixed(0)} s`);
  assert.ok(often >= 2 * MIN && often <= 8 * MIN, `play 1: a visit every ${(often / MIN).toFixed(1)} min`);
  assert.ok(rare >= 15 * MIN, `play 0: a visit every ${(rare / MIN).toFixed(1)} min`);
  // Never to someone she's already next to (1.6 heights, a woman's 400 px).
  const r = together({ kinds, seconds: 4 * HOUR, roam: 1 / 600, settings: { playAmount: 1, travel: 0.5 } });
  const visits = r.log.filter((e) => e.kind === "visit");
  assert.ok(visits.length > 20, `${visits.length} visits`);
  for (const e of visits) assert.ok(e.cross || e.dx >= 640, `a visit to someone ${e.dx.toFixed(0)} px away`);
});

test("life: nothing while the user is away, or with social play off", () => {
  // Away for 40 minutes of every hour.
  const userHere = (t) => t % HOUR < 20 * MIN;
  for (const n of [2, 4]) {
    const r = together({ kinds: GROUPS[n], seconds: 6 * HOUR, userHere, settings: { talk: true, chattiness: 1, playAmount: 1 } });
    assert.ok(r.log.length > 50, `${r.log.length} things while the user was there`);
    assert.equal(r.log.filter((e) => !e.here).length, 0, "nothing while away");
  }
  const off = together({ kinds: GROUPS[4], seconds: 2 * HOUR, settings: { social: false, talk: true, chattiness: 1, playAmount: 1 } });
  assert.equal(off.log.length, 0, "social off: nothing");
  // Away, a moment seen isn't answered either.
  const life = new Life(1, "vrm", seeded(3));
  const peers = [peer(0, "vrm", 0, 500)];
  const input = (now, userHere) => ({ now, wall: 0, self: me(1, 0, 900), peers, settings: SOCIAL, userHere, typing: false, height: 400 });
  life.next(input(0, false));
  life.saw("arrive", 0, 0.2);
  for (let t = 1; t <= 10; t++) assert.equal(life.next(input(t, false)), null);
});

test("life: games only from PAIR_GAMES for the pair, never a chat; petting is the woman-and-cat favourite, hugs and kisses now and then", () => {
  const counts = { vv: new Map(), vc: new Map() };
  for (const seed of [1, 2, 3, 4]) {
    const kinds = GROUPS[4];
    const r = together({ kinds, seconds: 4 * HOUR, seed, settings: { playAmount: 1 } });
    for (const e of r.log) {
      if (e.kind !== "game") continue;
      const pair = pairOf(kinds[e.from], kinds[e.with]);
      assert.ok(pair, `${kinds[e.from]} with ${kinds[e.with]}`);
      assert.ok(PAIR_GAMES[pair].includes(e.game), `${e.game} for ${pair}`);
      assert.notEqual(e.game, "chat", "chats have their own pace");
      counts[pair].set(e.game, (counts[pair].get(e.game) ?? 0) + 1);
    }
  }
  const total = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  const vv = total(counts.vv);
  const vc = total(counts.vc);
  assert.ok(vv > 200 && vc > 100, `${vv} games between women, ${vc} with Kuro`);
  // Never twice in a row with the same partner caps it near half.
  const pet = (counts.vc.get("pet") ?? 0) / vc;
  assert.ok(pet >= 0.35, `petting is ${(pet * 100).toFixed(0)} % of games with Kuro`);
  for (const g of ["pattyCake", "dance"]) assert.ok((counts.vc.get(g) ?? 0) / vc < pet, `${g} with Kuro less often than petting`);
  const hug = (counts.vv.get("hug") ?? 0) / vv;
  const kiss = (counts.vv.get("kiss") ?? 0) / vv;
  assert.ok(hug >= 0.05 && hug <= 0.22, `hugs ${(hug * 100).toFixed(0)} %`);
  assert.ok(kiss >= 0.02 && kiss < hug, `kisses ${(kiss * 100).toFixed(0)} %`);
  for (const g of ["pattyCake", "rps", "dance", "highFive"]) assert.ok((counts.vv.get(g) ?? 0) / vv > 0.1, `${g} between women`);
});

test("life: never the same game twice in a row with the same partner", () => {
  for (const n of [2, 3, 4]) {
    for (const seed of [1, 2, 3]) {
      const r = together({ kinds: GROUPS[n], seconds: 3 * HOUR, seed, settings: { playAmount: 1, talk: true, chattiness: 0.5 } });
      const last = new Map();
      for (const e of r.log) {
        if (!e.done || e.kind === "react") continue;
        const key = Math.min(e.from, e.with) * 10 + Math.max(e.from, e.with);
        const what = e.kind === "game" ? e.game : e.kind;
        if (e.kind === "game") assert.notEqual(what, last.get(key), `${n} out, seed ${seed}: ${what} twice in a row for pair ${key} at ${e.t}`);
        last.set(key, what);
      }
    }
  }
});

test("life: travel 0 never picks someone on another monitor; with travel it does, her own screen first", () => {
  const kinds = GROUPS[4];
  const spread = [0, 1, 1, 2];
  const none = together({ kinds, screens: spread, seconds: 4 * HOUR, settings: { travel: 0, playAmount: 1, talk: true, chattiness: 1 } });
  const asks = none.log.filter((e) => e.kind !== "react");
  assert.ok(asks.length > 100, `${asks.length} asks between the two on screen 1`);
  assert.equal(asks.filter((e) => e.cross).length, 0, "nobody across monitors");
  assert.ok(asks.every((e) => e.from === 1 || e.from === 2), "only the two sharing a screen");
  // Travel all the way: the lone ones find company on other monitors too.
  const roams = together({ kinds, screens: spread, seconds: 4 * HOUR, roam: 1 / 300, settings: { travel: 1, playAmount: 1 } });
  assert.ok(roams.log.filter((e) => e.cross).length > 10, "picks across monitors with travel");
  // With someone free on her own screen, she mostly asks her.
  const mixed = together({ kinds: GROUPS[3], screens: [0, 0, 1], seconds: 4 * HOUR, roam: 1 / 400, settings: { travel: 0.3, playAmount: 1 } });
  const choices = mixed.log.filter((e) => e.kind === "game");
  const same = choices.filter((e) => !e.cross).length / choices.length;
  assert.ok(same >= 0.7, `${(same * 100).toFixed(0)} % with someone on her own screen`);
  // Lower travel, fewer games across monitors (two on different screens).
  const apart = (travel) =>
    meanGap("game", { kinds: GROUPS[2], screens: [0, 1], seconds: 4 * HOUR, roam: 1 / 120, nScreens: 2, settings: { travel, playAmount: 0.5 } });
  assert.ok(apart(0.1) > apart(0.5), "travel scales games across monitors");
});

test("life: she only asks free companions, and asks nothing while she isn't free", () => {
  // Mia (2) is busy for 10 minutes of every 15 (asleep, held…), Chloe (0) for 5 of every 20.
  const held = (t, i) => (i === 2 && t % 900 < 600) || (i === 0 && t % 1200 < 300);
  const r = together({ kinds: GROUPS[4], seconds: 6 * HOUR, held, settings: { playAmount: 1, talk: true, chattiness: 1 } });
  assert.ok(r.log.length > 200);
  for (const e of r.log) {
    assert.ok(e.free, `${e.kind} from ${e.from} at ${e.t} while not free`);
    if (e.kind !== "react") assert.ok(e.partnerFree, `${e.kind} with ${e.with} at ${e.t} while she was busy`);
    assert.ok(!held(e.t, e.from), "nothing while held");
  }
  // Nobody free: nothing at all.
  const busy = together({ kinds: GROUPS[3], seconds: HOUR, held: (t, i) => i !== 0, settings: { playAmount: 1, talk: true, chattiness: 1 } });
  assert.equal(busy.log.length, 0);
});

test("life: while the user types, games slow down; chats and visits don't", () => {
  const kinds = GROUPS[3];
  const typing = () => true;
  const opts = { kinds, seconds: 4 * HOUR, settings: { playAmount: 1, talk: true, chattiness: 0.5 } };
  const gamesTyping = meanGap("game", { ...opts, typing });
  const games = meanGap("game", opts);
  const chatsTyping = meanGap("chat", { ...opts, typing });
  const chats = meanGap("chat", opts);
  assert.ok(gamesTyping > games * 1.5, `games every ${games.toFixed(0)} s, ${gamesTyping.toFixed(0)} s while typing`);
  assert.ok(chatsTyping < chats * 1.25, `chats every ${chats.toFixed(0)} s, ${chatsTyping.toFixed(0)} s while typing`);
});

test("life: nothing of her own in her first seconds out; asks spaced, retried a few times when the brain can't, then dropped", () => {
  // Games only (talk off, side by side so no visits), and the brain never manages one.
  const opts = { kinds: GROUPS[2], xs: [400, 700], wander: 0, seconds: 4 * HOUR, settings: { playAmount: 1, talk: false } };
  const refused = together({ ...opts, refuse: 1 }).log;
  assert.ok(refused.length > 100, `${refused.length} asks`);
  for (const c of [0, 1]) {
    const mine = refused.filter((e) => e.from === c);
    assert.ok(mine[0].now >= 20, `her first ask ${mine[0].now} s after coming out`);
    for (let i = 1; i < mine.length; i++) assert.ok(mine[i].now - mine[i - 1].now >= 6, `asks ${mine[i - 1].now} and ${mine[i].now} too close`);
    // Asked again 14–27 s later twice, then a fresh wait (about her share of the mean, 96 s):
    // about one ask per 45 s each, where asking forever would be one per 20 s.
    const spacing = (mine.at(-1).now - mine[0].now) / (mine.length - 1);
    assert.ok(spacing >= 35 && spacing <= 75, `${NAMES[c]} asked every ${spacing.toFixed(0)} s`);
    // A refused ask comes back for the same game with the same partner: never more than three in a row.
    let run = 1;
    for (let i = 1; i < mine.length; i++) {
      run = mine[i].game === mine[i - 1].game && mine[i].now - mine[i - 1].now <= 28 ? run + 1 : 1;
      assert.ok(run <= 4, `${mine[i].game} asked ${run} times running`);
    }
  }
});

test("life: the same seeds give the same life", () => {
  const opts = { kinds: GROUPS[4], screens: [0, 0, 1, 2], seconds: HOUR, roam: 1 / 300, settings: { playAmount: 0.8, talk: true, chattiness: 0.8, travel: 0.6 } };
  assert.deepEqual(together(opts).log, together(opts).log);
});

test("life: with did's two arguments only (no partner), the pace holds", () => {
  const opts = { kinds: GROUPS[3], seconds: 3 * HOUR, full: false, settings: { playAmount: 1 } };
  const games = meanGap("game", opts);
  assert.ok(games >= 45 && games <= 90, `a game every ${games.toFixed(0)} s`);
});

// ---------------------------------------------------------------- reactions

const SOCIAL = { social: true, playAmount: 0.5, talk: true, chattiness: 1, travel: 0.3 };

function peer(index, kind, screen, x, free = true) {
  return { index, kind, name: NAMES[index], x, y: 1040, height: kind === "cat" ? 160 : 400, screen, on: "floor", window: 0, free, facing: 0 };
}

function me(index, screen, x, free = true) {
  return { index, kind: index === 1 ? "cat" : "vrm", name: NAMES[index], screen, x, free };
}

/**
 * Companion 0 has a moment (`event`) at t0 + 0.5; the others (fresh Lives,
 * so only reactions come in their first seconds) hear of it and are asked
 * for 10 s. Returns each one's reactions.
 */
function moment(event, { seed = 1, at = [[0, 300], [0, 700], [0, 1100], [0, 1500]], free = [true, true, true, true], settings = SOCIAL, userHere = true, twice = false } = {}) {
  const n = at.length;
  const status = at.map(([screen, x], i) => peer(i, i === 1 ? "cat" : "vrm", screen, x, free[i]));
  const lives = status.map((s, i) => new Life(i, s.kind, seeded(seed * 31 + i * 7 + 3)));
  const said = status.map(() => []);
  const ask = (i, now) => {
    const s = status[i];
    const peers = status.filter((o) => o !== s);
    return lives[i].next({ now, wall: 0, self: me(i, s.screen, s.x, s.free), peers, settings, userHere, typing: false, height: s.height });
  };
  for (let i = 1; i < n; i++) ask(i, 100 + i * 0.2);
  for (let i = 1; i < n; i++) {
    lives[i].saw(event, 0, 100.5);
    if (twice) lives[i].saw(event, 0, 101.5);
  }
  for (let t = 101; t <= 110; t++) {
    for (let i = 1; i < n; i++) {
      const r = ask(i, t + i * 0.2);
      if (!r) continue;
      assert.equal(r.kind, "react", "only reactions in her first seconds");
      said[i].push({ ...r, t: t + i * 0.2 });
    }
  }
  return said;
}

test("life: a moment gets about one answer, soon, once, from whoever is best placed", () => {
  for (const event of ["arrive", "won", "dance", "back", "held"]) {
    let total = 0;
    let crowded = 0;
    let nearest = 0;
    const trials = 300;
    for (let seed = 1; seed <= trials; seed++) {
      const said = moment(event, { seed });
      const all = said.flat();
      total += all.length;
      if (all.length > 1) crowded++;
      for (let i = 0; i < said.length; i++) assert.ok(said[i].length <= 1, `${event}: ${NAMES[i]} answered ${said[i].length} times`);
      for (const r of all) {
        assert.equal(r.event, event);
        assert.equal(r.about, 0);
        assert.ok(r.t - 100.5 <= REACT_WINDOW, `${event}: answered ${(r.t - 100.5).toFixed(1)} s later`);
      }
      if (said[1].length) nearest++;
    }
    const mean = total / trials;
    assert.ok(mean >= 0.3 && mean <= 1.2, `${event}: ${mean.toFixed(2)} answers a moment`);
    assert.ok(crowded / trials <= 0.2, `${event}: more than one answered ${((crowded / trials) * 100).toFixed(0)} % of the time`);
    assert.ok(nearest / total >= 0.6, `${event}: the nearest gave ${((nearest / total) * 100).toFixed(0)} % of the answers`);
  }
});

test("life: with two out, the other usually answers a hello; told twice it is still one moment", () => {
  let answered = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const said = moment("arrive", { seed, at: [[0, 300], [0, 700]], twice: true });
    assert.ok(said[1].length <= 1);
    answered += said[1].length;
  }
  assert.ok(answered / 200 >= 0.75, `answered ${answered} of 200`);
});

test("life: no answer when she isn't free, can't see it, or talk is off; the next one along answers instead", () => {
  for (let seed = 1; seed <= 100; seed++) {
    // The nearest (Kuro, 1) is busy: never her.
    const busy = moment("won", { seed, free: [true, false, true, true] });
    assert.equal(busy[1].length, 0);
    // On another monitor: a win there goes unseen.
    const away = moment("won", { seed, at: [[0, 300], [1, 700], [1, 1100], [2, 1500]] });
    assert.equal(away.flat().length, 0);
    const quiet = moment("arrive", { seed, settings: { ...SOCIAL, talk: false } });
    assert.equal(quiet.flat().length, 0);
    const alone = moment("arrive", { seed, userHere: false });
    assert.equal(alone.flat().length, 0);
  }
  let second = 0;
  for (let seed = 1; seed <= 200; seed++) second += moment("won", { seed, free: [true, false, true, true] })[2].length;
  assert.ok(second > 60, `Mia, next along, answered ${second} of 200`);
});

test("life: a hello across monitors is answered now and then", () => {
  let answered = 0;
  for (let seed = 1; seed <= 200; seed++) answered += moment("arrive", { seed, at: [[0, 300], [1, 700]] }).flat().length;
  assert.ok(answered > 30 && answered < 150, `answered ${answered} of 200`);
});

test("life: reactions keep their distance, and quieter at low chattiness", () => {
  const life = new Life(1, "vrm", seeded(9));
  const peers = [peer(0, "vrm", 0, 500)];
  const input = (now, settings) => ({ now, wall: 0, self: me(1, 0, 700), peers, settings, userHere: true, typing: false, height: 400 });
  const settings = { ...SOCIAL, playAmount: 0, chattiness: 1 };
  life.next(input(0, settings));
  let answers = 0;
  let lastAt = -Infinity;
  // A moment every 2 s for 2 minutes.
  for (let t = 1; t <= 120; t++) {
    if (t % 2 === 1) life.saw(t % 4 === 1 ? "dance" : "won", 0, t - 0.5);
    const r = life.next(input(t, settings));
    if (r?.kind !== "react") continue;
    life.did("react", t);
    assert.ok(t - lastAt >= 8, `answers at ${lastAt} and ${t}`);
    lastAt = t;
    answers++;
  }
  assert.ok(answers >= 4 && answers <= 15, `${answers} answers in 2 minutes`);
  const chance = (c) => {
    let n = 0;
    for (let seed = 1; seed <= 300; seed++) n += moment("remark", { seed, at: [[0, 300], [0, 700]], settings: { ...SOCIAL, chattiness: c } }).flat().length;
    return n / 300;
  };
  const low = chance(0);
  const high = chance(1);
  assert.ok(low < 0.2 && high > 0.35 && high > low * 2, `answers to a remark: ${low.toFixed(2)} at chattiness 0, ${high.toFixed(2)} at 1`);
});

test("life: someone who just arrived is the one she'd like to talk to", () => {
  // Chloe (0) and Mia (2) together on screen 0; Yui (3) comes over at 10 minutes.
  let toNew = 0;
  let toOld = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const life = new Life(0, "vrm", seeded(seed));
    const mia = peer(2, "vrm", 0, 900);
    const yui = peer(3, "vrm", 1, 900);
    const settings = { ...SOCIAL, chattiness: 1, playAmount: 0 };
    for (let t = 0; t < 1200; t++) {
      if (t === 600) yui.screen = 0;
      const r = life.next({ now: t, wall: 0, self: me(0, 0, 500), peers: [mia, yui], settings, userHere: true, typing: false, height: 400 });
      if (r?.kind === "chat" && t >= 600) {
        if (t < 690) r.with === 3 ? toNew++ : toOld++;
        break;
      }
      if (r) life.did(r.kind, t, r.with);
    }
  }
  assert.ok(toNew > toOld * 1.5, `just after Yui came over: ${toNew} chats with her, ${toOld} with Mia`);
});

test("life: left alone after a goodbye, she still answers it", () => {
  // Two out; Chloe (0) is put away: Mia (1) hears "leave" and her peers list goes empty.
  let answered = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const life = new Life(1, "vrm", seeded(seed * 13 + 5));
    const chloe = peer(0, "vrm", 0, 500);
    const input = (now, peers) => ({ now, wall: 0, self: me(1, 0, 800), peers, settings: SOCIAL, userHere: true, typing: false, height: 400 });
    life.next(input(100, [chloe]));
    life.saw("leave", 0, 100.5);
    for (let t = 101; t <= 110; t++) {
      const r = life.next(input(t, []));
      if (!r) continue;
      assert.deepEqual([r.kind, r.event, r.about], ["react", "leave", 0]);
      assert.ok(t - 100.5 <= REACT_WINDOW);
      answered++;
    }
  }
  assert.ok(answered >= 150 && answered <= 300, `answered ${answered} of 400 goodbyes`);
});

test("life: a little travel doesn't slow the games of two on one screen (someone elsewhere counts as much as she's reached)", () => {
  // Two on screen 0, one staying on screen 1.
  const rate = (travel) => meanGap("game", { kinds: GROUPS[3], screens: [0, 0, 1], stay: true, seconds: 4 * HOUR, settings: { playAmount: 1, travel } });
  const none = rate(0);
  for (const travel of [0.02, 0.05, 0.1]) {
    const some = rate(travel);
    assert.ok(some <= none * 1.12, `a game every ${none.toFixed(0)} s at travel 0, ${some.toFixed(0)} s at ${travel}`);
  }
});
