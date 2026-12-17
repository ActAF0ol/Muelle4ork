import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { World, Group, screen, FakeChatter } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];

async function standing(opts = {}) {
  const chatter = opts.chatter ?? new FakeChatter();
  const w = new World({
    screens: opts.screens ?? ONE(),
    windows: opts.windows,
    settings: { play: false, hop: false, ...opts.settings },
    kind: opts.kind ?? "vrm",
    seed: opts.seed ?? 5,
    chatter,
  });
  await w.start({ screen: 0, across: opts.across ?? 0.5 });
  await w.settle();
  w.cursor(20, 60, 0);
  await w.run(1);
  return { w, chatter };
}

const LONG = {
  text: "Did you know? A group of flamingos is called a flamboyance, and they can only eat with their heads upside down.",
  detail: null,
  seconds: 7,
  gesture: "talk",
  mood: "happy",
  topic: "fact",
};

test("the chatter is asked about once a second, with what it needs", async () => {
  const { w, chatter } = await standing();
  const n = chatter.inputs.length;
  await w.run(10);
  const got = chatter.inputs.length - n;
  assert.ok(got >= 9 && got <= 11, `${got} calls in 10 s`);
  const i = chatter.last;
  assert.equal(i.company, 1);
  assert.equal(i.typing, false);
  assert.equal(i.canSpeak, true, "free, on her feet");
  assert.ok(i.wall instanceof Date && Number.isFinite(i.wall.getTime()));
  assert.ok(typeof i.settings.talk === "boolean" && typeof i.settings.chattiness === "number");
  assert.ok(Number.isFinite(i.idle) && Number.isFinite(i.activeFor) && Number.isFinite(i.now));
  w.assertClean();
});

test("she may not speak while napping, tucked away, held or with a bubble up; she may again after", async () => {
  const { w, chatter } = await standing();
  w.desktop.emit("command", "nap");
  await w.until(() => w.mode === "nap", 10, "napping");
  await w.run(2);
  assert.equal(chatter.last.canSpeak, false, "napping");
  w.desktop.emit("command", "wake");
  await w.run(3);
  w.desktop.emit("command", "tuck");
  await w.until(() => w.mode === "tucked", 10, "tucked");
  await w.run(2);
  assert.equal(chatter.last.canSpeak, false, "tucked");
  w.desktop.emit("command", "return");
  await w.settle(10);
  await w.run(4);
  await w.grab();
  await w.run(2);
  assert.equal(chatter.last.canSpeak, false, "held");
  w.up();
  await w.settle();
  await w.run(3);
  w.desktop.emit("command", "time");
  await w.run(1.5);
  assert.ok(w.fx.bubble_, "the time shows");
  assert.equal(chatter.last.canSpeak, false, "a bubble up");
  assert.ok(chatter.spokeAt.length > 0, "the time counts as something she said");
  await w.run(8);
  assert.equal(chatter.last.canSpeak, true, "free again");
  w.assertClean();
});

