// Acceptance for meals together (0.1.62), from what the user asked for:
// "the ability for them to eat together, like a table can spawn, they can
// have cake, a meal, coffee. Let the event be random or have me choose
// between cafe, meal, desert".
// - A meal is a session like a game: one plan both play from a shared start,
//   checked by readPlan and small enough for the relay (4 KiB of JSON).
// - Both windows build the same table from what they share; alone, the table
//   stands in front of her. Kuro eats with a woman, never alone.
// - "meal", "meal:<meal>" and "meal:<meal>:<index>" from the menu.
// - Life sits them down now and then, by the time of day, never while the
//   user types or in a meeting, a video or a game.

import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";
import { life as L } from "./support/life-load.mjs";

const { Group, World, screen, gameLine, FakeLife, social } = W;
const { Life, mealFor } = L;

const ONE = () => [screen(0, 0, 1920, 1080)];
const TWO = () => [screen(0, 0, 1920, 1080), screen(1920, 0, 1920, 1080)];
const MEALS = ["cafe", "meal", "dessert"];
const PERSONALITIES = ["sweet", "spunky", "flirty", "tough", "tsundere", "yandere", "shy", "annoying"];
const INVITES = { cafe: "inviteCafe", meal: "inviteMeal", dessert: "inviteDessert" };
const UTENSILS = new Set(["fork", "spoon", "chopsticks"]);
const CUPS = new Set(["cup", "mug", "teacup"]);
const utf8 = new TextEncoder();

/** A seeded stream for the plans (mulberry32). */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const woman = (personality = "sweet", name = "Lizzy") => ({ kind: "vrm", name, personality });
const KURO = { kind: "cat", name: "Kuro" };

/** Every pairing a meal can have: two women, a woman and Kuro (either asking), a woman alone. */
function pairings(pa = "sweet", pb = "sweet") {
  return [
    ["vv", woman(pa), woman(pb, "Ashley")],
    ["vc", woman(pa), KURO],
    ["cv", KURO, woman(pb)],
    ["solo", woman(pa), null],
  ];
}

/** Every line a moment can bring, for either kind and every personality. */
function linesOf(moment) {
  const out = new Set();
  for (const kind of ["vrm", "cat"]) for (const p of PERSONALITIES) for (let i = 0; i < 200; i++) out.add(gameLine(moment, kind, () => i / 200, p));
  return out;
}

// ------------------------------------------------------------------ plans

test("meal plans: each meal and pairing reads back through readPlan, 45-75 s, within the plan limits, in order", () => {
  for (const meal of MEALS) {
    for (const [pair, a, b] of pairings()) {
      for (let seed = 1; seed <= 60; seed++) {
        const start = 1_765_000_000_000 + seed * 7777;
        const plan = social.buildMealPlan(meal, a, b, seeded(seed), start);
        const back = social.readPlan(JSON.parse(JSON.stringify(plan)));
        assert.deepEqual(back, plan, `${meal} ${pair} ${seed} reads back`);
        assert.equal(plan.game, "meal");
        assert.equal(plan.meal, meal);
        assert.ok(plan.steps.length >= 6 && plan.steps.length <= social.MEAL_STEPS && plan.steps.length <= 40, `${plan.steps.length} steps`);
        const total = social.planLength(plan);
        assert.ok(total >= 45 && total <= 75, `${meal} ${pair}: ${total.toFixed(1)} s`);
        for (const s of plan.steps) {
          assert.ok(s.d > 0 && s.d <= 30, `step of ${s.d} s`);
          for (const act of s.a) {
            for (const k of ["at", "for", "pop"]) if (act[k] !== undefined) assert.ok(act[k] >= 0 && act[k] <= 30, `${k} ${act[k]}`);
            assert.equal(act.text, undefined, "no lines in a meal plan: each says her own");
          }
        }
        const first = plan.steps[0].a[0];
        // Alone she says the meal's invite at the table; a pair heard it when she asked.
        assert.equal(first.say, b ? undefined : INVITES[meal], "it opens with the meal's invite, alone");
        assert.ok(plan.steps[1].a.some((x) => x.say === "itadakimasu"), "then itadakimasu");
        if (a.kind === "vrm") assert.equal(plan.steps[1].a[0].g, "listen", "hands together");
        const n = plan.steps.length;
        if (b) {
          assert.ok(plan.steps[n - 2].a.every((x) => x.say === "full"), "gochisousama");
          assert.ok(plan.steps[n - 1].a.every((x) => x.say === undefined && x.m === "happy"), "then a happy moment, no game's thanks");
        } else {
          assert.equal(plan.steps[n - 2].a[0].say, "full", "gochisousama");
          // Alone, the second act is an idle copy nobody plays.
          for (const s of plan.steps) assert.deepEqual(s.a[1], { g: "none" });
        }
        assert.equal(social.mealSeconds(plan), total - plan.steps[n - 1].d, "the table stands until the last step");
        // What each holds is what this table serves; Kuro eats and drinks without hands (a treat between her paws).
        const dishes = { utensil: null, cup: null };
        for (const s of plan.steps) {
          for (const [i, act] of s.a.entries()) {
            const who = i === 0 ? a : b;
            if (!who) continue;
            if (who.kind === "cat") {
              assert.ok(!["eat", "sip", "cheers", "feedBite", "takeBite"].includes(act.g), `Kuro does ${act.g}`);
              if (act.item) assert.equal(act.item, "treat");
              if (act.g === "nibble") assert.equal(act.item, "treat");
            } else {
              assert.ok(!["lap", "nibble"].includes(act.g), `a woman does ${act.g}`);
              if (act.g === "eat") assert.ok(UTENSILS.has(act.item), `eats with ${act.item}`);
              if (act.g === "sip" || act.g === "cheers") assert.ok(CUPS.has(act.item), `sips from ${act.item}`);
              if (UTENSILS.has(act.item)) dishes.utensil ??= act.item;
              if (CUPS.has(act.item)) dishes.cup ??= act.item;
              if (UTENSILS.has(act.item)) assert.equal(act.item, dishes.utensil, "one utensil");
              if (CUPS.has(act.item)) assert.equal(act.item, dishes.cup, "one cup");
            }
          }
        }
        if (dishes.utensil) assert.equal(social.servedItem(dishes.utensil, meal, start), dishes.utensil, "served at this table");
        if (dishes.cup) assert.equal(social.servedItem(dishes.cup, meal, start), dishes.cup);
        const all = plan.steps.flatMap((s) => s.a);
        const cheers = plan.steps.filter((s) => s.a.some((x) => x.g === "cheers"));
        const feeds = plan.steps.filter((s) => s.a.some((x) => x.say === "feed"));
        if (pair === "vv") {
          assert.equal(cheers.length, 1, "one clink for two women");
          assert.ok(cheers[0].a.every((x) => x.g === "cheers" && x.pop === 0.9), "timed to the clink");
          assert.equal(feeds.length, meal === "cafe" ? 0 : 1, "a bite fed at a meal or dessert");
          if (feeds.length) {
            const step = feeds[0];
            assert.ok(step.a.some((x) => x.g === "feedBite") && step.a.some((x) => x.g === "takeBite" && x.say === "fed"), "one feeds, one is fed");
          }
        } else {
          assert.equal(cheers.length, 0, "no clink without two cups");
          if (pair === "solo") assert.equal(feeds.length, 0);
          for (const s of feeds) assert.ok(s.a.some((x) => x.g === "nibble" && x.item === "treat"), "Kuro nibbles her treat");
        }
        assert.ok(all.filter((x) => x.say === "yummy").length <= 4, "yummy now and then");
      }
    }
  }
});

