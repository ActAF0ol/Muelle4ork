import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { World, Group, screen } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];

/** One companion standing on the floor at a share of the screen, the pointer out of the way. */
async function standing(across = 0.5, opts = {}) {
  const w = new World({
    screens: opts.screens ?? ONE(),
    windows: opts.windows,
    settings: { play: false, hop: false, ...opts.settings },
    kind: opts.kind ?? "vrm",
    seed: opts.seed ?? 5,
  });
  await w.start({ screen: 0, across });
  await w.settle();
  w.cursor(20, 60, 0);
  await w.run(1);
  return w;
}

/** Her body (feet x ± 0.3 H, up to her height) with a margin in shares of H, over the zone? */
function inZone(w, zone, margin = 0) {
  const H = w.H;
  const half = (0.3 + margin) * H;
  const tall = w.kind === "cat" ? 0.4 * H : H;
  const { x, y } = w.pos;
  return x - half < zone.right && x + half > zone.left && y - tall - margin * H < zone.bottom && y + margin * H > zone.top;
}

/** A band around her (a caret line where she stands). */
function bandOver(w, wide = 500) {
  const { x, y } = w.pos;
  return { left: Math.round(x - wide / 2), top: Math.round(y - w.H * 0.7), right: Math.round(x + wide / 2), bottom: Math.round(y - w.H * 0.1) };
}

test("typing where she stands: she walks out to the nearer side within a second or so, and stays out", async () => {
  const w = await standing(0.45);
  const zone = bandOver(w);
  // A little to the right of her middle: the left side is nearer.
  zone.left += 40;
  zone.right += 40;
  const x0 = w.pos.x;
  w.typing(zone);
  const reacted = await w.until(() => w.mode === "walk", 1.6, "walking away");
  assert.ok(reacted >= 0.4 && reacted <= 1.3, `reacted after ${reacted.toFixed(2)} s`);
  await w.until(() => !inZone(w, zone, 0.15) && w.mode !== "walk", 8, "out of the zone");
  assert.ok(w.pos.x < x0, "to the nearer (left) side");
  assert.equal(w.mode === "tucked", false);
  // Typing goes on for a minute, the zone wandering a little as the caret moves: she stays out and calm.
  let walks = 0;
  let was = w.mode;
  await w.run(60, (t) => {
    if (Math.floor(t * 30) % 8 === 0) {
      const dx = Math.round(Math.sin(t) * w.H * 0.12);
      w.typing({ ...zone, left: zone.left + dx, right: zone.right + dx });
    }
    assert.ok(!inZone(w, zone), `in the zone at t=${t.toFixed(2)}`);
    if (w.mode === "walk" && was !== "walk") walks++;
    was = w.mode;
  });
  assert.ok(walks <= 2, `${walks} walks while typing`);
  w.typing(null);
  await w.run(2);
  w.assertClean();
});

test("while typing she never walks into the zone, wherever her own ideas take her", async () => {
  const w = await standing(0.2, { settings: { activity: 1 } });
  const zone = { left: 800, top: 700, right: 1300, bottom: 1040 };
  w.typing(zone);
  let walked = 0;
  await w.run(240, (t) => {
    assert.ok(!inZone(w, zone), `walked in at t=${t.toFixed(1)} x=${w.pos.x.toFixed(0)}`);
    if (w.mode === "walk") walked++;
    if (Math.floor(t * 30) % 30 === 0) w.desktop.emit("idle", 0.5);
  });
  assert.ok(walked > 0, "she still moves about on her side");
  w.typing(null);
  w.assertClean();
});

test("no room on the floor: she tucks away at the far edge, then comes back calmly after typing stops", async () => {
  const w = await standing(0.4);
  // All the floor but a sliver on the right, too narrow for her.
  const zone = { left: 0, top: 820, right: 1820, bottom: 1032 };
  w.typing(zone);
  await w.until(() => w.mode === "tucked", 6, "tucked away");
  assert.equal(w.in.tuckReason, "typing");
  assert.ok(w.pos.x > 1700, "at the edge away from the zone's middle");
  await w.run(20);
  assert.equal(w.mode, "tucked", "away while typing goes on");
  w.typing(null);
  const back = await w.until(() => w.mode !== "tucked", 10, "back");
  assert.ok(back >= 2.5, `not at once (${back.toFixed(1)} s)`);
  w.assertClean();
});

