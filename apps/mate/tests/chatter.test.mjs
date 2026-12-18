// What she says on her own (chatter.ts): the schedule, the gates, the tables,
// the companion chats and the game lines. Deterministic: every test seeds rand.

import assert from "node:assert/strict";
import test from "node:test";
import { chatter as C } from "./support/chatter-load.mjs";

const { Chatter, FACTS, CHATS, TABLES, REACTION_LINES, chatScript, chatScriptAt, gameLine, reactLine, reactLineAt, pacing, degrees, band } = C;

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

function inputAt(t, start, over = {}) {
  return {
    now: t,
    wall: new Date(start.getTime() + t * 1000),
    settings: { talk: true, chattiness: 0.35, appAware: true },
    context: null,
    activeFor: 0,
    idle: 2,
    typing: false,
    canSpeak: true,
    company: 1,
    ...over,
  };
}

/**
 * Runs a chatter at 1 Hz. `over(t)` changes the input (settings, context …);
 * `each(t, chatter)` runs before each call. Returns every remark with its time.
 */
function simulate({ seed = 1, hours = 8, kind = "vrm", name, index = 0, start = WEDNESDAY_9, over, each } = {}) {
  const chatter = new Chatter(kind, name ?? (kind === "cat" ? "Kuro" : "Chloe"), index, seeded(seed));
  const remarks = [];
  for (let t = 0; t <= hours * 3600; t++) {
    each?.(t, chatter);
    const input = inputAt(t, start, over?.(t) ?? {});
    const remark = chatter.next(input);
    if (remark) remarks.push({ t, remark, input });
  }
  return remarks;
}

const settings = (chattiness, more = {}) => ({ talk: true, chattiness, appAware: true, ...more });

