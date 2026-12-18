// Personalities in what she says on her own (chatter.ts, 0.1.62): a woman
// with a personality says her own lines for the topics her voice covers about
// two times in three, keeps the shared facts, weather, battery and breaks, and
// talks a little more or less; sweet is exactly the chatter as it was; the cat
// has no personality. Deterministic: every test seeds rand.

import assert from "node:assert/strict";
import test from "node:test";
import { chatter as C } from "./support/chatter-load.mjs";

const { Chatter, CHATTINESS_SCALE, chattinessFor, pacing, FACTS, TABLES } = C;

// The voices, bundled with the chatter (the same objects the chatter uses).
const { createRequire } = await import("node:module");
const { fileURLToPath } = await import("node:url");
const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");
const bundled = await build({
  stdin: { contents: 'export * from "./voices/index.ts"; export * from "./personality.ts";', resolveDir: fileURLToPath(new URL("../src/", import.meta.url)), loader: "ts" },
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  write: false,
  logLevel: "silent",
});
const { VOICES, PERSONALITIES } = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);
const VOICED = PERSONALITIES.filter((p) => p !== "sweet");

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

/** A Wednesday, 09:00 local time. */
const WEDNESDAY_9 = new Date(2026, 11, 16, 9, 0, 0);
const settings = (chattiness, more = {}) => ({ talk: true, chattiness, appAware: true, ...more });

function inputAt(t, start, over = {}) {
  return {
    now: t,
    wall: new Date(start.getTime() + t * 1000),
    settings: settings(0.35),
    context: null,
    activeFor: 0,
    idle: 2,
    typing: false,
    canSpeak: true,
    company: 1,
    ...over,
  };
}

/** Runs a chatter at 1 Hz; returns every remark with its time. `make` builds the chatter. */
function simulate({ seed = 1, hours = 8, start = WEDNESDAY_9, over, each, make } = {}) {
  const chatter = make ? make(seeded(seed)) : new Chatter("vrm", "Lizzy", 0, seeded(seed));
  const remarks = [];
  for (let t = 0; t <= hours * 3600; t++) {
    each?.(t, chatter);
    const remark = chatter.next(inputAt(t, start, over?.(t) ?? {}));
    if (remark) remarks.push({ t, remark });
  }
  return { chatter, remarks };
}

/** A busy desktop: weather, an app, a draining battery, windows opening and moving, the user away now and then, housemates. */
const busy = (t) => ({
  settings: settings(0.8),
  activeFor: t % 7200,
  idle: t % 3600 < 400 ? 400 : 2,
  context: {
    app: ["code", "browser", "music", "notes"][Math.floor(t / 1800) % 4],
    weather: { temperature: 18, unit: "C", condition: t < 14400 ? "clear" : "rain", day: true, high: 21, low: 12 },
    battery: { percent: Math.max(5, 60 - t / 400), charging: false },
  },
  others: [
    { kind: "cat", name: "Kuro" },
    { kind: "vrm", name: "Ashley" },
  ],
  windowsOpened: Math.floor(t / 240),
  windowMoved: Math.floor(t / 300),
});

const OTHERS = busy(0).others;
const text = (line) => (typeof line === "string" ? line : line[0]);
/** Her own remark texts as said ({name} filled with every housemate). */
function ownTexts(voice) {
  const out = new Set();
  const add = (list) => (list ?? []).forEach((l) => out.add(text(l)));
  add(voice.comments);
  add(voice.backRemarks);
  add(voice.windowOpened);
  add(voice.windowMoved);
  for (const list of Object.values(voice.greetings ?? {})) add(list);
  for (const list of Object.values(voice.apps ?? {})) add(list);
  for (const l of voice.aboutHousemate ?? []) for (const o of OTHERS) out.add(text(l).replaceAll("{name}", o.name));
  for (const l of voice.aboutCat ?? []) for (const o of OTHERS) out.add(text(l).replaceAll("{name}", o.name));
  for (const l of voice.factLeads ?? []) out.add(l);
  return out;
}
const SHARED = new Set(
  [
    ...TABLES.COMMENTS,
    ...TABLES.BACK_LINES,
    ...TABLES.WINDOW_OPENED,
    ...TABLES.WINDOW_MOVED,
    ...Object.values(TABLES.PERIOD_LINES).flat(),
    ...Object.values(TABLES.APP_LINES).flat(),
  ].map((l) => l[0]),
);

