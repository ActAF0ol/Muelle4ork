// The social lines by personality (0.1.62, chatter.ts): game lines, reactions
// and chats in her personality's voice, `{name}` filled only with a name, and
// sweet (or no personality at all) exactly as before. Also the yandere, shy
// and annoying voices' own rules. Deterministic: every test seeds rand.

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");

/** Bundles a source file and imports it; `tag` gives a fresh instance (its own memory of recent lines). */
async function load(path, tag = "") {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(path, import.meta.url))],
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    write: false,
    logLevel: "silent",
  });
  const code = `${result.outputFiles[0].text}\n// ${tag}`;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
}

const C = await load("../src/chatter.ts", "main");
const { VOICES } = await load("../src/voices/index.ts", "voices");
const { CHATS, PERSONALITY_CHATS, REACTION_LINES, gameLine, reactLine, chatScript } = C;
/** The shared words a woman says about the cat who is out ({o} the cat). */
const TABLES_CAT_LINES = C.TABLES.HOUSEMATES.vrm.cat.map((l) => l[0]);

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

const PERSONALITIES = ["sweet", "spunky", "flirty", "tough", "tsundere", "yandere", "shy", "annoying"];
const OTHERS = PERSONALITIES.filter((p) => p !== "sweet");
const MINE = ["yandere", "shy", "annoying"];
const MEAL_MOMENTS = ["inviteCafe", "inviteMeal", "inviteDessert", "itadakimasu", "yummy", "cheers", "feed", "fed", "full"];
const MOMENTS = ["invite", "accept", "decline", "rps", "win", "lose", "tie", "pattyCake", "dance", "applause", "highFive", "thanks", "hug", "hugged", "kiss", "kissed", "pet", "petted", "busy", "sleepy", "coming", ...MEAL_MOMENTS];
const EVENTS = ["arrive", "back", "wake", "nap", "dance", "held", "dropped", "patted", "petted", "won", "remark", "leave", "meal"];
const CAT_SOUND = /nya|mrr|purr|mew|meow|paw/i;
const SOLO = ["wave", "shy", "stretch", "cheer", "talk", "heart", "fingerHeart", "peace", "waveBoth", "hug", "sway", "bounce", "chin", "tilt", "search", "yawn", "clap", "listen"];
const WOMAN_GESTURES = new Set([...SOLO, "wink", "blowKiss", "hairTwirl", "armsCrossed", "handsOnHips", "flex", "fidget", "stare", "pout", "pester", "tapFoot"]);
const CAT_GESTURES = new Set([...SOLO, "groom", "knead", "slowBlink", "loaf", "headBump"]);
const MOODS = new Set(["neutral", "happy", "surprised", "angry", "sleepy", "relaxed", "sad"]);

