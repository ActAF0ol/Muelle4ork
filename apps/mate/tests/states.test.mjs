import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { World, screen } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];

async function standing(opts = {}) {
  const w = new World({ screens: ONE(), ...opts });
  await w.start(opts.saved ?? { screen: 0, across: 0.5 });
  await w.settle();
  w.cursor(100, 100, 0);
  await w.run(0.3);
  return w;
}

/** Idle seconds as the mate process reports them, once a second. */
async function away(w, from, seconds) {
  for (let s = from; s < from + seconds; s++) {
    w.desktop.emit("idle", s);
    await w.run(1);
  }
}

// ------------------------------------------------------------------ nap

test("idle long enough: naps with eyes closed and Zs; input wakes her with a stretch", async () => {
  const w = await standing({ settings: { napMinutes: 5 } });
  await away(w, 295, 4);
  assert.notEqual(w.mode, "nap", "not before 5 minutes");
  await away(w, 300, 4);
  assert.equal(w.mode, "nap");
  assert.ok(w.motion.eyesClosed);
  assert.equal(w.motion.mood, "sleepy");
  assert.ok(["floorSit", "sit"].includes(w.motion.base));
  assert.ok(w.fx.zs >= 2, `${w.fx.zs} Zs`);
  assert.ok(!w.brain.busy, "a nap needs no full frame rate");
  w.desktop.emit("idle", 0.4);
  await w.tick();
  assert.notEqual(w.mode, "nap");
  assert.equal(w.motion.gesture, "stretch");
  assert.ok(!w.motion.eyesClosed);
  w.assertClean();
});

test("napMinutes 0 never naps", async () => {
  const w = await standing({ settings: { napMinutes: 0 } });
  await away(w, 3000, 6);
  w.desktop.emit("idle", 36000);
  await w.run(2);
  assert.notEqual(w.mode, "nap");
  w.assertClean();
});

test("a nap from the menu is not cut short by the click that chose it", async () => {
  const w = await standing();
  w.desktop.emit("idle", 0.6);
  await w.run(0.5);
  w.desktop.emit("command", "nap");
  await w.tick();
  assert.equal(w.mode, "nap");
  // The menu click itself is the last input; the idle count keeps rising from it.
  w.desktop.emit("idle", 0.2);
  await w.run(1);
  for (let s = 1.2; s < 6; s += 1) {
    w.desktop.emit("idle", s);
    await w.run(1);
  }
  assert.equal(w.mode, "nap", "still asleep");
  // Back at the computer: a nap she was asked for goes on (0.1.59); a click wakes her.
  w.desktop.emit("idle", 0.1);
  await w.run(1);
  assert.equal(w.mode, "nap", "input does not end a nap from the menu");
  await w.click();
  await w.tick();
  assert.notEqual(w.mode, "nap");
  w.assertClean();
});

test("an alarm wakes her with a bubble and a wave, and she stays up to show it", async () => {
  const w = await standing({ settings: { napMinutes: 1 } });
  await away(w, 60, 2);
  assert.equal(w.mode, "nap");
  w.desktop.emit("alarm", { label: "Stand-up meeting" });
  await w.tick();
  assert.notEqual(w.mode, "nap");
  assert.ok(w.fx.bubble_);
  assert.match(w.fx.bubble_.text, /⏰/);
  assert.equal(w.fx.bubble_.detail, "Stand-up meeting");
  assert.equal(w.motion.gesture, "wave");
  // Still nobody at the computer.
  await away(w, 62, 10);
  assert.notEqual(w.mode, "nap", "does not doze off under her own alarm");
  assert.ok(w.fx.bubble_, "bubble still up");
  w.assertClean();
});

test("an alarm's long label is shortened", async () => {
  const w = await standing();
  w.desktop.emit("alarm", { label: "A very long alarm label that goes on and on" });
  await w.tick();
  assert.ok(w.fx.bubble_.detail.length <= 28);
  w.assertClean();
});

// ------------------------------------------------------------------ tuck

