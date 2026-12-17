// Acceptance for 0.1.61, from what the user asked for:
// - "if i click play together let there be a sub menu … so i can select who
//   i want them to play with": play:<index> and play:<index>:<game> from the
//   menu, on one monitor or across two (one goes over when Travel is on).
// - "the human companions should also be able to kiss and hug", and "one of
//   the girls would pet the black cat": embrace, cheekKiss, petCat and purr,
//   with whoever is drawn in front raising her window.
// - "There should be a slider on the amount the play together": playAmount.
// - "i slide the How Chatty bar all the up they should almost non stop
//   talking": chattiness 1.

import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { Group, screen } = W;

// `Motion.variant` roles, as in apps/mate/src/types.ts.
const EMBRACE_FRONT = 0;
const KISS_GIVER = 0;

const ONE = () => [screen(0, 0, 1920, 1080)];
const TWO = () => [screen(0, 0, 1920, 1080), screen(1920, 0, 1920, 1080)];

/** Companions out on their floors, the pointer out of the way. */
async function group(kinds = ["vrm", "vrm"], opts = {}) {
  const g = new Group({
    screens: opts.screens ?? ONE(),
    members: kinds.map((kind, i) => ({ kind, chatter: opts.chatter, settings: opts.member?.[i] })),
    settings: { hop: false, play: false, social: true, ...opts.settings },
    seed: opts.seed ?? 11,
  });
  await g.start(opts.places ?? kinds.map((_, i) => ({ screen: 0, across: 0.3 + (0.4 * i) / Math.max(1, kinds.length - 1) })));
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1.5);
  return g;
}

const session = (w) => w.in.social.session;

/** Both in the same game, playing it now. */
function playingTogether(a, b) {
  const sa = session(a);
  const sb = session(b);
  return !!sa && !!sb && sa.id === sb.id && sa.phase === "playing" && sb.phase === "playing";
}

/** The user is at the PC (input a moment ago, not typing): `idle` about once a second. */
function userAround(g) {
  let next = 0;
  return (t) => {
    if (t >= next) {
      next = t + 1;
      for (const w of g.worlds) w.desktop.emit("idle", 2);
    }
  };
}

// ------------------------------------------------------------------ picking a partner

test("play:<index> from the menu: the two start a game together within 15 s", async () => {
  const g = await group();
  const { a, b } = g;
  a.desktop.emit("command", "play:1");
  await g.until(() => playingTogether(a, b), 15, "playing together", userAround(g));
  assert.equal(session(a).partner, 1, "with the one picked");
  assert.equal(session(b).partner, 0);
  g.assertClean();
});

test("play:<index> from Kuro's menu with a woman: they play", async () => {
  const g = await group(["vrm", "cat"]);
  const { a, b } = g;
  b.desktop.emit("command", "play:0");
  await g.until(() => playingTogether(a, b), 15, "playing together", userAround(g));
  g.assertClean();
});

test("play:<index>:<game> plays that game", async () => {
  const g = await group();
  const { a, b } = g;
  a.desktop.emit("command", "play:1:pattyCake");
  await g.until(() => playingTogether(a, b), 15, "playing together", userAround(g));
  assert.equal(session(a).game, "pattyCake");
  await g.until(() => a.motion.gesture === "pattyCake" && b.motion.gesture === "pattyCake", 5, "pat-a-cake");
  g.assertClean();
});

test("a partner on another monitor (Travel on): they still meet on one monitor and play", async () => {
  const g = await group(["vrm", "vrm"], {
    screens: TWO(),
    settings: { travel: 0.5 },
    places: [
      { screen: 0, across: 0.5 },
      { screen: 1, across: 0.5 },
    ],
  });
  const { a, b } = g;
  const right = (w) => w.pos.x >= 1920;
  assert.ok(!right(a) && right(b), "set-up: one on each monitor");
  a.desktop.emit("command", "play:1");
  await g.until(() => playingTogether(a, b), 45, "playing together across monitors", userAround(g));
  assert.equal(right(a), right(b), "on the same monitor");
  assert.ok(Math.abs(a.pos.x - b.pos.x) < 2 * Math.max(a.H, b.H), "side by side");
  g.assertClean();
});

// ------------------------------------------------------------------ hugs, kisses, pets