// ------------------------------------------------------------------ sweet is today's chatter

test("sweet is exactly the chatter as it was: the same remarks with or without the new parameter", () => {
  for (const seed of [1, 2, 3]) {
    const plain = simulate({ seed, over: busy }).remarks;
    const sweet = simulate({ seed, over: busy, make: (rand) => new Chatter("vrm", "Lizzy", 0, rand, "sweet") }).remarks;
    const back = simulate({
      seed,
      over: busy,
      make: (rand) => {
        const c = new Chatter("vrm", "Lizzy", 0, rand, "tsundere");
        c.setPersonality("sweet");
        return c;
      },
    }).remarks;
    assert.ok(plain.length > 100, `seed ${seed}: ${plain.length} remarks`);
    assert.deepEqual(sweet, plain, `seed ${seed}: sweet`);
    assert.deepEqual(back, plain, `seed ${seed}: set back to sweet before talking`);
  }
  const c = new Chatter("vrm", "Lizzy", 0, seeded(1));
  assert.equal(c.personality, "sweet", "sweet by default");
});

test("sweet says no personality lines; the shared tables only", () => {
  const voiced = new Set(VOICED.flatMap((p) => [...ownTexts(VOICES[p])]).filter((t) => !SHARED.has(t)));
  const { remarks } = simulate({ seed: 4, over: busy });
  for (const { remark } of remarks) assert.ok(!voiced.has(remark.text), `sweet said "${remark.text}"`);
});

// ------------------------------------------------------------------ her own lines

test("a personality's own lines turn up about two times in three where her voice has some", () => {
  for (const p of VOICED) {
    const own = ownTexts(VOICES[p]);
    let mine = 0;
    let all = 0;
    for (const seed of [1, 2]) {
      const { remarks } = simulate({ seed, over: busy, make: (rand) => new Chatter("vrm", "Lizzy", 0, rand, p) });
      for (const { remark } of remarks) {
        if (!["comment", "back", "window", "app", "greeting", "fact"].includes(remark.topic)) continue;
        all++;
        if (own.has(remark.text)) mine++;
      }
    }
    const share = mine / all;
    // 0.65 of each covered topic, a little less overall (the little wonderings and the hour stay shared).
    assert.ok(share >= 0.45 && share <= 0.8, `${p}: ${mine} of ${all} her own (${share.toFixed(2)})`);
  }
});

test("each topic her voice covers: her lines for it, filled in, never another topic's", () => {
  for (const p of ["spunky", "flirty", "tough", "tsundere"]) {
    const voice = VOICES[p];
    const { remarks } = simulate({ seed: 7, hours: 10, over: busy, make: (rand) => new Chatter("vrm", "Lizzy", 0, rand, p) });
    const by = (topic) => remarks.filter((r) => r.remark.topic === topic).map((r) => r.remark);
    const has = (list, t) => (list ?? []).some((l) => text(l) === t);
    // Little thoughts, and housemates by name.
    const comments = by("comment");
    assert.ok(comments.some((r) => has(voice.comments, r.text)), `${p}: no comment of her own`);
    const named = comments.filter((r) => /Kuro|Ashley/.test(r.text));
    const ownNamed = named.filter((r) => (voice.aboutHousemate ?? []).some((l) => OTHERS.some((o) => text(l).replaceAll("{name}", o.name) === r.text)));
    assert.ok(ownNamed.length > 0, `${p}: no housemate line of her own`);
    for (const r of comments) assert.ok(!`${r.text} ${r.detail ?? ""}`.includes("{"), `${p}: unfilled "${r.text}"`);
    // Apps: hers for the kind in front, never another kind's.
    const apps = remarks.filter((r) => r.remark.topic === "app");
    for (const { t, remark } of apps) {
      const front = busy(t).context.app;
      const mineFor = Object.keys(voice.apps).filter((k) => has(voice.apps[k], remark.text));
      if (mineFor.length) assert.ok(mineFor.includes(front), `${p}: "${remark.text}" with ${front} in front`);
    }
    assert.ok(apps.some((r) => Object.values(voice.apps).some((list) => has(list, r.remark.text))), `${p}: no app line of her own`);
    // Windows: opened and moved lines in the right place.
    const windows = by("window");
    assert.ok(windows.some((r) => has(voice.windowOpened, r.text) || has(voice.windowMoved, r.text)), `${p}: no window line of her own`);
    // Fact leads: hers in front, the fact itself always a shared one.
    const facts = by("fact");
    assert.ok(facts.length > 10);
    for (const r of facts) assert.ok(FACTS.includes(r.detail), `${p}: "${r.detail}" is not a shared fact`);
    assert.ok(facts.some((r) => voice.factLeads.includes(r.text)), `${p}: no lead of her own`);
    // A greeting of her own for the morning.
    const greetings = remarks.filter((r) => r.t < 9000 && r.remark.topic === "greeting").map((r) => r.remark.text);
    assert.equal(greetings.length, 1, `${p}: one morning greeting`);
  }
});