// Tucking for a maximized window is a setting, off by default from 0.1.59.
const TUCK = { tuckWhenMaximized: true };

test("a maximized window tucks her at the nearer edge; un-maximizing brings her back", async () => {
  const w = await standing({ saved: { screen: 0, across: 0.3 }, settings: TUCK });
  w.desktop.emit("maximized", true);
  await w.until(() => w.mode === "tucked", 12, "tucked");
  assert.equal(w.motion.base, "peek");
  assert.ok(w.pos.x < 960, "the left edge was nearer");
  assert.ok(w.pos.x < w.H * 0.5, `at the edge (${w.pos.x})`);
  await w.run(5);
  assert.equal(w.mode, "tucked", "stays tucked");
  w.desktop.emit("maximized", false);
  await w.tick();
  assert.notEqual(w.mode, "tucked");
  await w.until(() => w.pos.x > w.H, 5, "walks back in");
  assert.equal(w.motion.base, "walk");
  w.assertClean();
});

test("tucking from a window ledge hops down first", async () => {
  const w = new World({ screens: ONE(), windows: [{ id: 2, x: 1100, y: 600, w: 700, h: 400 }], settings: TUCK });
  await w.start({ screen: 0, across: 0.7 });
  await w.settle();
  assert.equal(w.desktop.following, 2);
  w.desktop.emit("maximized", true);
  await w.until(() => w.mode === "tucked", 14, "tucked");
  assert.ok(w.pos.x > 1920 - w.H * 0.5);
  assert.equal(w.pos.y, 1032);
  assert.equal(w.desktop.following, null);
  w.assertClean();
});

test("tuckWhenMaximized off: a maximized window is ignored", async () => {
  const w = await standing({ settings: { tuckWhenMaximized: false } });
  w.desktop.emit("maximized", true);
  await w.run(30);
  assert.notEqual(w.mode, "tucked");
  w.assertClean();
});

test("turning tuckWhenMaximized off while tucked brings her back", async () => {
  const w = await standing({ settings: TUCK });
  w.desktop.emit("maximized", true);
  await w.until(() => w.mode === "tucked", 12, "tucked");
  w.desktop.emit("settings", { ...w.settings, tuckWhenMaximized: false });
  await w.run(1);
  assert.notEqual(w.mode, "tucked");
  w.assertClean();
});

test("un-maximized while hidden: comes back out when shown", async () => {
  const w = await standing({ settings: TUCK });
  w.desktop.emit("maximized", true);
  await w.until(() => w.mode === "tucked", 12, "tucked");
  w.desktop.emit("fullscreen", true);
  w.desktop.emit("maximized", false);
  await w.run(1);
  w.desktop.emit("fullscreen", false);
  await w.run(1);
  assert.notEqual(w.mode, "tucked");
  w.assertClean();
});

test("the tuck and return menu commands", async () => {
  const w = await standing();
  w.desktop.emit("command", "tuck");
  await w.until(() => w.mode === "tucked", 12, "tucked");
  await w.run(20);
  assert.equal(w.mode, "tucked", "a tuck asked for stays");
  w.desktop.emit("command", "return");
  await w.tick();
  assert.notEqual(w.mode, "tucked");
  w.assertClean();
});

// ------------------------------------------------------------------ full screen

test("full screen hides her and nothing runs; back, she is shown as she was", async () => {
  const w = await standing();
  w.brain.suggest("sit");
  await w.run(0.5);
  const places = w.desktop.places.length;
  const updates = w.body.updates;
  w.desktop.emit("fullscreen", true);
  assert.ok(w.brain.hidden);
  assert.deepEqual(w.desktop.shows, [false]);
  assert.ok(!w.brain.hits(w.chest()), "no hits while hidden");
  // Input while hidden changes nothing.
  for (let i = 0; i < 300; i++) {
    w.cursor(500 + (i % 7) * 40, 500, 0);
    if (i % 30 === 0) w.desktop.emit("idle", 900 + i);
    await w.tick();
  }
  w.desktop.emit("maximized", true);
  w.desktop.emit("maximized", false);
  w.desktop.emit("command", "nap");
  await w.run(2);
  assert.equal(w.desktop.places.length, places, "no window moves while hidden");
  assert.equal(w.body.updates, updates, "no frames drawn while hidden");
  assert.ok(w.brain.hidden);
  w.desktop.emit("fullscreen", false);
  assert.deepEqual(w.desktop.shows, [false, true]);
  await w.tick();
  assert.equal(w.mode, "rest", "as she was");
  assert.ok(w.desktop.places.length > places, "placed again when shown");
  w.assertClean();
});