/**
 * Picks `game` from `from`'s menu with companion `to`, then watches both
 * for up to `limit` seconds: whether each showed `gesture`, the variants
 * seen and whether both showed it at the same moment.
 */
async function affection(g, from, to, game, gestures, limit = 25) {
  const seen = g.worlds.map(() => ({ variants: new Set(), at: -1 }));
  let together = false;
  g.worlds[from].desktop.emit("command", `play:${to}:${game}`);
  const around = userAround(g);
  await g.run(limit, (t) => {
    around(t);
    let all = true;
    for (const [i, w] of g.worlds.entries()) {
      const m = w.body.motion;
      if (m && m.gesture === gestures[i]) {
        seen[i].variants.add(m.variant);
        if (seen[i].at < 0) seen[i].at = t;
      } else all = false;
    }
    if (all) together = true;
    // Shown together for a while: enough seen.
    return together && seen.every((s) => s.at >= 0 && t - s.at > 2.5);
  });
  return { seen, together };
}

for (const [game, gesture, front, frontName] of [
  ["hug", "embrace", EMBRACE_FRONT, "EMBRACE_FRONT"],
  ["kiss", "cheekKiss", KISS_GIVER, "KISS_GIVER"],
]) {
  test(`play:<index>:${game} between two women: both show ${gesture} with opposite roles, and the one in front raises her window`, async () => {
    const g = await group();
    const { a, b } = g;
    const { seen, together } = await affection(g, 0, 1, game, [gesture, gesture]);
    assert.ok(seen[0].at >= 0, `${a.name} showed ${gesture}`);
    assert.ok(seen[1].at >= 0, `${b.name} showed ${gesture}`);
    assert.ok(together, "at the same time");
    assert.equal(seen[0].variants.size, 1, `${a.name} keeps one role (${[...seen[0].variants]})`);
    assert.equal(seen[1].variants.size, 1, `${b.name} keeps one role (${[...seen[1].variants]})`);
    const [va] = seen[0].variants;
    const [vb] = seen[1].variants;
    assert.deepEqual([va, vb].sort(), [0, 1], "opposite roles");
    const inFront = va === front ? a : b;
    const behind = inFront === a ? b : a;
    assert.ok(inFront.desktop.raisedAt >= 0, `the ${frontName} (${inFront.name}) raised her window`);
    assert.ok(behind.desktop.raisedAt < 0 || behind.desktop.raisedAt < inFront.desktop.raisedAt, "the one behind does not raise after her");
    g.assertClean();
  });
}

for (const [from, to, who] of [
  [0, 1, "a woman's menu"],
  [1, 0, "Kuro's menu (asking for pets)"],
]) {
  test(`play:<index>:pet from ${who}: the woman pets Kuro (petCat), Kuro purrs with hearts, the woman is in front`, async () => {
    const g = await group(["vrm", "cat"]);
    const { a, b } = g;
    const hearts = b.fx.hearts + a.fx.hearts;
    const { seen, together } = await affection(g, from, to, "pet", ["petCat", "purr"]);
    assert.ok(seen[0].at >= 0, "the woman shows petCat");
    assert.ok(seen[1].at >= 0, "Kuro shows purr");
    assert.ok(together, "at the same time");
    assert.ok(b.fx.hearts + a.fx.hearts > hearts, "hearts while she purrs");
    assert.ok(a.desktop.raisedAt >= 0, "the woman raised her window");
    g.assertClean();
  });
}

test(
  "petting Kuro, the woman kneels low (Motion.crouch > 0.3)",
  { todo: "types.ts says petCat's kneel is the pose's own crouch, not Motion.crouch, so the brain need not set it" },
  async () => {
    const g = await group(["vrm", "cat"]);
    const { a } = g;
    let crouch = 0;
    const around = userAround(g);
    a.desktop.emit("command", "play:1:pet");
    await g.run(25, (t) => {
      around(t);
      if (a.body.motion?.gesture === "petCat") crouch = Math.max(crouch, a.body.motion.crouch);
    });
    assert.ok(crouch > 0.3, `crouch ${crouch.toFixed(2)} while petting`);
  },
);

// ------------------------------------------------------------------ play amount