function average(f, seeds = [1, 2, 3, 4]) {
  let sum = 0;
  for (const seed of seeds) sum += f(seed);
  return sum / seeds.length;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** The waits that slide with chattiness: `quiet` at 0, `chatty` at 1 (the same curve as chatter.ts). */
const slide = (c, quiet, chatty) => quiet * (chatty / quiet) ** (c ** 1.2);
const texts = (lines) => new Set(lines.map((l) => l[0]));
const CAT_SOUND = /nya|mrr|purr|mew|meow|paw/i;

// ------------------------------------------------------------------ tables

test("facts: at least 80, each at most 110 characters, all different, tidy", () => {
  assert.ok(FACTS.length >= 80, `${FACTS.length} facts`);
  for (const fact of FACTS) {
    assert.ok(fact.length > 0 && fact.length <= 110, `too long (${fact.length}): ${fact}`);
    assert.equal(fact, fact.trim(), `stray spaces: ${fact}`);
    assert.ok(!/\s{2}/.test(fact), `double space: ${fact}`);
    assert.ok(/[.!]$/.test(fact), `ends a sentence: ${fact}`);
  }
  assert.equal(new Set(FACTS).size, FACTS.length, "no fact twice");
  assert.equal(new Set(FACTS.map((f) => f.toLowerCase().replace(/\W/g, ""))).size, FACTS.length, "no near-duplicates");
});

test("temperatures show the user's unit, rounded; warmth bands convert °F to °C", () => {
  assert.equal(degrees(17.6, "C"), "18°C");
  assert.equal(degrees(64.4, "F"), "64°F");
  assert.equal(degrees(-3.6, "C"), "-4°C");
  assert.equal(degrees(-0.4, "C"), "0°C");
  const w = (temperature, unit) => ({ temperature, unit, condition: "clear", day: true, high: null, low: null });
  assert.equal(band(w(2, "C")), "cold");
  assert.equal(band(w(28, "F")), "cold");
  assert.equal(band(w(50, "F")), "cool");
  assert.equal(band(w(64.4, "F")), "mild");
  assert.equal(band(w(80, "F")), "warm");
  assert.equal(band(w(95, "F")), "hot");
  assert.equal(band(w(31, "C")), "hot");
});

// ------------------------------------------------------------------ schedule

test("pacing: about 20 minutes at chattiness 0, 3 to 4 at 0.5, every 15 to 30 s at 1; two together talk half as much each", () => {
  // The curve itself.
  const [p0, p5, p1] = [pacing(0), pacing(0.5), pacing(1)];
  assert.equal(Math.round(p0.mean), 1200);
  assert.ok(p5.mean >= 180 && p5.mean <= 240, `0.5: mean ${p5.mean}`);
  assert.ok(p1.mean >= 15 && p1.mean <= 30, `1: mean ${p1.mean}`);
  assert.equal(Math.round(p0.after), 90);
  assert.ok(p1.after >= 6 && p1.after <= 8, `1: ${p1.after} s after a bubble`);
  assert.ok(p0.start >= 120 && p1.start <= 15, `quiet start ${p0.start} … ${p1.start}`);
  assert.deepEqual(pacing(NaN), pacing(0.35), "not a number: the default");
  for (let c = 0.05; c <= 1; c += 0.05) assert.ok(pacing(c).mean < pacing(c - 0.05).mean && pacing(c).after <= pacing(c - 0.05).after);

  // What it gives over a working day.
  const counted = (chattiness, company) =>
    average((seed) => simulate({ seed, over: () => ({ settings: settings(chattiness), company }) }).length);
  const quiet = counted(0, 1);
  const middle = counted(0.5, 1);
  const chatty = counted(1, 1);
  const every = (n) => (8 * 3600) / n;
  assert.ok(every(quiet) >= 15 * 60 && every(quiet) <= 30 * 60, `chattiness 0: ${quiet} in 8 h, every ${every(quiet)} s`);
  assert.ok(every(middle) >= 2.5 * 60 && every(middle) <= 4.5 * 60, `chattiness 0.5: ${middle} in 8 h, every ${every(middle)} s`);
  assert.ok(every(chatty) >= 15 && every(chatty) <= 30, `chattiness 1: ${chatty} in 8 h, every ${every(chatty)} s`);
  for (const [c, alone] of [
    [0, quiet],
    [0.5, middle],
    [1, chatty],
  ]) {
    const together = counted(c, 2);
    const ratio = together / alone;
    assert.ok(ratio > 0.38 && ratio < 0.65, `chattiness ${c}: ${together} with company 2 vs ${alone} alone`);
  }
});

test("at the chattiest, bubbles still keep about 7 s apart and nothing starts while another is up", () => {
  for (let seed = 1; seed <= 3; seed++) {
    const remarks = simulate({ seed, hours: 2, over: () => ({ settings: settings(1) }) });
    for (let i = 1; i < remarks.length; i++) {
      const before = remarks[i - 1];
      const gap = remarks[i].t - (before.t + before.remark.seconds);
      assert.ok(gap >= 6.9, `seed ${seed}: ${gap.toFixed(1)} s between bubbles at ${before.t} and ${remarks[i].t}`);
    }
  }
});

test("never a remark while talk is off, she can't speak, the user types or is away, or a meeting, video or game is in front", () => {
  const battery = { percent: 8, charging: false };
  const weather = { temperature: 20, unit: "C", condition: "clear", day: true, high: null, low: null };
  const cases = {
    "talk off": { settings: settings(1, { talk: false }) },
    "can't speak": { canSpeak: false },
    typing: { typing: true },
    "away (idle 31 s)": { idle: 31 },
    meeting: { context: { app: "meeting", weather, battery } },
    video: { context: { app: "video", weather, battery } },
    game: { context: { app: "game", weather, battery } },
    "meeting, app awareness off": { settings: settings(1, { appAware: false }), context: { app: "meeting", weather, battery } },
  };
  for (const [what, over] of Object.entries(cases)) {
    const remarks = simulate({
      seed: 7,
      hours: 4,
      over: () => ({ settings: settings(1), context: { app: null, weather, battery }, activeFor: 4 * 3600, ...over }),
    });
    assert.equal(remarks.length, 0, `${what}: ${remarks.map((r) => r.remark.text).join(" / ")}`);
  }
  // Just at the edge of "away" she still talks.
  assert.ok(simulate({ seed: 7, hours: 2, over: () => ({ settings: settings(1), idle: 30 }) }).length > 0);
});

test("a quiet start: two minutes at chattiness 0, a few seconds at 1, a little later for the next companions", () => {
  for (let seed = 1; seed <= 12; seed++) {
    for (const c of [0, 1]) {
      const lowBattery = () => ({ settings: settings(c), context: { app: "code", weather: null, battery: { percent: 5, charging: false } } });
      const { start, stagger } = pacing(c);
      const [first] = simulate({ seed, hours: 0.25, over: lowBattery });
      assert.ok(first && first.t >= start && first.t <= start + 2, `seed ${seed}, chattiness ${c}: first remark at ${first?.t}`);
      const [second] = simulate({ seed, hours: 0.25, index: 1, over: lowBattery });
      assert.ok(second && second.t >= start + stagger, `seed ${seed}, chattiness ${c}, second companion: first remark at ${second?.t}`);
    }
    // At the chattiest she starts talking within the first minute, even with nothing special to say.
    const [early] = simulate({ seed, hours: 0.25, over: () => ({ settings: settings(1) }) });
    assert.ok(early && early.t < 60, `seed ${seed}: first remark at ${early?.t}`);
  }
});

test("never too soon after another bubble (spoke) or her own remark: 90 s at chattiness 0 … 7 s at 1", () => {
  for (const c of [0, 0.35, 1]) {
    const after = pacing(c).after;
    for (let seed = 1; seed <= 3; seed++) {
      const rand = seeded(100 + seed);
      const spoken = [];
      const remarks = simulate({
        seed,
        hours: c === 1 ? 2 : 6,
        over: () => ({ settings: settings(c), context: { app: null, weather: null, battery: { percent: 15, charging: false } } }),
        each: (t, chatter) => {
          if (rand() < 1 / 120) {
            chatter.spoke(t);
            spoken.push(t);
          }
        },
      });
      assert.ok(remarks.length > 10 && spoken.length > 20, `${remarks.length} remarks, ${spoken.length} other bubbles`);
      for (const { t } of remarks) {
        const near = spoken.find((s) => s <= t && t < s + after);
        assert.equal(near, undefined, `chattiness ${c}, seed ${seed}: a remark at ${t}, ${t - near} s after another bubble`);
      }
      for (let i = 1; i < remarks.length; i++) {
        const before = remarks[i - 1];
        assert.ok(remarks[i].t >= before.t + before.remark.seconds + after, `chattiness ${c}, seed ${seed}: remarks at ${before.t} and ${remarks[i].t}`);
      }
    }
  }
});

test("not until a few seconds after the typing stops", () => {
  for (let seed = 1; seed <= 4; seed++) {
    // Types for 20 s every minute.
    const typingAt = (t) => t % 60 < 20;
    const remarks = simulate({ seed, hours: 2, over: (t) => ({ settings: settings(1), typing: typingAt(t) }) });
    assert.ok(remarks.length > 20, `${remarks.length} remarks`);
    // The last second typed is 19: not before 6 s after it.
    for (const { t } of remarks) assert.ok(t % 60 >= 25, `seed ${seed}: a remark ${(t % 60) - 19} s after the last typing`);
  }
});

test("no exact line twice in a row, no fact again before every fact was said, and a long while before any line comes back", () => {
  for (const kind of ["vrm", "cat"]) {
    const remarks = simulate({ seed: 11, kind, hours: 16, over: () => ({ settings: settings(1) }) });
    for (let i = 1; i < remarks.length; i++) {
      const a = remarks[i - 1].remark;
      const b = remarks[i].remark;
      assert.notEqual(`${a.text}|${a.detail}`, `${b.text}|${b.detail}`, `${kind}: "${b.text}" twice in a row`);
    }
    const facts = remarks.filter((r) => r.remark.topic === "fact").map((r) => r.remark.detail);
    assert.ok(facts.length > FACTS.length, `${kind}: ${facts.length} facts`);
    assert.equal(new Set(facts.slice(0, FACTS.length)).size, FACTS.length, `${kind}: every fact once before any comes again`);
    assert.ok(facts.every((f) => FACTS.includes(f)));
    // At the chattiest, the same remark doesn't come back within the next 60 (about 25 minutes).
    const said = new Map();
    remarks.forEach(({ remark }, i) => {
      const key = remark.topic === "fact" ? remark.detail : `${remark.text}|${remark.detail}`;
      if (said.has(key)) assert.ok(i - said.get(key) >= 60, `${kind}: "${key}" again after ${i - said.get(key)} remarks`);
      said.set(key, i);
    });
  }
});

test("two companions out together don't tell the same facts for a good long while", () => {
  for (const minute of [0, 17, 42]) {
    const start = new Date(2026, 11, 16, 9, minute, 0);
    const facts = [0, 1].map((index) =>
      simulate({ seed: 3 + index, index, start, hours: 8, kind: index ? "cat" : "vrm", over: () => ({ settings: settings(1), company: 2 }) })
        .filter((r) => r.remark.topic === "fact")
        .map((r) => r.remark.detail),
    );
    assert.ok(facts[0].length >= 60 && facts[1].length >= 60, `${facts[0].length} and ${facts[1].length} facts`);
    const first = new Set(facts[0].slice(0, 60));
    const shared = facts[1].slice(0, 60).filter((f) => first.has(f));
    assert.equal(shared.length, 0, `from ${minute}: ${shared.length} of their first 60 facts shared`);
  }
});

test("facts most at the usual setting; never the same topic twice in a row", () => {
  const weather = { temperature: 12, unit: "C", condition: "cloudy", day: true, high: 15, low: 8 };
  const remarks = simulate({
    seed: 5,
    hours: 16,
    over: (t) => ({
      settings: settings(0.35),
      // The sky changes every hour, so the weather is often news.
      context: { app: null, weather: { ...weather, condition: ["cloudy", "rain", "clear", "snow"][Math.floor(t / 3600) % 4] }, battery: null },
      others: [{ kind: "cat", name: "Kuro" }],
    }),
  });
  const count = (topic) => remarks.filter((r) => r.remark.topic === topic).length;
  for (const topic of ["comment", "weather", "time", "greeting"]) assert.ok(count("fact") > count(topic), `${count("fact")} facts, ${count(topic)} ${topic}`);
  assert.ok(count("weather") > 0 && count("greeting") > 0 && count("comment") > 0);
  for (let i = 1; i < remarks.length; i++) {
    const [a, b] = [remarks[i - 1].remark.topic, remarks[i].remark.topic];
    assert.notEqual(a, b, `two ${b} remarks in a row at ${remarks[i].t}`);
  }
  const weathers = remarks.filter((r) => r.remark.topic === "weather");
  const wait = slide(0.35, 45 * 60, 5 * 60);
  for (let i = 1; i < weathers.length; i++) assert.ok(weathers[i].t - weathers[i - 1].t >= wait, `the weather again after ${weathers[i].t - weathers[i - 1].t} s`);
});

test("when the sky changes, the news (with the temperature) comes within a few remarks", () => {
  const skies = ["cloudy", "rain", "clear", "snow"];
  for (let seed = 1; seed <= 4; seed++) {
    // The sky changes every 50 minutes.
    const remarks = simulate({
      seed,
      hours: 10,
      start: new Date(2026, 11, 16, 13, 40),
      over: (t) => ({
        settings: settings(1),
        context: { app: null, weather: { temperature: 12, unit: "C", condition: skies[Math.floor(t / 3000) % 4], day: true, high: null, low: null }, battery: null },
      }),
    });
    const reports = remarks.filter((r) => r.remark.topic === "weather" && r.remark.text.includes("°"));
    for (let k = 1; k < 12; k++) {
      // Due 20 minutes after the last report (at once if that's past); a word about the new sky may come first and
      // hold it back up to 5 minutes; then it takes the next turn.
      const change = k * 3000;
      const last = reports.filter((r) => r.t < change).at(-1)?.t ?? -Infinity;
      const deadline = Math.max(change, last + 20 * 60) + 5 * 60 + 60;
      const next = reports.find((r) => r.t >= change);
      assert.ok(next && next.t <= deadline, `seed ${seed}, change ${k}: the news at ${next?.t}, due by ${deadline}`);
      const between = remarks.filter((r) => r.t >= change && r.t < next.t);
      assert.ok(between.every((r) => r.remark.topic !== "weather" || !r.remark.text.includes("°")));
      // Anything about the sky in between is about the new one.
      const sky = skies[k % 4];
      for (const r of between.filter((r) => r.remark.topic === "weather")) assert.ok(texts(TABLES.SKY_LINES[sky][0]).has(r.remark.text), `${sky}: "${r.remark.text}"`);
    }
  }
});

test("the same weather: the numbers rarely (2 h at chattiness 0, 40 min at 1), a little word about the sky in between", () => {
  const weather = { temperature: 21, unit: "C", condition: "clear", day: true, high: 24, low: 14 };
  for (const [c, report, any] of [
    [0, 2 * 3600, 45 * 60],
    [1, 40 * 60, 5 * 60],
  ]) {
    const remarks = simulate({ seed: 3, hours: 8, over: () => ({ settings: settings(c), context: { app: null, weather, battery: null } }) });
    const weathers = remarks.filter((r) => r.remark.topic === "weather");
    const reports = weathers.filter((r) => r.remark.text.includes("°"));
    const words = weathers.filter((r) => !r.remark.text.includes("°") && !(r.remark.detail ?? "").includes("°"));
    assert.ok(reports.length >= 2 && reports.length <= (8 * 3600) / report + 1, `chattiness ${c}: ${reports.length} reports in 8 h`);
    assert.ok(words.length >= 1, `chattiness ${c}: a word about the sky now and then`);
    for (let i = 1; i < reports.length; i++) assert.ok(reports[i].t - reports[i - 1].t >= report, `chattiness ${c}: reports at ${reports[i - 1].t} and ${reports[i].t}`);
    for (let i = 1; i < weathers.length; i++) assert.ok(weathers[i].t - weathers[i - 1].t >= any, `chattiness ${c}: the weather at ${weathers[i - 1].t} and ${weathers[i].t}`);
    for (const { remark } of words) assert.ok(texts(TABLES.SKY_LINES.clear[0]).has(remark.text), `a sunny day: "${remark.text}"`);
  }
});

test("weather lines show the user's unit and rounding, and fit the sky", () => {
  const ask = (weather, kind = "vrm") => {
    const chatter = new Chatter(kind, kind === "cat" ? "Kuro" : "Ashley", 0, seeded(21));
    for (let i = 0; i < 60; i++) {
      const remark = chatter.now(inputAt(10_000 + i * 3000, WEDNESDAY_9, { context: { app: null, weather, battery: null } }));
      if (remark.topic === "weather") return remark;
    }
    assert.fail("never said the weather");
  };
  const base = { day: true, high: null, low: null };

  let r = ask({ ...base, temperature: 17.6, unit: "C", condition: "rain", high: 21.4, low: 12.2 });
  assert.match(r.text, /18°C/);
  assert.match(r.detail, /21°C/);
  assert.match(r.detail, /12°C/);
  assert.match(r.detail, /umbrella/i);
  assert.doesNotMatch(`${r.text} ${r.detail}`, /°F|17\.6|21\.4/);

  r = ask({ ...base, temperature: 64.4, unit: "F", condition: "partly", high: 70.6, low: null });
  assert.match(r.text, /64°F/);
  assert.match(r.detail, /High of 71°F today/);
  assert.doesNotMatch(`${r.text} ${r.detail}`, /°C/);

  r = ask({ ...base, temperature: 95, unit: "F", condition: "clear" });
  assert.match(r.text, /95°F/);
  assert.match(r.detail, /water/i, "hot: drink water");

  r = ask({ ...base, temperature: 28.4, unit: "F", condition: "cloudy" });
  assert.match(r.text, /28°F/);
  assert.match(r.detail, /warm drink|jacket/i, "cold: a warm drink or a jacket");

  r = ask({ ...base, temperature: -3.6, unit: "C", condition: "snow" });
  assert.match(r.text, /-4°C/);

  r = ask({ ...base, temperature: 15, unit: "C", condition: "storm" });
  assert.match(r.detail, /cozy/i, "storm: stay cozy");

  r = ask({ ...base, temperature: 16, unit: "C", condition: "clear", day: false, high: 22, low: 9 });
  assert.match(r.detail, /star/i, "a clear night: the stars");
  assert.match(r.detail, /Low of 9°C tonight/);
  assert.doesNotMatch(r.detail, /High/, "no high at night");

  r = ask({ ...base, temperature: 9, unit: "C", condition: "rain" }, "cat");
  assert.match(r.text, /9°C/);
  assert.match(`${r.text} ${r.detail}`, CAT_SOUND);
});

test("battery: a cue once per band while discharging, again after charging", () => {
  const level = (t) => {
    if (t < 600) return { percent: 50, charging: false };
    if (t < 4000) return { percent: 19, charging: false };
    if (t < 6000) return { percent: 9, charging: false };
    if (t < 7000) return { percent: 9, charging: true };
    return { percent: 15, charging: false };
  };
  const remarks = simulate({ seed: 4, hours: 4, over: (t) => ({ settings: settings(0.35), context: { app: null, weather: null, battery: level(t) } }) });
  const cues = remarks.filter((r) => r.remark.topic === "battery");
  assert.deepEqual(
    cues.map((r) => r.input.context.battery.percent),
    [19, 9, 15],
    cues.map((r) => `${r.t}: ${r.remark.text}`).join(" / "),
  );
  for (const { remark, input } of cues) assert.match(`${remark.text} ${remark.detail}`, new RegExp(`${input.context.battery.percent}%`));
  // A status cue: soon after the level is reached (the 90 s after a bubble aside).
  assert.ok(cues[0].t - 600 < 200 && cues[1].t - 4000 < 200 && cues[2].t - 7000 < 200, cues.map((c) => c.t).join(", "));

  // Straight to ≤ 10 %: one cue, not two.
  const low = simulate({ seed: 4, hours: 2, over: () => ({ context: { app: null, weather: null, battery: { percent: 7, charging: false } } }) });
  assert.equal(low.filter((r) => r.remark.topic === "battery").length, 1);
  // Charging or no battery: none.
  for (const battery of [{ percent: 5, charging: true }, null]) {
    const none = simulate({ seed: 4, hours: 2, over: () => ({ settings: settings(1), context: { app: null, weather: null, battery } }) });
    assert.equal(none.filter((r) => r.remark.topic === "battery").length, 0);
  }
});

test("app lines only with app awareness on; mostly soon after a switch; not the same kind again too soon (30 min at 0 … 4 at 1)", () => {
  const kinds = ["code", "browser", "writing", "terminal", "chat", "music", "spreadsheet", "design"];
  const appAt = (t) => kinds[Math.floor(t / 420) % kinds.length];
  for (const c of [0, 0.5, 1]) {
    const wait = slide(c, 30 * 60, 4 * 60);
    const run = (appAware, seed) =>
      simulate({ seed, hours: 12, over: (t) => ({ settings: settings(c, { appAware }), context: { app: appAt(t), weather: null, battery: null } }) });
    for (let seed = 1; seed <= 2; seed++) assert.equal(run(false, seed).filter((r) => r.remark.topic === "app").length, 0);
    let total = 0;
    let soon = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const lines = run(true, seed).filter((r) => r.remark.topic === "app");
      total += lines.length;
      for (const { t } of lines) if (t % 420 <= 150) soon += 1;
      const last = new Map();
      for (const { t, input } of lines) {
        const kind = input.context.app;
        assert.ok(!last.has(kind) || t - last.get(kind) >= wait, `chattiness ${c}, seed ${seed}: ${kind} again after ${t - last.get(kind)} s`);
        last.set(kind, t);
      }
    }
    assert.ok(total >= (c === 0 ? 3 : 8), `chattiness ${c}: ${total} app lines`);
    if (c === 0.5) assert.ok(soon / total >= 0.6, `${soon} of ${total} soon after a switch`);
  }
});