test("meal plans: a woman with Kuro gives her a treat now and then; Kuro laps and nibbles", () => {
  let treats = 0;
  let laps = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const plan = social.buildMealPlan("cafe", woman(), KURO, seeded(seed));
    if (plan.steps.some((s) => s.a[0].g === "feedBite" && s.a[0].item === "treat")) treats++;
    if (plan.steps.some((s) => s.a[1].g === "lap")) laps++;
  }
  assert.ok(treats > 40 && treats < 90, `${treats} treats in 100 meals`);
  assert.ok(laps > 90, `Kuro laps her milk (${laps})`);
});

test("feeding by personality: a yandere offers far more often than a shy or tough one; a tsundere does it blushing", () => {
  const offers = (p, q) => {
    let n = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const plan = social.buildMealPlan("dessert", woman(p), woman(q), seeded(seed));
      if (plan.steps.some((s) => s.a[0].g === "feedBite")) n++;
    }
    return n;
  };
  assert.ok(offers("yandere", "shy") > 240, "the yandere feeds");
  assert.ok(offers("tough", "sweet") < 140, "the tough one mostly is fed");
  for (let seed = 1; seed <= 40; seed++) {
    const plan = social.buildMealPlan("meal", woman("tsundere"), woman("tsundere"), seeded(seed));
    const step = plan.steps.find((s) => s.a.some((x) => x.g === "feedBite"));
    assert.ok(step.a.every((x) => x.m === "angry"), "reluctant, blushing");
    const after = plan.steps[plan.steps.indexOf(step) + 1];
    assert.ok(after.a.every((x) => x.g === "pout"), "and a pout after");
  }
});

test("the go message of the biggest meal plan stays under the relay's 4 KiB (UTF-8 bytes)", () => {
  let biggest = 0;
  let worst = null;
  for (const meal of MEALS) {
    for (const pa of PERSONALITIES) {
      for (const pb of PERSONALITIES) {
        for (const [, a, b] of pairings(pa, pb)) {
          for (let seed = 1; seed <= 12; seed++) {
            const plan = social.buildMealPlan(meal, a, b, seeded(seed * 31 + pa.length), 1_765_000_000_000 + seed);
            const bytes = utf8.encode(JSON.stringify({ kind: "go", id: "1234.56789.999999999", start: 1_765_000_000_900.5, plan })).length;
            if (bytes > biggest) {
              biggest = bytes;
              worst = plan;
            }
          }
        }
      }
    }
  }
  assert.ok(biggest <= 4096, `${biggest} bytes`);
  // Worse than any real one: the biggest plan with every optional act field it uses on every act, at its longest.
  const stuffed = {
    ...worst,
    steps: worst.steps.map((s) => ({
      d: 29.9,
      a: s.a.map((x) => ({ ...x, g: "handsOnHips", m: "surprised", say: "inviteDessert", at: 29.9, for: 29.9, pop: 29.9, cont: true, heart: true, item: "chopsticks" })),
    })),
  };
  const id = "9999.99999.999999999";
  const bytes = utf8.encode(JSON.stringify({ kind: "go", id, start: 1_765_000_000_900.5, plan: stuffed })).length;
  assert.ok(bytes <= 4096, `stuffed: ${bytes} bytes for ${stuffed.steps.length} steps`);
  // Her lines are never in it (each window says her own, ♡ and all).
  assert.ok(!JSON.stringify(worst).includes("♡"));
});

// ------------------------------------------------------------------ the table