/**
 * Games two companions start on their own over `minutes` with the user
 * around (not typing). Chats are left out: they come with chattiness, not
 * with the play amount.
 */
async function gamesOnTheirOwn(playAmount, minutes, seed) {
  const g = await group(["vrm", "vrm"], { settings: { playAmount, activity: 0.5 }, seed });
  const started = new Map();
  const around = userAround(g);
  await g.run(minutes * 60, (t) => {
    around(t);
    for (const w of g.worlds) {
      const s = session(w);
      if (s && s.phase === "playing" && !started.has(s.id)) started.set(s.id, `${s.game}@${Math.round(t)}`);
    }
  });
  g.assertClean();
  const all = [...started.values()];
  return { games: all.filter((x) => !x.startsWith("chat@")), all };
}

test("play amount 1: at least 3 games (not counting chats) in 10 minutes on their own", async () => {
  const { games, all } = await gamesOnTheirOwn(1, 10, 23);
  assert.ok(games.length >= 3, `${games.length} games (${all.join(", ") || "none"})`);
});

test("play amount 0: at most 1 game (not counting chats) in 10 minutes on their own", async () => {
  const { games, all } = await gamesOnTheirOwn(0, 10, 23);
  assert.ok(games.length <= 1, `${games.length} games (${all.join(", ")})`);
});

// ------------------------------------------------------------------ chattiness

/** The bubbles a world showed: one per line, with the time it came up. */
function bubbles(w) {
  const out = [];
  for (const l of w.fx.lines) {
    const last = out[out.length - 1];
    if (last && last.text === l.text && l.at - last.at < 0.2) continue;
    out.push(l);
  }
  return out;
}

const CONTEXT = { app: "code", weather: { temperature: 18, unit: "C", condition: "partly", day: true, high: 21, low: 12 }, battery: null };

test("chattiness 1, alone: over 5 minutes at least 8 bubbles, no two remarks less than 6 s apart", async () => {
  const g = await group(["vrm"], { settings: { talk: true, chattiness: 1 }, chatter: "real", places: [{ screen: 0, across: 0.5 }] });
  const { a } = g;
  a.context(CONTEXT);
  const from = a.fx.lines.length;
  await g.run(300, userAround(g));
  const said = bubbles(a).filter((l) => a.fx.lines.indexOf(l) >= from);
  assert.ok(said.length >= 8, `${said.length} bubbles in 5 minutes`);
  // Little phrases (cute bubbles) go with what she does; remarks keep their distance.
  const talk = said.filter((l) => l.style !== "cute");
  for (let i = 1; i < talk.length; i++) {
    const gap = talk[i].at - talk[i - 1].at;
    assert.ok(gap >= 6, `"${talk[i - 1].text}" then "${talk[i].text}" ${gap.toFixed(1)} s apart`);
  }
  g.assertClean();
});

test("chattiness 1, with a housemate: over 5 minutes at least 8 bubbles; neither speaks again within 6 s unless answering", async () => {
  const g = await group(["vrm", "cat"], { settings: { talk: true, chattiness: 1 }, chatter: "real" });
  for (const w of g.worlds) w.context(CONTEXT);
  const from = g.worlds.map((w) => w.fx.lines.length);
  await g.run(300, userAround(g));
  const all = g.worlds
    .flatMap((w, i) => bubbles(w).filter((l) => w.fx.lines.indexOf(l) >= from[i]).map((l) => ({ ...l, who: i })))
    .sort((p, q) => p.at - q.at);
  assert.ok(all.length >= 8, `${all.length} bubbles in 5 minutes`);
  // Game phrases (cute bubbles) belong to games; remarks and lines to each other keep their distance.
  const talk = all.filter((l) => l.style !== "cute");
  for (let i = 1; i < talk.length; i++) {
    const prev = talk.slice(0, i).reverse().find((l) => l.who === talk[i].who);
    if (!prev) continue;
    const answered = talk.some((l) => l.who !== talk[i].who && l.at > prev.at && l.at <= talk[i].at);
    const gap = talk[i].at - prev.at;
    assert.ok(answered || gap >= 6, `${g.worlds[talk[i].who].name}: "${prev.text}" then "${talk[i].text}" ${gap.toFixed(1)} s apart`);
  }
  g.assertClean();
});