test("switching back and forth between apps at the chattiest, the same kind comes up at most every 4 minutes", () => {
  const kinds = ["code", "browser", "chat"];
  for (let seed = 1; seed <= 4; seed++) {
    const remarks = simulate({
      seed,
      hours: 8,
      over: (t) => ({ settings: settings(1), context: { app: kinds[Math.floor(t / 150) % kinds.length], weather: null, battery: null } }),
    });
    const last = new Map();
    let lines = 0;
    for (const { t, remark, input } of remarks) {
      if (remark.topic !== "app") continue;
      lines += 1;
      const kind = input.context.app;
      assert.ok(!last.has(kind) || t - last.get(kind) >= 4 * 60, `seed ${seed}: ${kind} again after ${t - last.get(kind)} s`);
      last.set(kind, t);
    }
    assert.ok(lines >= 30, `seed ${seed}: ${lines} app lines`);
  }
});

test("with the same app in front for hours: rarely at chattiness 0, regularly (not constantly) at 1", () => {
  const appLines = (chattiness, seed) =>
    simulate({ seed, over: () => ({ settings: settings(chattiness), context: { app: "writing", weather: null, battery: null } }) }).filter(
      (r) => r.remark.topic === "app",
    );
  const quiet = average((seed) => appLines(0, seed).length);
  assert.ok(quiet >= 1 && quiet <= 6, `chattiness 0: ${quiet} app lines in 8 h`);
  const chatty = appLines(1, 2);
  assert.ok(chatty.length >= 20 && chatty.length <= 120, `chattiness 1: ${chatty.length} app lines in 8 h`);
  for (let i = 1; i < chatty.length; i++) assert.ok(chatty[i].t - chatty[i - 1].t >= 4 * 60);
});