test("a moment of what looks like typing (Alt+Tab, a few clicks) does not send her away", async () => {
  const w = await standing(0.4);
  const zone = { left: 0, top: 820, right: 1920, bottom: 1032 };
  const x0 = w.pos.x;
  w.typing(zone);
  await w.run(0.4);
  w.typing(null);
  await w.run(6);
  assert.notEqual(w.mode, "tucked");
  assert.ok(Math.abs(w.pos.x - x0) < w.H, "she stays about where she was");
  w.assertClean();
});

test("the first zone is the window's frame, then it shrinks to the caret's band away from her: she does not move", async () => {
  const w = await standing(0.5);
  const x0 = w.pos.x;
  w.typing({ left: 300, top: 200, right: 1500, bottom: 1032 });
  await w.run(0.3);
  w.typing({ left: 320, top: 260, right: 800, bottom: 400 });
  await w.run(5);
  assert.ok(Math.abs(w.pos.x - x0) < 2, `moved ${w.pos.x - x0}`);
  assert.notEqual(w.mode, "tucked");
  w.typing(null);
  w.assertClean();
});

test("a huge zone (a maximized window with no caret) keeps her still, not tucked away", async () => {
  const w = await standing(0.5, { settings: { activity: 1 } });
  const s = w.desktop.screens[0];
  const zone = { ...s.work };
  w.typing(zone);
  let walks = 0;
  await w.run(40, () => {
    if (w.mode === "walk") walks++;
    assert.notEqual(w.mode, "tucked");
  });
  assert.equal(walks, 0, "no walking about");
  // A zone up high, above her head: she stays put.
  w.typing({ left: s.work.left, top: s.work.top, right: s.work.right, bottom: s.work.top + 500 });
  await w.run(10, () => assert.notEqual(w.mode, "tucked"));
  w.typing(null);
  w.assertClean();
});

test("on a window ledge with the user typing all over it: she hops down to a clear spot on the floor", async () => {
  const windows = [{ id: 3, x: 700, y: 500, w: 600, h: 500 }];
  const w = await standing(0.5, { windows });
  await w.carryTo(1000, 500, -0.2);
  await w.settle();
  w.cursor(20, 60, 0);
  await w.run(1);
  assert.equal(w.support.kind, "ledge");
  const zone = { left: 650, top: 300, right: 1350, bottom: 560 };
  w.typing(zone);
  await w.until(() => w.support?.kind === "floor" && w.mode !== "walk" && w.mode !== "air" && w.mode !== "land", 12, "down on the floor");
  assert.ok(!inZone(w, zone, 0.15));
  w.typing(null);
  w.assertClean();
});

test("typing off in the settings: she pays it no mind", async () => {
  const w = await standing(0.45, { settings: { avoidTyping: false } });
  const zone = bandOver(w);
  const x0 = w.pos.x;
  w.typing(zone);
  await w.run(5);
  assert.ok(Math.abs(w.pos.x - x0) < w.H * 0.3);
  assert.equal(w.in.typingOn, false);
  w.assertClean();
});

test("a game where the user starts typing is off, and the players walk out of the zone", async () => {
  const g = new Group({ screens: ONE(), members: [{}, {}], settings: { play: false, hop: false }, seed: 3 });
  await g.start([
    { screen: 0, across: 0.4 },
    { screen: 0, across: 0.6 },
  ]);
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1.5);
  g.a.brain.play("pattyCake");
  await g.until(() => g.a.motion.gesture === "pattyCake", 20, "playing");
  const mid = (g.a.pos.x + g.b.pos.x) / 2;
  const zone = { left: Math.round(mid - 250), top: 800, right: Math.round(mid + 250), bottom: 1032 };
  for (const w of g.worlds) w.typing(zone);
  await g.until(() => !g.a.in.social.session && !g.b.in.social.session, 2, "the game off");
  await g.until(() => !inZone(g.a, zone, 0.15) && !inZone(g.b, zone, 0.15) && g.a.mode !== "walk" && g.b.mode !== "walk", 10, "out of the zone");
  g.assertClean();
});