test("both windows build the same table; places left to right, sized from the spots", () => {
  const plan = social.buildMealPlan("dessert", woman(), woman(), seeded(3), 0);
  const meet = { on: "floor", screen: 0, window: 0, y: 1040, x0: 900.25, x1: 900.25 - 0.44 * 412 };
  const t0 = social.mealTable(meet, "vrm", "vrm", plan, 1_765_000_001_000);
  const t1 = social.mealTable(JSON.parse(JSON.stringify(meet)), "vrm", "vrm", social.readPlan(JSON.parse(JSON.stringify(plan))), 1_765_000_001_000);
  assert.deepEqual(t0, t1);
  assert.ok(Math.abs(t0.scale - 412) < 1e-6, `scale ${t0.scale}`);
  assert.equal(t0.ground, 1040);
  assert.ok(Math.abs(t0.x - (meet.x0 + meet.x1) / 2) < 1e-6, "centred between them");
  assert.equal(t0.seconds, social.mealSeconds(plan));
  const cat = social.mealTable({ ...meet, x1: meet.x0 + 0.43 * 400 }, "vrm", "cat", plan, 5);
  assert.deepEqual(cat.places, ["vrm", "cat"]);
  assert.ok(Math.abs(cat.scale - 400) < 1e-6 && cat.x === meet.x0, "centred on the woman, her height");
  const left = social.mealTable({ ...meet, x1: meet.x0 - 0.43 * 400 }, "vrm", "cat", plan, 5);
  assert.deepEqual(left.places, ["cat", "vrm"], "Kuro on the left");
  assert.equal(social.mealTable(meet, "cat", "cat", plan, 5), null, "never two cats");
  const solo = social.mealTable({ ...meet, x1: meet.x0 }, "vrm", null, social.buildMealPlan("cafe", woman(), null, seeded(1)), 5, 380);
  assert.deepEqual(solo.places, ["vrm"]);
  assert.equal(solo.x, meet.x0);
  assert.equal(solo.scale, 380);
});

/** Companions out on their floors, the pointer out of the way. */
async function group(kinds = ["vrm", "vrm"], opts = {}) {
  const lives = kinds.map(() => (opts.real ? undefined : new FakeLife()));
  const g = new Group({
    screens: opts.screens ?? ONE(),
    windows: opts.windows,
    members: kinds.map((kind, i) => ({ kind, life: lives[i], id: opts.ids?.[i], name: opts.names?.[i] })),
    settings: { play: false, hop: false, social: true, ...opts.settings },
    seed: opts.seed ?? 5,
  });
  await g.start(opts.places ?? kinds.map((_, i) => ({ screen: 0, across: 0.3 + (0.4 * i) / Math.max(1, kinds.length - 1) })));
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1.5);
  g.lives = lives;
  return g;
}