test("app lines are about the kind in front, for women and the cat", () => {
  for (const kind of ["vrm", "cat"]) {
    const table = kind === "cat" ? TABLES.CAT_APP_LINES : TABLES.APP_LINES;
    const remarks = simulate({
      seed: 9,
      kind,
      hours: 3,
      over: (t) => ({ settings: settings(1), context: { app: t < 5400 ? "music" : "code", weather: null, battery: null } }),
    });
    const apps = remarks.filter((r) => r.remark.topic === "app");
    assert.ok(apps.length >= 10, `${kind}: ${apps.length} app lines`);
    for (const { remark, input } of apps) {
      assert.ok(texts(table[input.context.app]).has(remark.text), `${kind} on ${input.context.app}: "${remark.text}"`);
      if (kind === "cat") assert.match(`${remark.text}`, CAT_SOUND);
    }
  }
});

test("breaks: after 50 minutes at the computer, at most every 45 minutes", () => {
  const remarks = simulate({ seed: 2, hours: 6, over: (t) => ({ settings: settings(0.35), activeFor: t }) });
  const breaks = remarks.filter((r) => r.remark.topic === "break");
  assert.ok(breaks.length >= 3, `${breaks.length} breaks in 6 h`);
  assert.ok(breaks[0].t >= 3000);
  for (let i = 1; i < breaks.length; i++) assert.ok(breaks[i].t - breaks[i - 1].t >= 45 * 60);
  // With short stretches at the computer: none.
  const rested = simulate({ seed: 2, hours: 6, over: (t) => ({ settings: settings(1), activeFor: t % 2900 }) });
  assert.equal(rested.filter((r) => r.remark.topic === "break").length, 0);
});

test("greetings and time-of-day lines at most once per period a day, with a morning hello; other words about the hour fit it", () => {
  const friday = new Date(2026, 11, 18, 0, 0, 0); // then the weekend
  // The weather changes every hour, so it competes for every turn.
  const skies = ["cloudy", "rain", "clear", "snow", "fog"];
  const remarks = simulate({
    seed: 6,
    hours: 72,
    start: friday,
    over: (t) => ({
      settings: settings(1),
      context: { app: "code", battery: null, weather: { temperature: 10, unit: "C", condition: skies[Math.floor(t / 3600) % 5], day: true, high: null, low: null } },
    }),
  });
  const periodOf = (wall) => {
    const m = wall.getHours() * 60 + wall.getMinutes();
    if (m >= 300 && m < 690) return "morning";
    if (m >= 690 && m < 810) return "lunch";
    if (m >= 840 && m < 1080) return "afternoon";
    if (m >= 1080 && m < 1380) return "evening";
    if (m >= 1380 || m < 300) return "late";
    return "none";
  };
  const partOf = (wall) => {
    const h = wall.getHours();
    return h >= 5 && h < 11 ? "morning" : h >= 11 && h < 14 ? "midday" : h >= 14 && h < 18 ? "afternoon" : h >= 18 && h < 23 ? "evening" : "late";
  };
  const hourTexts = new Set(Object.values(TABLES.HOUR_LINES).flatMap((lines) => lines.map((l) => l[0])));
  const counts = new Map();
  let hours = 0;
  let lastHour = -Infinity;
  for (const { t, remark, input } of remarks) {
    if (remark.topic !== "greeting" && remark.topic !== "time") continue;
    if (remark.topic === "time" && hourTexts.has(remark.text)) {
      // A word about the hour: from its part of the day, at most every 10 minutes at the chattiest.
      hours += 1;
      assert.ok(texts(TABLES.HOUR_LINES[partOf(input.wall)]).has(remark.text), `${input.wall.getHours()}h: "${remark.text}"`);
      assert.ok(t - lastHour >= 10 * 60, `words about the hour at ${lastHour} and ${t}`);
      lastHour = t;
      continue;
    }
    const day = new Date(input.wall.getTime() - 5 * 3600 * 1000).toDateString();
    const period = /Saturday|Sunday|Weekend/.test(remark.text) ? "weekend" : periodOf(input.wall);
    const expected = ["morning", "afternoon", "evening"].includes(period) ? "greeting" : "time";
    assert.equal(remark.topic, expected, `${period}: "${remark.text}"`);
    counts.set(`${day}/${period}`, (counts.get(`${day}/${period}`) ?? 0) + 1);
  }
  assert.ok(hours >= 30, `${hours} words about the hour in 3 days`);
  for (const [key, n] of counts) assert.equal(n, 1, `${key}: said ${n} times`);
  // Each greeting is the first thing she says in its part of the day.
  let before = "";
  for (const { remark, input } of remarks) {
    const day = new Date(input.wall.getTime() - 5 * 3600 * 1000).toDateString();
    const period = periodOf(input.wall);
    const here = `${day}/${period}`;
    if (here !== before && ["morning", "afternoon", "evening"].includes(period)) {
      assert.equal(remark.topic, "greeting", `${here} starts with "${remark.text}"`);
    }
    before = here;
  }
  const keys = [...counts.keys()];
  assert.equal(keys.filter((k) => k.endsWith("/morning")).length, 3, "a morning hello each day");
  const late = keys.filter((k) => k.endsWith("/late")).length;
  assert.ok(late >= 1 && late <= 4, `${late} late-night lines`);
  const weekend = remarks.filter((r) => /Saturday|Sunday|Weekend/.test(r.remark.text));
  assert.ok(weekend.length >= 1 && weekend.length <= 2, `${weekend.length} weekend lines`);
  assert.ok(weekend.every((r) => [0, 6].includes(r.input.wall.getDay())));
});