test("full screen while she is held: shown again, she is not left floating", async () => {
  const w = await standing();
  await w.grab();
  await w.drag(900, 300);
  w.desktop.emit("fullscreen", true);
  await w.run(1);
  w.desktop.emit("fullscreen", false);
  assert.ok(!w.brain.holding);
  await w.settle(6);
  assert.equal(w.pos.y, 1032);
  w.assertClean();
});

test("an alarm during full screen is shown when she comes back", async () => {
  const w = await standing();
  w.desktop.emit("fullscreen", true);
  await w.run(1);
  w.desktop.emit("alarm", { label: "Tea" });
  await w.run(2);
  assert.equal(w.fx.bubble_, null);
  w.desktop.emit("fullscreen", false);
  await w.tick();
  assert.ok(w.fx.bubble_);
  assert.equal(w.fx.bubble_.detail, "Tea");
  w.assertClean();
});

// ------------------------------------------------------------------ settings

test("a size change relayouts her; the frame rate is not the brain's business", async () => {
  const w = await standing();
  w.brain.suggest("sit");
  await w.run(0.5);
  const H = w.H;
  const layouts = w.body.layouts;
  const feet = w.pos.y;
  w.desktop.emit("settings", { ...w.settings, size: 0.5 });
  await w.tick();
  assert.equal(w.H, Math.round(1004 * 0.5));
  assert.ok(w.H > H);
  assert.equal(w.body.layouts, layouts + 1);
  assert.equal(w.pos.y, feet, "feet stay put");
  const [, , width, height] = w.desktop.lastPlace;
  assert.equal(width, Math.round(w.H * 0.95));
  assert.equal(height, Math.round(w.H * 2.15));
  assert.ok(w.pos.x >= w.support.left && w.pos.x <= w.support.right, "still inside her support's margins");
  const places = w.desktop.places.length;
  w.desktop.emit("settings", { ...w.settings, size: 0.5, frameRate: 60 });
  await w.run(0.5);
  assert.equal(w.H, Math.round(1004 * 0.5));
  assert.ok(w.desktop.places.length - places <= 1);
  w.assertClean();
});

test("the place is saved now and then, and only when it changed", async () => {
  const w = await standing();
  w.brain.suggest("sit");
  await w.run(25);
  assert.ok(w.desktop.saves.length <= 1, `${w.desktop.saves.length} saves while sitting still where she started`);
  // Carried somewhere else, the new place is saved within a few seconds.
  await w.carryTo(400, 1032, -0.4);
  await w.settle();
  w.brain.suggest("sit");
  await w.run(17);
  const last = w.desktop.saves[w.desktop.saves.length - 1];
  assert.ok(last, "saved");
  assert.equal(last.screen, 0);
  assert.ok(Math.abs(last.across - w.pos.x / 1920) < 0.02, `across ${last.across}`);
  // Later saves only when she has moved (she gets up and walks now and then).
  await w.run(120);
  const saves = w.desktop.saves;
  for (let i = 1; i < saves.length; i++) {
    assert.ok(saves[i].screen !== saves[i - 1].screen || Math.abs(saves[i].across - saves[i - 1].across) >= 0.01, "a save that changed nothing");
  }
  assert.ok(saves.length <= 1 + 160 / 15, `${saves.length} saves`);
  w.assertClean();
});