test("a remark shows with its gesture and face for its seconds, kept in a bubble that is not cut off", async () => {
  const { w, chatter } = await standing();
  const box = { ...w.box };
  chatter.queued = LONG;
  await w.until(() => w.fx.bubble_?.text === LONG.text, 2, "the remark");
  assert.equal(w.fx.bubble_.style, "plain");
  await w.run(0.3);
  assert.equal(w.motion.gesture, "talk");
  assert.equal(w.motion.mood, "happy");
  assert.equal(chatter.spokeAt.length, 0, "a remark is not counted twice");
  // The window grows to hold the bubble; she stays exactly where she was on screen.
  const [x, y, width, height] = w.desktop.lastPlace;
  const size = w.fx.bubbleSize();
  const scale = w.in.scale;
  assert.ok(width / scale >= size.width + 12, `window ${width} for a bubble of ${size.width}`);
  assert.ok(w.fx.at.y - size.height >= 0, "room above");
  assert.ok(w.fx.at.x - size.width / 2 >= 0 && w.fx.at.x + size.width / 2 <= width / scale, "room on both sides");
  assert.deepEqual(w.box, box, "her body box stays");
  assert.ok(x <= box.x && y <= box.y && x + width >= box.x + box.w && y + height >= box.y + box.h);
  const stage = w.brain.stage;
  assert.equal(Math.round(stage.x * scale), box.x - x);
  assert.equal(Math.round(stage.y * scale), box.y - y);
  // The tail points at her head.
  const h = w.head();
  assert.ok(Math.abs(x + w.fx.at.x * scale - h.x) < 2, "over her head");
  const shown = await w.until(() => w.fx.bubble_ === null, 10, "the remark's end");
  assert.ok(shown > 5.5 && shown < 7.5, `shown ${shown.toFixed(1)} s`);
  // The room stays a moment (the next line may want it), then goes.
  await w.run(1);
  assert.ok(w.desktop.lastPlace[3] > w.box.h, "kept a moment");
  await w.run(1.2);
  const back = w.desktop.lastPlace;
  const now = w.box;
  assert.deepEqual([back[0], back[1], back[2], back[3]], [now.x, now.y, now.w, now.h], "the window gives the room back");
  assert.equal(w.brain.stage.x, 0);
  assert.equal(w.brain.stage.y, 0);
  w.assertClean();
});

test("at the edge of the screen the bubble stays on the screen, its tail still on her head", async () => {
  const { w, chatter } = await standing({ across: 0 });
  await w.carryTo(40, 1032, 0);
  await w.settle();
  w.cursor(900, 60, 0);
  await w.run(0.5);
  chatter.queued = LONG;
  await w.until(() => w.fx.bubble_?.text === LONG.text, 2, "the remark");
  await w.run(0.3);
  const [x] = w.desktop.lastPlace;
  const scale = w.in.scale;
  const within = w.fx.within;
  assert.ok(within, "the screen's sides go with it");
  assert.ok(x + within.left * scale >= -1, "the screen's left side");
  const h = w.head();
  assert.ok(Math.abs(x + w.fx.at.x * scale - h.x) < 2, "the tail on her head");
  w.assertClean();
});

test("chat from the menu: she says something right away, waking up first", async () => {
  const { w, chatter } = await standing();
  w.desktop.emit("command", "nap");
  await w.until(() => w.mode === "nap", 10, "napping");
  w.desktop.emit("command", "chat");
  assert.equal(chatter.asked.length, 1);
  assert.notEqual(w.mode, "nap");
  assert.equal(w.fx.bubble_?.text, chatter.reply.text);
  w.assertClean();
});

test("activeFor counts from the last break of five minutes or more", async () => {
  const { w, chatter } = await standing();
  await w.run(30, (t) => {
    if (Math.floor(t * 30) % 30 === 0) w.desktop.emit("idle", 1);
  });
  const a = chatter.last.activeFor;
  assert.ok(a > 25, `${a}`);
  w.desktop.emit("idle", 400);
  await w.run(1.1);
  assert.equal(chatter.last.activeFor, 0, "away");
  w.desktop.emit("idle", 0);
  await w.run(10, (t) => {
    if (Math.floor(t * 30) % 30 === 0) w.desktop.emit("idle", 0.5);
  });
  const b = chatter.last.activeFor;
  assert.ok(b > 7 && b < 13, `back for ${b}`);
  w.assertClean();
});

test("with company: company counts everyone out, and a game silences them", async () => {
  const ca = new FakeChatter();
  const cb = new FakeChatter();
  const g = new Group({ screens: ONE(), members: [{ chatter: ca }, { chatter: cb, kind: "cat" }], settings: { play: false, hop: false }, seed: 9 });
  await g.start([
    { screen: 0, across: 0.4 },
    { screen: 0, across: 0.6 },
  ]);
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(2);
  assert.equal(ca.last.company, 2);
  assert.equal(cb.last.company, 2);
  g.a.brain.play("pattyCake");
  await g.until(() => g.a.motion.gesture === "pattyCake", 20, "playing");
  await g.run(1.1);
  assert.equal(ca.last.canSpeak, false);
  assert.equal(cb.last.canSpeak, false);
  g.assertClean();
});

