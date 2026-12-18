// 0.1.63, each character her own settings: the mate process sends every
// window her own values (`companionCharacterSettings` over the globals), so
// companions out together may differ. One with her own "play with each
// other" off keeps to herself while the others still play; each one's Life
// reads her own play amount; and two of different sizes still meet and play.

import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { Group, screen, FakeLife } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];
const TWO = () => [screen(0, 0, 1920, 1080), screen(1920, 0, 1920, 1080)];

/** Companions out on one floor, each with a FakeLife and her own settings (`own[i]`) over the shared ones. */
async function group(own, opts = {}) {
  const lives = own.map(() => new FakeLife());
  const g = new Group({
    screens: opts.screens ?? ONE(),
    members: own.map((settings, i) => ({ kind: opts.kinds?.[i] ?? "vrm", life: lives[i], settings })),
    settings: { play: false, hop: false, social: true, ...opts.settings },
    seed: opts.seed ?? 5,
  });
  await g.start(opts.places ?? own.map((_, i) => ({ screen: 0, across: 0.2 + (0.6 * i) / Math.max(1, own.length - 1) })));
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1.5);
  g.lives = lives;
  return g;
}

const session = (w) => w.in.social.session;
const playingTogether = (a, b) => {
  const sa = session(a);
  const sb = session(b);
  return !!sa && !!sb && sa.id === sb.id && sa.phase === "playing" && sb.phase === "playing";
};

/** The user is at the PC (input a moment ago): `idle` about once a second. */
function userAround(g) {
  let next = 0;
  return (t) => {
    if (t >= next) {
      next = t + 1;
      for (const w of g.worlds) w.desktop.emit("idle", 0.4);
    }
  };
}

/** The game messages (no moments, visits, dance or play news) relayed since `from`, as "from>to:kind". */
function talk(g, from = 0) {
  return g.relayed
    .slice(from)
    .filter((r) => !["moment", "visiting", "dancing", "playing"].includes(r.message.kind))
    .map((r) => `${r.from}>${r.to}:${r.message.kind}`);
}

test("one with her own 'play with each other' off declines every invitation and starts nothing; the other two still play together", async () => {
  const g = await group([{}, {}, { social: false }]);
  const { a, b, c } = g;
  const [la, lb, lc] = g.lives;
  await g.run(2, userAround(g));
  // Her status: never free, so nobody's Life counts on her; the others are free.
  assert.equal(c.desktop.lastStatus.free, false);
  assert.equal(a.desktop.lastStatus.free, true);
  assert.equal(b.desktop.lastStatus.free, true);
  assert.equal(lc.last.settings.social, false, "her Life hears her own setting");
  assert.equal(la.last.settings.social, true);

  // Picked from a's menu: she turns it down.
  let mark = g.relayed.length;
  a.desktop.emit("command", "play:2:pattyCake");
  await g.run(2, userAround(g));
  assert.deepEqual(talk(g, mark), ["0>2:invite", "2>0:decline"]);
  assert.equal(session(a), null);
  assert.equal(session(c), null);

  // Asked by a's Life, for a game or a meal: turned down too.
  await g.run(3, userAround(g));
  mark = g.relayed.length;
  la.queued = { kind: "game", game: "highFive", with: 2 };
  await g.run(2, userAround(g));
  lb.queued = { kind: "meal", meal: "cafe", with: 2 };
  await g.run(2, userAround(g));
  const asked = talk(g, mark);
  assert.ok(asked.every((m) => m.endsWith(":invite") || m.endsWith(":decline")), asked.join(" "));
  assert.ok(!asked.some((m) => m.startsWith("2>") && !m.endsWith(":decline")), `she only declines: ${asked.join(" ")}`);
  assert.equal(session(c), null);

  // She starts nothing herself: not from her Life, not from her menu.
  mark = g.relayed.length;
  lc.queued = { kind: "game", game: "pattyCake", with: 0 };
  await g.run(1.5, userAround(g));
  lc.queued = { kind: "chat", with: 1 };
  await g.run(1.5, userAround(g));
  lc.queued = { kind: "meal", meal: "dessert", with: 0 };
  await g.run(1.5, userAround(g));
  c.desktop.emit("command", "play:0:pattyCake");
  await g.run(1.5, userAround(g));
  c.desktop.emit("command", "play");
  await g.run(1.5, userAround(g));
  c.desktop.emit("command", "meal:cafe:1");
  await g.run(1.5, userAround(g));
  assert.deepEqual(
    talk(g, mark).filter((m) => m.startsWith("2>")),
    [],
    "nothing from her",
  );
  assert.equal(session(c), null);

  // Meanwhile the other two play together as ever.
  await g.run(3, userAround(g));
  la.queued = { kind: "game", game: "pattyCake", with: 1 };
  await g.until(() => playingTogether(a, b), 20, "a and b playing", userAround(g));
  assert.equal(session(c), null);
  g.assertClean();
});