test("the user back after a while away: a word soon after (most times when chatty), never without being away", () => {
  // Away for 6 minutes in every 40.
  const idleAt = (t) => (t % 2400 >= 1800 && t % 2400 < 2160 ? (t % 2400) - 1800 : 2);
  for (const c of [1, 0.35]) {
    let returns = 0;
    let said = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const remarks = simulate({ seed, hours: 8, over: (t) => ({ settings: settings(c), idle: idleAt(t) }) });
      const backs = remarks.filter((r) => r.remark.topic === "back");
      for (const { t } of backs) assert.ok(t % 2400 >= 2160 && t % 2400 <= 2160 + 90, `chattiness ${c}, seed ${seed}: back at ${t}`);
      for (let i = 1; i < backs.length; i++) assert.ok(backs[i].t - backs[i - 1].t >= slide(c, 30 * 60, 8 * 60));
      returns += 12;
      said += backs.length;
    }
    if (c === 1) assert.ok(said / returns >= 0.75, `chattiness ${c}: ${said} of ${returns} returns`);
    else assert.ok(said > 0 && said / returns <= 0.6, `chattiness ${c}: ${said} of ${returns} returns`);
  }
  // Short pauses (under 5 minutes) don't count.
  const short = simulate({ seed: 1, hours: 4, over: (t) => ({ settings: settings(1), idle: t % 600 < 200 ? t % 600 : 2 }) });
  assert.equal(short.filter((r) => r.remark.topic === "back").length, 0);
  for (const kind of ["vrm", "cat"]) {
    const table = kind === "cat" ? TABLES.CAT_BACK_LINES : TABLES.BACK_LINES;
    const backs = simulate({ seed: 2, kind, hours: 8, over: (t) => ({ settings: settings(1), idle: idleAt(t) }) }).filter((r) => r.remark.topic === "back");
    assert.ok(backs.length > 0);
    for (const { remark } of backs) assert.ok(texts(table).has(remark.text));
  }
});

test("a window opening or the one under her moving: a word right after now and then, never for nothing", () => {
  for (const [what, field] of [
    ["open", "windowsOpened"],
    ["moved", "windowMoved"],
  ]) {
    // A new window (or a drag of 8 s) every 5 minutes.
    const count = (t) => (what === "open" ? Math.floor(t / 300) : Math.floor(t / 300) * 8 + clamp((t % 300) - 290, 0, 8));
    let events = 0;
    let said = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const remarks = simulate({ seed, hours: 4, over: (t) => ({ settings: settings(1), [field]: count(t) }) });
      const lines = remarks.filter((r) => r.remark.topic === "window");
      events += 47;
      said += lines.length;
      const table = what === "open" ? TABLES.WINDOW_OPENED : TABLES.WINDOW_MOVED;
      for (const { t, remark } of lines) {
        assert.ok(t % 300 <= 20 || t % 300 >= 290, `seed ${seed}: a window line at ${t}`);
        assert.ok(texts(table).has(remark.text), `${what}: "${remark.text}"`);
      }
      for (let i = 1; i < lines.length; i++) assert.ok(lines[i].t - lines[i - 1].t >= 90, "at most every 90 s at the chattiest");
    }
    assert.ok(said / events >= 0.6 && said / events <= 1, `${what}: ${said} lines for ${events} windows`);
    // At chattiness 0: rare.
    const quiet = simulate({ seed: 1, hours: 4, over: (t) => ({ settings: settings(0), [field]: count(t) }) }).filter((r) => r.remark.topic === "window");
    assert.ok(quiet.length <= 4, `${what} at 0: ${quiet.length}`);
  }
  // No counts, or counts that don't change: nothing.
  for (const over of [() => ({}), () => ({ windowsOpened: 3, windowMoved: 9 }), (t) => ({ windowsOpened: 600 - Math.floor(t / 300), windowMoved: 900 - Math.floor(t / 7) })]) {
    // (The last: counts that only go down, as after a reset.)
    const none = simulate({ seed: 1, hours: 2, over: (t) => ({ settings: settings(1), ...over(t) }) });
    assert.equal(none.filter((r) => r.remark.topic === "window").length, 0);
  }
});

test("little thoughts, and now and then a word about a housemate by name (only the ones out)", () => {
  const others = [
    { kind: "cat", name: "Kuro" },
    { kind: "vrm", name: "Mika" },
  ];
  for (const kind of ["vrm", "cat"]) {
    const remarks = simulate({ seed: 4, kind, name: kind === "cat" ? "Neko" : "Chloe", hours: 3, over: () => ({ settings: settings(1), others }) });
    const comments = remarks.filter((r) => r.remark.topic === "comment");
    const named = comments.filter((r) => /Kuro|Mika/.test(r.remark.text));
    assert.ok(comments.length >= 50, `${kind}: ${comments.length} comments`);
    const share = named.length / comments.length;
    assert.ok(share >= 0.15 && share <= 0.5, `${kind}: ${named.length} of ${comments.length} name a housemate`);
    for (const { remark } of comments) {
      assert.ok(!remark.text.includes("{") && !(remark.detail ?? "").includes("{"), remark.text);
      if (kind === "cat") assert.match(`${remark.text} ${remark.detail ?? ""}`, CAT_SOUND);
    }
    // Alone: no names.
    const alone = simulate({ seed: 4, kind, name: kind === "cat" ? "Neko" : "Chloe", hours: 3, over: () => ({ settings: settings(1) }) }).filter((r) => r.remark.topic === "comment");
    for (const { remark } of alone) assert.doesNotMatch(remark.text, /Kuro|Mika|\{o\}/, remark.text);
  }
  // About the cat: lines meant for the cat.
  const catTexts = TABLES.HOUSEMATES.vrm.cat.map((l) => l[0].replace("{o}", "Kuro"));
  const aboutKuro = simulate({ seed: 6, hours: 4, over: () => ({ settings: settings(1), others: [others[0]] }) }).filter((r) => /Kuro/.test(r.remark.text));
  assert.ok(aboutKuro.length > 3 && aboutKuro.every((r) => catTexts.includes(r.remark.text)), aboutKuro.map((r) => r.remark.text).join(" / "));
});

