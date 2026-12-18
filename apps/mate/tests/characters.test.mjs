// The built-in characters' scripts (src/characters/, 0.1.63): every writing
// rule of characters/types.ts checked line by line for every script, plus the
// table by id. Chatter's use of the scripts is at the end of this file.
//
// Run alone: npx tsc -p tests && node --test tests/characters.test.mjs

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Bundles the scripts and the voices with the esbuild that ships with vite (as
// support/chatter-load.mjs does for chatter.ts): no build, no network.
const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");
const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const result = await build({
  stdin: {
    contents: 'export * from "./characters/index.ts"; export { VOICES } from "./voices/index.ts";',
    resolveDir: SRC,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  write: false,
  logLevel: "silent",
});
const C = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
const { SCRIPTS, scriptOf, CHARACTER_IDS, WOMAN_CHAT_GESTURES, CAT_CHAT_GESTURES, CHAT_MOODS, VOICES } = C;

// ------------------------------------------------------------------ the contract

/** The writer's name for each character: chat ids start with it ("lizzy-chloe-stargazing"). */
const PREFIX = { cutegirl: "lizzy", chloe: "chloe", plu: "ashley", kuro: "kuro" };
const NAMES = { cutegirl: "Lizzy", chloe: "Chloe", plu: "Ashley", kuro: "Kuro" };
const WOMEN = ["cutegirl", "chloe", "plu"];
const CAT = "kuro";

const PHRASE_MAX = 28;
const REMARK_MAX = 90;
const CHAT_LINE_MAX = 80;
const CHAT_LINES = [3, 6];
const MIN = { phrases: 70, remarks: 150, total: 220, about: 10 };
/** Chats per pair, counted across every file: two women, and a woman with the cat. */
const PAIR_MIN = { women: 18, cat: 8 };

const textOf = (line) => (typeof line === "string" ? line : line[0]);
const detailOf = (line) => (typeof line === "string" ? null : line[1]);
const pairKey = (x, y) => [x, y].sort().join("+");
const isCat = (id) => id === CAT;

/** A chat line's parts, as chatter's line() reads "text|gesture|mood". */
function parse(spec) {
  const parts = spec.split("|");
  return { parts, text: parts[0], gesture: parts[1] || "talk", mood: parts[2] || "happy" };
}

/**
 * Every line of every script: { id, where, text, detail, max, holes } where
 * `holes` are the placeholders allowed there. Chat lines carry `speaker` (who
 * says it) and `chat` (the chat).
 */
function allLines() {
  const out = [];
  for (const id of CHARACTER_IDS) {
    const s = SCRIPTS[id];
    if (!s) continue;
    (s.phrases ?? []).forEach((text, i) => out.push({ id, where: `phrases[${i}]`, text, detail: null, max: PHRASE_MAX, holes: [], speaker: id }));
    (s.remarks ?? []).forEach((line, i) => out.push({ id, where: `remarks[${i}]`, text: textOf(line), detail: detailOf(line), max: REMARK_MAX, holes: [], speaker: id, pair: line }));
    for (const [other, list] of Object.entries(s.about ?? {}))
      (list ?? []).forEach((line, i) => out.push({ id, where: `about.${other}[${i}]`, text: textOf(line), detail: detailOf(line), max: REMARK_MAX, holes: ["{name}"], speaker: id, about: other, pair: line }));
    for (const chat of s.chats ?? [])
      (chat.lines ?? []).forEach((spec, i) => {
        const { text } = parse(spec);
        const speaker = i % 2 === 0 ? chat.a : chat.b;
        out.push({ id, where: `chats "${chat.id}" line ${i + 1}`, text, detail: null, max: CHAT_LINE_MAX, holes: ["{a}", "{b}"], speaker, chat, spec });
      });
  }
  return out;
}

const where = (l) => `${PREFIX[l.id]}.ts ${l.where}`;

/** Every chat of every file: { file, chat }. */
function allChats() {
  const out = [];
  for (const id of CHARACTER_IDS) for (const chat of SCRIPTS[id]?.chats ?? []) out.push({ file: id, chat });
  return out;
}

/** Sentences in a backstory: a run of text ending in . ! ? or … (and maybe a closing quote or bracket). */
function sentences(text) {
  return (text.trim().match(/[.!?…]+["'”’)\]]*(?=\s|$)/g) ?? []).length;
}

// ------------------------------------------------------------------ lines already said elsewhere

/** Every string literal in a TypeScript source (comments skipped), and the text part of "text|gesture|mood" ones. */
function literals(source) {
  const out = new Set();
  const add = (s) => {
    if (s.trim().length < 4) return;
    out.add(s);
    if (s.includes("|")) out.add(s.split("|")[0]);
  };
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i];
    if (c === "/" && source[i + 1] === "/") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && source[i + 1] === "*") {
      const e = source.indexOf("*/", i + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      let s = "";
      while (j < n && source[j] !== c) {
        if (source[j] === "\\") {
          const next = source[j + 1];
          if (next === "u") {
            s += String.fromCharCode(parseInt(source.slice(j + 2, j + 6), 16));
            j += 6;
          } else {
            s += next === "n" ? "\n" : next;
            j += 2;
          }
          continue;
        }
        if (c !== "`" && source[j] === "\n") break;
        s += source[j];
        j++;
      }
      add(s);
      i = j + 1;
      continue;
    }
    i++;
  }
  return out;
}

/** Lines of chatter.ts and of every voice, so the characters say something new. */
const ELSEWHERE = (() => {
  const set = literals(readFileSync(`${SRC}chatter.ts`, "utf8"));
  for (const f of readdirSync(`${SRC}voices`)) if (f.endsWith(".ts") && f !== "types.ts" && f !== "index.ts") for (const s of literals(readFileSync(`${SRC}voices/${f}`, "utf8"))) set.add(s);
  // And the voices' lines as loaded (in case a file builds some).
  const walk = (v) => {
    if (typeof v === "string") set.add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(VOICES);
  return set;
})();

// ------------------------------------------------------------------ wholesome

/** Words that have no place in a companion's mouth (as in voices.test.mjs, fitted to stories about baking, stars and games). */
const BANNED = [
  [/\b(kill|kills|killed|killing|die|dies|died|dying|dead|death|murder\w*|blood|bloody|stab\w*|weapons?|guns?|poison\w*|strangle\w*|choke\w*|corpse|grave)\b/i, "violence"],
  [/\bhurt (you|her|them|anyone|everyone)\b|\bpunch(es|ed)?\b|\bbeat (you|her|them) up\b|\bslap\w*\b/i, "harm"],
  [/sexy|seduc|\bhot body\b|\bnaked\b|\bnude\b|\bundress|lingerie|\bboobs?\b|\bbutt\b|\bkiss\w*\b|\blips\b|\bmake out\b|\bstrip\b/i, "something suggestive"],
  [/\blove you\b(?! (all|guys|both|two|lots))|darling|sweetheart|\bbabe\b|\bcrush on\b|\bon a date\b|\bdate night\b|\bdating\b|\bgirlfriend\b|\bboyfriend\b|\bmarry\b|mwah/i, "romance (between them: friendship only)"],
  [/\b(stupid|idiot|idiots|dumb|moron|loser|losers|ugly|pathetic|worthless|useless|freak|weirdo)\b|hate you|shut up/i, "an insult that stings"],
  [/\bfat\b|\bskinny\b|\bweight\b|\bdiet\b/i, "someone's body"],
  [/\bdrunk\b|\bhangover\b|\bbooze\b|\bbeer\b|\bvodka\b|\bwhisk(e)?y\b/i, "drinking"],
  [/what you(?:'re| are)? typ|your password|\bI read your\b|your (messages|emails|tabs|chats)\b|what's on (your|the) screen|window titles?/i, "claiming to see the screen or the typing"],
  [/\block(?:ed)? you\b|\bchain(?:s|ed)?\b|\bcage\b|\bnever let you (?:go|leave)\b/i, "a threat"],
  [/-chan\b|-kun\b|-sama\b/i, "an honorific on a name the user may change"],
  [/\*[^*]+\*/, "a *stage direction* in a bubble (say it out loud instead)"],
  [/\b(Starbucks|Nintendo|PlayStation|Xbox|Discord|Twitch|YouTube|Netflix|Minecraft|Pok[eé]mon|Sanrio|Hello Kitty|Spotify|TikTok|Instagram|Twitter|Google|Photoshop|Disney|Ghibli|Totoro|Pikachu|Mario|Zelda|Sailor Moon|Hogwarts)\b/, "a brand or someone else's character"],
];

// ------------------------------------------------------------------ the table

test("a script for every built-in character, by id; none for anyone else", () => {
  assert.deepEqual([...CHARACTER_IDS].sort(), ["chloe", "cutegirl", "kuro", "plu"]);
  assert.deepEqual(Object.keys(SCRIPTS).sort(), [...CHARACTER_IDS].sort());
  for (const id of CHARACTER_IDS) {
    assert.equal(scriptOf(id), SCRIPTS[id], `scriptOf("${id}")`);
    assert.equal(SCRIPTS[id].id, id, `${PREFIX[id]}.ts: id is "${SCRIPTS[id].id}", not "${id}"`);
    assert.equal(SCRIPTS[id].name, NAMES[id], `${PREFIX[id]}.ts: name`);
  }
  for (const nobody of [undefined, null, "", "custom", "my-waifu.vrm", "toString", "__proto__", "constructor", "Lizzy"]) assert.equal(scriptOf(nobody), null, `scriptOf(${JSON.stringify(nobody)})`);
});

test("every script has the fields there are, each a list", () => {
  const FIELDS = ["id", "name", "backstory", "phrases", "remarks", "about", "chats"];
  for (const id of CHARACTER_IDS) {
    const s = SCRIPTS[id];
    for (const key of Object.keys(s)) assert.ok(FIELDS.includes(key), `${PREFIX[id]}.ts: unknown field ${key}`);
    for (const key of ["phrases", "remarks", "chats"]) assert.ok(Array.isArray(s[key]), `${PREFIX[id]}.ts: ${key} is a list`);
    assert.ok(s.about && typeof s.about === "object", `${PREFIX[id]}.ts: about`);
    for (const [other, list] of Object.entries(s.about)) {
      assert.ok(CHARACTER_IDS.includes(other) && other !== id, `${PREFIX[id]}.ts: about.${other} (only the other characters' ids)`);
      assert.ok(Array.isArray(list), `${PREFIX[id]}.ts: about.${other} is a list`);
    }
  }
});

test("every backstory: 3 to 6 sentences of plain text", () => {
  const problems = [];
  for (const id of CHARACTER_IDS) {
    const story = SCRIPTS[id].backstory ?? "";
    const n = sentences(story);
    if (n < 3 || n > 6) problems.push(`${PREFIX[id]}.ts: backstory has ${n} sentences (3 to 6)`);
    if (story !== story.trim() || /\s{2}/.test(story)) problems.push(`${PREFIX[id]}.ts: backstory has stray spaces`);
    if (/[{}|]/.test(story)) problems.push(`${PREFIX[id]}.ts: a placeholder or | in the backstory`);
    if (story.length > 900) problems.push(`${PREFIX[id]}.ts: backstory is ${story.length} characters (at most 900)`);
  }
  assert.deepEqual(problems, []);
});

// ------------------------------------------------------------------ how many

test("enough lines: ≥ 70 phrases, ≥ 150 remarks, ≥ 220 together, ≥ 10 about each housemate (the writers' targets)", () => {
  const problems = [];
  for (const id of CHARACTER_IDS) {
    const s = SCRIPTS[id];
    const p = s.phrases?.length ?? 0;
    const r = s.remarks?.length ?? 0;
    if (p < MIN.phrases) problems.push(`${PREFIX[id]}.ts: ${p} phrases (at least ${MIN.phrases})`);
    if (r < MIN.remarks) problems.push(`${PREFIX[id]}.ts: ${r} remarks (at least ${MIN.remarks})`);
    if (p + r < MIN.total) problems.push(`${PREFIX[id]}.ts: ${p + r} phrases + remarks (at least ${MIN.total})`);
    for (const other of CHARACTER_IDS) {
      if (other === id) continue;
      const n = s.about?.[other]?.length ?? 0;
      if (n < MIN.about) problems.push(`${PREFIX[id]}.ts: ${n} about.${other} (${NAMES[other]}; at least ${MIN.about})`);
    }
  }
  assert.deepEqual(problems, []);
});

test("enough chats: ≥ 18 for each two women, ≥ 8 for each woman and the cat, counted across every file", () => {
  const count = {};
  for (const { chat } of allChats()) count[pairKey(chat.a, chat.b)] = (count[pairKey(chat.a, chat.b)] ?? 0) + 1;
  const problems = [];
  for (let i = 0; i < WOMEN.length; i++)
    for (let j = i + 1; j < WOMEN.length; j++) {
      const n = count[pairKey(WOMEN[i], WOMEN[j])] ?? 0;
      if (n < PAIR_MIN.women) problems.push(`${NAMES[WOMEN[i]]} and ${NAMES[WOMEN[j]]}: ${n} chats (at least ${PAIR_MIN.women})`);
    }
  for (const w of WOMEN) {
    const n = count[pairKey(w, CAT)] ?? 0;
    if (n < PAIR_MIN.cat) problems.push(`${NAMES[w]} and Kuro: ${n} chats (at least ${PAIR_MIN.cat})`);
  }
  assert.deepEqual(problems, []);
});

// ------------------------------------------------------------------ the writing rules

test("every line is real, tidy text within its size limit", () => {
  const problems = [];
  for (const l of allLines()) {
    for (const s of l.detail === null ? [l.text] : [l.text, l.detail]) {
      if (typeof s !== "string" || s.trim().length === 0) {
        problems.push(`${where(l)}: empty line`);
        continue;
      }
      if (s !== s.trim()) problems.push(`${where(l)}: stray spaces in "${s}"`);
      if (/\s{2}/.test(s)) problems.push(`${where(l)}: double space in "${s}"`);
      if (s.length > l.max) problems.push(`${where(l)}: ${s.length} characters (at most ${l.max}): "${s}"`);
      if (!l.chat && s.includes("|")) problems.push(`${where(l)}: a | in "${s}" (only chat lines have gesture|mood)`);
    }
    if (l.pair && typeof l.pair !== "string" && l.pair.length !== 2) problems.push(`${where(l)}: a remark is "text" or ["text", "detail"]`);
  }
  assert.deepEqual(problems, []);
});

test("placeholders: {name} only in about, {a}/{b} only in chats, nothing else; no names written out where a placeholder fits", () => {
  const problems = [];
  for (const l of allLines()) {
    const both = `${l.text} ${l.detail ?? ""}`;
    for (const hole of both.match(/\{[^}]*\}?/g) ?? []) if (!l.holes.includes(hole)) problems.push(`${where(l)}: placeholder ${hole} is not allowed here: "${both.trim()}"`);
    let rest = both;
    for (const h of l.holes) rest = rest.split(h).join("");
    if (/[{}]/.test(rest)) problems.push(`${where(l)}: a stray brace in "${both.trim()}"`);
    if (l.about) {
      const name = NAMES[l.about];
      if (new RegExp(`\\b${name}\\b`).test(both)) problems.push(`${where(l)}: writes "${name}" out; use {name}: "${both.trim()}"`);
    }
    if (l.chat) {
      // The two who talk are {a} and {b}, never written out; and nobody says her own name.
      for (const who of [l.chat.a, l.chat.b]) {
        const name = NAMES[who];
        if (new RegExp(`\\b${name}\\b`).test(l.text)) problems.push(`${where(l)}: writes "${name}" out; use ${who === l.chat.a ? "{a}" : "{b}"}: "${l.text}"`);
      }
      const own = l.speaker === l.chat.a ? "{a}" : "{b}";
      if (l.text.includes(own)) problems.push(`${where(l)}: ${NAMES[l.speaker]} says her own name (${own}); the other one is ${own === "{a}" ? "{b}" : "{a}"}: "${l.text}"`);
    }
  }
  assert.deepEqual(problems, []);
});

test("chats: unique kebab-case ids starting with the writer's character, two different characters, 3 to 6 lines, valid hours", () => {
  const problems = [];
  const seen = new Map();
  for (const { file, chat } of allChats()) {
    const at = `${PREFIX[file]}.ts chat "${chat.id}"`;
    if (typeof chat.id !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)+$/.test(chat.id)) problems.push(`${at}: id is not kebab-case`);
    else if (!chat.id.startsWith(`${PREFIX[file]}-`)) problems.push(`${at}: id must start with "${PREFIX[file]}-"`);
    if (seen.has(chat.id)) problems.push(`${at}: id also used in ${PREFIX[seen.get(chat.id)]}.ts`);
    seen.set(chat.id, file);
    if (!CHARACTER_IDS.includes(chat.a) || !CHARACTER_IDS.includes(chat.b)) problems.push(`${at}: a/b must be character ids (${chat.a}, ${chat.b})`);
    if (chat.a === chat.b) problems.push(`${at}: a and b are the same`);
    if (chat.a !== file && chat.b !== file) problems.push(`${at}: ${NAMES[file]} isn't in it (a: ${chat.a}, b: ${chat.b})`);
    const n = chat.lines?.length ?? 0;
    if (n < CHAT_LINES[0] || n > CHAT_LINES[1]) problems.push(`${at}: ${n} lines (3 to 6)`);
    if (chat.hours !== undefined) {
      const [from, to] = chat.hours;
      const ok = chat.hours.length === 2 && [from, to].every((h) => Number.isInteger(h) && h >= 0 && h <= 24) && from !== to;
      if (!ok) problems.push(`${at}: hours ${JSON.stringify(chat.hours)} (two whole hours 0 to 24, from ≠ to)`);
    }
    for (const key of Object.keys(chat)) if (!["id", "a", "b", "lines", "hours"].includes(key)) problems.push(`${at}: unknown field ${key}`);
  }
  assert.deepEqual(problems, []);
});

test("chat lines: \"text|gesture|mood\" with a gesture for the speaker's kind and a mood there is", () => {
  const problems = [];
  for (const l of allLines()) {
    if (!l.chat) continue;
    const { parts, gesture, mood } = parse(l.spec);
    if (parts.length > 3) problems.push(`${where(l)}: too many | in "${l.spec}"`);
    const gestures = isCat(l.speaker) ? CAT_CHAT_GESTURES : WOMAN_CHAT_GESTURES;
    if (!gestures.includes(gesture)) problems.push(`${where(l)}: ${NAMES[l.speaker]} can't use gesture "${gesture}" (${isCat(l.speaker) ? "CAT" : "WOMAN"}_CHAT_GESTURES): "${l.spec}"`);
    if (!CHAT_MOODS.includes(mood)) problems.push(`${where(l)}: mood "${mood}" is not in CHAT_MOODS: "${l.spec}"`);
  }
  assert.deepEqual(problems, []);
});

test("Kuro is a cat: every line of hers has a short meaning in parentheses", () => {
  const problems = [];
  for (const l of allLines()) {
    if (l.speaker !== CAT) continue;
    if (!/\([^()]*[A-Za-z][^()]*\)/.test(l.text)) problems.push(`${where(l)}: no (meaning) in "${l.text}"`);
    if (l.detail !== null && /[A-Za-z]/.test(l.detail) && !/\([^()]+\)/.test(`${l.text} ${l.detail}`)) problems.push(`${where(l)}: no (meaning) in "${l.detail}"`);
  }
  assert.deepEqual(problems, []);
});

test("no line twice: not within a script, not across scripts, not one chatter.ts or a voice already says", () => {
  assert.ok(ELSEWHERE.size > 2000 && ELSEWHERE.has("Okay, okay… omurice then!"), "chatter.ts and the voices were read");
  const problems = [];
  const seen = new Map();
  for (const l of allLines()) {
    for (const s of l.detail === null ? [l.text] : [l.text, l.detail]) {
      if (typeof s !== "string" || !s.trim()) continue;
      if (seen.has(s)) problems.push(`${where(l)}: "${s}" is also ${seen.get(s)}`);
      else seen.set(s, where(l));
      if (ELSEWHERE.has(s)) problems.push(`${where(l)}: "${s}" is already a line in chatter.ts or a voice`);
    }
  }
  assert.deepEqual(problems, []);
});

test("every script stays wholesome: no violence, nothing suggestive, no insults that sting, no claims to see the screen, no brands", () => {
  const problems = [];
  for (const l of allLines()) {
    const both = l.detail === null ? l.text : `${l.text} / ${l.detail}`;
    for (const [pattern, what] of BANNED) if (pattern.test(both)) problems.push(`${where(l)}: ${what} in "${both}"`);
  }
  for (const id of CHARACTER_IDS) for (const [pattern, what] of BANNED) if (pattern.test(SCRIPTS[id].backstory ?? "")) problems.push(`${PREFIX[id]}.ts backstory: ${what}`);
  assert.deepEqual(problems, []);
});

// ------------------------------------------------------------------ in the chatter (0.1.63)

/** Bundles chatter.ts (with the scripts) and imports it; `tag` gives a fresh instance (its own memory of recent chats). */
async function loadChatter(tag) {
  const built = await build({
    entryPoints: [`${SRC}chatter.ts`],
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    write: false,
    logLevel: "silent",
  });
  return import(`data:text/javascript;base64,${Buffer.from(`${built.outputFiles[0].text}\n// ${tag}`).toString("base64")}`);
}
const Ch = await loadChatter("main");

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

const kindOf = (id) => (isCat(id) ? "cat" : "vrm");
/** A built-in character as the chats know her. */
const speaker = (id, more = {}) => ({ kind: kindOf(id), name: NAMES[id], id, ...more });
/** The characters whose script has lines in `field` yet (the writers fill them in). */
const withLines = (field) => CHARACTER_IDS.filter((id) => (SCRIPTS[id][field]?.length ?? 0) > 0);
/** Every line any script has (texts and details), to tell a character line from the rest. */
const SCRIPT_TEXTS = new Set(allLines().flatMap((l) => (l.detail === null ? [l.text] : [l.text, l.detail])));
/** A Wednesday, 09:00 local time. */
const WEDNESDAY_9 = new Date(2026, 11, 16, 9, 0, 0);

test("a deck: every line once before any comes again, a new order each round, never the last line first", () => {
  const items = Array.from({ length: 37 }, (_, i) => `line ${i}`);
  for (const seed of [1, 2, 3]) {
    const deck = new Ch.Deck(items, seeded(seed));
    let last = null;
    const rounds = [];
    for (let round = 0; round < 6; round++) {
      const order = [];
      for (let i = 0; i < items.length; i++) {
        const x = deck.draw();
        if (i === 0 && last !== null) assert.notEqual(x, last, `seed ${seed}: round ${round} opens with the line just said`);
        order.push(x);
        last = x;
      }
      assert.equal(new Set(order).size, items.length, `seed ${seed}: round ${round} repeats a line`);
      rounds.push(order.join());
    }
    assert.ok(new Set(rounds).size >= 5, `seed ${seed}: the rounds are shuffled anew`);
  }
  const one = new Ch.Deck(["only"], seeded(1));
  for (let i = 0; i < 3; i++) assert.equal(one.draw(), "only");
});

test("her idle phrases: about half from her script, every one before any comes again; each window shuffles her own way", () => {
  const ids = withLines("phrases");
  assert.ok(ids.length > 0, "a script with phrases");
  for (const id of ids) {
    const phrases = SCRIPTS[id].phrases;
    const c = new Ch.Chatter(kindOf(id), NAMES[id], 0, seeded(1), "sweet", id);
    for (let round = 0; round < 2; round++) {
      const got = phrases.map(() => c.scriptPhrase(() => 0));
      assert.equal(new Set(got).size, phrases.length, `${NAMES[id]}: round ${round} repeats a phrase`);
      for (const p of got) assert.ok(phrases.includes(p), `${NAMES[id]}: "${p}" is not hers`);
    }
    assert.equal(c.scriptPhrase(() => 0.999), null, "a voice's or a shared phrase the rest of the time");
    const r = seeded(9);
    let mine = 0;
    for (let i = 0; i < 2000; i++) if (c.scriptPhrase(r) !== null) mine++;
    assert.ok(mine >= 850 && mine <= 1150, `${NAMES[id]}: ${mine} of 2000 from her script`);
    // Another window (or another run) deals another order.
    const firsts = (index, when) => {
      const w = new Ch.Chatter(kindOf(id), NAMES[id], index, seeded(1), "sweet", id);
      w.next({ now: 0, wall: when, settings: { talk: false, chattiness: 0.35, appAware: true }, context: null, activeFor: 0, idle: 2, typing: false, canSpeak: true, company: 1 });
      return Array.from({ length: 8 }, () => w.scriptPhrase(() => 0)).join("|");
    };
    assert.notEqual(firsts(0, WEDNESDAY_9), firsts(1, WEDNESDAY_9), `${NAMES[id]}: two windows deal the same order`);
    assert.notEqual(firsts(0, WEDNESDAY_9), firsts(0, new Date(2026, 11, 17, 9, 0, 0)), `${NAMES[id]}: every run deals the same order`);
  }
});

test("her little thoughts: about half from her script, all of them before any comes again", () => {
  const ids = withLines("remarks");
  assert.ok(ids.length > 0, "a script with remarks");
  for (const id of ids) {
    for (const personality of ["sweet", "tsundere"]) {
      const mine = new Set(SCRIPTS[id].remarks.map(textOf));
      const c = new Ch.Chatter(kindOf(id), NAMES[id], 0, seeded(2), personality, id);
      const said = [];
      const n = 3000;
      for (let i = 0; i < n; i++) {
        const r = c.commentRemark({ others: [] });
        assert.equal(r.topic, "comment");
        if (mine.has(r.text)) said.push(r);
      }
      assert.ok(said.length >= n * 0.42 && said.length <= n * 0.58, `${NAMES[id]} (${personality}): ${said.length} of ${n} from her script`);
      const first = said.slice(0, mine.size).map((r) => r.text);
      assert.equal(new Set(first).size, Math.min(mine.size, first.length), `${NAMES[id]}: a remark again before all of them came up`);
      // A remark's detail comes along with it.
      for (const r of said.slice(0, 50)) {
        const line = SCRIPTS[id].remarks.find((l) => textOf(l) === r.text);
        assert.equal(r.detail, detailOf(line));
      }
    }
  }
});

test("a word about a housemate: her script's own lines about that one most of the time, {name} filled; none about a stranger", () => {
  let checked = 0;
  for (const id of CHARACTER_IDS) {
    for (const other of CHARACTER_IDS) {
      const lines = SCRIPTS[id].about?.[other] ?? [];
      if (other === id || lines.length === 0) continue;
      checked++;
      const name = other === "plu" ? "Ashley-Rose" : NAMES[other]; // the name as the user set it
      const about = new Set(lines.map((l) => textOf(l).split("{name}").join(name)));
      const run = (others, seed = 3) => {
        const c = new Ch.Chatter(kindOf(id), NAMES[id], 0, seeded(seed), "sweet", id);
        let hits = 0;
        for (let i = 0; i < 3000; i++) {
          const r = c.commentRemark({ others });
          assert.ok(!r.text.includes("{") && !(r.detail ?? "").includes("{"), `${NAMES[id]}: a hole in "${r.text}"`);
          if (about.has(r.text)) hits++;
        }
        return hits / 3000;
      };
      // A housemate 35 % of the time, her script's words about her 60 % of those.
      const share = run([{ kind: kindOf(other), name, id: other }]);
      assert.ok(share >= 0.15 && share <= 0.27, `${NAMES[id]} about ${NAMES[other]}: ${share}`);
      // Someone else with that name (a custom character, no id, or the wrong kind) gets none of them.
      assert.equal(run([{ kind: kindOf(other), name, id: "user-1" }]), 0);
      assert.equal(run([{ kind: kindOf(other), name }]), 0);
      assert.equal(run([{ kind: isCat(other) ? "vrm" : "cat", name, id: other }]), 0);
    }
  }
  assert.ok(checked > 0, "a script with words about a housemate");
});

/** The character chats by their lines as said with the built-in names ({a}/{b} are the chat's own a and b, whoever starts). */
const CHAT_BY_TEXT = new Map();
for (const { chat } of allChats()) {
  const fill = (s) => s.split("{a}").join(NAMES[chat.a]).split("{b}").join(NAMES[chat.b]);
  CHAT_BY_TEXT.set(chat.lines.map((spec) => fill(parse(spec).text)).join("\n"), chat);
}
const inHours = (chat, hour) => !chat.hours || (chat.hours[0] <= chat.hours[1] ? hour >= chat.hours[0] && hour < chat.hours[1] : hour >= chat.hours[0] || hour < chat.hours[1]);

test("chats: their own about 55 % of the time, for the right two in either order, each line said by the right one, at the right hours", () => {
  let pairs = 0;
  for (const x of CHARACTER_IDS)
    for (const y of CHARACTER_IDS) {
      if (x === y) continue;
      const theirs = allChats().filter(({ chat }) => pairKey(chat.a, chat.b) === pairKey(x, y));
      if (theirs.length === 0) continue;
      pairs++;
      let fitting = 0;
      let own = 0;
      for (let seed = 1; seed <= 400; seed++) {
        const hour = seed % 24;
        const lines = Ch.chatScriptAt(speaker(x), speaker(y), null, seeded(seed), new Date(2026, 11, 16, hour, 20));
        assert.ok(lines.length >= 2 && lines.length <= 6, `${x}+${y} seed ${seed}: ${lines.length} lines`);
        if (theirs.some(({ chat }) => inHours(chat, hour))) fitting++;
        const chat = CHAT_BY_TEXT.get(lines.map((l) => l.text).join("\n"));
        if (!chat) continue;
        own++;
        assert.equal(pairKey(chat.a, chat.b), pairKey(x, y), `${x} and ${y} got "${chat.id}"`);
        assert.ok(inHours(chat, hour), `"${chat.id}" at ${hour}:20 (hours ${chat.hours})`);
        lines.forEach((l, i) => {
          const by = i % 2 === 0 ? chat.a : chat.b;
          assert.equal(l.who, by === x ? 0 : 1, `"${chat.id}" line ${i + 1} is ${NAMES[by]}'s (${NAMES[x]} started)`);
          const { gesture, mood } = parse(chat.lines[i]);
          assert.equal(l.gesture, gesture);
          assert.equal(l.mood, mood);
          assert.ok(l.seconds > 0);
        });
      }
      assert.ok(own >= fitting * 0.42 && own <= fitting * 0.68, `${NAMES[x]} starting with ${NAMES[y]}: ${own} of their own in ${fitting}`);
    }
  assert.ok(pairs > 0, "some character chats");
});

test("chats: the same one of theirs doesn't come right back", async () => {
  const fresh = await loadChatter("recent");
  for (const [x, y] of [["cutegirl", "chloe"], ["plu", "cutegirl"], ["chloe", "plu"], ["kuro", "cutegirl"]]) {
    const ids = [];
    for (let seed = 1; ids.length < 30 && seed < 2000; seed++) {
      const [s, o] = seed % 2 ? [x, y] : [y, x];
      const chat = CHAT_BY_TEXT.get(fresh.chatScriptAt(speaker(s), speaker(o), null, seeded(seed), new Date(2026, 11, 16, 15, 0)).map((l) => l.text).join("\n"));
      if (chat) ids.push(chat.id);
    }
    const fit = allChats().filter(({ chat }) => pairKey(chat.a, chat.b) === pairKey(x, y) && inHours(chat, 15)).length;
    if (fit < 5) continue;
    for (let i = 0; i + 3 <= ids.length; i++) assert.equal(new Set(ids.slice(i, i + 3)).size, 3, `${x}+${y}: ${ids.slice(i, i + 3)}`);
  }
});

test("a custom character, or none with an id, never gets character lines: her chats and remarks exactly as before", async () => {
  // Chats: the same draws as speakers without ids, from two fresh instances.
  const a = await loadChatter("custom-a");
  const b = await loadChatter("custom-b");
  const cases = [
    [speaker("cutegirl", { id: "user-1" }), speaker("chloe", { id: "user-2" })],
    [speaker("cutegirl"), speaker("chloe", { id: "user-2" })],
    [speaker("kuro", { id: "user-3" }), speaker("plu")],
    [speaker("plu", { kind: "cat" }), speaker("kuro")], // an id on the wrong kind
    [speaker("chloe"), speaker("chloe")], // the same character twice
  ];
  for (let seed = 1; seed <= 300; seed++) {
    const [x, y] = cases[seed % cases.length];
    const bare = (s) => ({ kind: s.kind, name: s.name });
    const wall = new Date(2026, 11, 16, seed % 24, 5);
    const lines = b.chatScriptAt(x, y, null, seeded(seed), wall);
    assert.deepEqual(lines, a.chatScriptAt(bare(x), bare(y), null, seeded(seed), wall), `seed ${seed}`);
    for (const l of lines) assert.ok(!SCRIPT_TEXTS.has(l.text), `seed ${seed}: "${l.text}" is a character line`);
  }
  // Remarks and phrases: a custom id (or a built-in id on the wrong kind) talks exactly as no id.
  const input = (t, start) => ({
    now: t,
    wall: new Date(start.getTime() + t * 1000),
    settings: { talk: true, chattiness: 0.9, appAware: true },
    context: { app: ["code", "browser", "notes"][Math.floor(t / 1800) % 3], weather: { temperature: 18, unit: "C", condition: "clear", day: true, high: 21, low: 12 }, battery: null },
    activeFor: t % 7200,
    idle: t % 3600 < 400 ? 400 : 2,
    typing: false,
    canSpeak: true,
    company: 3,
    others: [speaker("chloe"), speaker("kuro")],
    windowsOpened: Math.floor(t / 900),
    windowMoved: Math.floor(t / 1300),
  });
  for (const [kind, id] of [["vrm", "user-abc"], ["vrm", undefined], ["vrm", "kuro"], ["cat", "cutegirl"], ["cat", "user-cat"]]) {
    let draws = 0;
    const counted = (r) => () => {
      draws++;
      return r();
    };
    const plain = new Ch.Chatter(kind, "Mia", 0, seeded(11), "spunky");
    const custom = new Ch.Chatter(kind, "Mia", 0, counted(seeded(11)), "spunky", id);
    for (let t = 0; t <= 3 * 3600; t++) {
      const want = plain.next(input(t, WEDNESDAY_9));
      const got = custom.next(input(t, WEDNESDAY_9));
      assert.deepEqual(got, want, `${kind} ${id} at ${t}`);
      if (got) assert.ok(!SCRIPT_TEXTS.has(got.text), `${kind} ${id}: "${got.text}" is a character line`);
    }
    const before = draws;
    assert.equal(custom.scriptPhrase(), null);
    assert.equal(draws, before, "no draw for a phrase she doesn't have");
  }
});

test("on the desktop: each window's character id reaches her chatter and her chats; custom characters keep today's lines", async () => {
  const { world: W } = await import("./support/load.mjs");
  const run = async (ids) => {
    const g = new W.Group({
      screens: [W.screen(0, 0, 1920, 1080)],
      members: [
        { name: "Lizzy", id: ids[0], chatter: "real" },
        { name: "Chloe", id: ids[1], chatter: "real" },
        { kind: "cat", name: "Kuro", id: ids[2], chatter: "real" },
      ],
      settings: { talk: true, chattiness: 1, activity: 1 },
      seed: 5,
    });
    await g.start([
      { screen: 0, across: 0.25 },
      { screen: 0, across: 0.5 },
      { screen: 0, across: 0.75 },
    ]);
    await g.settle();
    for (const w of g.worlds) w.context({ app: "code", weather: { temperature: 18, unit: "C", condition: "clear", day: true, high: 21, low: 12 }, battery: null });
    await g.run(1500, (t) => {
      if (Math.floor(t * 30) % 30 === 0) for (const w of g.worlds) w.desktop.emit("idle", 2);
    });
    g.assertClean();
    return g.worlds.flatMap((w) => w.fx.lines);
  };
  const built = await run(["cutegirl", "chloe", "kuro"]);
  const own = built.filter((l) => SCRIPT_TEXTS.has(l.text));
  assert.ok(own.length > 0, `none of ${built.length} lines is a character's own`);
  const custom = await run(["user-1", "user-2", "user-3"]);
  assert.ok(custom.length > 0, "they talk");
  for (const l of custom) assert.ok(!SCRIPT_TEXTS.has(l.text), `a custom character said "${l.text}"`);
});
