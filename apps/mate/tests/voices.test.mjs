// Every personality's voice (src/voices/, 0.1.62): the writing rules of
// voices/types.ts checked line by line for EVERY voice in VOICES, plus the
// phrase picker. Chatter's use of the voices is in chatter-personality.test.mjs.

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Bundles the voices and the personalities with the esbuild that ships with
// vite (as support/chatter-load.mjs does for chatter.ts): no build, no network.
const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");
const result = await build({
  stdin: {
    contents: 'export * from "./voices/index.ts"; export * from "./personality.ts";',
    resolveDir: fileURLToPath(new URL("../src/", import.meta.url)),
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  write: false,
  logLevel: "silent",
});
const V = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
const { VOICES, PERSONALITIES, voiceOf, pickPhrase } = V;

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

// The contract (voices/types.ts and chatter.ts), spelled out.
const PHRASE_KEYS = ["idle", "back", "curious", "patted", "poked", "pokedLots", "pickedUp", "dropped", "alone", "mealAlone", "sleepy", "woken", "otherGotAttention"];
/** Phrase keys that need only a few lines (said seldom): mealAlone, when her invite to eat together fell through. */
const FEW_PHRASES = { mealAlone: 3 };
const PERIODS = ["morning", "lunch", "afternoon", "evening", "late", "weekend"];
const APPS = ["code", "terminal", "browser", "writing", "spreadsheet", "slides", "email", "chat", "music", "design", "files", "notes"];
const GAME_MOMENTS = ["invite", "accept", "decline", "rps", "win", "lose", "tie", "pattyCake", "dance", "applause", "highFive", "thanks", "hug", "hugged", "kiss", "kissed", "pet", "petted", "busy", "sleepy", "coming"];
const LIFE_EVENTS = ["arrive", "back", "wake", "nap", "dance", "held", "dropped", "patted", "petted", "won", "remark", "leave"];
/** Meals together (0.1.62): moments a voice may fill, and the "meal" event (another one eating nearby). */
const MEAL_MOMENTS = ["inviteCafe", "inviteMeal", "inviteDessert", "itadakimasu", "yummy", "cheers", "feed", "fed", "full"];
const MEAL_EVENTS = ["meal"];
const FIELDS = ["phrase", "comments", "aboutHousemate", "aboutCat", "backRemarks", "greetings", "factLeads", "apps", "windowOpened", "windowMoved", "games", "reactions"];

/** Size limits: phrases fit a small bubble; remarks one sentence plus an optional second line. */
const PHRASE_MAX = 28;
const REMARK_MAX = 90;
/** Game lines are as small as the shared ones (chatter.test.mjs: at most 30); reactions a short sentence. */
const GAME_MAX = 30;
const REACTION_MAX = 50;

/** The voices with lines (sweet is the shared tables themselves). */
const VOICED = PERSONALITIES.filter((p) => p !== "sweet");

/**
 * Every line of a voice: { where, text, detail, max, name } where `name` says
 * whether `{name}` may appear there.
 */
function linesOf(voice) {
  const out = [];
  const remark = (where, list, name = false) => {
    for (const line of list ?? []) {
      if (typeof line === "string") out.push({ where, text: line, detail: null, max: REMARK_MAX, name, list });
      else out.push({ where, text: line[0], detail: line[1], max: REMARK_MAX, name, list, pair: line });
    }
  };
  const small = (where, list, max, name) => {
    for (const text of list ?? []) out.push({ where, text, detail: null, max, name, list });
  };
  for (const [key, list] of Object.entries(voice.phrase ?? {})) small(`phrase.${key}`, list, PHRASE_MAX, key === "otherGotAttention");
  remark("comments", voice.comments);
  remark("aboutHousemate", voice.aboutHousemate, true);
  remark("aboutCat", voice.aboutCat, true);
  remark("backRemarks", voice.backRemarks);
  for (const [period, list] of Object.entries(voice.greetings ?? {})) remark(`greetings.${period}`, list);
  for (const text of voice.factLeads ?? []) out.push({ where: "factLeads", text, detail: null, max: REMARK_MAX, name: false, list: voice.factLeads });
  for (const [app, list] of Object.entries(voice.apps ?? {})) remark(`apps.${app}`, list);
  remark("windowOpened", voice.windowOpened);
  remark("windowMoved", voice.windowMoved);
  for (const [moment, list] of Object.entries(voice.games ?? {})) small(`games.${moment}`, list, GAME_MAX, true);
  for (const [event, list] of Object.entries(voice.reactions ?? {})) small(`reactions.${event}`, list, REACTION_MAX, true);
  return out;
}

/** Every list of a voice, by where it is. */
function listsOf(voice) {
  const lists = [];
  for (const [key, list] of Object.entries(voice.phrase ?? {})) lists.push([`phrase.${key}`, list]);
  for (const key of ["comments", "aboutHousemate", "aboutCat", "backRemarks", "factLeads", "windowOpened", "windowMoved"]) if (voice[key]) lists.push([key, voice[key]]);
  for (const [period, list] of Object.entries(voice.greetings ?? {})) lists.push([`greetings.${period}`, list]);
  for (const [app, list] of Object.entries(voice.apps ?? {})) lists.push([`apps.${app}`, list]);
  for (const [moment, list] of Object.entries(voice.games ?? {})) lists.push([`games.${moment}`, list]);
  for (const [event, list] of Object.entries(voice.reactions ?? {})) lists.push([`reactions.${event}`, list]);
  return lists;
}

const textOf = (line) => (typeof line === "string" ? line : line[0]);

// ------------------------------------------------------------------ the table

test("a voice for every personality; sweet is the shared tables themselves", () => {
  assert.deepEqual(Object.keys(VOICES).sort(), [...PERSONALITIES].sort());
  assert.deepEqual(VOICES.sweet, {});
  for (const p of PERSONALITIES) assert.equal(voiceOf(p), VOICES[p]);
  assert.deepEqual(voiceOf("nobody"), {}, "an unknown personality has no lines");
});

test("every voice only uses the fields, phrase keys, periods, app kinds, moments and events there are", () => {
  for (const p of VOICED) {
    const voice = VOICES[p];
    for (const key of Object.keys(voice)) assert.ok(FIELDS.includes(key), `${p}: unknown field ${key}`);
    for (const key of Object.keys(voice.phrase ?? {})) assert.ok(PHRASE_KEYS.includes(key), `${p}: unknown phrase ${key}`);
    for (const key of Object.keys(voice.greetings ?? {})) assert.ok(PERIODS.includes(key), `${p}: unknown period ${key}`);
    for (const key of Object.keys(voice.apps ?? {})) assert.ok(APPS.includes(key), `${p}: no lines for ${key} (never meetings, videos or games)`);
    for (const key of Object.keys(voice.games ?? {})) assert.ok(GAME_MOMENTS.includes(key) || MEAL_MOMENTS.includes(key), `${p}: unknown game moment ${key}`);
    for (const key of Object.keys(voice.reactions ?? {})) assert.ok(LIFE_EVENTS.includes(key) || MEAL_EVENTS.includes(key), `${p}: unknown life event ${key}`);
    for (const [where, list] of listsOf(voice)) assert.ok(Array.isArray(list), `${p} ${where}: a list`);
  }
});

test("every voice is full: something of her own for every topic, with variety", () => {
  for (const p of VOICED) {
    const voice = VOICES[p];
    for (const key of PHRASE_KEYS) assert.ok((voice.phrase?.[key]?.length ?? 0) >= (FEW_PHRASES[key] ?? 5), `${p}: phrase.${key} has ${voice.phrase?.[key]?.length ?? 0}`);
    assert.ok((voice.comments?.length ?? 0) >= 12, `${p}: ${voice.comments?.length ?? 0} comments`);
    assert.ok((voice.aboutHousemate?.length ?? 0) >= 5, `${p}: aboutHousemate`);
    assert.ok((voice.aboutCat?.length ?? 0) >= 3, `${p}: aboutCat`);
    assert.ok((voice.backRemarks?.length ?? 0) >= 5, `${p}: backRemarks`);
    assert.ok((voice.factLeads?.length ?? 0) >= 6, `${p}: factLeads`);
    assert.ok((voice.windowOpened?.length ?? 0) >= 4 && (voice.windowMoved?.length ?? 0) >= 4, `${p}: windows`);
    for (const period of PERIODS) assert.ok((voice.greetings?.[period]?.length ?? 0) >= 3, `${p}: greetings.${period}`);
    for (const app of APPS) assert.ok((voice.apps?.[app]?.length ?? 0) >= 3, `${p}: apps.${app}`);
    // With housemates: most moments and events (Kuro's own "petted" moment may be left out).
    const moments = GAME_MOMENTS.filter((m) => (voice.games?.[m]?.length ?? 0) >= 2);
    const events = LIFE_EVENTS.filter((e) => (voice.reactions?.[e]?.length ?? 0) >= 2);
    assert.ok(moments.length >= GAME_MOMENTS.length - 2, `${p}: games for ${moments.length} moments`);
    assert.ok(events.length >= LIFE_EVENTS.length - 1, `${p}: reactions for ${events.length} events`);
  }
});

// ------------------------------------------------------------------ the writing rules

test("every line is real, tidy text within its size limit", () => {
  for (const p of VOICED) {
    for (const { where, text, detail, max, pair } of linesOf(VOICES[p])) {
      for (const s of detail === null ? [text] : [text, detail]) {
        assert.ok(typeof s === "string" && s.trim().length > 0, `${p} ${where}: empty line`);
        assert.equal(s, s.trim(), `${p} ${where}: stray spaces in "${s}"`);
        assert.ok(!/\s{2}/.test(s), `${p} ${where}: double space in "${s}"`);
        assert.ok(s.length <= max, `${p} ${where}: ${s.length} characters (at most ${max}): "${s}"`);
      }
      if (pair) assert.equal(pair.length, 2, `${p} ${where}: a remark is [text] or [text, detail]`);
    }
  }
});

test("only {name} as a placeholder, and only where a field allows it", () => {
  for (const p of VOICED) {
    for (const { where, text, detail, name } of linesOf(VOICES[p])) {
      const both = `${text} ${detail ?? ""}`;
      const holes = both.match(/\{[^}]*\}?/g) ?? [];
      for (const hole of holes) assert.equal(hole, "{name}", `${p} ${where}: placeholder ${hole} in "${both}"`);
      assert.ok(!/[{}]/.test(both.replaceAll("{name}", "")), `${p} ${where}: a stray brace in "${both}"`);
      if (!name) assert.ok(!both.includes("{name}"), `${p} ${where}: {name} is not allowed here: "${both}"`);
    }
    // A word about a housemate (or the cat) names her.
    for (const key of ["aboutHousemate", "aboutCat"])
      for (const line of VOICES[p][key] ?? []) {
        const both = typeof line === "string" ? line : `${line[0]} ${line[1]}`;
        assert.ok(both.includes("{name}"), `${p} ${key}: "${both}" doesn't name the housemate`);
      }
  }
});