test("no bubble over where they type, and no remark or phrase while typing", async () => {
  const chatter = new W.FakeChatter();
  const w = new World({ screens: ONE(), settings: { play: false, hop: false }, chatter, seed: 5 });
  await w.start({ screen: 0, across: 0.5 });
  await w.settle();
  w.cursor(20, 60, 0);
  await w.run(1);
  // Typing just above her head, where a bubble would go.
  const h = w.head();
  w.typing({ left: Math.round(h.x - 300), top: Math.round(h.y - h.r * 6), right: Math.round(h.x + 300), bottom: Math.round(h.y - h.r * 1.6) });
  chatter.queued = { text: "Did you know? Honey never spoils.", detail: null, seconds: 5, gesture: "talk", mood: "happy", topic: "fact" };
  const lines = w.fx.lines.length;
  await w.run(5);
  assert.equal(w.fx.lines.length, lines, "nothing said");
  assert.ok(chatter.inputs.length >= 4);
  assert.ok(chatter.inputs.slice(-3).every((i) => i.typing === true && i.canSpeak === false));
  w.typing(null);
  await w.run(2);
  assert.equal(chatter.last.typing, false);
  w.assertClean();
});

test("a zone that keeps growing her way (the caret moving along a line): a few calm walks, not a step every second", async () => {
  const w = await standing(0.4);
  const x0 = w.pos.x;
  // The caret's band: 640 px left of the caret, 240 right; the caret starts left of her and moves right.
  let caret = Math.round(x0 - 200);
  const band = () => ({ left: caret - 640, top: 760, right: caret + 240, bottom: 1032 });
  w.typing(band());
  let walks = 0;
  let was = w.mode;
  await w.run(30, (t) => {
    if (Math.floor(t * 30) % 8 === 0) {
      // About 8 keys a second along a 600 px line, then the next line.
      caret = Math.round(x0 - 200 + ((t * 60) % 600));
      w.typing(band());
    }
    if (w.mode === "walk" && was !== "walk") walks++;
    was = w.mode;
  });
  assert.ok(walks <= 4, `${walks} walks in 30 s`);
  assert.ok(!inZone(w, band()), "out of it");
  assert.notEqual(w.mode, "tucked");
  w.typing(null);
  w.assertClean();
});

test("two of them walking out of the same zone don't end up on top of each other", async () => {
  const g = new Group({ screens: ONE(), members: [{}, {}], settings: { play: false, hop: false }, seed: 4 });
  await g.start([
    { screen: 0, across: 0.45 },
    { screen: 0, across: 0.52 },
  ]);
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1.5);
  const mid = Math.round((g.a.pos.x + g.b.pos.x) / 2);
  const zone = { left: mid - 300, top: 760, right: mid + 300, bottom: 1032 };
  for (const w of g.worlds) w.typing(zone);
  await g.run(8);
  assert.ok(!inZone(g.a, zone, 0.15) && !inZone(g.b, zone, 0.15));
  assert.ok(Math.abs(g.a.pos.x - g.b.pos.x) > g.a.H * 0.15, `${Math.abs(g.a.pos.x - g.b.pos.x).toFixed(0)} px apart`);
  g.assertClean();
});

test("a nap the user asked for, in the way of their typing: up drowsily, out of the zone, and asleep again there", async () => {
  const w = await standing(0.45);
  w.desktop.emit("command", "nap");
  await w.until(() => w.mode === "nap", 3, "asleep");
  await w.run(2);
  const said = w.fx.lines.length;
  const zone = bandOver(w);
  zone.left += 40;
  zone.right += 40;
  w.typing(zone);
  await w.until(() => w.mode === "walk", 2, "up and on her way");
  await w.until(() => w.mode === "nap" && !inZone(w, zone, 0.15), 10, "asleep again, out of the way");
  assert.equal(w.in.napAsked, true, "still the nap they asked for");
  assert.equal(w.fx.lines.length, said, "not a word");
  // Typing goes on, then stops: she sleeps on.
  await w.run(20, () => assert.ok(!inZone(w, zone), "back in the zone"));
  w.typing(null);
  await w.run(5);
  assert.equal(w.mode, "nap");
  assert.equal(w.in.napAsked, true);
  w.assertClean();
});

test("a nap the user asked for, with no room on the floor: tucked away while they type, then back and asleep again", async () => {
  const w = await standing(0.4);
  w.desktop.emit("command", "nap");
  await w.until(() => w.mode === "nap", 3, "asleep");
  const zone = { left: 0, top: 820, right: 1820, bottom: 1032 };
  w.typing(zone);
  await w.until(() => w.mode === "tucked", 8, "tucked away");
  await w.run(5);
  w.typing(null);
  await w.until(() => w.mode === "nap", 20, "back and asleep again");
  assert.equal(w.in.napAsked, true);
  w.assertClean();
});