test("status: on change, about once a second outside games, at once when she stops being free", async () => {
  const { w } = await standing();
  const st = w.desktop.lastStatus;
  assert.ok(st, "reported");
  assert.equal(st.on, "floor");
  assert.equal(st.free, true);
  assert.equal(st.screen, 0);
  assert.equal(st.window, 0);
  assert.equal(st.height, Math.round(w.H));
  assert.ok(Number.isInteger(st.x) && Number.isInteger(st.y));
  // Walking about: reports keep a quarter second apart.
  w.brain.suggest("walk");
  const n = w.desktop.statuses.length;
  await w.run(4);
  const walk = w.desktop.statuses.slice(n);
  assert.ok(walk.length >= 2, "she reports as she goes");
  for (let i = 1; i < walk.length; i++) {
    if (walk[i].free === walk[i - 1].free) assert.ok(walk[i].t - walk[i - 1].t >= 0.95, `${(walk[i].t - walk[i - 1].t).toFixed(2)} s apart`);
  }
  await w.settle();
  await w.run(2);
  // Standing still: nothing new.
  const still = w.desktop.statuses.length;
  w.brain.suggest("stand");
  await w.run(1);
  const quiet = w.desktop.statuses.length;
  await w.run(2);
  assert.ok(w.desktop.statuses.length - quiet <= 1, "quiet while still");
  void still;
  // Picked up: at once, not free.
  await w.grab();
  assert.equal(w.desktop.lastStatus.free, false, "at once");
  await w.run(1.1);
  assert.equal(w.desktop.lastStatus.on, "none");
  w.up();
  await w.settle();
  await w.run(1);
  assert.equal(w.desktop.lastStatus.free, true);
  // Social play off in the settings: never free.
  w.desktop.emit("settings", { ...w.settings, social: false });
  await w.run(0.1);
  assert.equal(w.desktop.lastStatus.free, false);
  w.assertClean();
});

test("Kuro reports her own, smaller height", async () => {
  const { w } = await standing({ kind: "cat" });
  const st = w.desktop.lastStatus;
  assert.ok(st.height < w.H * 0.6, `${st.height} for H ${w.H}`);
  w.assertClean();
});

test("long runs with company, typing and real chatter: nothing breaks", async () => {
  const g = new Group({
    screens: [screen(0, 0, 1920, 1080), screen(1920, 0, 1280, 1024)],
    windows: [{ id: 2, x: 400, y: 500, w: 900, h: 400 }],
    members: [{ chatter: "real" }, { chatter: "real" }, { kind: "cat", chatter: "real" }],
    settings: { activity: 1 },
    seed: 21,
  });
  await g.start([
    { screen: 0, across: 0.2 },
    { screen: 0, across: 0.7 },
    { screen: 1, across: 0.5 },
  ]);
  await g.settle();
  for (const w of g.worlds) w.context({ app: "code", weather: { temperature: 18, unit: "C", condition: "partly", day: true, high: 21, low: 12 }, battery: null });
  let typing = false;
  let games = 0;
  await g.run(1800, (t) => {
    const s = Math.floor(t * 30);
    if (s % 30 === 0) for (const w of g.worlds) w.desktop.emit("idle", typing ? 0.2 : 2);
    if (s % (30 * 90) === 0) {
      typing = !typing;
      for (const w of g.worlds) w.typing(typing ? { left: 300, top: 700, right: 1100, bottom: 1000 } : null);
    }
    if (g.a.in.social.session?.phase === "playing") games++;
  });
  assert.ok(games > 0, "they played");
  g.assertClean();
});