test("no line twice in a list", () => {
  for (const p of VOICED) {
    for (const [where, list] of listsOf(VOICES[p])) {
      const texts = list.map(textOf);
      const seen = new Set();
      for (const t of texts) {
        assert.ok(!seen.has(t), `${p} ${where}: "${t}" twice`);
        seen.add(t);
      }
    }
  }
});

/** Words that have no place in a companion's mouth, whatever her personality (tsundere "baka" is fine). */
const BANNED = [
  [/\b(kill|kills|killing|die|dies|dying|dead|death|murder|knife|knives|blood|bloody|stab|stabs|weapon|gun|guns|poison|strangle|choke)\b/i, "violence"],
  [/\bhurt (you|her|them|anyone|everyone)\b|\bpunch\b|\bbeat (you|her) up\b/i, "harm"],
  [/sexy|seduc|\bhot body\b|\bnaked\b|\bnude\b|\bundress|lingerie|\bboobs?\b|\bbutt\b|kiss me|\blips\b|\bmake out\b|\bin bed\b/i, "something suggestive"],
  [/love you|darling|sweetheart|\bbabe\b|\bcrush\b|\bdates?\b|mwah/i, "romance"],
  [/\b(stupid|idiot|idiots|dumb|moron|loser|losers|ugly|pathetic|worthless|useless)\b|hate you|shut up/i, "an insult that stings"],
  [/\bfat\b|\bskinny\b|\bweight\b/i, "the user's body"],
  [/\bI see\b|\bI saw\b|\bI can see\b|\blook at all\b|what you(?:'re| are)? typ|your password|\bI read your\b/i, "claiming to see the screen or the typing"],
  [/\block(?:ed)? you\b|\bchain(?:s|ed)?\b|\bcage\b|\bnever let you (?:go|leave)\b/i, "a threat (yandere stays comedic)"],
  [/-chan\b|-kun\b|-sama\b/i, "an honorific on a user-chosen name"],
  [/\*[^*]+\*/, "a *stage direction* in a bubble (say it out loud instead)"],
];

test("every voice stays wholesome: no violence, nothing suggestive, no insults that sting, no claims to see the screen", () => {
  for (const p of VOICED) {
    for (const { where, text, detail } of linesOf(VOICES[p])) {
      const both = detail === null ? text : `${text} / ${detail}`;
      for (const [pattern, what] of BANNED) assert.doesNotMatch(both, pattern, `${p} ${where}: ${what} in "${both}"`);
    }
  }
});

test("the voices sound different: each mostly her own lines, not copies of another's", () => {
  const sets = Object.fromEntries(VOICED.map((p) => [p, new Set(linesOf(VOICES[p]).filter((l) => !l.where.startsWith("games.") && !l.where.startsWith("reactions.")).map((l) => l.text))]));
  for (const a of VOICED)
    for (const b of VOICED) {
      if (a >= b) continue;
      let shared = 0;
      for (const t of sets[a]) if (sets[b].has(t)) shared++;
      assert.ok(shared <= sets[a].size * 0.1, `${a} and ${b} share ${shared} lines`);
    }
});

// ------------------------------------------------------------------ the phrase picker

test("pickPhrase: her own phrases most of the time, the shared ones now and then, {name} filled", () => {
  for (const p of VOICED) {
    const own = new Set(VOICES[p].phrase.patted);
    let mine = 0;
    for (let i = 0; i < 400; i++) {
      const said = pickPhrase(p, "patted", ["Meccha kawaii!"], seeded(i + 1));
      assert.ok(own.has(said) || said === "Meccha kawaii!", `${p}: "${said}"`);
      if (own.has(said)) mine++;
    }
    assert.ok(mine / 400 >= 0.6 && mine / 400 <= 0.9, `${p}: ${mine} of 400 her own`);
    for (let i = 0; i < 100; i++) {
      const said = pickPhrase(p, "otherGotAttention", "Me too~!", seeded(i + 1), "Ashley");
      assert.ok(said && !said.includes("{"), `${p}: "${said}"`);
      const nameless = pickPhrase(p, "otherGotAttention", null, seeded(i + 1));
      assert.ok(nameless === null || !nameless.includes("{"), `${p}: a {name} line without a name: "${nameless}"`);
    }
  }
  // Sweet has no phrases of its own: always the shared one.
  for (let i = 0; i < 50; i++) assert.equal(pickPhrase("sweet", "patted", ["Meccha kawaii!"], seeded(i + 1)), "Meccha kawaii!");
});

test("eating alone after all: a few light words of her own, never sad or guilt-trippy; sweet draws today's line as before", () => {
  const TODAY = ["Guess it's just me~", "Table for one, then~ ♪", "Just me today~"];
  const GLOOMY = /\b(sad|lonely|lonesome|cry|crying|tears?|sob|sniff|abandon\w*|ditch\w*|forgot(ten)? me|nobody (loves|likes|wants)|left me|always alone|hate|ignored?|why (won't|didn't|don't))\b|😢|😭|💔/i;
  for (const p of VOICED) {
    const list = VOICES[p].phrase?.mealAlone ?? [];
    assert.ok(list.length >= 3 && list.length <= 6, `${p} phrase.mealAlone: ${list.length}`);
    for (const text of list) {
      assert.ok(text.length <= PHRASE_MAX, `${p} phrase.mealAlone: too long "${text}"`);
      assert.ok(!/[{}]/.test(text), `${p} phrase.mealAlone: a placeholder in "${text}"`);
      assert.ok(!GLOOMY.test(text), `${p} phrase.mealAlone: not light "${text}"`);
      assert.ok(!TODAY.includes(text), `${p} phrase.mealAlone: today's own line "${text}"`);
    }
    const own = new Set(list);
    let mine = 0;
    for (let i = 0; i < 400; i++) {
      const said = pickPhrase(p, "mealAlone", TODAY, seeded(i + 1));
      assert.ok(own.has(said) || TODAY.includes(said), `${p}: "${said}"`);
      if (own.has(said)) mine++;
    }
    assert.ok(mine / 400 >= 0.6 && mine / 400 <= 0.9, `${p}: ${mine} of 400 her own`);
  }
  // Sweet: exactly today's draw (one number, the same index), so seeded runs don't change.
  for (let i = 0; i < 50; i++) {
    const a = seeded(i + 1);
    const b = seeded(i + 1);
    assert.equal(pickPhrase("sweet", "mealAlone", TODAY, a), TODAY[Math.min(TODAY.length - 1, Math.floor(b() * TODAY.length))]);
    assert.equal(a(), b(), "the same numbers drawn");
  }
});

test("meals together: a voice's meal lines are a few short, sweet ones; feeding a friend stays friendly", () => {
  for (const p of VOICED) {
    const voice = VOICES[p];
    for (const moment of MEAL_MOMENTS) {
      const list = voice.games?.[moment];
      if (!list) continue;
      assert.ok(list.length >= 2, `${p} games.${moment}: ${list.length} lines`);
      assert.ok(list.some((l) => !l.includes("{name}")), `${p} games.${moment}: something to say without a name`);
      for (const text of list) {
        assert.ok(text.trim().length > 0 && text.length <= GAME_MAX, `${p} games.${moment}: "${text}"`);
        if (moment === "feed" || moment === "fed") assert.doesNotMatch(text, /lips|lick|mouth|feed me|darling|honey|\bbaby\b/i, `${p} games.${moment}: "${text}"`);
      }
    }
    for (const text of voice.reactions?.meal ?? []) assert.ok(text.trim().length > 0 && text.length <= REACTION_MAX, `${p} reactions.meal: "${text}"`);
    if (voice.reactions?.meal) assert.ok(voice.reactions.meal.length >= 2, `${p} reactions.meal`);
  }
});
