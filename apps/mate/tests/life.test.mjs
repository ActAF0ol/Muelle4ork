import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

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