test("each one's Life reads her own play amount and social choice, and a settings change reaches only her", async () => {
  const g = await group([{ playAmount: 0.9 }, { playAmount: 0.1 }]);
  const { a, b } = g;
  const [la, lb] = g.lives;
  await g.run(2, userAround(g));
  assert.equal(la.last.settings.playAmount, 0.9);
  assert.equal(lb.last.settings.playAmount, 0.1);
  // Her own "play with each other" turned off (her menu, Settings): only her window hears it.
  b.desktop.emit("settings", { ...b.settings, playAmount: 0.1, social: false });
  await g.run(1.5, userAround(g));
  assert.equal(lb.last.settings.social, false);
  assert.equal(la.last.settings.social, true);
  assert.equal(b.desktop.lastStatus.free, false);
  assert.equal(a.desktop.lastStatus.free, true);
  g.assertClean();
});

test("two of different sizes meet and play, spaced for the taller one", async () => {
  const g = await group([{ size: 0.2 }, { size: 0.5 }]);
  const { a, b } = g;
  assert.ok(b.H > a.H * 2, `heights ${a.H} and ${b.H}`);
  await g.run(1, userAround(g));
  assert.equal(a.desktop.lastStatus.height, Math.round(a.H));
  assert.equal(b.desktop.lastStatus.height, Math.round(b.H));
  g.lives[0].queued = { kind: "game", game: "highFive", with: 1 };
  await g.until(() => playingTogether(a, b), 25, "playing", userAround(g));
  const meet = session(a).meet;
  const apart = Math.abs(meet.x1 - meet.x0);
  // Spaced by the taller one: wider than the small one alone would make it.
  assert.ok(apart >= b.H * 0.3, `${apart.toFixed(0)} px apart for heights ${a.H} and ${b.H}`);
  g.assertClean();
});

test("a small one asks a tall one on the other monitor: the tall one comes over and they stand apart for her height", async () => {
  const g = await group([{ size: 0.2 }, { size: 0.5 }], { screens: TWO(), places: [{ screen: 0, across: 0.5 }, { screen: 1, across: 0.5 }] });
  const { a, b } = g;
  assert.equal(b.desktop.lastStatus.screen, 1);
  g.lives[0].queued = { kind: "game", game: "highFive", with: 1 };
  await g.until(() => playingTogether(a, b), 40, "playing", userAround(g));
  const meet = session(a).meet;
  assert.equal(meet.screen, 0, "on the small one's monitor");
  const apart = Math.abs(meet.x1 - meet.x0);
  // Her height there (both monitors alike), not the small one's.
  assert.ok(apart >= 0.45 * b.H, `${apart.toFixed(0)} px apart for heights ${a.H} and ${b.H}`);
  g.assertClean();
});

test("one who stays put (her own travel 0) is not drawn over to another monitor by another's game; picked from the menu she still comes", async () => {
  const g = await group([{}, { travel: 0 }], { screens: TWO(), places: [{ screen: 0, across: 0.5 }, { screen: 1, across: 0.5 }] });
  const { a, b } = g;
  const [la] = g.lives;
  assert.equal(b.desktop.lastStatus.screen, 1);
  // Asked by a's Life (whose own travel lets her ask across): she stays on her monitor.
  const mark = g.relayed.length;
  la.queued = { kind: "game", game: "highFive", with: 1 };
  await g.run(4, userAround(g));
  assert.deepEqual(talk(g, mark), ["0>1:invite", "1>0:decline"]);
  assert.equal(session(b), null);
  assert.equal(b.desktop.lastStatus.screen, 1, "she stays on her own monitor");
  // The user picks it from a's menu: she comes over all the same.
  await g.run(3, userAround(g));
  a.desktop.emit("command", "play:1:highFive");
  await g.until(() => playingTogether(a, b), 40, "playing", userAround(g));
  assert.equal(session(a).meet.screen, 0, "on a's monitor");
  g.assertClean();
});

test("one with her own Talk off stays out of the chats others start; picked from the menu, she still chats", async () => {
  const g = await group([{}, { talk: false }]);
  const { a, b } = g;
  const [la] = g.lives;
  const mark = g.relayed.length;
  la.queued = { kind: "chat", with: 1 };
  await g.run(4, userAround(g));
  assert.deepEqual(talk(g, mark), ["0>1:invite", "1>0:decline"]);
  assert.equal(session(b), null);
  // The user picks a chat with her from a's menu: they chat all the same.
  await g.run(3, userAround(g));
  a.desktop.emit("command", "play:1:chat");
  await g.until(() => playingTogether(a, b), 40, "chatting", userAround(g));
  g.assertClean();
});