const session = (w) => w.in.social.session;
const eatingTogether = (a, b) => {
  const sa = session(a);
  const sb = session(b);
  return !!sa && !!sb && sa.id === sb.id && sa.game === "meal" && sa.phase === "playing" && sb.phase === "playing";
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

test("meal:<meal>:<index>: they meet, both draw the very same table, face mostly forward, hold what's served, and finish", async () => {
  const g = await group();
  const { a, b } = g;
  a.desktop.emit("command", "meal:meal:1");
  await g.until(() => eatingTogether(a, b), 20, "eating together", userAround(g));
  await g.run(0.2, userAround(g));
  const ta = a.brain.meal?.table;
  const tb = b.brain.meal?.table;
  assert.ok(ta && tb, "a table in both windows");
  assert.deepEqual(ta, tb, "the same table");
  assert.equal(ta.meal, "meal");
  assert.deepEqual(ta.places, ["vrm", "vrm"]);
  assert.ok(Math.abs(ta.scale - Math.max(a.H, b.H)) < 2, `table for ${ta.scale.toFixed(1)} px women`);
  assert.equal(ta.start, session(a).start);
  assert.equal(ta.ground, a.support.top);
  // They stand at the table, at its two places.
  const xs = [a.pos.x, b.pos.x].sort((p, q) => p - q);
  assert.ok(Math.abs(xs[1] - xs[0] - 0.44 * ta.scale) < 0.2 * ta.scale, "MEAL_GAP apart");
  let items = 0;
  let maxTurn = 0;
  let frames = 0;
  let apart = 0;
  const heldSeen = new Set();
  await g.until(
    () => !session(a) && !session(b),
    90,
    "the meal's end",
    (t) => {
      userAround(g)(t);
      const m = a.brain.meal;
      if (!m) return;
      if (a.motion.item) {
        items++;
        heldSeen.add(a.motion.item);
      }
      if (["eat", "sip"].includes(a.motion.gesture)) maxTurn = Math.max(maxTurn, Math.abs(a.in.faceTarget));
      // What her window says she holds is what the other window says her place holds (a frame apart at a step's edge).
      const ia = a.pos.x < b.pos.x ? 0 : 1;
      const mb = b.brain.meal;
      if (mb) {
        frames++;
        if (m.held[ia] !== mb.held[ia]) apart++;
      }
    },
  );
  assert.ok(items > 100, "a utensil or cup in her hand");
  assert.ok(frames > 1000 && apart <= frames * 0.02, `the other window agrees on what she holds (${apart} of ${frames} frames apart)`);
  const served = [...heldSeen];
  assert.ok(served.every((x) => UTENSILS.has(x) || CUPS.has(x)), served.join());
  assert.ok(maxTurn > 0 && maxTurn <= 0.3, `mostly forward (${maxTurn})`);
  assert.equal(a.brain.meal, null, "the table is gone");
  assert.equal(a.motion.item ?? null, null, "nothing in her hand");
  const said = a.fx.lines.map((l) => l.text).concat(b.fx.lines.map((l) => l.text));
  assert.ok(said.some((t) => linesOf("itadakimasu").has(t)), "itadakimasu");
  assert.ok(said.some((t) => linesOf("full").has(t)), "gochisousama");
  assert.ok(said.some((t) => linesOf("cheers").has(t)), "cheers");
  // Both told their Life.
  assert.ok(g.lives[0].dids.some((d) => d.kind === "meal" && d.partner === 1));
  assert.ok(g.lives[1].dids.some((d) => d.kind === "meal" && d.partner === 0));
  g.assertClean();
});

test("a woman and Kuro: Kuro sits at her place past the table's end; her place holds the treat while she nibbles", async () => {
  const g = await group(["vrm", "cat"]);
  const { a, b } = g;
  b.desktop.emit("command", "meal:cafe");
  await g.until(() => eatingTogether(a, b), 20, "eating together", userAround(g));
  await g.run(0.2, userAround(g));
  const t = a.brain.meal.table;
  assert.deepEqual(t, b.brain.meal.table);
  assert.ok(t.places.includes("cat") && t.places.includes("vrm"));
  assert.ok(Math.abs(Math.abs(a.pos.x - b.pos.x) - 0.43 * t.scale) < 0.15 * t.scale, "Kuro MEAL_CAT_OFFSET from her");
  let treat = false;
  let lap = false;
  await g.until(
    () => !session(a),
    90,
    "the meal's end",
    (s) => {
      userAround(g)(s);
      const m = b.brain.meal;
      if (!m) return;
      const i = m.table.places.indexOf("cat");
      if (b.motion.gesture === "nibble" && m.held[i] === "treat") treat = true;
      if (b.motion.gesture === "lap") lap = true;
      assert.ok(!["eat", "sip"].includes(b.motion.gesture), "Kuro has no cutlery");
    },
  );
  assert.ok(treat && lap, `nibbled ${treat}, lapped ${lap}`);
  g.assertClean();
});

// ------------------------------------------------------------------ alone

test("a woman alone: 'meal' sits her down at a table of her own, centred on her, and it ends", async () => {
  const w = new World({ screens: ONE(), kind: "vrm", settings: { play: false, hop: false, social: true } });
  await w.start({ screen: 0, across: 0.5 });
  await w.settle();
  w.cursor(20, 60, 0);
  await w.run(1);
  w.desktop.emit("command", "meal:dessert");
  await w.until(() => w.brain.meal !== null, 6, "a table");
  const t = w.brain.meal.table;
  assert.deepEqual(t.places, ["vrm"]);
  assert.equal(t.meal, "dessert");
  assert.ok(Math.abs(t.x - w.pos.x) < 0.15 * w.H, "in front of her");
  assert.equal(w.in.faceTarget, 0, "facing forward");
  await w.until(() => w.brain.meal === null, 80, "the meal's end");
  assert.equal(w.in.solo, null);
  assert.ok(w.fx.lines.some((l) => linesOf("full").has(l.text)), "gochisousama");
  w.assertClean();
});

test("a woman at the very end of her floor steps over to where the table has room", async () => {
  const w = new World({ screens: ONE(), kind: "vrm", settings: { play: false, hop: false, social: true } });
  await w.start({ screen: 0, across: 0.5 });
  await w.settle();
  w.cursor(20, 60, 0);
  w.in.pos.x = w.support.left + 2;
  await w.run(1);
  w.desktop.emit("command", "meal:cafe");
  await w.until(() => w.brain.meal !== null, 8, "a table");
  const t = w.brain.meal.table;
  assert.ok(t.x - t.width / 2 >= w.support.left - 1, "the table fits on the floor");
  w.assertClean();
});

test("'Just me' (her own index) with someone free: she eats alone and the other is left be", async () => {
  const g = await group();
  const { a, b } = g;
  a.desktop.emit("command", "meal:cafe:0");
  await g.until(() => a.brain.meal !== null, 6, "her table", userAround(g));
  assert.deepEqual(a.brain.meal.table.places, ["vrm"]);
  assert.equal(session(a), null);
  assert.equal(session(b), null);
  assert.equal(b.brain.meal, null);
  assert.ok(!g.relayed.some((r) => r.message.kind === "invite"), "nobody asked");
  // Picked up mid-meal: the meal ends, nothing left behind.
  await a.carryTo(a.pos.x + 300, a.support.top, 0);
  await g.run(1);
  assert.equal(a.in.solo, null);
  assert.equal(a.brain.meal, null);
  g.assertClean();
});

test("'meal' with someone free nearby eats with her; with nobody free, alone", async () => {
  const g = await group();
  const { a, b } = g;
  a.desktop.emit("command", "meal");
  await g.until(() => eatingTogether(a, b), 20, "eating together", userAround(g));
  assert.ok(MEALS.includes(a.brain.meal?.table.meal ?? session(a).plan.meal), "a meal from the menu's three");
  g.assertClean();
  const h = await group();
  h.b.desktop.emit("command", "nap");
  await h.run(1);
  h.a.desktop.emit("command", "meal:cafe");
  await h.until(() => h.a.brain.meal !== null, 8, "a table", userAround(h));
  assert.deepEqual(h.a.brain.meal.table.places, ["vrm"], "alone");
  assert.equal(h.b.mode, "nap");
  h.assertClean();
});

// ------------------------------------------------------------------ Kuro

test("Kuro never eats alone: on her own, or with every woman busy, 'meal' and 'meal:<x>' bring a little sad mrrp and nothing else", async () => {
  const busy = linesOf("busy");
  // Alone on the desktop.
  const k = new World({ screens: ONE(), kind: "cat", settings: { play: false, hop: false, social: true } });
  await k.start({ screen: 0, across: 0.5 });
  await k.settle();
  k.cursor(20, 60, 0);
  await k.run(1);
  for (const cmd of ["meal", "meal:cafe", "meal:dessert:0"]) {
    const before = k.fx.lines.length;
    k.desktop.emit("command", cmd);
    await k.run(3);
    assert.equal(k.in.solo, null, `${cmd}: no meal alone`);
    assert.equal(k.brain.meal, null);
    assert.equal(k.in.social.session, null);
    assert.ok(k.fx.lines.slice(before).some((l) => busy.has(l.text)), `${cmd}: a mrrp (${k.fx.lines.slice(before).map((l) => l.text).join(" / ")})`);
    assert.ok(k.in.available(), `${cmd}: free again, not stuck`);
  }
  k.assertClean();
  // The woman asleep from a nap she was asked for, or held: still nothing.
  const g = await group(["vrm", "cat"]);
  const { a, b } = g;
  a.desktop.emit("command", "nap");
  await g.run(1.5);
  for (const cmd of ["meal", "meal:meal"]) {
    const before = b.fx.lines.length;
    b.desktop.emit("command", cmd);
    await g.run(3, userAround(g));
    assert.equal(b.in.solo, null);
    assert.equal(b.brain.meal, null);
    assert.equal(session(b), null, `${cmd}: no invite to a sleeper`);
    assert.ok(b.fx.lines.slice(before).some((l) => busy.has(l.text)), `${cmd}: a mrrp`);
    assert.ok(b.in.available(), "free again");
  }
  assert.equal(a.mode, "nap");
  g.assertClean();
});

// ------------------------------------------------------------------ the menu

test("menu commands: meal, meal:<meal>, meal:<meal>:<index>; anything else is ignored", async () => {
  const g = await group();
  const { a, b } = g;
  for (const bad of ["meal:pizza", "meal:cafe:x", "meal:", "meals", "meal:cafe:1:2"]) {
    a.desktop.emit("command", bad);
    await g.run(0.5, userAround(g));
    assert.equal(a.in.solo, null, bad);
    assert.equal(session(a), null, bad);
  }
  a.desktop.emit("command", "meal:dessert:1");
  await g.until(() => eatingTogether(a, b), 20, "eating together", userAround(g));
  assert.equal(session(a).plan.meal, "dessert");
  assert.equal(session(a).partner, 1);
  g.assertClean();
});

test("a partner picked for a meal who is dancing says she's busy; one asleep from an asked-for nap mumbles she's sleepy", async () => {
  const g = await group();
  const { a, b } = g;
  b.desktop.emit("command", "dance");
  await g.run(0.5);
  let before = b.fx.lines.length;
  a.desktop.emit("command", "meal:cafe:1");
  await g.run(1.5, userAround(g));
  assert.equal(session(a), null, "no meal");
  assert.equal(a.in.solo, null, "and not alone either: she picked her");
  assert.ok(b.fx.lines.slice(before).some((l) => linesOf("busy").has(l.text)), "busy");
  b.desktop.emit("command", "nap");
  await g.run(1.5);
  before = b.fx.lines.length;
  a.desktop.emit("command", "meal:meal:1");
  await g.run(2, userAround(g));
  assert.equal(b.mode, "nap");
  assert.equal(session(a), null);
  assert.ok(b.fx.lines.slice(before).some((l) => linesOf("sleepy").has(l.text)), "sleepy");
  g.assertClean();
});

test("a partner picked for a meal on the other monitor comes over, and they eat on the asker's floor", async () => {
  const g = await group(["vrm", "vrm"], { screens: TWO(), settings: { travel: 0 }, places: [{ screen: 0, across: 0.4 }, { screen: 1, across: 0.5 }] });
  const { a, b } = g;
  a.desktop.emit("command", "meal:cafe:1");
  await g.until(() => eatingTogether(a, b), 50, "eating together", userAround(g));
  assert.ok(a.pos.x < 1920 && b.pos.x < 1920, "on her monitor");
  assert.deepEqual(a.brain.meal?.table ?? null, b.brain.meal?.table ?? null);
  g.assertClean();
});

// ------------------------------------------------------------------ Life

test("Life's meals: now and then with someone, rarely alone, by the time of day; never while typing or when the brain says not now", () => {
  const at = (h, m = 0) => new Date(2026, 11, 18, h, m).getTime();
  assert.equal(mealFor(at(8)), "cafe");
  assert.equal(mealFor(at(12, 15)), "meal");
  assert.equal(mealFor(at(19)), "meal");
  assert.equal(mealFor(at(23, 30)), "dessert");
  assert.equal(mealFor(at(2)), "dessert");
  const afternoon = new Set();
  for (let i = 0; i < 40; i++) afternoon.add(mealFor(at(15, 30), () => i / 40));
  assert.deepEqual([...afternoon].sort(), ["cafe", "dessert"]);

  const SOCIAL = { social: true, playAmount: 1, talk: false, chattiness: 0.35, travel: 0.3 };
  const peer = { index: 1, kind: "vrm", name: "Ashley", x: 1100, y: 1040, height: 400, screen: 0, on: "floor", window: 0, free: true, facing: 0 };
  const run = ({ meals = true, typing = false, peers = [peer], appetite, kind = "vrm", hours = 6, wall = at(12, 30) } = {}) => {
    const life = new Life(0, kind, seeded(9));
    const out = { together: 0, alone: 0, kinds: new Set(), other: 0 };
    for (let t = 0; t < hours * 3600; t++) {
      const r = life.next({ now: t, wall, self: { index: 0, kind, name: "Lizzy", screen: 0, x: 600, free: true }, peers, settings: SOCIAL, userHere: true, typing, height: 400, meals, appetite });
      if (!r) continue;
      if (r.kind === "meal") {
        out.kinds.add(r.meal);
        if (r.with < 0) out.alone++;
        else out.together++;
        life.did("meal", t, r.with < 0 ? undefined : r.with, "meal");
      } else {
        out.other++;
        if (r.kind !== "react") life.did(r.kind, t, r.with, r.game);
      }
    }
    return out;
  };
  const base = run();
  assert.ok(base.together >= 15 && base.together <= 90, `${base.together} meals together in 6 h`);
  assert.deepEqual([...base.kinds], ["meal"], "lunch time: a meal");
  const solo = run({ peers: [] });
  assert.ok(solo.alone >= 3 && solo.alone <= 30, `${solo.alone} meals alone in 6 h`);
  assert.equal(run({ typing: true }).together + run({ typing: true }).alone, 0, "never while typing");
  assert.equal(run({ meals: false }).together + run({ meals: false, peers: [] }).alone, 0, "not when the brain says no");
  assert.equal(run({ kind: "cat", peers: [] }).alone, 0, "Kuro never eats alone");
  assert.ok(run({ kind: "cat", peers: [peer] }).together > 0, "but asks a woman");
  // Personalities: annoying and spunky sit down more, shy less.
  const appetite = (meals) => ({ initiative: 1, chats: 1, games: {}, meals });
  const shy = run({ appetite: appetite(0.6), hours: 12 }).together;
  const sweet = run({ appetite: appetite(1), hours: 12 }).together;
  const annoying = run({ appetite: appetite(1.5), hours: 12 }).together;
  assert.ok(shy < sweet && sweet < annoying, `shy ${shy}, sweet ${sweet}, annoying ${annoying}`);
  // Left out (older callers), no meals at all and the rest as before.
  const life = new Life(0, "vrm", seeded(9));
  const old = new Life(0, "vrm", seeded(9));
  for (let t = 0; t < 7200; t++) {
    const input = { now: t, wall: at(12), self: { index: 0, kind: "vrm", name: "Lizzy", screen: 0, x: 600, free: true }, peers: [peer], settings: SOCIAL, userHere: true, typing: false, height: 400 };
    const r = life.next(input);
    assert.deepEqual(r, old.next(input));
    assert.notEqual(r?.kind, "meal");
    if (r && r.kind !== "react") {
      life.did(r.kind, t, r.with, r.game);
      old.did(r.kind, t, r.with, r.game);
    }
  }
});

test("a meal Life asks for: taken up when she can, never while the user types or with a meeting or a video in front", async () => {
  for (const quiet of ["typing", "meeting", "video", null]) {
    const g = await group();
    const { a, b } = g;
    if (quiet === "typing") a.typing({ left: 300, top: 200, right: 700, bottom: 240 });
    else if (quiet) a.context({ app: quiet, weather: null, battery: null });
    await g.run(0.5, userAround(g));
    g.lives[0].queued = { kind: "meal", meal: "cafe", with: 1 };
    await g.run(4, userAround(g));
    if (quiet) {
      assert.equal(session(a), null, `${quiet}: no meal`);
      assert.equal(a.in.solo, null);
    } else {
      assert.ok(session(a)?.game === "meal" || eatingTogether(a, b), "she asks her to eat");
    }
    if (!quiet) await g.until(() => !session(a), 90, "the meal's end", userAround(g));
    await g.run(3, userAround(g));
    const before = a.fx.lines.length;
    g.lives[0].queued = { kind: "meal", meal: "dessert", with: -1 };
    await g.run(2, userAround(g));
    if (quiet) assert.equal(a.in.solo, null, `${quiet}: no meal alone either`);
    else {
      assert.ok(a.in.solo || a.brain.meal, "alone, when Life asks");
      await g.until(() => !a.in.solo, 90, "her meal's end", userAround(g));
      // Nobody asked for it: quiet, but for an "itadakimasu" as one of her little phrases.
      const said = a.fx.lines.slice(before).map((l) => l.text);
      const grace = linesOf("itadakimasu");
      assert.ok(said.length <= 1 && said.every((t) => grace.has(t)), `quiet (${said.join(" / ")})`);
    }
    g.assertClean();
  }
});

test("a housemate sitting down to a meal is a moment the others hear of", async () => {
  const g = await group(["vrm", "vrm", "vrm"]);
  const { a, b, c } = g;
  a.desktop.emit("command", "meal:cafe:1");
  await g.until(() => eatingTogether(a, b), 20, "eating together", userAround(g));
  await g.run(0.5, userAround(g));
  assert.ok(g.lives[2].saws.some((s) => s.event === "meal" && s.about === 0), "the third heard of it");
  assert.equal(g.relayed.filter((r) => r.message.kind === "moment" && r.message.event === "meal" && r.to === 2).length, 1, "once");
  void c;
  g.assertClean();
});

// ------------------------------------------------------------------ review fixes

const ALONE_LINES = new Set(["Guess it's just me~", "Table for one, then~ ♪", "Just me today~"]);
const FEED_AT = 1.2;

test("one on a bigger monitor (4K at 200 %) comes over: the table is sized for the diners as they are here", async () => {
  for (const [kinds, command] of [
    [["vrm", "vrm"], "meal:dessert:1"],
    [["cat", "vrm"], "meal:cafe:1"],
  ]) {
    const screens = [screen(0, 0, 1920, 1080), screen(1920, 0, 3840, 2160, 2)];
    const g = await group(kinds, { screens, settings: { travel: 0 }, places: [{ screen: 0, across: 0.4 }, { screen: 1, across: 0.5 }] });
    const { a, b } = g;
    assert.ok(b.H > a.H * 1.5, `bigger over there (${b.H} vs ${a.H})`);
    a.desktop.emit("command", command);
    await g.until(() => eatingTogether(a, b), 60, "eating together", userAround(g));
    await g.run(0.2, userAround(g));
    const t = a.brain.meal.table;
    assert.equal(b.H, a.H, "the same size here");
    // The table's scale is a woman's height: hers, now that she is here.
    assert.ok(Math.abs(t.scale - a.H) <= a.H * 0.02, `${kinds.join("+")}: a table for ${t.scale.toFixed(0)} px, the woman is ${a.H} px`);
    assert.deepEqual(b.brain.meal.table, t);
    g.assertClean();
  }
});

test("the window they eat on is dragged: the table rides along with it, the same in both windows", async () => {
  const windows = [{ id: 7, x: 300, y: 500, w: 1300, h: 400 }];
  const g = await group(["vrm", "vrm"], { windows, settings: { hop: true } });
  const { a, b } = g;
  await a.carryTo(700, 500, 0);
  await g.run(1.5);
  await b.carryTo(1100, 500, 0);
  await g.run(1.5);
  assert.equal(a.support?.kind, "ledge");
  assert.equal(b.support?.kind, "ledge");
  a.desktop.emit("command", "meal:cafe:1");
  await g.until(() => eatingTogether(a, b), 25, "eating together", userAround(g));
  await g.run(0.5, userAround(g));
  const t0 = { ...a.brain.meal.table };
  const gap0 = (a.pos.x + b.pos.x) / 2 - t0.x;
  for (let i = 0; i < 10; i++) {
    a.moveWindow(7, 25, -15);
    b.reportLedge();
    await g.run(0.1, userAround(g));
  }
  await g.run(1, userAround(g));
  assert.ok(eatingTogether(a, b), "still eating");
  const t1 = a.brain.meal.table;
  assert.ok(Math.abs(t1.x - (t0.x + 250)) < 0.5, `the table moved with the window: ${t0.x.toFixed(1)} -> ${t1.x.toFixed(1)}`);
  assert.equal(t1.ground, t0.ground - 150, "up with it too");
  assert.equal(t1.scale, t0.scale);
  assert.deepEqual(b.brain.meal.table, t1, "both windows alike");
  assert.ok(Math.abs((a.pos.x + b.pos.x) / 2 - t1.x - gap0) < 0.5, "they are still at it");
  g.assertClean();
});

/** Two women on window 7's top edge, ready to be asked to a meal there. */
async function onWindow() {
  const windows = [{ id: 7, x: 300, y: 500, w: 1300, h: 400 }];
  const g = await group(["vrm", "vrm"], { windows, settings: { hop: true } });
  await g.a.carryTo(700, 500, 0);
  await g.run(1.5);
  await g.b.carryTo(1100, 500, 0);
  await g.run(1.5);
  assert.equal(g.a.support?.kind, "ledge");
  assert.equal(g.b.support?.kind, "ledge");
  return g;
}

/** Both at the same table, each at her place beside it. */
function sameTable(a, b) {
  const t = a.brain.meal.table;
  assert.deepEqual(b.brain.meal.table, t, "both windows draw the very same table");
  const mid = (a.pos.x + b.pos.x) / 2;
  assert.ok(Math.abs(mid - t.x) < 0.05 * a.H, `they sit at it: middle ${mid.toFixed(1)}, table ${t.x.toFixed(1)}`);
  const apart = Math.abs(a.pos.x - b.pos.x);
  assert.ok(Math.abs(apart - 0.44 * t.scale) < 0.02 * t.scale, `at their places, MEAL_GAP apart: ${apart.toFixed(1)} for a table of ${t.scale.toFixed(1)}`);
}

test("the window is dragged while the invite is on its way: both windows still set the very same table, where they sit", async () => {
  // The one asked hears of the move before the invite (set before the move) reaches her.
  {
    const g = await onWindow();
    const { a, b } = g;
    const send = a.desktop.social.bind(a.desktop);
    const held = [];
    let hold = true;
    a.desktop.social = (to, message) => (hold && message.kind === "invite" ? held.push({ to, message }) : send(to, message));
    a.desktop.emit("command", "meal:cafe:1");
    await g.until(() => held.length > 0, 3, "the invite", userAround(g));
    a.moveWindow(7, 120, 0);
    b.reportLedge();
    await g.run(0.1, userAround(g));
    hold = false;
    for (const h of held) send(h.to, h.message);
    await g.until(() => eatingTogether(a, b), 25, "eating together", userAround(g));
    await g.run(0.5, userAround(g));
    sameTable(a, b);
    g.assertClean();
  }
  // The other way round: the inviter heard of the move first, the one asked only once the invite is in.
  {
    const g = await onWindow();
    const { a, b } = g;
    a.moveWindow(7, 120, 0);
    a.desktop.emit("command", "meal:cafe:1");
    await g.until(() => session(b) !== null, 3, "she has the invite", userAround(g));
    b.reportLedge();
    await g.until(() => eatingTogether(a, b), 25, "eating together", userAround(g));
    await g.run(0.5, userAround(g));
    sameTable(a, b);
    g.assertClean();
  }
});

test("the size setting changes while they walk to the table: the meal is called off for both, and the next one fits them", async () => {
  const g = await group();
  const { a, b } = g;
  a.desktop.emit("command", "meal:cafe:1");
  await g.until(() => session(a)?.phase === "meeting" && session(b)?.phase === "meeting" && !session(a).readyMe, 10, "on their way", userAround(g));
  const before = a.H;
  for (const w of g.worlds) w.desktop.emit("settings", { ...w.settings, size: w.settings.size * 0.6 });
  await g.run(1.5, userAround(g));
  assert.ok(a.H < before, "smaller");
  assert.equal(session(a), null, "called off");
  assert.equal(session(b), null, "for both");
  assert.equal(a.brain.meal, null, "no table");
  assert.equal(b.brain.meal, null, "no table for her either");
  assert.equal(a.in.solo, null, "and she doesn't sit down alone instead");
  a.desktop.emit("command", "meal:cafe:1");
  await g.until(() => eatingTogether(a, b), 25, "eating together", userAround(g));
  await g.run(0.2, userAround(g));
  assert.ok(Math.abs(a.brain.meal.table.scale - a.H) <= a.H * 0.02, "a table their size");
  g.assertClean();
});

test("'Dance' from the menu during a meal alone ends the meal: no table, nothing in her hand, and it doesn't come back", async () => {
  const w = new World({ screens: ONE(), kind: "vrm", settings: { play: false, hop: false, social: true } });
  await w.start({ screen: 0, across: 0.5 });
  await w.settle();
  w.cursor(20, 60, 0);
  await w.run(1);
  w.desktop.emit("command", "meal:dessert");
  await w.until(() => w.brain.meal !== null, 6, "a table");
  await w.run(8);
  assert.ok(w.motion.item, "eating");
  w.desktop.emit("command", "dance");
  await w.run(1.5);
  assert.ok(w.in.danceName, "dancing");
  assert.equal(w.in.solo, null, "the meal is over");
  assert.equal(w.brain.meal, null, "its table gone (it faded)");
  assert.equal(w.motion.item ?? null, null, "nothing in her hand");
  await w.run(25, () => assert.equal(w.in.solo, null));
  w.assertClean();
});

test("the size setting changes mid-meal: the meal ends for both, a little surprised, and its table fades out", async () => {
  const g = await group();
  const { a, b } = g;
  a.desktop.emit("command", "meal:cafe:1");
  await g.until(() => eatingTogether(a, b), 20, "eating together", userAround(g));
  await g.run(0.3, userAround(g));
  const before = a.H;
  for (const w of g.worlds) w.desktop.emit("settings", { ...w.settings, size: w.settings.size * 0.6 });
  const fades = [];
  let surprised = false;
  await g.run(1.2, (t) => {
    userAround(g)(t);
    const m = a.brain.meal;
    fades.push(m ? (m.fade ?? 1) : 0);
    if (a.motion.mood === "surprised") surprised = true;
  });
  assert.ok(a.H < before, "smaller");
  assert.equal(session(a), null, "over");
  assert.equal(session(b), null, "for both");
  assert.ok(fades.some((f) => f > 0 && f < 1), "the table fades out");
  assert.equal(fades.at(-1), 0, "then it's gone");
  assert.ok(surprised, "a little surprised");
  // A meal afterwards is sized for them as they are now.
  a.desktop.emit("command", "meal:cafe:1");
  await g.until(() => eatingTogether(a, b), 25, "eating together again", userAround(g));
  await g.run(0.2, userAround(g));
  assert.ok(Math.abs(a.brain.meal.table.scale - a.H) <= a.H * 0.02);
  g.assertClean();
});

test("Kuro's treat from a woman's hand is in Kuro's paws only once it's handed over: never two treats on screen", async () => {
  // The painter's rule.
  const table = { meal: "cafe", x: 500, ground: 900, width: 200, scale: 360, places: ["vrm", "cat"], start: 0, seconds: 50 };
  const hands = { left: { x: 0, y: 0 }, right: { x: 10, y: 0 }, leftAngle: 0, rightAngle: 0, mouth: { x: 5, y: -5 } };
  const view = (gesture, t, itemFrom) => ({ table, held: [], item: "treat", gesture, gestureTime: t, height: 360, itemFrom });
  assert.equal(W.heldItem(view("nibble", 0.6, FEED_AT), hands, true, 1000, 1), null, "not yet in Kuro's paws");
  assert.ok(W.heldItem(view("nibble", FEED_AT + 0.05, FEED_AT), hands, true, 1000, 1), "in her paws once handed over");
  assert.ok(W.heldItem(view("nibble", 0.1, 0), hands, true, 1000, 1), "her own treat (no hand-over): at once");
  assert.ok(W.heldItem(view("feedBite", 0.6, 0), hands, false, 1000, 1), "in the woman's hand until then");
  assert.equal(W.heldItem(view("feedBite", FEED_AT + 0.05, 0), hands, false, 1000, 1), null, "and gone from it after");
  // A real meal: the fed step says when.
  const g = await group(["vrm", "cat"]);
  const { a, b } = g;
  b.desktop.emit("command", "meal:cafe");
  await g.until(() => eatingTogether(a, b), 20, "eating together", userAround(g));
  let handed = 0;
  let both = 0;
  await g.until(
    () => !session(a),
    90,
    "the meal's end",
    (s) => {
      userAround(g)(s);
      const ma = a.brain.meal;
      const mb = b.brain.meal;
      if (!ma || !mb) return;
      const inHand = ma.item === "treat" && ma.gesture === "feedBite" && ma.gestureTime < FEED_AT;
      const inPaws = mb.item === "treat" && mb.gestureTime >= (mb.itemFrom ?? 0);
      if (ma.item === "treat" && ma.gesture === "feedBite") {
        assert.equal(mb.itemFrom, FEED_AT, "Kuro's treat waits for the hand-over");
        handed++;
      }
      if (inHand && inPaws) both++;
    },
  );
  assert.ok(handed > 0, "she gave Kuro a treat");
  assert.ok(both <= 1, `${both} frames with two treats`);
  g.assertClean();
});

test("'meal' (whoever): if the one she asks says no, she sits down alone with a light word; a meal Life started just drops", async () => {
  const g = await group();
  const { a, b } = g;
  let before = a.fx.lines.length;
  a.desktop.emit("command", "meal:cafe");
  b.desktop.emit("command", "nap");
  await g.until(() => a.in.solo?.phase === "playing", 15, "eating alone", userAround(g));
  assert.equal(session(a), null);
  await g.run(4, userAround(g));
  const said = a.fx.lines.slice(before).map((l) => l.text);
  assert.ok(said.some((t) => ALONE_LINES.has(t)), `a light word (${said.join(" / ")})`);
  const invites = linesOf("inviteCafe");
  assert.equal(said.filter((t) => invites.has(t)).length, 1, `her invite once, when she asked (${said.join(" / ")})`);
  assert.ok(said.some((t) => linesOf("itadakimasu").has(t)), "itadakimasu");
  await g.until(() => !a.in.solo, 90, "her meal's end", userAround(g));
  // Life's: she asks, the other says no (busy with something of her own), and that is all.
  b.desktop.emit("command", "wake");
  await g.run(3, userAround(g));
  let asked = 0;
  b.in.willPlay = () => {
    asked++;
    return false;
  };
  g.lives[0].queued = { kind: "meal", meal: "cafe", with: 1 };
  before = a.fx.lines.length;
  await g.run(6, userAround(g));
  assert.ok(asked > 0, "she asked");
  assert.equal(a.in.solo, null, "Life's meal, turned down: nothing");
  assert.ok(!a.fx.lines.slice(before).some((l) => ALONE_LINES.has(l.text)));
  delete b.in.willPlay;
  g.assertClean();
});