test("the tables: plenty to say, tidy, and cat sounds for the cat", () => {
  const tidy = (text, where) => {
    assert.ok(typeof text === "string" && text.length > 0 && text.length <= 64, `${where}: "${text}"`);
    assert.equal(text, text.trim(), `${where}: stray spaces in "${text}"`);
    assert.ok(!/\s{2}/.test(text), `${where}: double space in "${text}"`);
  };
  const check = (lines, where, cat) => {
    for (const [text, detail] of lines) {
      tidy(text, where);
      if (detail !== null) tidy(detail, where);
      if (cat) assert.match(`${text} ${detail ?? ""}`, CAT_SOUND, `${where}: "${text}"`);
    }
    assert.equal(new Set(lines.map((l) => l[0])).size, lines.length, `${where}: a line twice`);
  };
  check(TABLES.COMMENTS, "comments");
  check(TABLES.CAT_COMMENTS, "cat comments", true);
  assert.ok(TABLES.COMMENTS.length >= 80 && TABLES.CAT_COMMENTS.length >= 30);
  assert.ok(TABLES.WONDERS.length >= 200 && new Set(TABLES.WONDERS).size === TABLES.WONDERS.length);
  for (const kind of Object.keys(TABLES.APP_LINES)) {
    check(TABLES.APP_LINES[kind], `app ${kind}`);
    check(TABLES.CAT_APP_LINES[kind], `cat app ${kind}`, true);
    assert.ok(TABLES.APP_LINES[kind].length >= 15 && TABLES.CAT_APP_LINES[kind].length >= 8, kind);
  }
  for (const part of ["morning", "midday", "afternoon", "evening", "late"]) {
    check(TABLES.HOUR_LINES[part], `hour ${part}`);
    check(TABLES.CAT_HOUR_LINES[part], `cat hour ${part}`, true);
    assert.ok(TABLES.HOUR_LINES[part].length >= 8);
  }
  for (const [condition, [day, night]] of Object.entries(TABLES.SKY_LINES)) {
    check([...day, ...night], `sky ${condition}`);
    assert.ok(day.length >= 6 && night.length >= 6, condition);
    const [catDay, catNight] = TABLES.CAT_SKY_LINES[condition];
    check([...catDay, ...catNight], `cat sky ${condition}`, true);
    for (const [text, detail] of day) assert.doesNotMatch(`${text} ${detail ?? ""}`, /night|tonight|stars|moon/i, `daytime ${condition}: "${text}"`);
    for (const [text] of night) assert.doesNotMatch(text, /\bsun\b|sunshine|today/i, `night ${condition}: "${text}"`);
    assert.doesNotMatch(JSON.stringify([day, night]), /°/);
  }
  for (const [name, lines, cat] of [
    ["back", TABLES.BACK_LINES],
    ["cat back", TABLES.CAT_BACK_LINES, true],
    ["window opened", TABLES.WINDOW_OPENED],
    ["cat window opened", TABLES.CAT_WINDOW_OPENED, true],
    ["window moved", TABLES.WINDOW_MOVED],
    ["cat window moved", TABLES.CAT_WINDOW_MOVED, true],
  ])
    check(lines, name, cat);
  for (const me of ["vrm", "cat"])
    for (const about of ["vrm", "cat"]) {
      const lines = TABLES.HOUSEMATES[me][about];
      check(lines, `housemate ${me} about ${about}`, me === "cat");
      assert.ok(lines.length >= 4 && lines.every(([text]) => text.includes("{o}")), `${me} about ${about}`);
    }
  // Never needy or nagging.
  assert.doesNotMatch(JSON.stringify(TABLES), /lonely|ignor|forgot (about )?me|you should|you must|hurry|why didn't|abandon/i);
});

test("remark bubbles stay long enough to read; gestures and moods are set", () => {
  const weather = { temperature: 22, unit: "C", condition: "partly", day: true, high: 25, low: 15 };
  for (const kind of ["vrm", "cat"]) {
    const remarks = simulate({
      seed: 13,
      kind,
      hours: 10,
      over: (t) => ({ settings: settings(1), activeFor: t, context: { app: "code", weather, battery: { percent: 30 - t / 600, charging: false } } }),
    });
    const topics = new Set(remarks.map((r) => r.remark.topic));
    for (const topic of ["fact", "weather", "app", "break", "battery", "greeting", "time", "comment"]) assert.ok(topics.has(topic), `${kind}: ${topic}`);
    for (const { remark } of remarks) {
      const chars = remark.text.length + (remark.detail?.length ?? 0);
      assert.equal(remark.seconds, clamp(2.5 + 0.06 * chars, 3, 9));
      assert.ok(remark.text.trim().length > 0 && !remark.text.includes("{") && !(remark.detail ?? "").includes("{"), remark.text);
      assert.ok(typeof remark.gesture === "string" && typeof remark.mood === "string");
      if (kind === "cat" && remark.topic === "fact") assert.match(remark.text, /nya|mrr|purr|Kuro/i);
    }
  }
});

test("'Tell me something' answers at once, whatever the settings, with a fact or the weather", () => {
  const chatter = new Chatter("vrm", "Lizzy", 0, seeded(8));
  const weather = { temperature: 3, unit: "C", condition: "snow", day: true, high: 4, low: -2 };
  const topics = new Set();
  for (let i = 0; i < 40; i++) {
    const r = chatter.now(
      inputAt(i * 10, WEDNESDAY_9, { settings: settings(0.35, { talk: false }), canSpeak: false, typing: true, context: { app: "meeting", weather, battery: null } }),
    );
    assert.ok(r && r.text.length > 0);
    assert.ok(r.topic === "fact" || r.topic === "weather");
    topics.add(r.topic);
  }
  assert.deepEqual([...topics].sort(), ["fact", "weather"]);
  // And the schedule keeps its distance from what she just said.
  assert.equal(chatter.next(inputAt(400, WEDNESDAY_9, { settings: settings(1) })), null);
});

// ------------------------------------------------------------------ companion chats

const SPEAKERS = {
  vv: [
    { kind: "vrm", name: "Chloe" },
    { kind: "vrm", name: "Ashley" },
  ],
  vc: [
    { kind: "vrm", name: "Lizzy" },
    { kind: "cat", name: "Kuro" },
  ],
  cv: [
    { kind: "cat", name: "Kuro" },
    { kind: "vrm", name: "Chloe" },
  ],
  cc: [
    { kind: "cat", name: "Kuro" },
    { kind: "cat", name: "Kuro" },
  ],
};

const CONTEXTS = [
  null,
  { app: null, battery: null, weather: { temperature: 18, unit: "C", condition: "rain", day: true, high: 20, low: 12 } },
  { app: null, battery: null, weather: { temperature: 95, unit: "F", condition: "clear", day: true, high: 99, low: 75 } },
  { app: null, battery: null, weather: { temperature: 25, unit: "F", condition: "snow", day: false, high: null, low: 20 } },
  { app: null, battery: null, weather: { temperature: 14, unit: "C", condition: "clear", day: false, high: null, low: 9 } },
];

/**
 * Runs `fn` with the clock pinned at `at` (a bare `new Date()` and
 * `Date.now()`), so chatScript's time-of-day chats don't follow the hour the
 * tests happen to run at.
 */
function atClock(at, fn) {
  const RealDate = Date;
  const pinned = at.getTime();
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(pinned);
      else super(...args);
    }
    static now() {
      return pinned;
    }
  };
  try {
    return fn();
  } finally {
    globalThis.Date = RealDate;
  }
}

