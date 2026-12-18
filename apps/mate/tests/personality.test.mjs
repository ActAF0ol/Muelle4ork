// Personalities (0.1.62): each woman behaves her own way (profiles.ts), Kuro
// stays a cat, sweet is exactly today's companion, and every personality
// keeps the house rules.

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { world as W } from "./support/load.mjs";
import { life as L } from "./support/life-load.mjs";

const { World, Group, FakeChatter, FakeLife, screen } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];

// profiles.ts, personality.ts and the voices, bundled like the other loaders do.
const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");
const bundled = await build({
  stdin: {
    contents: 'export * from "./profiles.ts"; export * from "./personality.ts"; export { voiceOf } from "./voices/index.ts";',
    resolveDir: fileURLToPath(new URL("../src/", import.meta.url)),
    sourcefile: "profiles-entry.ts",
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  write: false,
  logLevel: "silent",
});
const P = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

/** The women's gestures a profile may use: today's idle ones, a few others, and the personality gestures. */
const WOMAN_GESTURES = new Set([
  "sway", "bounce", "heart", "fingerHeart", "peace", "waveBoth", "hug", "kick", "chin", "tilt", "search", "cheer", "shy", "wave",
  "wink", "blowKiss", "hairTwirl", "armsCrossed", "handsOnHips", "flex", "fidget", "stare", "pout", "pester", "tapFoot",
]);
const CAT_GESTURES = ["groom", "knead", "pounce", "bat", "slowBlink", "rollOver", "loaf", "catStretch", "tailChase", "headBump"];
const PERSONAL = ["wink", "blowKiss", "hairTwirl", "armsCrossed", "handsOnHips", "flex", "fidget", "stare", "pout", "pester", "tapFoot"];

/** A woman with this personality (by her id in the settings), standing on an empty floor. */
async function woman(personality, opts = {}) {
  const id = opts.id ?? "her";
  const personalities = personality ? { [id]: personality } : undefined;
  const w = new World({
    screens: ONE(),
    kind: "vrm",
    id,
    seed: opts.seed ?? 7,
    chatter: opts.chatter,
    windows: opts.windows,
    settings: { play: false, hop: false, ...(personalities ? { personalities } : {}), ...opts.settings },
  });
  await w.start(opts.saved ?? { screen: 0, across: 0.5 });
  await w.settle();
  w.cursor(20, 60, 0);
  await w.run(0.3);
  return w;
}

/** Records each gesture as it starts. */
function recorder(w) {
  const seen = [];
  let current = null;
  return {
    seen,
    step() {
      const m = w.body.motion;
      if (!m) return;
      if (current && m.gesture !== current) current = null;
      if (!current && m.gesture !== "none") {
        current = m.gesture;
        seen.push({ gesture: m.gesture, mood: m.mood, base: m.base, at: w.in.time });
      }
    },
  };
}

const count = (seen, names) => seen.filter((g) => names.includes(g.gesture)).length;

/** Someone at the computer: input every second (the pointer moves now and then, far from her). */
function userAround(w, every = 7) {
  let next = 0;
  return (t) => {
    if (t < next) return;
    next = t + 1;
    w.desktop.emit("idle", 0.3);
    if (Math.floor(t) % every === 0) w.cursor(60 + ((t * 37) % 400), 60 + ((t * 13) % 200), 0);
  };
}

/** Rubs a world's head back and forth (a pat), for `seconds`. */
async function pat(runner, w, seconds) {
  await runner.run(seconds, (t) => {
    const h = w.head();
    w.cursor(h.x + Math.sin(t * Math.PI * 2 * 2.4) * h.r * 0.85, h.y - h.r * 0.5);
  });
}

// ------------------------------------------------------------------ profiles

test("profiles: one per personality, women's gestures only, sweet is today's tables and every scale 1", () => {
  assert.deepEqual(Object.keys(P.PROFILES).sort(), [...P.PERSONALITIES].sort());
  for (const [name, prof] of Object.entries(P.PROFILES)) {
    for (const table of [prof.stand, prof.edge, prof.floor, prof.near]) {
      assert.ok(table.length >= 3, `${name}: a few gestures to choose from`);
      for (const [g, weight] of table) {
        assert.ok(WOMAN_GESTURES.has(g), `${name}: ${g} is a woman's gesture`);
        assert.ok(!CAT_GESTURES.includes(g), `${name}: no cat habits`);
        assert.ok(weight > 0 && Number.isFinite(weight), `${name}: ${g} weighs ${weight}`);
      }
    }
    for (const key of ["activity", "pointer", "hop", "dance", "talk", "initiative", "chats", "hearts"]) {
      assert.ok(prof[key] > 0 && prof[key] <= 2.5, `${name}.${key} = ${prof[key]}`);
    }
    assert.ok(prof.jealousy >= 0 && prof.jealousy <= 1);
    assert.equal(prof.jealousy > 0, prof.otherGotAttention !== null, `${name}: minds only with something to show`);
    for (const [g, w] of Object.entries(prof.games)) assert.ok(w > 0 && ["pattyCake", "rps", "dance", "highFive", "hug", "kiss", "pet"].includes(g), `${name}: ${g}`);
  }
  const s = P.SWEET;
  assert.deepEqual(s.stand, [["sway", 3], ["bounce", 2], ["heart", 1.4], ["peace", 1.4], ["tilt", 2], ["search", 1.2]]);
  assert.deepEqual(s.edge, [["kick", 3.5], ["chin", 2.2], ["sway", 2], ["tilt", 1.6]]);
  assert.deepEqual(s.floor, [["chin", 3], ["hug", 1.6], ["sway", 2.4]]);
  assert.deepEqual(s.near, [["waveBoth", 2], ["fingerHeart", 1.6], ["peace", 1.6]]);
  for (const key of ["activity", "pointer", "hop", "dance", "talk", "initiative", "chats", "hearts"]) assert.equal(s[key], 1, key);
  for (const key of ["watch", "follow", "peek", "jealousy"]) assert.equal(s[key], 0, key);
  assert.deepEqual(s.games, {});
  assert.deepEqual(s.swap, {});
  assert.equal(s.afterPat, null);
  assert.equal(s.dropped, null);
  // Kuro is a cat whatever the settings say.
  assert.equal(P.profileOf("yandere", "cat"), P.SWEET);
  // Tough barely does hearts; flirty winks; shy fidgets; annoying pesters.
  const weight = (prof, g) => [...prof.stand, ...prof.near].filter(([x]) => x === g).reduce((a, [, w]) => a + w, 0);
  assert.ok(weight(P.PROFILES.tough, "armsCrossed") > 10 * weight(P.PROFILES.tough, "heart"));
  assert.ok(weight(P.PROFILES.flirty, "wink") > 0 && weight(P.PROFILES.flirty, "blowKiss") > 0);
  assert.ok(weight(P.PROFILES.shy, "fidget") > weight(P.PROFILES.shy, "heart"));
  assert.ok(weight(P.PROFILES.annoying, "pester") > 0 && weight(P.PROFILES.annoying, "tapFoot") > 0);
});

// ------------------------------------------------------------------ sweet

/**
 * A woman made and run on her own (the tests' Math.random is one seeded
 * stream, so each world runs to the end before the next is made): what she
 * shows every few frames, with someone at the computer poking and patting.
 */
async function trace(personality, seconds) {
  const w = await woman(personality, { seed: 21, settings: { activity: 0.8, play: true, hop: true } });
  const out = [];
  const user = userAround(w, 5);
  await w.run(seconds, (t) => {
    user(t);
    if (Math.floor(t * 30) % 4 === 0 && w.body.motion) out.push(`${w.mode} ${w.motion.gesture} ${w.motion.mood} ${w.pos.x.toFixed(1)} ${w.fx.lines.length}`);
  });
  w.brain.suggest("stand");
  await w.run(1);
  await w.click();
  await w.run(2);
  await pat(w, w, 5);
  await w.run(seconds, (t) => {
    user(t);
    if (Math.floor(t * 30) % 4 === 0 && w.body.motion) out.push(`${w.mode} ${w.motion.gesture} ${w.motion.mood} ${w.pos.x.toFixed(1)} ${w.fx.lines.length}`);
  });
  out.push(w.fx.phrases.join("|"));
  w.assertClean();
  return { w, out };
}

test("sweet behaves exactly as before: the same choices with no personality, an unknown one, or sweet named", async () => {
  const { w: plain, out: a } = await trace(undefined, 150);
  const { w: named, out: b } = await trace("sweet", 150);
  const { w: junk, out: c } = await trace("grumpy", 150);
  assert.equal(plain.in.personality, "sweet");
  assert.equal(named.in.personality, "sweet");
  assert.equal(junk.in.personality, "sweet", "an unknown personality is sweet");
  assert.deepEqual(b, a, "naming sweet changes nothing");
  assert.deepEqual(c, a, "an unknown name changes nothing");
  // Only today's gestures and words.
  const used = new Set(a.map((l) => l.split(" ")[1]));
  for (const g of PERSONAL) assert.ok(!used.has(g), `sweet never ${g}`);
  assert.ok(used.size >= 4, `a lively run (${[...used]})`);
  for (const p of a[a.length - 1].split("|").filter(Boolean)) assert.ok(["Kawaii ne~", "Ehehe~", "♪~", "Kawaii!", "Okaeri~!", "Mmm~?", "Meccha kawaii!"].includes(p), `today's words: ${p}`);
});

test("the built-in women have their own out of the box: Lizzy spunky, Chloe tsundere, Ashley sweet", async () => {
  for (const [id, want] of [["cutegirl", "spunky"], ["chloe", "tsundere"], ["plu", "sweet"], ["user-123", "sweet"]]) {
    const w = new World({ screens: ONE(), kind: "vrm", id });
    assert.equal(w.in.personality, want, id);
  }
  // The settings' choice wins.
  const w = new World({ screens: ONE(), kind: "vrm", id: "cutegirl", settings: { personalities: { cutegirl: "shy" } } });
  assert.equal(w.in.personality, "shy");
});

test("Kuro has no personality: always a cat", async () => {
  const w = new World({ screens: ONE(), kind: "cat", id: "kuro", settings: { personalities: { kuro: "yandere" } } });
  await w.start({ screen: 0, across: 0.5 });
  assert.equal(w.in.personality, "sweet");
  const rec = recorder(w);
  await w.run(300, (t) => {
    rec.step();
    userAround(w)(t);
  });
  for (const g of PERSONAL) assert.equal(count(rec.seen, [g]), 0, `the cat never does ${g}`);
  w.assertClean();
});

// ------------------------------------------------------------------ idle life

test("tough: arms crossed and hands on hips far more than hearts over a long idle stretch", async () => {
  const w = await woman("tough", { seed: 9 });
  const rec = recorder(w);
  for (let i = 0; i < 12; i++) {
    w.brain.suggest("stand");
    await w.run(50, (t) => {
      rec.step();
      userAround(w)(t);
      if (w.mode !== "idle" && w.mode !== "walk") w.brain.suggest("stand");
    });
  }
  const cool = count(rec.seen, ["armsCrossed", "handsOnHips"]);
  const hearts = count(rec.seen, ["heart", "fingerHeart"]);
  assert.ok(cool >= 20, `${cool} crossed arms or hands on hips`);
  assert.ok(cool > 6 * Math.max(1, hearts), `${cool} cool poses vs ${hearts} hearts`);
  assert.ok(count(rec.seen, ["flex"]) > 0, "a flex now and then");
  w.assertClean();
});

test("flirty winks and blows kisses; shy fidgets; annoying pesters and taps her foot; tsundere crosses her arms", async () => {
  const want = {
    flirty: ["wink", "blowKiss", "hairTwirl"],
    shy: ["fidget", "hairTwirl"],
    annoying: ["pester", "tapFoot"],
    tsundere: ["armsCrossed", "pout"],
    yandere: ["stare"],
    spunky: ["bounce", "flex", "wink"],
  };
  for (const [personality, gestures] of Object.entries(want)) {
    const w = await woman(personality, { seed: 3 });
    const rec = recorder(w);
    await w.run(300, (t) => {
      rec.step();
      userAround(w)(t);
    });
    for (const g of gestures) assert.ok(count(rec.seen, [g]) > 0, `${personality}: ${g} (saw ${rec.seen.map((x) => x.gesture).join(", ")})`);
    w.assertClean();
  }
});

test("yandere keeps watching the pointer, still or not; sweet mostly looks elsewhere once it stops", async () => {
  const looked = async (personality) => {
    const w = await woman(personality, { seed: 5 });
    w.brain.suggest("stand");
    // The pointer resting on her screen, a few of her heights away.
    w.cursor(w.pos.x + w.H * 2.6, w.pos.y - w.H * 1.8, 0);
    let on = 0;
    let frames = 0;
    await w.run(120, (t) => {
      userAround(w, 1000)(t);
      const m = w.body.motion;
      if (!m || w.mode === "walk") return;
      frames++;
      if (m.look && Math.abs(m.look.x * w.in.scale + w.box.x - w.cursorAt.x) < 3 && Math.abs(m.look.y * w.in.scale + w.box.y - w.cursorAt.y) < 3) on++;
    });
    w.assertClean();
    return on / Math.max(1, frames);
  };
  const sweet = await looked("sweet");
  const yandere = await looked("yandere");
  assert.ok(yandere > 0.3, `yandere looks at the pointer ${(yandere * 100).toFixed(0)} % of the time`);
  assert.ok(yandere > sweet + 0.2, `yandere ${(yandere * 100).toFixed(0)} % vs sweet ${(sweet * 100).toFixed(0)} %`);
});

test("annoying follows the pointer around (only ever reading it)", async () => {
  const w = await woman("annoying", { seed: 4, settings: { activity: 0.7 } });
  const start = w.pos.x;
  const floor = w.support;
  let target = floor.left + 200;
  let closer = 0;
  let checks = 0;
  await w.run(240, (t) => {
    // The pointer goes somewhere else on her screen every 40 seconds and moves a little there.
    if (Math.floor(t) % 40 === 0) target = Math.floor(t / 40) % 2 ? floor.right - 150 : floor.left + 150;
    if (Math.floor(t * 30) % 45 === 0) w.cursor(target + Math.sin(t) * 30, 700, 0);
    userAround(w, 1000)(t);
    if (Math.floor(t * 30) % 30 === 0 && Math.floor(t) % 40 > 30) {
      checks++;
      if (Math.abs(w.pos.x - target) < w.H * 1.5) closer++;
    }
  });
  assert.ok(closer >= checks * 0.4, `near the pointer ${closer} of ${checks} times (started ${start.toFixed(0)})`);
  w.assertClean();
});

test("shy peeks in from a screen's edge now and then, and comes back by herself", async () => {
  const w = await woman("shy", { seed: 8, settings: { activity: 0.8 } });
  let peeks = 0;
  let backs = 0;
  let was = w.mode;
  await w.run(900, (t) => {
    userAround(w)(t);
    if (w.mode === "tucked" && was !== "tucked") {
      assert.equal(w.in.tuckReason, "shy");
      peeks++;
    }
    if (was === "tucked" && w.mode !== "tucked") backs++;
    was = w.mode;
  });
  assert.ok(peeks >= 1, `${peeks} peeks in 15 minutes`);
  assert.ok(backs >= Math.min(peeks, 1), `${backs} of ${peeks} came back by themselves`);
  w.assertClean();
});

// ------------------------------------------------------------------ moments

test("moments in character: a tsundere pouts after pats, tough crosses her arms when poked a lot, yandere stays", async () => {
  const ts = await woman("tsundere", { seed: 2 });
  ts.brain.suggest("stand");
  await ts.run(1);
  const rec = recorder(ts);
  await pat(ts, ts, 4);
  await ts.run(1.5, () => rec.step());
  assert.ok(count(rec.seen, ["pout"]) > 0, `pout after the pats (${rec.seen.map((g) => g.gesture)})`);
  assert.equal(ts.motion.mood, "angry", "a flustered pout");
  ts.assertClean();

  const tough = await woman("tough", { seed: 2 });
  tough.brain.suggest("stand");
  await tough.run(1);
  // Clicks a little apart (two quick ones would ask the time).
  for (let i = 0; i < 5; i++) {
    await tough.click();
    await tough.run(0.4);
  }
  assert.equal(tough.motion.gesture, "armsCrossed");
  assert.equal(tough.motion.mood, "angry");
  tough.assertClean();

  // A yandere loves the attention: no walking off.
  const y = await woman("yandere", { seed: 2 });
  y.brain.suggest("stand");
  await y.run(1);
  const x = y.pos.x;
  for (let i = 0; i < 5; i++) {
    await y.click();
    await y.run(0.4);
  }
  assert.equal(y.motion.gesture, "stare");
  await y.run(3);
  assert.ok(Math.abs(y.pos.x - x) < y.H * 0.5, "she stays right there");
  y.assertClean();
});

test("in her own words: a poke, being picked up, and woken (a sweet one stays as quiet as before)", async () => {
  const words = (personality, key) => P.voiceOf(personality).phrase?.[key] ?? [];
  const sweet = await woman("sweet", { seed: 6 });
  const spunky = await woman("spunky", { seed: 6 });
  for (const w of [sweet, spunky]) {
    w.desktop.emit("idle", 0.3);
    w.brain.suggest("stand");
    await w.run(1);
    await w.click();
    await w.run(3);
  }
  assert.deepEqual(sweet.fx.phrases, [], "sweet: no new words for a poke");
  if (words("spunky", "poked").length) assert.ok(spunky.fx.phrases.length === 1, `spunky said ${spunky.fx.phrases}`);
  // Woken from a nap the user asked for, by a click.
  const shy = await woman("shy", { seed: 6 });
  shy.desktop.emit("command", "nap");
  await shy.run(40, (t) => userAround(shy)(t));
  assert.equal(shy.mode, "nap");
  const before = shy.fx.phrases.length;
  await shy.click();
  await shy.run(1);
  assert.notEqual(shy.mode, "nap");
  if (words("shy", "woken").length) assert.equal(shy.fx.phrases.length, before + 1, `shy: a sleepy word (${shy.fx.phrases})`);
  for (const w of [sweet, spunky, shy]) w.assertClean();
});

// ------------------------------------------------------------------ jealousy

async function pair(personalities, members = ["vrm", "vrm"]) {
  const ids = ["first", "second", "third"];
  const g = new Group({
    screens: ONE(),
    seed: 4,
    settings: { play: false, hop: false, playAmount: 0, talk: false, personalities: Object.fromEntries(personalities.map((p, i) => [ids[i], p])) },
    members: members.map((kind, i) => ({ kind, id: ids[i], name: ["Ann", "Bea", "Kuro"][i] })),
  });
  await g.start([{ screen: 0, across: 0.42 }, { screen: 0, across: 0.58 }, { screen: 0, across: 0.75 }]);
  await g.settle();
  await g.run(25, (t) => {
    if (Math.floor(t * 30) % 30 === 0) for (const w of g.worlds) w.desktop.emit("idle", 0.3);
  });
  return g;
}

test("yandere minds when the user pats the other one: she turns, stares, pouts, and says so", async () => {
  const g = await pair(["yandere", "sweet"]);
  const { a, b } = g;
  for (const w of g.worlds) w.brain.suggest("stand");
  await g.run(1);
  const rec = recorder(a);
  // Patting Bea (with someone clearly at the computer for Ann too).
  await g.run(4, (t) => {
    rec.step();
    a.desktop.emit("idle", 0.2);
    a.cursor(30 + t, 40, 0);
    const h = b.head();
    b.cursor(h.x + Math.sin(t * Math.PI * 2 * 2.4) * h.r * 0.85, h.y - h.r * 0.5);
  });
  assert.ok(count(rec.seen, ["stare"]) > 0, `a jealous stare (${rec.seen.map((x) => `${x.gesture}/${x.mood}`)})`);
  assert.ok(rec.seen.some((x) => x.gesture === "stare" && x.mood === "angry"), "a pouty one");
  const lines = P.voiceOf("yandere").phrase?.otherGotAttention ?? [];
  if (lines.length) {
    const said = a.fx.phrases;
    assert.equal(said.length, 1, `said ${said}`);
    assert.ok(lines.some((l) => l.split("{name}").join("Bea") === said[0]) || said[0].length <= 28, `in her words: ${said[0]}`);
  }
  // The sweet one doesn't mind when the yandere gets pats.
  const recB = recorder(b);
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(15);
  const phrasesB = b.fx.phrases.length;
  await g.run(4, (t) => {
    recB.step();
    b.desktop.emit("idle", 0.2);
    const h = a.head();
    a.cursor(h.x + Math.sin(t * Math.PI * 2 * 2.4) * h.r * 0.85, h.y - h.r * 0.5);
  });
  for (const x of recB.seen) assert.ok(!PERSONAL.includes(x.gesture), `sweet: ${x.gesture}`);
  assert.equal(b.fx.phrases.length, phrasesB, "sweet says nothing about it");
  g.assertClean();
});

test("jealous looks also when another one is picked up, not while the user types, and not over and over", async () => {
  const g = await pair(["yandere", "sweet"]);
  const { a, b } = g;
  for (const w of g.worlds) w.brain.suggest("stand");
  await g.run(1);
  // Typing: she may look, but never says a word.
  a.typing({ left: 1700, top: 100, right: 1900, bottom: 300 });
  await g.run(1.5);
  const said = a.fx.lines.length;
  await b.grab();
  await g.run(0.5);
  b.up();
  await g.run(4);
  assert.equal(a.fx.lines.length, said, "no bubble while typing");
  a.typing(null);
  await g.run(20, (t) => {
    if (Math.floor(t * 30) % 30 === 0) a.desktop.emit("idle", 0.3);
  });
  // Picked up again, twice in a row: one jealous look at most.
  await g.settle();
  for (const w of g.worlds) w.brain.suggest("stand");
  await g.run(1);
  const rec = recorder(a);
  for (let i = 0; i < 2; i++) {
    await b.grab();
    await g.run(0.4, () => rec.step());
    b.up();
    await g.run(5, () => rec.step());
  }
  assert.ok(count(rec.seen, ["stare"]) <= 1, `${count(rec.seen, ["stare"])} stares in a few seconds`);
  g.assertClean();
});

// ------------------------------------------------------------------ house rules

test("every personality keeps the house rules: no bubbles while typing or in a meeting, hidden in full screen", async () => {
  for (const personality of P.PERSONALITIES) {
    const chatter = new FakeChatter();
    const w = await woman(personality, { seed: 12, chatter, settings: { play: true, activity: 1 } });
    // In a meeting, with someone at the computer poking and patting her: no little phrases.
    w.context({ app: "meeting", weather: null, battery: null });
    w.brain.suggest("stand");
    await w.run(1);
    await w.click();
    await w.run(3, userAround(w));
    await pat(w, w, 4);
    await w.run(120, userAround(w));
    assert.deepEqual(w.fx.phrases, [], `${personality}: quiet in the meeting (${w.fx.phrases})`);
    w.context({ app: "code", weather: null, battery: null });
    // Typing far from her: poked, patted, picked up, nothing shows.
    w.typing({ left: 1500, top: 100, right: 1880, bottom: 400 });
    await w.run(2);
    const lines = w.fx.lines.length;
    await w.click();
    await w.run(2);
    await pat(w, w, 4);
    await w.run(60, (t) => {
      if (Math.floor(t * 30) % 30 === 0) w.desktop.emit("idle", 0.5);
    });
    assert.equal(w.fx.lines.length, lines, `${personality}: no bubble while typing`);
    // Keeping clear of the caret.
    const zone = { left: w.pos.x - 100, top: w.pos.y - w.H, right: w.pos.x + 100, bottom: w.pos.y + 10 };
    w.typing(zone);
    await w.run(8);
    assert.ok(w.pos.x < zone.left - w.H * 0.25 || w.pos.x > zone.right + w.H * 0.25 || w.mode === "tucked", `${personality}: out of the way of the caret`);
    w.typing(null);
    // Full screen: hidden, nothing said.
    w.desktop.emit("fullscreen", true);
    await w.run(30, userAround(w));
    assert.equal(w.mode, "hidden");
    w.desktop.emit("fullscreen", false);
    await w.run(2);
    w.assertClean();
  }
});

test("annoying never speaks while the user types, however much she wants attention", async () => {
  const w = await woman("annoying", { seed: 13, chatter: "real", settings: { chattiness: 1, play: true, activity: 1 } });
  w.typing({ left: 40, top: 100, right: 400, bottom: 400 });
  const before = w.fx.lines.length;
  await w.run(300, (t) => {
    if (Math.floor(t * 30) % 30 === 0) w.desktop.emit("idle", 0.4);
  });
  assert.equal(w.fx.lines.length, before, `said ${w.fx.lines.slice(before).map((l) => l.text)}`);
  w.typing(null);
  w.assertClean();
});

test("a shy one says fewer little things than an annoying one", async () => {
  const phrases = async (personality, seed) => {
    const w = await woman(personality, { seed, windows: [{ id: 4, x: 900, y: 600, w: 700, h: 400 }], settings: { activity: 1 } });
    let idle = 0;
    let t0 = 0;
    await w.run(1800, (t) => {
      if (t - t0 >= 1) {
        t0 = t;
        idle = Math.floor(t) % 7 === 0 ? 0.3 : idle + 1;
        w.desktop.emit("idle", idle);
        if (idle < 1) w.cursor(100 + ((t * 37) % 1700), 100 + ((t * 13) % 800), 0);
      }
    });
    w.assertClean();
    return w.fx.phrases.length;
  };
  let shy = 0;
  let annoying = 0;
  for (const seed of [1, 2]) {
    shy += await phrases("shy", seed);
    annoying += await phrases("annoying", seed);
  }
  assert.ok(annoying > shy, `annoying ${annoying} vs shy ${shy}`);
});

// ------------------------------------------------------------------ live changes

test("a personality chosen in the settings takes over at once, and the chatter hears of it", async () => {
  const chatter = new FakeChatter();
  const told = [];
  chatter.setPersonality = (p) => told.push(p);
  const w = await woman(undefined, { id: "m", seed: 15, chatter });
  assert.equal(w.in.personality, "sweet");
  w.desktop.emit("settings", { ...w.settings, play: false, hop: false, personalities: { m: "tough" } });
  assert.equal(w.in.personality, "tough");
  assert.deepEqual(told, ["tough"]);
  const rec = recorder(w);
  w.brain.suggest("stand");
  await w.run(120, (t) => {
    rec.step();
    userAround(w)(t);
  });
  assert.ok(count(rec.seen, ["armsCrossed", "handsOnHips", "flex"]) > 0, `tough now (${rec.seen.map((g) => g.gesture)})`);
  // Other settings changes leave it be; back to sweet when asked.
  w.desktop.emit("settings", { ...w.settings, play: false, hop: false, activity: 0.2, personalities: { m: "tough" } });
  assert.deepEqual(told, ["tough"]);
  w.desktop.emit("settings", { ...w.settings, play: false, hop: false, personalities: { m: "sweet" } });
  assert.equal(w.in.personality, "sweet");
  assert.deepEqual(told, ["tough", "sweet"]);
  // Her tough pose gives way at once.
  await w.run(0.2);
  assert.ok(!PERSONAL.includes(w.motion.gesture), `still ${w.motion.gesture}`);
  const rec2 = recorder(w);
  await w.run(120, (t) => {
    rec2.step();
    userAround(w)(t);
  });
  for (const g of PERSONAL) assert.equal(count(rec2.seen, [g]), 0, `sweet again: no ${g}`);
  w.assertClean();
});

// ------------------------------------------------------------------ life together

test("life together: flirty goes for hugs and kisses, tough for rock-paper-scissors and high fives, shy starts less", () => {
  const peer = { index: 1, kind: "vrm", name: "Bea", x: 900, y: 1000, height: 380, screen: 0, on: "floor", window: 0, free: true, facing: 0 };
  const run = (personality, seconds) => {
    const life = new L.Life(0, "vrm", (() => {
      let s = 99;
      return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    })());
    const games = {};
    let intents = 0;
    for (let t = 0; t < seconds; t++) {
      const intent = life.next({
        now: t,
        wall: 0,
        self: { index: 0, kind: "vrm", name: "Ann", screen: 0, x: 700, free: true },
        peers: [peer],
        settings: { social: true, playAmount: 1, talk: true, chattiness: 0.5, travel: 0.3 },
        userHere: true,
        typing: false,
        height: 380,
        appetite: P.PROFILES[personality],
      });
      if (intent && intent.kind !== "react") {
        intents++;
        if (intent.kind === "game") games[intent.game] = (games[intent.game] ?? 0) + 1;
        life.did(intent.kind, t + 1, intent.with, intent.kind === "game" ? intent.game : undefined);
      }
    }
    return { games, intents };
  };
  const love = (r) => (r.games.hug ?? 0) + (r.games.kiss ?? 0);
  const sporty = (r) => (r.games.rps ?? 0) + (r.games.highFive ?? 0);
  const flirty = run("flirty", 40000);
  const tough = run("tough", 40000);
  assert.ok(love(flirty) > 2 * love(tough), `hugs and kisses: flirty ${love(flirty)}, tough ${love(tough)}`);
  assert.ok(sporty(tough) > sporty(flirty), `rps and high fives: tough ${sporty(tough)}, flirty ${sporty(flirty)}`);
  const annoying = run("annoying", 40000);
  assert.ok((annoying.games.pattyCake ?? 0) > (tough.games.pattyCake ?? 0), "annoying loves pat-a-cake");
  const shy = run("shy", 40000);
  const sweet = run("sweet", 40000);
  assert.ok(shy.intents < sweet.intents * 0.8, `shy starts ${shy.intents}, sweet ${sweet.intents}`);
  // Sweet's appetite is today's: the same as none at all.
  const none = (() => {
    const life = new L.Life(0, "vrm", (() => {
      let s = 99;
      return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    })());
    const out = [];
    for (let t = 0; t < 5000; t++) {
      const intent = life.next({ now: t, wall: 0, self: { index: 0, kind: "vrm", name: "Ann", screen: 0, x: 700, free: true }, peers: [peer], settings: { social: true, playAmount: 1, talk: true, chattiness: 0.5, travel: 0.3 }, userHere: true, typing: false, height: 380 });
      if (intent) {
        out.push(JSON.stringify(intent));
        if (intent.kind !== "react") life.did(intent.kind, t + 1, intent.with);
      }
    }
    return out;
  })();
  const withSweet = (() => {
    const life = new L.Life(0, "vrm", (() => {
      let s = 99;
      return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
    })());
    const out = [];
    for (let t = 0; t < 5000; t++) {
      const intent = life.next({ now: t, wall: 0, self: { index: 0, kind: "vrm", name: "Ann", screen: 0, x: 700, free: true }, peers: [peer], settings: { social: true, playAmount: 1, talk: true, chattiness: 0.5, travel: 0.3 }, userHere: true, typing: false, height: 380, appetite: P.SWEET });
      if (intent) {
        out.push(JSON.stringify(intent));
        if (intent.kind !== "react") life.did(intent.kind, t + 1, intent.with);
      }
    }
    return out;
  })();
  assert.deepEqual(withSweet, none);
});

// ------------------------------------------------------------------ review fixes

test("a shy one peeking from the edge stays tucked for a maximized window (tuck when maximized): maximized, the setting turned on, or back from full screen", async () => {
  for (const route of ["maximized", "setting", "fullscreen"]) {
    const w = await woman("shy", { seed: 8, settings: { tuckWhenMaximized: route !== "setting" } });
    // A peek of hers.
    w.in.tuckAway("shy");
    await w.until(() => w.mode === "tucked", 20, "peeking", userAround(w));
    assert.equal(w.in.tuckReason, "shy");
    if (route === "maximized") w.desktop.emit("maximized", true);
    else if (route === "setting") {
      w.desktop.emit("maximized", true);
      await w.run(0.5, userAround(w));
      w.desktop.emit("settings", { ...w.settings, tuckWhenMaximized: true });
    } else {
      w.desktop.emit("fullscreen", true);
      await w.run(1);
      w.desktop.emit("maximized", true);
      await w.run(30, userAround(w));
      w.desktop.emit("fullscreen", false);
    }
    let out = 0;
    await w.run(60, (t) => {
      userAround(w)(t);
      if (w.mode !== "tucked") out++;
    });
    assert.equal(out, 0, `${route}: she stays tucked while it is maximized`);
    assert.equal(w.in.tuckReason, "maximized");
    w.desktop.emit("maximized", false);
    await w.run(3, userAround(w));
    assert.notEqual(w.mode, "tucked", `${route}: out again once nothing is maximized`);
    w.assertClean();
  }
});

test("game, chat and invite bubbles keep quiet in meetings, videos and games (the game goes on); elsewhere they show", async () => {
  for (const app of ["meeting", "video", "game", "code"]) {
    const g = new Group({
      screens: ONE(),
      members: [{ kind: "vrm", life: new FakeLife() }, { kind: "vrm", life: new FakeLife() }],
      settings: { play: false, hop: false, social: true },
      seed: 3,
    });
    await g.start([{ screen: 0, across: 0.35 }, { screen: 0, across: 0.65 }]);
    await g.settle();
    for (const w of g.worlds) {
      w.cursor(20, 60, 0);
      w.context({ app, weather: null, battery: null });
    }
    await g.run(1);
    const { a, b } = g;
    const before = a.fx.lines.length + b.fx.lines.length;
    a.desktop.emit("command", "play:1:pattyCake");
    let played = false;
    await g.until(
      () => played && !a.in.social.session,
      40,
      "the game",
      (t) => {
        if (Math.floor(t * 30) % 30 === 0) for (const w of g.worlds) w.desktop.emit("idle", 0.4);
        if (a.in.social.session?.phase === "playing") played = true;
      },
    );
    const said = a.fx.lines.length + b.fx.lines.length - before;
    if (app === "code") assert.ok(said > 0, "bubbles in an editor");
    else assert.equal(said, 0, `${app}: quiet (${[...a.fx.lines, ...b.fx.lines].slice(-4).map((l) => l.text)})`);
    g.assertClean();
  }
});