const BANNED = [
  [/blush/i, "blushing"],
  [/\byou(?:'|’)?re (?:so |the |extra |super |really |very )?cut(?:e|er|est)\b|\byou are (?:so |the )?cut(?:e|er|est)\b/i, "calling someone cute"],
  [/\bdates?\b/i, "a date"],
  [/mwah/i, "mwah"],
  [/-chan\b/i, "-chan"],
  [/\bI see\b/i, "I see"],
  [/\blook at all\b/i, "look at all"],
  [/love you|darling|sweetheart|honey|kiss me|crush\b|sexy|lips/i, "romance"],
  [/\*[^*]+\*/, "a *stage direction*"],
  [/knife|knives|blood|\bkill|\bdie\b|\bdead\b|\bhurt|\bstab|weapon|threat|\block you|\bchains?\b|\bcage|revenge/i, "anything dark"],
  [/\bstupid|\bdumb\b|\bidiot|\bugly\b|shut up|hate you|\blosers?\b|\bboring/i, "a mean word"],
  [/watching you|your screen says|you typed|you wrote to/i, "a claim about the user or the screen"],
];

function assertClean(text, where) {
  for (const [pattern, what] of BANNED) assert.doesNotMatch(text, pattern, `${where}: ${what} in "${text}"`);
}

const textOf = (line) => (typeof line === "string" ? line : line[0]);
const detailOf = (line) => (typeof line === "string" ? null : line[1]);

// ------------------------------------------------------------------ game lines

test("game lines: sweet (and no personality) exactly as before; the cat ignores a personality", () => {
  for (const moment of MOMENTS)
    for (let seed = 1; seed <= 40; seed++) {
      const before = gameLine(moment, "vrm", seeded(seed));
      assert.equal(gameLine(moment, "vrm", seeded(seed), "sweet"), before, `${moment}: sweet`);
      assert.equal(gameLine(moment, "vrm", seeded(seed), "sweet", "Ashley"), before, `${moment}: sweet with a name`);
      assert.equal(gameLine(moment, "vrm", seeded(seed), undefined, "Ashley"), before, `${moment}: no personality`);
      for (const p of OTHERS) assert.equal(gameLine(moment, "cat", seeded(seed), p, "Lizzy"), gameLine(moment, "cat", seeded(seed)), `cat ${moment} ${p}`);
    }
  assert.equal(gameLine("dance", "vrm", () => 0.5, "nope"), gameLine("dance", "vrm", () => 0.5), "an unknown personality: the shared line");
});

test("game lines: her voice's line about 70 % of the time, the shared one otherwise", () => {
  for (const p of OTHERS) {
    const games = VOICES[p].games ?? {};
    for (const moment of MOMENTS) {
      const own = (games[moment] ?? []).filter((l) => !l.includes("{name}"));
      const shared = new Set([...Array(100)].map((_, i) => gameLine(moment, "vrm", () => i / 100)));
      let mine = 0;
      const n = 400;
      for (let seed = 1; seed <= n; seed++) {
        const line = gameLine(moment, "vrm", seeded(seed * 7 + moment.length), p);
        assert.ok(typeof line === "string" && line.trim().length > 0 && !line.includes("{"), `${p} ${moment}: "${line}"`);
        if (own.includes(line) && !shared.has(line)) mine += 1;
        else assert.ok(shared.has(line) || own.includes(line), `${p} ${moment}: "${line}" from nowhere`);
      }
      if (own.length && own.every((l) => !shared.has(l))) assert.ok(mine / n > 0.55 && mine / n < 0.85, `${p} ${moment}: ${mine} of ${n} her own`);
      if (!own.length) assert.equal(mine, 0);
    }
  }
});

test("game lines: {name} is the partner's name, and lines with it are skipped without one", () => {
  for (const p of OTHERS) {
    const games = VOICES[p].games ?? {};
    for (const moment of MOMENTS) {
      const named = (games[moment] ?? []).filter((l) => l.includes("{name}"));
      const without = new Set();
      const withName = new Set();
      for (let seed = 1; seed <= 300; seed++) {
        without.add(gameLine(moment, "vrm", seeded(seed), p));
        without.add(gameLine(moment, "vrm", seeded(seed), p, "   "));
        withName.add(gameLine(moment, "vrm", seeded(seed), p, "Ashley"));
      }
      for (const line of without) assert.ok(!line.includes("{") && !line.includes("Ashley"), `${p} ${moment}: "${line}"`);
      for (const line of withName) assert.ok(!line.includes("{"), `${p} ${moment}: "${line}"`);
      if (named.length) assert.ok([...withName].some((l) => l.includes("Ashley")), `${p} ${moment}: the name never came`);
    }
  }
  // A yandere asking Lizzy to play, by name.
  const asks = new Set([...Array(200)].map((_, i) => gameLine("invite", "vrm", seeded(i + 1), "yandere", "Lizzy")));
  assert.ok(asks.has("Lizzy~ play with me~?"), [...asks].join(" / "));
});

// ------------------------------------------------------------------ reactions

const LIZZY = { kind: "vrm", name: "Lizzy" };
const CHLOE = { kind: "vrm", name: "Chloe" };
const KURO = { kind: "cat", name: "Kuro" };

test("reactions: sweet (and the cat, whatever it's given) exactly as before", async () => {
  const a = await load("../src/chatter.ts", "react-a");
  const b = await load("../src/chatter.ts", "react-b");
  const c = await load("../src/chatter.ts", "react-c");
  for (const event of EVENTS)
    for (const [me, other] of [[LIZZY, CHLOE], [LIZZY, KURO], [KURO, CHLOE]])
      for (let seed = 1; seed <= 30; seed++) {
        const wall = new Date(2026, 11, 16, 7 + (seed % 15), 0);
        const before = a.reactLineAt(event, me, other, null, seeded(seed), wall);
        const sweet = b.reactLineAt(event, { ...me, personality: "sweet" }, { ...other, personality: "yandere" }, null, seeded(seed), wall);
        assert.equal(sweet, before, `${event} ${me.name}: sweet`);
        if (me.kind === "cat") assert.equal(c.reactLineAt(event, { ...me, personality: "annoying" }, other, null, seeded(seed), wall), before, `${event}: the cat`);
        else c.reactLineAt(event, me, other, null, seeded(seed), wall);
      }
});

test("reactions: her voice's word most of the time, with the other one's name; still quiet now and then", () => {
  for (const p of OTHERS) {
    const reactions = VOICES[p].reactions ?? {};
    for (const event of EVENTS) {
      for (const other of [CHLOE, KURO]) {
        // Her own words (a line the shared table has too is left to the shared table).
        const shared = new Set(REACTION_LINES[event][other.kind === "cat" ? "vc" : "vv"].map((l) => l.split("{o}").join(other.name)));
        const own = new Set((reactions[event] ?? []).map((l) => l.split("{name}").join(other.name)).filter((l) => !shared.has(l)));
        let quiet = 0;
        let mine = 0;
        let said = 0;
        let last = null;
        const rand = seeded(EVENTS.indexOf(event) * 31 + p.length + other.name.length);
        for (let i = 0; i < 300; i++) {
          const line = reactLine(event, { ...LIZZY, personality: p }, other, null, rand);
          if (line === null) {
            quiet += 1;
            continue;
          }
          said += 1;
          assert.ok(line.trim().length > 0 && !line.includes("{"), `${p} ${event}: "${line}"`);
          if (MINE.includes(p)) assert.ok(line.length <= 52, `${p} ${event}: too long "${line}"`);
          if (own.has(line)) {
            mine += 1;
            if (own.size > 1) assert.notEqual(line, last, `${p} ${event}: "${line}" twice in a row`);
          }
          last = line;
        }
        assert.ok(quiet >= 30 && quiet <= 95, `${p} ${event}: quiet ${quiet} of 300`);
        if (own.size) assert.ok(mine / said > 0.55 && mine / said < 0.85, `${p} ${event} about ${other.name}: ${mine} of ${said} her own`);
        if (!own.size) assert.equal(mine, 0);
      }
    }
  }
  // The yandere's jealous word about a pat, by name.
  const pouts = new Set([...Array(300)].map((_, i) => reactLine("patted", { ...LIZZY, personality: "yandere" }, CHLOE, null, seeded(i))).filter(Boolean));
  assert.ok(pouts.has("Don't look at Chloe~ ♡"), [...pouts].join(" / "));
  // Without a name: a friendly stand-in, never a placeholder.
  for (let i = 0; i < 100; i++) assert.doesNotMatch(reactLine("arrive", { ...LIZZY, personality: "shy" }, { kind: "vrm", name: " " }, null, seeded(i)) ?? "", /\{|undefined/);
});

// ------------------------------------------------------------------ chats

const fillChat = (text, a, b) => text.replace(/\{a\}/g, a).replace(/\{b\}/g, b);
/** Which template a script came from (by its filled lines). */
function templateOf(script, a, b) {
  const said = script.map((l) => l.text).join("\n");
  return [...CHATS, ...PERSONALITY_CHATS].find((c) => c.lines.map(([t]) => fillChat(t, a.name, b.name)).join("\n") === said);
}
const fits = (c, pa, pb) => !!c.who && (!c.who.a || c.who.a.includes(pa)) && (!c.who.b || c.who.b.includes(pb));

test("personality chats: well formed, short, valid gestures, cat sounds for the cat, wholesome", () => {
  assert.ok(Array.isArray(PERSONALITY_CHATS) && PERSONALITY_CHATS.length >= 40, `${PERSONALITY_CHATS.length} chats`);
  for (const chat of CHATS) assert.equal(chat.who, undefined, `${chat.id}: today's chats are for anyone`);
  const ids = [...CHATS, ...PERSONALITY_CHATS].map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, "chat ids are unique");
  for (const chat of PERSONALITY_CHATS) {
    assert.ok(["vv", "vc", "cv"].includes(chat.pair), `${chat.id}: ${chat.pair}`);
    assert.ok(chat.who && (chat.who.a || chat.who.b), `${chat.id}: names who it's for`);
    for (const side of ["a", "b"]) {
      const list = chat.who[side];
      if (!list) continue;
      assert.ok(list.length > 0 && list.every((p) => PERSONALITIES.includes(p)), `${chat.id}: ${side} ${list}`);
      const cat = (side === "a" ? chat.pair[0] : chat.pair[1]) === "c";
      assert.ok(!cat, `${chat.id}: the cat has no personality`);
    }
    assert.ok(!fits(chat, "sweet", "sweet"), `${chat.id}: two sweet ones keep today's chats`);
    assert.ok(chat.lines.length >= 3 && chat.lines.length <= 6, `${chat.id}: ${chat.lines.length} lines`);
    chat.lines.forEach(([text, gesture, mood], i) => {
      const cat = chat.pair[i % 2] === "c";
      assert.ok(text.trim().length > 0 && !text.includes("|") && !/\{(?![ab]\})/.test(text), `${chat.id}: "${text}"`);
      assert.ok(text.length <= 46, `${chat.id}: too long (${text.length}) "${text}"`);
      assert.ok((cat ? CAT_GESTURES : WOMAN_GESTURES).has(gesture), `${chat.id}: gesture ${gesture}`);
      assert.ok(MOODS.has(mood), `${chat.id}: mood ${mood}`);
      if (mood === "angry") assert.equal(gesture, "pout", `${chat.id}: an angry face only for a pout`);
      if (cat) assert.match(text, CAT_SOUND, `${chat.id}: the cat says "${text}"`);
      if (cat) assert.doesNotMatch(text, /\{[ab]\}/, `${chat.id}: the cat doesn't use names`);
      assertClean(text, chat.id);
    });
  }
  const usesNames = PERSONALITY_CHATS.filter((c) => c.lines.some(([text], i) => c.pair[i % 2] === "v" && /\{[ab]\}/.test(text))).length;
  assert.ok(usesNames / PERSONALITY_CHATS.length >= 0.8, `${usesNames} chats use a name`);
});

test("personality chats: at least two with anyone for every personality, and the duos", () => {
  for (const p of OTHERS) {
    const anyone = PERSONALITY_CHATS.filter((c) => c.pair === "vv" && ((c.who.a?.includes(p) && !c.who.b) || (c.who.b?.includes(p) && !c.who.a)));
    assert.ok(anyone.length >= 2, `${p}: ${anyone.length} chats with anyone`);
  }
  const duo = (pair, a, b) => PERSONALITY_CHATS.some((c) => c.pair === pair && fits(c, a, b));
  for (const [a, b] of [
    ["tsundere", "sweet"],
    ["sweet", "tsundere"],
    ["yandere", "sweet"],
    ["sweet", "yandere"],
    ["spunky", "tough"],
    ["tough", "spunky"],
    ["flirty", "shy"],
    ["shy", "flirty"],
    ["annoying", "tough"],
    ["tough", "annoying"],
    ["annoying", "shy"],
    ["shy", "annoying"],
  ])
    assert.ok(duo("vv", a, b), `${a} + ${b}`);
  assert.ok(duo("vc", "yandere", "sweet") && duo("cv", "sweet", "yandere"), "Kuro and a yandere");
  assert.ok(duo("vc", "tough", "sweet") && duo("cv", "sweet", "tough"), "Kuro and a tough one");
});

test("chats: sweet ones (and no personality) exactly as before", async () => {
  const a = await load("../src/chatter.ts", "chat-a");
  const b = await load("../src/chatter.ts", "chat-b");
  const rain = { app: null, battery: null, weather: { temperature: 18, unit: "C", condition: "rain", day: true, high: null, low: null } };
  const pairs = [
    [LIZZY, CHLOE],
    [LIZZY, KURO],
    [KURO, CHLOE],
    [KURO, KURO],
  ];
  for (let seed = 1; seed <= 200; seed++) {
    const [x, y] = pairs[seed % pairs.length];
    const context = seed % 3 ? null : rain;
    const wall = new Date(2026, 11, 16, seed % 24, 10);
    const before = a.chatScriptAt(x, y, context, seeded(seed), wall);
    // Sweet women, and cats given a personality (which they ignore).
    const sx = { ...x, personality: x.kind === "cat" ? "yandere" : "sweet" };
    const sy = { ...y, personality: y.kind === "cat" ? "tough" : "sweet" };
    assert.deepEqual(b.chatScriptAt(sx, sy, context, seeded(seed), wall), before, `seed ${seed}`);
  }
});

test("chats: theirs about 60 % of the time when one fits, always one that fits who they are", async () => {
  const cases = [
    ["yandere", "sweet", "vv"],
    ["sweet", "tsundere", "vv"],
    ["annoying", "tough", "vv"],
    ["shy", "flirty", "vv"],
    ["tough", "sweet", "vc"],
    ["sweet", "yandere", "cv"],
    ["spunky", "tough", "vv"],
  ];
  for (const [pa, pb, pair] of cases) {
    const m = await load("../src/chatter.ts", `fit-${pa}-${pb}-${pair}`);
    const a = pair[0] === "c" ? KURO : { ...LIZZY, personality: pa };
    const b = pair[1] === "c" ? KURO : { ...CHLOE, personality: pb };
    const myA = pair[0] === "c" ? "sweet" : pa;
    const myB = pair[1] === "c" ? "sweet" : pb;
    let theirs = 0;
    const seen = new Set();
    const n = 300;
    for (let seed = 1; seed <= n; seed++) {
      const script = m.chatScriptAt(a, b, null, seeded(seed), new Date(2026, 11, 16, 14, 0));
      const t = templateOf(script, a, b);
      assert.ok(t, `${pa}+${pb}: a chat from nowhere: ${script.map((l) => l.text).join(" / ")}`);
      assert.equal(t.pair, pair);
      if (t.who) {
        assert.ok(fits(t, myA, myB), `${pa}+${pb}: ${t.id} is for ${JSON.stringify(t.who)}`);
        theirs += 1;
        seen.add(t.id);
      }
      script.forEach((line, i) => assert.equal(line.who, i % 2));
    }
    assert.ok(theirs / n > 0.45 && theirs / n < 0.75, `${pa}+${pb}: ${theirs} of ${n} theirs`);
    const fitting = PERSONALITY_CHATS.filter((c) => c.pair === pair && fits(c, myA, myB) && !c.when).length;
    assert.equal(seen.size, fitting, `${pa}+${pb}: ${seen.size} of ${fitting} fitting chats came`);
  }
  // A sweet one starting with a tsundere never gets the tsundere-starts chat.
  const m = await load("../src/chatter.ts", "order");
  for (let seed = 1; seed <= 200; seed++) {
    const t = templateOf(m.chatScript({ ...LIZZY, personality: "sweet" }, { ...CHLOE, personality: "tsundere" }, null, seeded(seed)), LIZZY, CHLOE);
    assert.notEqual(t?.id, "tsun-sweet-hair");
  }
});

// ------------------------------------------------------------------ meals together

test("meals: shared lines for every meal moment, short and varied; cat sounds for Kuro; feeding stays friendly", () => {
  for (const kind of ["vrm", "cat"])
    for (const moment of MEAL_MOMENTS) {
      const seen = new Set([...Array(400)].map((_, i) => gameLine(moment, kind, () => i / 400)));
      assert.ok(seen.size >= 5 && seen.size <= 6, `${kind} ${moment}: ${seen.size} lines`);
      for (const text of seen) {
        assert.ok(text.trim().length > 0 && text.length <= 30, `${kind} ${moment}: "${text}"`);
        assert.ok(!/[{}]/.test(text), `${kind} ${moment}: "${text}"`);
        if (kind === "cat") assert.match(text, CAT_SOUND, `Kuro ${moment}: "${text}"`);
        if (moment === "feed" || moment === "fed") assert.doesNotMatch(text, /lips|mouth|feed me|darling|honey|\bbaby\b/i, `${kind} ${moment}: "${text}"`);
        assertClean(text, `${kind} ${moment}`);
      }
      // Seeded, too, and with Math.random.
      for (let seed = 1; seed <= 30; seed++) assert.ok(seen.has(gameLine(moment, kind, seeded(seed))));
    }
  // The words a meal is made of.
  const all = (moment) => [...new Set([...Array(400)].map((_, i) => gameLine(moment, "vrm", () => i / 400)))].join(" ");
  assert.match(all("itadakimasu"), /Itadakimasu/);
  assert.match(all("yummy"), /Oishii/);
  assert.match(all("cheers"), /Kanpai/);
  assert.match(all("feed"), /aaah/i);
  assert.match(all("full"), /Gochisousama/);
  assert.ok(gameLine("inviteDessert", "vrm") && gameLine("full", "cat"));
});

test("meals: each personality's own meal lines, about 70 % of the time, the partner by name", () => {
  for (const p of MINE)
    for (const moment of MEAL_MOMENTS) {
      const own = VOICES[p].games[moment];
      const said = [...Array(400)].map((_, i) => gameLine(moment, "vrm", seeded(i + 11), p, "Ashley"));
      const mine = said.filter((l) => own.some((o) => o.split("{name}").join("Ashley") === l)).length;
      assert.ok(mine / said.length > 0.55 && mine / said.length < 0.85, `${p} ${moment}: ${mine} of ${said.length} her own`);
      assert.ok(said.every((l) => !l.includes("{")), `${p} ${moment}`);
    }
  const invites = new Set([...Array(300)].map((_, i) => gameLine("inviteCafe", "vrm", seeded(i), "yandere", "Lizzy")));
  assert.ok(invites.has("Lizzy~ tea with me~?"), [...invites].join(" / "));
  assert.ok([...Array(300)].some((_, i) => gameLine("yummy", "vrm", seeded(i), "annoying") === "A bite? Can I? Can I?"));
  assert.ok([...Array(300)].some((_, i) => gameLine("itadakimasu", "vrm", seeded(i), "shy") === "U-um… itadakimasu…"));
  // Kuro is Kuro at the table too.
  for (let i = 0; i < 50; i++) assert.equal(gameLine("feed", "cat", seeded(i), "yandere", "Lizzy"), gameLine("feed", "cat", seeded(i)));
});

test("meals: a word when another one sits down to eat, for every personality and the cat", () => {
  const pairs = [
    [LIZZY, CHLOE],
    [LIZZY, KURO],
    [KURO, CHLOE],
    [KURO, { kind: "cat", name: "Tama" }],
  ];
  for (const p of PERSONALITIES)
    for (const [me, other] of pairs) {
      if (me.kind === "cat" && p !== "sweet") continue;
      const speaker = me.kind === "cat" ? me : { ...me, personality: p };
      const rand = seeded(p.length * 13 + other.name.length);
      const said = [];
      let quiet = 0;
      for (let i = 0; i < 200; i++) {
        const line = reactLine("meal", speaker, other, null, rand);
        if (line === null) {
          quiet += 1;
          continue;
        }
        assert.ok(line.trim().length > 0 && line.length <= 52 && !/[{}]/.test(line), `${p} ${me.name}→${other.name}: "${line}"`);
        if (me.kind === "cat") assert.match(line, CAT_SOUND, `${me.name}: "${line}"`);
        assertClean(line, `${p} meal`);
        said.push(line);
      }
      assert.ok(quiet >= 20 && quiet <= 60, `${p} ${me.name}→${other.name}: quiet ${quiet} of 200`);
      assert.ok(new Set(said).size >= 3, `${p} ${me.name}→${other.name}: ${new Set(said).size} lines`);
      for (let i = 1; i < said.length; i++) assert.notEqual(said[i], said[i - 1], `${p}: "${said[i]}" twice in a row`);
      if (me.kind !== "cat" && (p === "sweet" || MINE.includes(p))) assert.ok(said.filter((l) => l.includes(other.name)).length / said.length >= 0.3, `${p} ${me.name}→${other.name}: by name`);
    }
  // The shared ones, and a pout from the yandere.
  const sweet = new Set([...Array(200)].map((_, i) => reactLine("meal", LIZZY, CHLOE, null, seeded(i))).filter(Boolean));
  assert.ok(sweet.has("Save me a bite, Chloe~!") && sweet.has("Ooh, that looks yummy, Chloe~!"), [...sweet].join(" / "));
  const yan = new Set([...Array(300)].map((_, i) => reactLine("meal", { ...LIZZY, personality: "yandere" }, CHLOE, null, seeded(i))).filter(Boolean));
  assert.ok(yan.has("Eating without me, Chloe~? Hmph~"), [...yan].join(" / "));
  const cat = new Set([...Array(200)].map((_, i) => reactLine("meal", KURO, CHLOE, null, seeded(i))).filter(Boolean));
  assert.ok(cat.has("Mrrp? Sniff sniff~"), [...cat].join(" / "));
});

// ------------------------------------------------------------------ a word about a housemate

test("her own words about a housemate: lines about the women only about a woman, about Kuro only about the cat", () => {
  const { Chatter } = C;
  const start = new Date(2026, 11, 16, 9, 0, 0);
  const KURO_OUT = [{ kind: "cat", name: "Kuro" }];
  const ASHLEY_OUT = [{ kind: "vrm", name: "Ashley" }];
  /** Her comments over a few hours at the chattiest, with `others` out. */
  const comments = (personality, others, seed) => {
    const chatter = new Chatter("vrm", "Lizzy", 0, seeded(seed), personality);
    const said = [];
    for (let t = 0; t <= 4 * 3600; t++) {
      const remark = chatter.next({
        now: t,
        wall: new Date(start.getTime() + t * 1000),
        settings: { talk: true, chattiness: 1, appAware: true },
        context: null,
        activeFor: 0,
        idle: 2,
        typing: false,
        canSpeak: true,
        company: 1,
        others,
      });
      if (remark?.topic === "comment") said.push(remark);
    }
    return said;
  };
  const filled = (list, name) => new Set((list ?? []).flatMap((l) => (typeof l === "string" ? [l] : l)).map((t) => t.split("{name}").join(name)));
  for (const p of OTHERS) {
    const voice = VOICES[p];
    // Only Kuro out: never a line written about a woman; her own lines about the cat now and then.
    const aboutWomenAsKuro = filled(voice.aboutHousemate, "Kuro");
    const withKuro = comments(p, KURO_OUT, 3 + p.length);
    for (const r of withKuro) {
      assert.ok(!aboutWomenAsKuro.has(r.text) && !aboutWomenAsKuro.has(r.detail ?? ""), `${p} said about Kuro: "${r.text}" / "${r.detail}"`);
    }
    const aboutKuro = filled(voice.aboutCat, "Kuro");
    const sharedKuro = new Set(TABLES_CAT_LINES.map((t) => t.split("{o}").join("Kuro")));
    const kuroLines = withKuro.filter((r) => r.text.includes("Kuro"));
    assert.ok(kuroLines.length >= 5, `${p}: ${kuroLines.length} words about Kuro`);
    for (const r of kuroLines) assert.ok(aboutKuro.has(r.text) || sharedKuro.has(r.text), `${p}: "${r.text}" about Kuro is neither hers for the cat nor a shared cat line`);
    if (aboutKuro.size) assert.ok(kuroLines.some((r) => aboutKuro.has(r.text)), `${p}: none of her own words about Kuro`);
    // Only Ashley out: never a line written about the cat.
    const aboutCatAsAshley = filled(voice.aboutCat, "Ashley");
    const withAshley = comments(p, ASHLEY_OUT, 5 + p.length);
    for (const r of withAshley) assert.ok(!aboutCatAsAshley.has(r.text) && !aboutCatAsAshley.has(r.detail ?? ""), `${p} said about Ashley: "${r.text}"`);
    assert.ok(withAshley.some((r) => filled(voice.aboutHousemate, "Ashley").has(r.text)), `${p}: none of her own words about Ashley`);
  }
});

// ------------------------------------------------------------------ the yandere, shy and annoying voices

test("yandere, shy and annoying voices: every field, short, varied, placeholders only where allowed, wholesome", () => {
  const TALKY = ["code", "terminal", "browser", "writing", "spreadsheet", "slides", "email", "chat", "music", "design", "files", "notes"];
  const PERIODS = ["morning", "lunch", "afternoon", "evening", "late", "weekend"];
  const PHRASES = ["idle", "back", "curious", "patted", "poked", "pokedLots", "pickedUp", "dropped", "alone", "sleepy", "woken", "otherGotAttention"];
  const noPlaceholder = (text, where, nameOk) => {
    const rest = nameOk ? text.split("{name}").join("") : text;
    assert.ok(!/[{}]/.test(rest), `${where}: a placeholder in "${text}"`);
  };
  for (const p of MINE) {
    const v = VOICES[p];
    for (const key of [...PHRASES, "mealAlone"]) {
      const list = v.phrase?.[key] ?? [];
      const [few, many] = key === "mealAlone" ? [3, 6] : [5, 14];
      assert.ok(list.length >= few && list.length <= many, `${p} phrase.${key}: ${list.length}`);
      assert.equal(new Set(list).size, list.length, `${p} phrase.${key}: repeats`);
      for (const text of list) {
        assert.ok(text.length <= 28, `${p} phrase.${key}: too long "${text}"`);
        noPlaceholder(text, `${p} phrase.${key}`, key === "otherGotAttention");
        assertClean(text, `${p} phrase.${key}`);
      }
    }
    const remarks = (where, list, min, max, nameOk = false, needsName = false) => {
      assert.ok(list && list.length >= min && list.length <= max, `${p} ${where}: ${list?.length}`);
      assert.equal(new Set(list.map(textOf)).size, list.length, `${p} ${where}: repeats`);
      for (const line of list) {
        const text = textOf(line);
        const detail = detailOf(line);
        assert.ok(text.length > 0 && text.length <= 90, `${p} ${where}: "${text}"`);
        if (detail !== null) assert.ok(detail.length > 0 && detail.length <= 90, `${p} ${where}: "${detail}"`);
        for (const t of [text, detail ?? ""]) {
          noPlaceholder(t, `${p} ${where}`, nameOk);
          assertClean(t, `${p} ${where}`);
        }
        if (needsName) assert.ok(text.includes("{name}"), `${p} ${where}: no name in "${text}"`);
      }
    };
    remarks("comments", v.comments, 12, 24);
    remarks("aboutHousemate", v.aboutHousemate, 6, 24, true, true);
    remarks("aboutCat", v.aboutCat, 3, 8, true, true);
    remarks("backRemarks", v.backRemarks, 6, 24);
    remarks("windowOpened", v.windowOpened, 4, 14);
    remarks("windowMoved", v.windowMoved, 4, 14);
    for (const period of PERIODS) remarks(`greetings.${period}`, v.greetings?.[period], 3, 6);
    for (const app of TALKY) remarks(`apps.${app}`, v.apps?.[app], 3, 6);
    for (const app of ["meeting", "video", "game"]) assert.equal(v.apps?.[app], undefined, `${p}: quiet in ${app}`);
    assert.ok(v.factLeads.length >= 6, `${p} factLeads`);
    for (const lead of v.factLeads) {
      assert.ok(lead.length <= 28, `${p} factLead "${lead}"`);
      noPlaceholder(lead, `${p} factLeads`, false);
      assertClean(lead, `${p} factLeads`);
    }
    for (const moment of MOMENTS) {
      const list = v.games?.[moment] ?? [];
      assert.ok(list.length >= 3 && list.length <= 6, `${p} games.${moment}: ${list.length}`);
      assert.ok(list.filter((l) => !l.includes("{name}")).length >= 2, `${p} games.${moment}: lines without a name too`);
      for (const text of list) {
        assert.ok(text.length <= 28, `${p} games.${moment}: too long "${text}"`);
        noPlaceholder(text, `${p} games.${moment}`, true);
        assertClean(text, `${p} games.${moment}`);
      }
    }
    for (const text of v.games.rps) assert.match(text, /rock|jan|ken|pon/i, `${p}: a chant, "${text}"`);
    for (const event of EVENTS) {
      const list = v.reactions?.[event] ?? [];
      assert.ok(list.length >= 3 && list.length <= 6, `${p} reactions.${event}: ${list.length}`);
      for (const text of list) {
        assert.ok(text.length <= 40, `${p} reactions.${event}: too long "${text}"`);
        noPlaceholder(text, `${p} reactions.${event}`, true);
        assertClean(text, `${p} reactions.${event}`);
      }
      assert.ok(list.some((l) => l.includes("{name}")), `${p} reactions.${event}: never by name`);
    }
    for (const event of ["wake"]) for (const text of v.reactions[event]) assert.doesNotMatch(text, /morning|ohayo/i, `${p}: "${text}" at any hour`);
  }
  // Who they are, in a word or two.
  const all = (p) => JSON.stringify(VOICES[p]);
  assert.match(all("yandere"), /You're mine~ ♡/);
  assert.match(all("yandere"), /Don't look at \{name\}~ ♡/);
  assert.match(all("shy"), /U-um…/);
  assert.match(all("annoying"), /Hey\. Hey\. Hey\./);
  assert.match(all("annoying"), /Are you done yet\?/);
});