test("chats: 3 to 6 lines, alternating from the one who starts, real text, cat sounds for the cat", () => {
  const distinct = new Set();
  const named = { vv: 0, vc: 0, cv: 0, cc: 0 };
  const runs = { vv: 0, vc: 0, cv: 0, cc: 0 };
  // chatScript reads the clock: pinned to a Wednesday morning, the same chats whenever the tests run.
  atClock(new Date(2026, 11, 16, 9, 30), () => {
    for (const [pair, [a, b]] of Object.entries(SPEAKERS)) {
      for (let seed = 1; seed <= 120; seed++) {
        const context = CONTEXTS[seed % CONTEXTS.length];
        const wall = new Date(2026, 11, 16, seed % 24, 30);
        const lines = seed % 2 ? chatScriptAt(a, b, context, seeded(seed), wall) : chatScript(a, b, context, seeded(seed));
        runs[pair] += 1;
        assert.ok(lines.length >= 3 && lines.length <= 6, `${pair}: ${lines.length} lines`);
        lines.forEach((line, i) => {
          assert.equal(line.who, i % 2, `${pair}: line ${i} by ${line.who}`);
          assert.ok(line.text.trim().length > 0 && !line.text.includes("{"), `${pair}: "${line.text}"`);
          assert.ok(line.seconds >= 2 && line.seconds <= 6.5, `${pair}: ${line.seconds} s for "${line.text}"`);
          assert.ok(typeof line.gesture === "string" && line.gesture.length > 0 && typeof line.mood === "string");
          const speaker = line.who === 0 ? a : b;
          if (speaker.kind === "cat") {
            assert.match(line.text, CAT_SOUND, `the cat says "${line.text}"`);
            assert.ok(!line.text.includes(a.name === speaker.name ? b.name : a.name) || speaker.name === "Kuro", "the cat doesn't use names");
          }
          if (line.text.includes("°")) {
            assert.ok(context?.weather, "a temperature only with the weather");
            assert.match(line.text, new RegExp(`${Math.round(context.weather.temperature)}°${context.weather.unit}`));
          }
        });
        const text = lines.map((l) => l.text).join(" / ");
        if (lines.some((l) => (l.who === 0 ? a : b).kind === "vrm" && (l.text.includes(a.name) || l.text.includes(b.name)))) named[pair] += 1;
        distinct.add(`${pair}: ${text}`);
      }
    }
  });
  for (const pair of ["vv", "vc", "cv"]) assert.ok(named[pair] / runs[pair] >= 0.15, `${pair}: names in ${named[pair]} of ${runs[pair]} chats`);
  assert.ok(distinct.size >= 150, `${distinct.size} different chats`);
  assert.ok(CHATS.length >= 150, `${CHATS.length} chats`);
  const per = (pair) => CHATS.filter((c) => c.pair === pair).length;
  assert.ok(per("vv") >= 90 && per("vc") >= 30 && per("cv") >= 20 && per("cc") >= 6, `${per("vv")} / ${per("vc")} / ${per("cv")} / ${per("cc")}`);
  // Names often, gestures a body can do alone (the pair gestures need a partner in place), sensible moods.
  const usesNames = CHATS.filter((c) => c.pair !== "cc" && c.lines.some(([text]) => /\{[ab]\}/.test(text))).length;
  assert.ok(usesNames / CHATS.filter((c) => c.pair !== "cc").length >= 0.7, `${usesNames} chats use a name`);
  const SOLO = new Set(["wave", "shy", "stretch", "cheer", "talk", "heart", "fingerHeart", "peace", "waveBoth", "hug", "sway", "bounce", "chin", "tilt", "search", "yawn", "clap", "listen"]);
  const MOODS = new Set(["neutral", "happy", "surprised", "sleepy", "relaxed", "sad"]);
  for (const chat of CHATS)
    for (const [text, gesture, mood] of chat.lines) {
      assert.ok(SOLO.has(gesture), `${chat.id}: gesture ${gesture}`);
      assert.ok(MOODS.has(mood), `${chat.id}: mood ${mood}`);
      assert.ok(!text.includes("|"), `${chat.id}: "${text}"`);
    }
  for (const chat of CHATS) assert.ok(chat.lines.length >= 3 && chat.lines.length <= 6, chat.id);
  assert.equal(new Set(CHATS.map((c) => c.id)).size, CHATS.length, "chat ids are unique");
});

test("chats don't come right back, and fit the weather and the time when they talk about them", () => {
  const [a, b] = SPEAKERS.vv;
  const firsts = [];
  for (let seed = 1; seed <= 30; seed++) firsts.push(chatScript(a, b, null, seeded(seed))[0].text);
  for (let i = 1; i < firsts.length; i++) assert.notEqual(firsts[i], firsts[i - 1], "the same chat twice in a row");

  const rainy = CONTEXTS[1];
  let rainTalk = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const text = chatScriptAt(a, b, rainy, seeded(seed), new Date(2026, 11, 16, 13, 0)).map((l) => l.text).join(" ");
    if (/rain|pitter/i.test(text)) rainTalk += 1;
    assert.doesNotMatch(text, /snow|sunny|stars/i, "nothing about another sky");
  }
  assert.ok(rainTalk > 0, "talks about the rain now and then");
  for (let seed = 1; seed <= 60; seed++) {
    const text = chatScriptAt(a, b, null, seeded(seed), new Date(2026, 11, 16, 14, 0)).map((l) => l.text).join(" ");
    assert.doesNotMatch(text, /Ohayo|so late|raining|°/i, "nothing about the morning, the night or the weather at 2 pm without weather");
  }
});

// ------------------------------------------------------------------ reactions

const EVENTS = ["arrive", "back", "wake", "nap", "dance", "held", "dropped", "patted", "petted", "won", "remark", "leave"];
const WHO = { v: { kind: "vrm", name: "Chloe" }, w: { kind: "vrm", name: "Mika" }, c: { kind: "cat", name: "Kuro" }, d: { kind: "cat", name: "Tama" } };
const PAIRS = { vv: [WHO.v, WHO.w], vc: [WHO.v, WHO.c], cv: [WHO.c, WHO.v], cc: [WHO.c, WHO.d] };

test("reactions: something for every moment and pair, now and then nothing, names, cat sounds for the cat", () => {
  for (const event of EVENTS) {
    for (const [pair, [me, other]] of Object.entries(PAIRS)) {
      const rand = seeded(EVENTS.indexOf(event) * 10 + pair.length);
      const said = [];
      let quiet = 0;
      for (let i = 0; i < 200; i++) {
        const line = reactLine(event, me, other, null, rand);
        if (line === null) {
          quiet += 1;
          continue;
        }
        assert.ok(typeof line === "string" && line.trim().length > 0 && line.length <= 52, `${event} ${pair}: "${line}"`);
        assert.ok(!line.includes("{") && !line.includes("°"), `${event} ${pair}: "${line}"`);
        if (me.kind === "cat") assert.match(line, CAT_SOUND, `${event} ${pair}: "${line}"`);
        said.push(line);
      }
      assert.ok(quiet >= 20 && quiet <= 60, `${event} ${pair}: quiet ${quiet} of 200`);
      assert.ok(new Set(said).size >= 3, `${event} ${pair}: ${new Set(said).size} lines`);
      for (let i = 1; i < said.length; i++) assert.notEqual(said[i], said[i - 1], `${event} ${pair}: "${said[i]}" twice in a row`);
      if (pair === "vv" || pair === "vc") {
        const named = said.filter((l) => l.includes(other.name)).length;
        assert.ok(named / said.length >= 0.3, `${event} ${pair}: ${named} of ${said.length} use the name`);
      }
      assert.ok(said.every((l) => !l.includes(me.name) || l.includes(other.name) || me.name === "Kuro"), `${event} ${pair}: talks to the other one`);
    }
  }
  assert.equal(reactLine("nope", WHO.v, WHO.w, null, () => 0.5), null, "an unknown moment: nothing");
  assert.ok(reactLine("won", WHO.v, { kind: "vrm", name: " " }, null, () => 0.5) !== "", "works without a name");
});