test("greetings: hers for the period most mornings", () => {
  for (const p of ["spunky", "flirty", "tough", "tsundere"]) {
    const own = new Set(VOICES[p].greetings.morning.map(text));
    let mine = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const { remarks } = simulate({ seed, hours: 0.5, over: () => ({ settings: settings(1) }), make: (rand) => new Chatter("vrm", "Lizzy", 0, rand, p) });
      const hello = remarks.find((r) => r.remark.topic === "greeting");
      assert.ok(hello, `${p} seed ${seed}: a morning greeting`);
      if (own.has(hello.remark.text)) mine++;
    }
    assert.ok(mine >= 8 && mine <= 19, `${p}: ${mine} of 20 mornings her own greeting`);
  }
});

test("the facts, the weather, the battery and the breaks stay the shared ones", () => {
  const voiced = new Set(VOICED.flatMap((p) => [...ownTexts(VOICES[p])]));
  for (const p of VOICED) {
    const { remarks } = simulate({ seed: 3, over: busy, make: (rand) => new Chatter("vrm", "Lizzy", 0, rand, p) });
    for (const { remark } of remarks) {
      if (remark.topic === "fact") assert.ok(FACTS.includes(remark.detail), `${p}: ${remark.detail}`);
      if (["weather", "battery", "break"].includes(remark.topic)) assert.ok(!voiced.has(remark.text), `${p} ${remark.topic}: "${remark.text}"`);
    }
    const topics = new Set(remarks.map((r) => r.remark.topic));
    for (const topic of ["weather", "battery", "break"]) assert.ok(topics.has(topic), `${p}: ${topic}`);
  }
});

test("her own lines are a shuffle bag too: none again before the list is used up", () => {
  for (const p of ["spunky", "flirty", "tough", "tsundere"]) {
    const list = VOICES[p].comments.map(text);
    const { remarks } = simulate({ seed: 5, hours: 12, over: () => ({ settings: settings(1) }), make: (rand) => new Chatter("vrm", "Lizzy", 0, rand, p) });
    const said = remarks.map((r) => r.remark.text).filter((t) => list.includes(t));
    assert.ok(said.length > list.length, `${p}: ${said.length} of her comments (${list.length} lines)`);
    for (let i = 0; i + list.length <= said.length; i += list.length) {
      const round = said.slice(i, i + list.length);
      assert.equal(new Set(round).size, list.length, `${p}: a comment twice in round ${i / list.length}`);
    }
  }
});

test("two housemates with the same personality don't echo each other", () => {
  for (const p of ["spunky", "tsundere"]) {
    const list = VOICES[p].comments.map(text);
    const firstOwn = (index) => {
      const { remarks } = simulate({ seed: 9, hours: 4, over: () => ({ settings: settings(1), company: 2 }), make: (rand) => new Chatter("vrm", index ? "Chloe" : "Lizzy", index, rand, p) });
      return remarks.map((r) => r.remark.text).filter((t) => list.includes(t)).slice(0, 5);
    };
    const a = firstOwn(0);
    const b = firstOwn(1);
    assert.equal(a.length, 5);
    assert.equal(b.length, 5);
    const overlap = a.filter((t) => b.includes(t)).length;
    assert.ok(overlap <= 1, `${p}: ${overlap} of the first five the same (${a.join(" | ")} vs ${b.join(" | ")})`);
  }
});

