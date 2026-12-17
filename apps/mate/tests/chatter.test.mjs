// What she says on her own (chatter.ts): the schedule, the gates, the tables,
// the companion chats and the game lines. Deterministic: every test seeds rand.

import assert from "node:assert/strict";
import test from "node:test";
import { chatter as C } from "./support/chatter-load.mjs";

const { Chatter, FACTS, CHATS, chatScript, chatScriptAt, gameLine, degrees, band } = C;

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

test("rates: chattiness 0, 0.35 and 1 over 8 hours land in sensible ranges; two together talk half as much each", () => {
  const rate = (chattiness, company) =>
    average((seed) => simulate({ seed, over: () => ({ settings: settings(chattiness), company }) }).length);
  const quiet = rate(0, 1);
  const normal = rate(0.35, 1);
  const chatty = rate(1, 1);
  // Means: 20 min, ~14 min, 3 min (plus the 90 s after each bubble).
  assert.ok(quiet >= 14 && quiet <= 34, `chattiness 0: ${quiet} in 8 h`);
  assert.ok(normal >= 22 && normal <= 48, `chattiness 0.35: ${normal} in 8 h`);
  assert.ok(chatty >= 110 && chatty <= 190, `chattiness 1: ${chatty} in 8 h`);
  assert.ok(quiet < normal && normal < chatty);
  for (const [c, alone] of [
    [0, quiet],
    [0.35, normal],
    [1, chatty],
  ]) {
    const together = rate(c, 2);
    const ratio = together / alone;
    assert.ok(ratio > 0.38 && ratio < 0.65, `chattiness ${c}: ${together} with company 2 vs ${alone} alone`);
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

test("not in the first two minutes, later for the next companions", () => {
  for (let seed = 1; seed <= 12; seed++) {
    const lowBattery = () => ({ settings: settings(1), context: { app: "code", weather: null, battery: { percent: 5, charging: false } } });
    const [first] = simulate({ seed, hours: 0.25, over: lowBattery });
    assert.ok(first && first.t >= 120, `seed ${seed}: first remark at ${first?.t}`);
    const [second] = simulate({ seed, hours: 0.25, index: 1, over: lowBattery });
    assert.ok(second && second.t >= 165, `seed ${seed}, second companion: first remark at ${second?.t}`);
  }
});

test("never within 90 s after another bubble (spoke) or after her own remark", () => {
  for (let seed = 1; seed <= 4; seed++) {
    const rand = seeded(100 + seed);
    const spoken = [];
    const remarks = simulate({
      seed,
      hours: 6,
      over: () => ({ settings: settings(1), context: { app: null, weather: null, battery: { percent: 15, charging: false } } }),
      each: (t, chatter) => {
        if (rand() < 1 / 120) {
          chatter.spoke(t);
          spoken.push(t);
        }
      },
    });
    assert.ok(remarks.length > 40 && spoken.length > 40);
    for (const { t } of remarks) {
      const near = spoken.find((s) => s <= t && t < s + 90);
      assert.equal(near, undefined, `seed ${seed}: a remark at ${t}, ${t - near} s after another bubble`);
    }
    for (let i = 1; i < remarks.length; i++) {
      const before = remarks[i - 1];
      assert.ok(remarks[i].t >= before.t + before.remark.seconds + 90, `seed ${seed}: remarks at ${before.t} and ${remarks[i].t}`);
    }
  }
});

test("no exact line twice in a row, and no fact again before every fact was said", () => {
  for (const kind of ["vrm", "cat"]) {
    const remarks = simulate({ seed: 11, kind, hours: 24, over: () => ({ settings: settings(1) }) });
    for (let i = 1; i < remarks.length; i++) {
      const a = remarks[i - 1].remark;
      const b = remarks[i].remark;
      assert.notEqual(`${a.text}|${a.detail}`, `${b.text}|${b.detail}`, `${kind}: "${b.text}" twice in a row`);
    }
    const facts = remarks.filter((r) => r.remark.topic === "fact").map((r) => r.remark.detail);
    assert.ok(facts.length > FACTS.length, `${kind}: ${facts.length} facts in a day`);
    assert.equal(new Set(facts.slice(0, FACTS.length)).size, FACTS.length, `${kind}: every fact once before any comes again`);
    assert.ok(facts.every((f) => FACTS.includes(f)));
  }
});

test("facts most; never the same topic twice in a row while another one is ready", () => {
  const weather = { temperature: 12, unit: "C", condition: "cloudy", day: true, high: 15, low: 8 };
  const remarks = simulate({
    seed: 5,
    hours: 16,
    over: (t) => ({
      settings: settings(0.35),
      // The sky changes every hour, so the weather is often news.
      context: { app: null, weather: { ...weather, condition: ["cloudy", "rain", "clear", "snow"][Math.floor(t / 3600) % 4] }, battery: null },
    }),
  });
  const count = (topic) => remarks.filter((r) => r.remark.topic === topic).length;
  assert.ok(count("fact") > remarks.length / 2, `${count("fact")} facts of ${remarks.length}`);
  assert.ok(count("weather") > 0 && count("greeting") > 0);
  for (let i = 1; i < remarks.length; i++) {
    const [a, b] = [remarks[i - 1].remark.topic, remarks[i].remark.topic];
    // Facts may follow facts when nothing else is ready; the others never repeat back to back.
    if (b !== "fact") assert.notEqual(a, b, `two ${b} remarks in a row`);
  }
  const weathers = remarks.filter((r) => r.remark.topic === "weather");
  for (let i = 1; i < weathers.length; i++) assert.ok(weathers[i].t - weathers[i - 1].t >= 45 * 60, "weather at most every 45 minutes");
});

test("after a fact, the next remark is about something else when something else is ready", () => {
  const skies = ["cloudy", "rain", "clear", "snow"];
  for (let seed = 1; seed <= 4; seed++) {
    // The sky changes every 50 minutes, so the weather is news again each time.
    const remarks = simulate({
      seed,
      hours: 10,
      start: new Date(2026, 11, 16, 13, 40),
      over: (t) => ({
        settings: settings(1),
        context: { app: null, weather: { temperature: 12, unit: "C", condition: skies[Math.floor(t / 3000) % 4], day: true, high: null, low: null }, battery: null },
      }),
    });
    for (let k = 1; k < 12; k++) {
      // Ready again once the sky changed and 45 minutes passed since the last weather remark.
      const said = remarks.filter((r) => r.remark.topic === "weather" && r.t < k * 3000).at(-1)?.t ?? -Infinity;
      const ready = Math.max(k * 3000, said + 45 * 60);
      const after = remarks.filter((r) => r.t >= ready);
      const i = after.findIndex((r) => r.remark.topic === "weather");
      assert.ok(i >= 0 && i <= 2, `seed ${seed}, change ${k}: the weather after ${i} other remarks`);
    }
  }
});

test("the same weather is not repeated within 45 minutes, nor soon at all while it doesn't change", () => {
  const weather = { temperature: 21, unit: "C", condition: "clear", day: true, high: 24, low: 14 };
  const remarks = simulate({ seed: 3, hours: 8, over: () => ({ settings: settings(1), context: { app: null, weather, battery: null } }) });
  const times = remarks.filter((r) => r.remark.topic === "weather").map((r) => r.t);
  assert.ok(times.length >= 2 && times.length <= 5, `weather ${times.length} times in 8 h`);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 2 * 3600, `${times[i - 1]} → ${times[i]}`);
});

test("weather lines show the user's unit and rounding, and fit the sky", () => {
  const ask = (weather, kind = "vrm") => {
    const chatter = new Chatter(kind, kind === "cat" ? "Kuro" : "Plu", 0, seeded(21));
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

test("app lines only with app awareness on; mostly soon after a switch; not the same kind within 30 minutes", () => {
  const kinds = ["code", "browser", "writing", "terminal", "chat", "music", "spreadsheet", "design"];
  const appAt = (t) => kinds[Math.floor(t / 420) % kinds.length];
  const run = (appAware, seed) =>
    simulate({ seed, hours: 12, over: (t) => ({ settings: settings(0.5, { appAware }), context: { app: appAt(t), weather: null, battery: null } }) });

  for (let seed = 1; seed <= 3; seed++) assert.equal(run(false, seed).filter((r) => r.remark.topic === "app").length, 0);

  let total = 0;
  let soon = 0;
  for (let seed = 1; seed <= 4; seed++) {
    const lines = run(true, seed).filter((r) => r.remark.topic === "app");
    total += lines.length;
    for (const { t } of lines) if (t % 420 <= 150) soon += 1;
    const last = new Map();
    for (const { t, input } of lines) {
      const kind = input.context.app;
      assert.ok(!last.has(kind) || t - last.get(kind) >= 30 * 60, `seed ${seed}: ${kind} again after ${t - last.get(kind)} s`);
      last.set(kind, t);
    }
  }
  assert.ok(total >= 8, `${total} app lines`);
  assert.ok(soon / total >= 0.6, `${soon} of ${total} soon after a switch`);
});

test("switching back and forth between apps, the same kind of app comes up at most once in 30 minutes", () => {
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
      assert.ok(!last.has(kind) || t - last.get(kind) >= 30 * 60, `seed ${seed}: ${kind} again after ${t - last.get(kind)} s`);
      last.set(kind, t);
    }
    assert.ok(lines >= 6, `seed ${seed}: ${lines} app lines`);
  }
});

test("with the same app in front for hours, she mentions it only rarely", () => {
  for (const chattiness of [0.35, 1]) {
    const lines = average(
      (seed) =>
        simulate({ seed, over: () => ({ settings: settings(chattiness), context: { app: "writing", weather: null, battery: null } }) }).filter(
          (r) => r.remark.topic === "app",
        ).length,
    );
    // At most every 30 minutes would be 16 in 8 hours.
    assert.ok(lines >= 1 && lines <= (chattiness < 1 ? 6 : 11), `chattiness ${chattiness}: ${lines} app lines in 8 h`);
  }
});

test("app lines are about the kind in front, for women and the cat", () => {
  for (const kind of ["vrm", "cat"]) {
    const remarks = simulate({
      seed: 9,
      kind,
      hours: 3,
      over: (t) => ({ settings: settings(1), context: { app: t < 5400 ? "music" : "code", weather: null, battery: null } }),
    });
    const apps = remarks.filter((r) => r.remark.topic === "app");
    assert.ok(apps.length >= 1, `${kind}: an app line`);
    for (const { remark, input } of apps) {
      if (input.context.app === "music") assert.match(remark.text, /music|♪|vibes/i);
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

test("greetings and time-of-day lines at most once per period a day, with a morning hello", () => {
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
  const counts = new Map();
  for (const { remark, input } of remarks) {
    if (remark.topic !== "greeting" && remark.topic !== "time") continue;
    const day = new Date(input.wall.getTime() - 5 * 3600 * 1000).toDateString();
    const period = /Saturday|Sunday|Weekend/.test(remark.text) ? "weekend" : periodOf(input.wall);
    const expected = ["morning", "afternoon", "evening"].includes(period) ? "greeting" : "time";
    assert.equal(remark.topic, expected, `${period}: "${remark.text}"`);
    counts.set(`${day}/${period}`, (counts.get(`${day}/${period}`) ?? 0) + 1);
  }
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
    for (const topic of ["fact", "weather", "app", "break", "battery", "greeting", "time"]) assert.ok(topics.has(topic), `${kind}: ${topic}`);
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
  const chatter = new Chatter("vrm", "Cute Girl", 0, seeded(8));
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
    { kind: "vrm", name: "Plu" },
  ],
  vc: [
    { kind: "vrm", name: "Cute Girl" },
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

test("chats: 3 to 6 lines, alternating from the one who starts, real text, cat sounds for the cat", () => {
  const distinct = new Set();
  const named = { vv: 0, vc: 0, cv: 0, cc: 0 };
  const runs = { vv: 0, vc: 0, cv: 0, cc: 0 };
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
  for (const pair of ["vv", "vc", "cv"]) assert.ok(named[pair] / runs[pair] >= 0.15, `${pair}: names in ${named[pair]} of ${runs[pair]} chats`);
  assert.ok(distinct.size >= 25, `${distinct.size} different chats`);
  assert.ok(CHATS.length >= 15);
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

// ------------------------------------------------------------------ games

test("game lines: a few short variants for every moment, cat ones for the cat", () => {
  const moments = ["invite", "accept", "decline", "rps", "win", "lose", "tie", "pattyCake", "dance", "applause", "highFive", "thanks"];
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
  const chants = new Set();
  for (let seed = 1; seed <= 60; seed++) chants.add(gameLine("rps", "vrm", seeded(seed)));
  assert.ok(chants.has("Rock, paper, scissors!"));
  assert.ok(gameLine("thanks", "vrm") && gameLine("rps", "cat"), "works with Math.random too");
});