test("reactions may mention the weather, in the user's unit, only when it's known", () => {
  const rain = { app: null, battery: null, weather: { temperature: 50.4, unit: "F", condition: "rain", day: true, high: null, low: null } };
  const cold = { app: null, battery: null, weather: { temperature: -2.6, unit: "C", condition: "clear", day: true, high: null, low: null } };
  const lines = (event, context, me = WHO.v) => [...Array(300)].map((_, i) => reactLine(event, me, WHO.w, context, seeded(i + 1))).filter(Boolean);
  assert.ok(lines("leave", rain).some((l) => /umbrella/i.test(l)), "rain: an umbrella for the one leaving");
  assert.ok(lines("arrive", cold).some((l) => l.includes("-3°C")), "cold: the temperature, rounded, in °C");
  assert.ok(!lines("leave", null).some((l) => /umbrella|°/.test(l)));
  assert.ok(!lines("leave", rain, WHO.c).some((l) => /umbrella|°/.test(l)), "the cat sticks to cat sounds");
});

test("a sleepy greeting fits the hour: good morning only in the morning", () => {
  const [me, other] = PAIRS.vv;
  const at = (hour) => [...Array(300)].map((_, i) => reactLineAt("wake", me, other, null, seeded(i + 7), new Date(2026, 11, 16, hour, 15))).filter(Boolean);
  for (const hour of [13, 17, 21, 2]) for (const line of at(hour)) assert.doesNotMatch(line, /morning|ohayo|rise and shine/i, `${hour}h: "${line}"`);
  assert.ok(at(8).some((l) => /Morning|Ohayo|Rise and shine/.test(l)), "in the morning, a good morning");
  assert.ok(at(15).some((l) => /Hi, sleepyhead|Hi hi/.test(l)));
  const sunny = { app: null, battery: null, weather: { temperature: 20, unit: "C", condition: "clear", day: true, high: null, low: null } };
  for (let i = 0; i < 300; i++) assert.doesNotMatch(reactLineAt("wake", me, other, sunny, seeded(i), new Date(2026, 11, 16, 16, 0)) ?? "", /morning/i);
  const catLines = [...Array(300)].map((_, i) => reactLineAt("wake", PAIRS.cv[0], PAIRS.cv[1], null, seeded(i), new Date(2026, 11, 16, 20, 0))).filter(Boolean);
  assert.ok(catLines.every((l) => !/morning/i.test(l)));
});

test("no risky words anywhere: nothing romantic, no claims of seeing the screen, no honorifics on user-chosen names, no *stage directions*", () => {
  const weathers = ["clear", "partly", "cloudy", "fog", "drizzle", "rain", "snow", "storm"].flatMap((condition) =>
    [-5, 12, 33].flatMap((temperature) => [true, false].map((day) => ({ app: null, battery: null, weather: { temperature, unit: "C", condition, day, high: null, low: null } }))),
  );
  const said = [];
  for (const event of EVENTS)
    for (const [me, other] of Object.values(PAIRS))
      for (const context of [null, ...weathers]) for (let i = 0; i < 12; i++) said.push(reactLineAt(event, me, other, context, seeded(i + 1), new Date(2026, 11, 16, 8 + (i % 14), 0)) ?? "");
  const moments = ["invite", "accept", "decline", "rps", "win", "lose", "tie", "pattyCake", "dance", "applause", "highFive", "thanks", "hug", "hugged", "kiss", "kissed", "pet", "petted", "busy", "sleepy", "coming"];
  for (const moment of moments) for (const kind of ["vrm", "cat"]) for (let i = 0; i < 50; i++) said.push(gameLine(moment, kind, () => i / 50));
  const everything = [JSON.stringify(TABLES), JSON.stringify(REACTION_LINES), JSON.stringify(FACTS), JSON.stringify(CHATS.map((c) => c.lines.map((l) => l[0]))), ...said];
  const BANNED = [
    [/blush/i, "blushing"],
    [/\byou(?:'|’)?re (?:so |the |extra |super |really |very )?cut(?:e|er|est)\b|\byou are (?:so |the )?cut(?:e|er|est)\b/i, "calling someone cute"],
    [/\bdates?\b/i, "a date"],
    [/mwah/i, "mwah"],
    [/-chan\b/i, "-chan"],
    [/\bI see\b/i, "I see"],
    [/\blook at all\b/i, "look at all"],
    [/love you|darling|sweetheart|kiss me|crush\b|sexy|lips/i, "romance"],
    [/\*[^*]+\*/, "a *stage direction* in a bubble (say it out loud instead)"],
  ];
  for (const text of everything) for (const [pattern, what] of BANNED) assert.doesNotMatch(text, pattern, `${what}: ${(text.match(pattern) ?? [""])[0]} in ${text.slice(Math.max(0, text.search(pattern) - 60), text.search(pattern) + 40)}`);
});

// ------------------------------------------------------------------ games

test("game lines: a few short variants for every moment, cat ones for the cat", () => {
  const moments = ["invite", "accept", "decline", "rps", "win", "lose", "tie", "pattyCake", "dance", "applause", "highFive", "thanks", "hug", "hugged", "kiss", "kissed", "pet", "petted", "busy", "sleepy", "coming"];
  for (const kind of ["vrm", "cat"]) {
    for (const moment of moments) {
      const seen = new Set();
      for (let seed = 1; seed <= 60; seed++) {
        const line = gameLine(moment, kind, seeded(seed));
        assert.ok(typeof line === "string" && line.trim().length > 0 && line.length <= 30, `${kind} ${moment}: "${line}"`);
        if (kind === "cat") assert.match(line, CAT_SOUND, `${moment}: "${line}"`);
        seen.add(line);
      }
      assert.ok(seen.size >= 3, `${kind} ${moment}: ${seen.size} variants`);
    }
  }
  const all = (moment, kind) => new Set([...Array(200)].map((_, i) => gameLine(moment, kind, () => i / 200)));
  assert.ok(all("kiss", "vrm").has("Chu~! ♡") && all("pet", "vrm").has("Good kitty~") && all("petted", "cat").has("Purrrr~ ♡"));
  assert.ok(all("sleepy", "vrm").has("Zzz… later~") && all("coming", "vrm").has("Coming~!"));
  // Friendly, never romantic.
  for (const moment of moments) for (const kind of ["vrm", "cat"]) for (const text of all(moment, kind)) assert.doesNotMatch(text, /love you|darling|honey|sexy|lips|kiss me/i, text);
  const chants = new Set();
  for (let seed = 1; seed <= 60; seed++) chants.add(gameLine("rps", "vrm", seeded(seed)));
  assert.ok(chants.has("Rock, paper, scissors!"));
  assert.ok(gameLine("thanks", "vrm") && gameLine("rps", "cat"), "works with Math.random too");
});