test("a personality can change live: her lines follow from the next remark", () => {
  const own = ownTexts(VOICES.tsundere);
  const switchAt = 3 * 3600;
  const { chatter, remarks } = simulate({
    seed: 2,
    hours: 6,
    over: busy,
    each: (t, c) => {
      if (t === switchAt) c.setPersonality("tsundere");
    },
  });
  assert.equal(chatter.personality, "tsundere");
  const before = remarks.filter((r) => r.t < switchAt && own.has(r.remark.text) && !SHARED.has(r.remark.text));
  const after = remarks.filter((r) => r.t >= switchAt && own.has(r.remark.text));
  assert.equal(before.length, 0, before.map((r) => r.remark.text).join(" / "));
  assert.ok(after.length >= 10, `${after.length} of her lines after the change`);
});

test("the cat has no personality: always sweet, the same remarks", () => {
  const cat = new Chatter("cat", "Kuro", 0, seeded(1), "yandere");
  assert.equal(cat.personality, "sweet");
  cat.setPersonality("annoying");
  assert.equal(cat.personality, "sweet");
  const plain = simulate({ seed: 6, over: busy, make: (rand) => new Chatter("cat", "Kuro", 0, rand) }).remarks;
  const asked = simulate({ seed: 6, over: busy, make: (rand) => new Chatter("cat", "Kuro", 0, rand, "annoying") }).remarks;
  assert.deepEqual(asked, plain);
});

test("an unknown personality is sweet", () => {
  const c = new Chatter("vrm", "Lizzy", 0, seeded(1), "grumpy");
  assert.equal(c.personality, "sweet");
  c.setPersonality("spunky");
  assert.equal(c.personality, "spunky");
  c.setPersonality(undefined);
  assert.equal(c.personality, "sweet");
});

// ------------------------------------------------------------------ how chatty

test("chattiness: a documented scale per personality on the slider, clamped to 0 … 1", () => {
  assert.deepEqual({ ...CHATTINESS_SCALE }, { sweet: 1, spunky: 1.15, flirty: 1.05, tough: 0.9, tsundere: 0.95, yandere: 1.1, shy: 0.7, annoying: 1.35 });
  assert.deepEqual(Object.keys(CHATTINESS_SCALE).sort(), [...PERSONALITIES].sort());
  for (const p of PERSONALITIES) {
    for (const v of [0, 0.2, 0.35, 0.5, 0.8, 1]) assert.ok(Math.abs(chattinessFor(v, p) - Math.min(1, v * CHATTINESS_SCALE[p])) < 1e-12, `${p} at ${v}`);
    assert.equal(chattinessFor(0, p), 0);
    assert.ok(chattinessFor(1, p) <= 1);
    assert.ok(chattinessFor(5, p) <= 1 && chattinessFor(-1, p) === 0, "the slider is clamped first");
  }
  assert.equal(chattinessFor(1, "annoying"), 1);
  assert.equal(chattinessFor(Number.NaN), 0.35, "the default when not a number");
  assert.equal(chattinessFor(0.5, "nobody"), 0.5, "unknown: the slider as it is");
  // Pacing follows: sweet unchanged, shy slower, annoying faster.
  for (const v of [0, 0.35, 0.5, 1]) assert.deepEqual(pacing(v, "sweet"), pacing(v));
  assert.ok(pacing(0.5, "shy").mean > pacing(0.5).mean * 1.5);
  assert.ok(pacing(0.5, "annoying").mean < pacing(0.5).mean / 1.5);
  assert.ok(pacing(0.5, "tough").mean > pacing(0.5).mean && pacing(0.5, "spunky").mean < pacing(0.5).mean);
});

test("shy says the least and annoying the most, at the same slider", () => {
  const count = (p) => {
    let n = 0;
    for (const seed of [1, 2, 3]) n += simulate({ seed, hours: 6, over: () => ({ settings: settings(0.5) }), make: (rand) => new Chatter("vrm", "Lizzy", 0, rand, p) }).remarks.length;
    return n;
  };
  const shy = count("shy");
  const sweet = count("sweet");
  const annoying = count("annoying");
  assert.ok(shy < sweet * 0.75, `shy ${shy}, sweet ${sweet}`);
  assert.ok(annoying > sweet * 1.3, `annoying ${annoying}, sweet ${sweet}`);
});
