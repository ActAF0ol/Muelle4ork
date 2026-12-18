// Games and moments between companions (0.1.60): the messages they send each
// other through the mate process, the plan two of them play together, and
// the session that gets them there. Pure: no DOM, no timers. The brain feeds
// it the wall clock (the same for every companion on the machine) and the
// messages, and acts on what it decides through `SocialHost`.
//
// A game, start to end:
//   A → B  invite {game, meet}     A picked B, the game and two spots side by side
//   B → A  accept | decline        B walks to her spot (A too, once accepted)
//   B → A  ready                   B stands at her spot (A knows when she does)
//   A → B  go {start, plan}        both play the plan from the shared start time
//   either cancel {why}            picked up, asked to nap, typing, …
// Crossed invites (both ask each other at once): the lower index's invite wins.

import type { Context, Peer, SocialMessage } from "./desktop";
import { chatScript, type GameMoment, type Kind, type Speaker } from "./chatter";
import { makeMealTable, mealDishes, type Place } from "./meal/geometry";
import type { Personality } from "./personality";
import {
  CHEEK_KISS_AT,
  CHEERS_CLINK,
  DANCES,
  DANCE_BPM,
  DANCE_PHRASE_BEATS,
  EMBRACE_BACK,
  EMBRACE_FRONT,
  FEED_AT,
  KISS_GIVER,
  KISS_RECEIVER,
  MEALS,
  MEAL_CAT_OFFSET,
  MEAL_GAP,
  PAIR_GAMES,
  RPS_REVEAL,
  type Contact,
  type Dance,
  type Game,
  type Gesture,
  type HandItem,
  type Meal,
  type MealTable,
  type Mood,
} from "./types";

/**
 * The games (types.ts GAMES); hug, kiss and pet from 0.1.61. A meal
 * together (0.1.62) runs as a session too, but is not on the play menu.
 */
export type GameKind = Game | "meal";

/** Seconds of one dance (or pat-a-cake) phrase. */
export const PHRASE_SECONDS = (DANCE_PHRASE_BEATS * 60) / DANCE_BPM;

/** How long an invite waits for an answer, ms. */
export const INVITE_WAIT = 3000;
/** How long both have to reach their spots once accepted, ms. */
export const MEET_WAIT = 15000;
/** The same when one of them comes over from another monitor, ms. */
export const FAR_WAIT = 45000;
/** The shared start is this far after "go", ms: time for the message to arrive. */
export const START_LEAD = 900;
/** The longest plan accepted, seconds. */
const LONGEST_PLAN = 120;
/** The longest line of text in a plan, characters (the message must stay under 4 KiB). */
const LONGEST_TEXT = 160;

/** What one of them does during a step of the plan. */
export interface Act {
  g: Gesture;
  /** The gesture's variant (the hand for "rps"). */
  v?: number;
  m?: Mood;
  /** A game moment, said in her own words (`gameLine`). */
  say?: GameMoment;
  /** A line of her own (a chat). */
  text?: string;
  /** Seconds into the step when the line shows. */
  at?: number;
  /** Seconds the line shows (to the end of the step when left out). */
  for?: number;
  /** Music notes now and then (dances). */
  note?: boolean;
  /** The same gesture goes on from the step before (its time keeps running: a hand stays shown). */
  cont?: boolean;
  /** Hearts over her now and then (a hug, the cat purring). */
  heart?: boolean;
  /** Seconds into the step when one heart pops (the peck on the cheek). */
  pop?: number;
  /** She is drawn in front of her partner for this step (her window raised). */
  raise?: boolean;
  /** What she holds for this step at a meal (0.1.62): drawn in her hand by the meal layer, and not on the table. */
  item?: HandItem;
}

export interface PlanStep {
  /** Seconds. */
  d: number;
  /** The one who invited first, then the one invited. */
  a: [Act, Act];
}

export interface Plan {
  game: GameKind;
  steps: PlanStep[];
  /** A meal's plan (0.1.62): what is served. The table stands between the two spots of the meet. */
  meal?: Meal;
}

/** Where two of them play: two spots side by side on one floor or ledge, screen pixels. */
export interface Meet {
  on: "floor" | "ledge";
  screen: number;
  /** The ledge's window, 0 on the floor. */
  window: number;
  /** The support's top (their feet). */
  y: number;
  /** The inviter's spot and the invited one's. */
  x0: number;
  x1: number;
  /**
   * On a ledge: the window's top edge (its two ends) as it was where x0 and x1
   * were set. Each window lines the spots up with the edge it sees, so a move
   * heard before or after the invite comes out the same in both.
   */
  edge?: { left: number; right: number };
}

export type Phase = "inviting" | "meeting" | "starting" | "playing";

export interface Session {
  id: string;
  game: GameKind;
  /** 0 invited the other, 1 was invited. */
  role: 0 | 1;
  partner: number;
  meet: Meet;
  phase: Phase;
  /** Wall ms when the phase began. */
  since: number;
  readyMe: boolean;
  readyThem: boolean;
  /** Wall ms the plan starts (from "starting"). */
  start: number;
  plan: Plan | null;
  /** The plan's length, seconds. */
  length: number;
  /** How long they have to reach their spots, ms (longer when one comes from another monitor). */
  wait: number;
  /** The user picked this partner and game from the menu. */
  picked: boolean;
  /** A meal of her own after the one she asked said no: she said so, so its opening line stays quiet. */
  told?: boolean;
}

/** How a companion plays along: the brain. */
export interface SocialHost {
  /** Wall-clock ms, the same for every companion on this machine. */
  now(): number;
  send(to: number, message: SocialMessage): void;
  /**
   * Whether she would play this game with that companion now, there
   * (`picked` from the user's menu: then, if she can't, she says why). Also
   * asked, for her answer only, when a picked invite finds her busy in a game.
   */
  willPlay(game: GameKind, from: number, meet: Meet, picked: boolean): boolean;
  /** Sets off to her spot; false when she cannot get there. */
  goTo(meet: Meet, role: 0 | 1): boolean;
  /** An invite's spots, lined up with where she knows its window to be (before anything else looks at them). */
  settle?(meet: Meet): void;
  /** The plan to play (asked of the inviter once both are ready). */
  plan(game: GameKind, partner: number): Plan | null;
  /** The session is over: `why` is "done" when the plan played to its end. */
  ended(why: string, session: Session): void;
}

// ------------------------------------------------------------------ checks

// Every gesture, mood and moment by name, so a plan from another window is
// checked against them (and the compiler keeps the lists complete).
const GESTURES: Record<Gesture, true> = {
  none: true,
  wave: true,
  pat: true,
  reach: true,
  shy: true,
  stretch: true,
  cheer: true,
  talk: true,
  heart: true,
  fingerHeart: true,
  peace: true,
  waveBoth: true,
  hug: true,
  sway: true,
  bounce: true,
  kick: true,
  chin: true,
  tilt: true,
  search: true,
  yawn: true,
  danceStep: true,
  danceSpin: true,
  danceWave: true,
  danceHop: true,
  danceIdol: true,
  danceRobot: true,
  pattyCake: true,
  rps: true,
  highFive: true,
  clap: true,
  listen: true,
  embrace: true,
  cheekKiss: true,
  petCat: true,
  purr: true,
  wink: true,
  blowKiss: true,
  hairTwirl: true,
  armsCrossed: true,
  handsOnHips: true,
  flex: true,
  fidget: true,
  stare: true,
  pout: true,
  pester: true,
  tapFoot: true,
  groom: true,
  knead: true,
  pounce: true,
  bat: true,
  slowBlink: true,
  rollOver: true,
  loaf: true,
  catStretch: true,
  tailChase: true,
  headBump: true,
  eat: true,
  sip: true,
  cheers: true,
  feedBite: true,
  takeBite: true,
  lap: true,
  nibble: true,
};
const MOODS: Record<Mood, true> = { neutral: true, happy: true, surprised: true, angry: true, sleepy: true, relaxed: true, sad: true };
const MOMENTS: Record<GameMoment, true> = {
  invite: true,
  accept: true,
  decline: true,
  rps: true,
  win: true,
  lose: true,
  tie: true,
  pattyCake: true,
  dance: true,
  applause: true,
  highFive: true,
  thanks: true,
  hug: true,
  hugged: true,
  kiss: true,
  kissed: true,
  pet: true,
  petted: true,
  busy: true,
  sleepy: true,
  coming: true,
  inviteCafe: true,
  inviteMeal: true,
  inviteDessert: true,
  itadakimasu: true,
  yummy: true,
  cheers: true,
  feed: true,
  fed: true,
  full: true,
};
const HAND_ITEMS: Record<HandItem, true> = { cup: true, mug: true, teacup: true, fork: true, spoon: true, chopsticks: true, treat: true };
const GAMES: Record<GameKind, true> = { pattyCake: true, rps: true, dance: true, chat: true, highFive: true, hug: true, kiss: true, pet: true, meal: true };

const own = (table: object, key: unknown): boolean => typeof key === "string" && Object.prototype.hasOwnProperty.call(table, key);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export function isGame(v: unknown): v is GameKind {
  return own(GAMES, v);
}

export function isDance(v: unknown): v is Dance {
  return typeof v === "string" && (DANCES as readonly string[]).includes(v);
}

const CATS_ONLY: readonly GameKind[] = ["pattyCake", "dance", "chat"];

/**
 * The games two companions can play, in the menu's order (types.ts
 * PAIR_GAMES): two women everything but petting; a woman and the cat
 * pat-a-cake, a dance, petting and a chat (no hands for rock-paper-scissors,
 * no hugs or kisses).
 */
export function gamesFor(a: Kind, b: Kind): readonly GameKind[] {
  if (a === "vrm" && b === "vrm") return PAIR_GAMES.vv;
  if (a === "vrm" || b === "vrm") return PAIR_GAMES.vc;
  return CATS_ONLY;
}

/** Whether two companions of these kinds play this game together (a meal: two women, or a woman and Kuro). */
export function canPlay(a: Kind, b: Kind, game: GameKind): boolean {
  if (game === "meal") return a === "vrm" || b === "vrm";
  return gamesFor(a, b).includes(game);
}

/** Whether a companion of this kind plays this game at all (with someone). */
export function plays(kind: Kind, game: GameKind): boolean {
  return kind === "vrm" || (game !== "rps" && game !== "hug" && game !== "kiss" && game !== "highFive");
}

function readAct(x: unknown): Act | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  if (!own(GESTURES, o.g)) return null;
  const act: Act = { g: o.g as Gesture };
  if (o.v !== undefined) {
    if (!num(o.v) || o.v < 0 || o.v > 2) return null;
    act.v = Math.round(o.v);
  }
  if (o.m !== undefined) {
    if (!own(MOODS, o.m)) return null;
    act.m = o.m as Mood;
  }
  if (o.say !== undefined) {
    if (!own(MOMENTS, o.say)) return null;
    act.say = o.say as GameMoment;
  }
  if (o.text !== undefined) {
    if (typeof o.text !== "string") return null;
    act.text = o.text.slice(0, LONGEST_TEXT);
  }
  if (o.at !== undefined) {
    if (!num(o.at) || o.at < 0 || o.at > 30) return null;
    act.at = o.at;
  }
  if (o.for !== undefined) {
    if (!num(o.for) || o.for <= 0 || o.for > 30) return null;
    act.for = o.for;
  }
  if (o.note !== undefined) act.note = o.note === true;
  if (o.cont !== undefined) act.cont = o.cont === true;
  if (o.heart !== undefined) act.heart = o.heart === true;
  if (o.pop !== undefined) {
    if (!num(o.pop) || o.pop < 0 || o.pop > 30) return null;
    act.pop = o.pop;
  }
  if (o.raise !== undefined) act.raise = o.raise === true;
  if (o.item !== undefined) {
    if (!own(HAND_ITEMS, o.item)) return null;
    act.item = o.item as HandItem;
  }
  return act;
}

/** A plan as another window sent it, checked; null when anything is off. */
export function readPlan(x: unknown): Plan | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  if (!isGame(o.game) || !Array.isArray(o.steps) || o.steps.length < 1 || o.steps.length > 40) return null;
  const steps: PlanStep[] = [];
  let total = 0;
  for (const s of o.steps as unknown[]) {
    if (!s || typeof s !== "object") return null;
    const step = s as Record<string, unknown>;
    if (!num(step.d) || step.d <= 0 || step.d > 30 || !Array.isArray(step.a) || step.a.length !== 2) return null;
    const a0 = readAct(step.a[0]);
    const a1 = readAct(step.a[1]);
    if (!a0 || !a1) return null;
    total += step.d;
    steps.push({ d: step.d, a: [a0, a1] });
  }
  if (total > LONGEST_PLAN) return null;
  if (o.meal !== undefined) {
    if (typeof o.meal !== "string" || !(MEALS as readonly string[]).includes(o.meal)) return null;
    return { game: o.game, steps, meal: o.meal as Meal };
  }
  return { game: o.game, steps };
}

export function planLength(plan: Plan): number {
  let total = 0;
  for (const s of plan.steps) total += s.d;
  return total;
}

function readMeet(x: unknown): Meet | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  if ((o.on !== "floor" && o.on !== "ledge") || !num(o.screen) || !num(o.window) || !num(o.y) || !num(o.x0) || !num(o.x1)) return null;
  const meet: Meet = { on: o.on, screen: Math.round(o.screen), window: o.window, y: o.y, x0: o.x0, x1: o.x1 };
  const e = o.edge as Record<string, unknown> | null | undefined;
  if (o.on === "ledge" && e && typeof e === "object" && num(e.left) && num(e.right) && e.left <= e.right) meet.edge = { left: e.left, right: e.right };
  return meet;
}

// ------------------------------------------------------------------ places

/**
 * Two spots `gap` apart around the middle of `a` and `b`, inside
 * [left, right], `a`'s first (each keeps her side); null without room.
 */
export function sideBySide(a: number, b: number, left: number, right: number, gap: number): [number, number] | null {
  if (!(right - left >= gap) || !(gap > 0)) return null;
  const mid = Math.max(left + gap / 2, Math.min(right - gap / 2, (a + b) / 2));
  return a <= b ? [mid - gap / 2, mid + gap / 2] : [mid + gap / 2, mid - gap / 2];
}

// ------------------------------------------------------------------ plans

/** Who wins a round of rock-paper-scissors: 0 a tie, 1 the first hand, 2 the second. */
export function rpsWinner(a: number, b: number): 0 | 1 | 2 {
  return (((a - b) % 3) + 3) % 3 as 0 | 1 | 2;
}

/**
 * The whole game, step by step, as the inviter (`a`) decides it: both play
 * it from the same start, so it holds everything (the rock-paper-scissors
 * hands are drawn here, fairly, and the chat's lines are written here).
 */
export function buildPlan(
  game: GameKind,
  a: Speaker,
  b: Speaker,
  context: Context | null,
  rand: () => number = Math.random,
  dance?: Dance,
): Plan {
  const steps: PlanStep[] = [];
  const both = (d: number, x: Act, y: Act = { ...x, say: undefined, text: undefined, at: undefined, for: undefined, raise: undefined }) =>
    steps.push({ d, a: [x, y] });
  switch (game) {
    case "pattyCake": {
      const phrases = rand() < 0.5 ? 2 : 3;
      both(phrases * PHRASE_SECONDS, { g: "pattyCake", m: "happy", say: "pattyCake", for: 2.6 });
      both(1.5, { g: "highFive", m: "happy" });
      steps.push({ d: 2.6, a: [{ g: "none", m: "happy", say: "thanks", for: 2.4 }, { g: "none", m: "happy", say: "thanks", at: 0.6, for: 1.9 }] });
      break;
    }
    case "rps": {
      for (let round = 0; round < 3; round++) {
        const h0 = Math.min(2, Math.floor(rand() * 3));
        const h1 = Math.min(2, Math.floor(rand() * 3));
        // The chant and the reveal; the hands stay out while the result is said.
        steps.push({
          d: RPS_REVEAL + 0.35,
          a: [
            { g: "rps", v: h0, m: "happy", say: "rps", for: RPS_REVEAL + 0.15 },
            { g: "rps", v: h1, m: "happy" },
          ],
        });
        const won = rpsWinner(h0, h1);
        if (won === 0) {
          // A tie: once more (three rounds at most).
          steps.push({
            d: 1.5,
            a: [
              { g: "rps", v: h0, cont: true, m: "surprised", say: "tie", for: 1.6 },
              { g: "rps", v: h1, cont: true, m: "surprised" },
            ],
          });
          if (round === 2) both(2.2, { g: "cheer", m: "happy" });
          continue;
        }
        const winner: Act = { g: "rps", v: 0, cont: true, m: "happy", say: "win", for: 2.6 };
        const loser: Act = { g: "rps", v: 0, cont: true, m: "sad", say: "lose", at: 0.4, for: 2.2 };
        steps.push({ d: 1.2, a: won === 1 ? [{ ...winner, v: h0 }, { ...loser, v: h1 }] : [{ ...loser, v: h0 }, { ...winner, v: h1 }] });
        // Then the winner cheers and the loser pouts, cutely.
        steps.push({ d: 1.8, a: won === 1 ? [{ g: "cheer", m: "happy" }, { g: "shy", m: "sad" }] : [{ g: "shy", m: "sad" }, { g: "cheer", m: "happy" }] });
        break;
      }
      both(0.6, { g: "none", m: "happy" });
      break;
    }
    case "dance": {
      const id = dance ?? DANCES[Math.min(DANCES.length - 1, Math.floor(rand() * DANCES.length))];
      const phrases = rand() < 0.5 ? 2 : 3;
      both(phrases * PHRASE_SECONDS, { g: id, m: "happy", say: "dance", for: 2.2, note: true });
      // They dance a little apart (arms out), so the finish is a pose each, not a high five.
      steps.push({ d: 2.0, a: [{ g: "cheer", m: "happy" }, { g: "peace", m: "happy" }] });
      break;
    }
    case "chat": {
      const lines = chatScript(a, b, context, rand).slice(0, 6);
      for (const line of lines) {
        const d = Math.max(1.2, Math.min(8, Number.isFinite(line.seconds) ? line.seconds : 3));
        const speaker: Act = { g: own(GESTURES, line.gesture) ? line.gesture : "talk", m: own(MOODS, line.mood) ? line.mood : "happy", text: String(line.text).slice(0, LONGEST_TEXT), for: d };
        const listener: Act = { g: "listen", m: "happy" };
        steps.push({ d, a: line.who === 1 ? [listener, speaker] : [speaker, listener] });
      }
      if (!steps.length) both(1, { g: "wave", m: "happy" });
      both(0.6, { g: "none", m: "happy" });
      break;
    }
    case "highFive": {
      steps.push({ d: 1.5, a: [{ g: "highFive", m: "happy", say: "highFive", for: 1.6 }, { g: "highFive", m: "happy" }] });
      both(0.9, { g: "none", m: "happy" });
      break;
    }
    case "hug": {
      // A side hug: the one who asked in front (her hand on the other's shoulder), a gentle sway, hearts.
      const d = 4.5 + rand() * 1.5;
      steps.push({
        d,
        a: [
          { g: "embrace", v: EMBRACE_FRONT, m: "happy", say: "hug", for: 2, heart: true, raise: true },
          { g: "embrace", v: EMBRACE_BACK, m: "happy", say: "hugged", at: 1.6, for: 2.2, heart: true },
        ],
      });
      both(0.9, { g: "none", m: "happy" });
      break;
    }
    case "kiss": {
      // A friendly peck on the cheek: the one who asked gives it, in front; a blush and a heart.
      steps.push({
        d: 2.6,
        a: [
          { g: "cheekKiss", v: KISS_GIVER, m: "happy", say: "kiss", for: 1.1, raise: true },
          { g: "cheekKiss", v: KISS_RECEIVER, m: "happy", pop: CHEEK_KISS_AT, say: "kissed", at: CHEEK_KISS_AT + 0.3, for: 2 },
        ],
      });
      steps.push({ d: 1.2, a: [{ g: "none", m: "happy" }, { g: "shy", m: "happy" }] });
      break;
    }
    case "meal":
      // A meal has its own plan (buildMealPlan, with what is served); this is only a fallback.
      return buildMealPlan("meal", a, b, rand);
    case "pet": {
      // The woman kneels and strokes the cat (whoever asked); the cat purrs, hearts.
      const d = 5 + rand() * 3;
      const woman: Act = { g: "petCat", m: "happy", say: "pet", at: 0.4, for: 2.2, raise: true };
      const cat: Act = { g: "purr", m: "happy", say: "petted", at: 2.4, for: 2.2, heart: true };
      steps.push({ d, a: a.kind === "cat" && b.kind !== "cat" ? [cat, woman] : [woman, cat] });
      both(0.9, { g: "none", m: "happy" });
      break;
    }
  }
  return { game, steps };
}

// ------------------------------------------------------------------ meals (0.1.62)

/** What she says to start each meal (her own words, `gameLine`). */
export const MEAL_INVITES: Readonly<Record<Meal, GameMoment>> = { cafe: "inviteCafe", meal: "inviteMeal", dessert: "inviteDessert" };

/** A meal lasts about this long, seconds. */
const MEAL_SHORT = 46;
const MEAL_LONG = 74;
/**
 * The eating part comes in 3 … 6 steps of about this many seconds: few, long
 * steps (a gesture that goes on keeps its time), so the "go" message stays
 * under the relay's 4 KiB even with every field on every act.
 */
const MEAL_BITE_STEP = 8.5;
/** At most this many steps in a meal plan (2 to sit down, 6 of eating, a clink, a bite fed and after, 2 to finish). */
export const MEAL_STEPS = 13;

/** How eagerly each personality offers a bite (whoever is keener feeds the other, mostly). */
const FEED_EAGER: Readonly<Record<Personality, number>> = { sweet: 1, spunky: 1.3, flirty: 2.2, tough: 0.5, tsundere: 0.6, yandere: 3, shy: 0.5, annoying: 1.4 };
/** Her face while she offers a bite (a tsundere's reluctant blush, a shy one flustered), and while she takes one. */
const FEED_MOOD: Readonly<Record<Personality, Mood>> = { sweet: "happy", spunky: "happy", flirty: "happy", tough: "neutral", tsundere: "angry", yandere: "happy", shy: "surprised", annoying: "happy" };
const FED_MOOD: Readonly<Record<Personality, Mood>> = { sweet: "happy", spunky: "happy", flirty: "happy", tough: "neutral", tsundere: "angry", yandere: "happy", shy: "surprised", annoying: "happy" };
/** Right after the bite: the one who fed, and the one fed. */
const AFTER_FEED: Readonly<Record<Personality, Act>> = {
  sweet: { g: "none", m: "happy" },
  spunky: { g: "cheer", m: "happy" },
  flirty: { g: "wink", m: "happy" },
  tough: { g: "armsCrossed", m: "neutral" },
  tsundere: { g: "pout", m: "angry" },
  yandere: { g: "heart", m: "happy" },
  shy: { g: "shy", m: "happy" },
  annoying: { g: "bounce", m: "happy" },
};
const AFTER_FED: Readonly<Record<Personality, Act>> = {
  sweet: { g: "shy", m: "happy" },
  spunky: { g: "cheer", m: "happy" },
  flirty: { g: "blowKiss", m: "happy" },
  tough: { g: "handsOnHips", m: "happy" },
  tsundere: { g: "pout", m: "angry" },
  yandere: { g: "fingerHeart", m: "happy" },
  shy: { g: "shy", m: "happy" },
  annoying: { g: "bounce", m: "happy" },
};

const personalityOfSpeaker = (s: Speaker | null): Personality => (s && own(FEED_EAGER, s.personality) ? (s.personality as Personality) : "sweet");
const tenth = (x: number): number => Math.round(x * 10) / 10;

/**
 * A meal, step by step, as the one who asked decides it (`b` null: she eats
 * alone, and the second act of each step is an idle copy nobody plays).
 * About 45 … 75 s: the meal's invite (alone: a pair heard it as she asked),
 * "itadakimasu" with hands together,
 * then bites and sips (Kuro laps her milk and nibbles a treat) with a
 * "yummy" now and then; two women clink cups once, and at a meal or dessert
 * one feeds the other a bite (who, and how, by their personalities); a woman
 * now and then gives Kuro a treat. Then "gochisousama", and a happy moment
 * as the table fades. Utensils and cups are what `mealDishes(meal, start)`
 * serves (`servedItem` maps them again from the real start, so a start a
 * moment off changes nothing).
 */
export function buildMealPlan(meal: Meal, a: Speaker, b: Speaker | null, rand: () => number = Math.random, start = 0): Plan {
  const kind: Meal = (MEALS as readonly string[]).includes(meal) ? meal : "cafe";
  const dishes = mealDishes(kind, start);
  const steps: PlanStep[] = [];
  const who: readonly (Speaker | null)[] = [a, b];
  const cat = (i: number): boolean => who[i]?.kind === "cat";
  /** One step: `x` for `first` (0 the one who asked), `y` for the other. */
  const push = (d: number, x: Act, y: Act, first: 0 | 1 = 0): void => {
    const pair: [Act, Act] = first === 0 ? [x, y] : [y, x];
    if (!b) pair[1] = { g: "none" };
    steps.push({ d: tenth(d), a: pair });
  };
  const line = (act: Act, say: GameMoment, at: number, seconds: number): Act => {
    act.say = say;
    if (at > 0) act.at = tenth(at);
    act.for = seconds;
    return act;
  };
  const total = MEAL_SHORT + rand() * (MEAL_LONG - MEAL_SHORT);

  // At the table: the meal's invite (alone; a pair heard it when she asked), then
  // "itadakimasu" (hands together; Kuro sniffs her dish).
  push(2.4, b ? { g: "none", m: "happy" } : line({ g: "none", m: "happy" }, MEAL_INVITES[kind], 0, 2.2), { g: "none", m: "happy" });
  const grace = (i: number, at: number): Act => line(cat(i) ? { g: "none", m: "happy" } : { g: "listen", m: "happy" }, "itadakimasu", at, 1.8);
  push(2.2, grace(0, 0), grace(1, 0.4));

  const women = b !== null && !cat(0) && !cat(1);
  const withCat = b !== null && cat(0) !== cat(1);
  const cheers = women;
  const feed = women && kind !== "cafe";
  const treat = withCat && rand() < 0.65;
  const end = 2.4 + (b ? 2.6 : 1.6);
  const special = (cheers ? 2.4 : 0) + (feed ? 4.2 : 0) + (treat ? 2.8 : 0);
  const eating = Math.max(12, total - 4.6 - special - end);
  const n = Math.max(3, Math.min(6, Math.round(eating / MEAL_BITE_STEP)));
  const weights: number[] = [];
  let sum = 0;
  for (let k = 0; k < n; k++) {
    weights.push(0.75 + rand() * 0.5);
    sum += weights[k];
  }
  const cheersAt = cheers ? Math.max(1, Math.round(n / 3)) : -1;
  const feedAt = feed || treat ? Math.max(cheersAt + 1, Math.round((2 * n) / 3)) : -1;
  const last: (Gesture | null)[] = [null, null];
  const yummies = [0, 0];

  /** Her part of an eating step: a bite or a sip (Kuro: lapping or nibbling her treat), on from the last when the same. */
  const dine = (i: number, quiet: boolean): Act => {
    let act: Act;
    const was = last[i];
    if (cat(i)) {
      const g: Gesture = was === "lap" ? (rand() < 0.6 ? "nibble" : "lap") : was === "nibble" ? (rand() < 0.6 ? "lap" : "nibble") : "lap";
      act = g === "nibble" ? { g, m: "happy", item: "treat" } : { g, m: "happy" };
    } else {
      const g: Gesture = was === "eat" ? (rand() < 0.55 ? "sip" : "eat") : was === "sip" ? (rand() < 0.75 ? "eat" : "sip") : i === 1 && rand() < 0.4 ? "sip" : "eat";
      act = g === "eat" ? { g, m: "happy", item: dishes.utensil } : { g, m: "relaxed", item: dishes.cup };
    }
    if (act.g === was) act.cont = true;
    last[i] = act.g;
    if (!quiet && act.g !== "sip" && yummies[i] < 2 && rand() < 0.3) {
      yummies[i]++;
      line(act, "yummy", 0.8 + rand() * 1.6, 1.8);
    }
    return act;
  };

  for (let k = 0; k < n; k++) {
    if (k === cheersAt) {
      // One clink: both raise their cups, a heart pops as they touch.
      push(
        2.4,
        line({ g: "cheers", m: "happy", item: dishes.cup, pop: CHEERS_CLINK }, "cheers", 0, 1.5),
        line({ g: "cheers", m: "happy", item: dishes.cup, pop: CHEERS_CLINK }, "cheers", CHEERS_CLINK, 1.4),
      );
      last[0] = last[1] = null;
    }
    if (k === feedAt && feed) {
      // "Say aaah~": the keener one feeds the other, in her own way.
      const pa = personalityOfSpeaker(a);
      const pb = personalityOfSpeaker(b);
      const first: 0 | 1 = rand() * (FEED_EAGER[pa] + FEED_EAGER[pb]) < FEED_EAGER[pa] ? 0 : 1;
      const giver = first === 0 ? pa : pb;
      const taker = first === 0 ? pb : pa;
      const offer = line({ g: "feedBite", m: FEED_MOOD[giver], item: dishes.utensil }, "feed", 0, 1.5);
      if (giver === "yandere" || giver === "flirty") offer.heart = true;
      const take = line({ g: "takeBite", m: FED_MOOD[taker] }, "fed", FEED_AT + 0.3, 1.6);
      if (taker !== "tough") take.pop = FEED_AT;
      push(2.6, offer, take, first);
      push(1.6, { ...AFTER_FEED[giver] }, { ...AFTER_FED[taker] }, first);
      last[0] = last[1] = null;
    } else if (k === feedAt && treat) {
      // A treat for Kuro: she holds it out, Kuro nibbles it, a heart.
      const woman: 0 | 1 = cat(0) ? 1 : 0;
      push(
        2.8,
        line({ g: "feedBite", m: "happy", item: "treat" }, "feed", 0, 1.5),
        line({ g: "nibble", m: "happy", item: "treat", heart: true }, "fed", FEED_AT + 0.3, 1.6),
        woman,
      );
      last[0] = last[1] = null;
    }
    const x = dine(0, false);
    const y = dine(1, x.say !== undefined || !b);
    push((eating * weights[k]) / sum, x, y);
  }

  // Gochisousama (Kuro washes her face), then a happy moment as the table fades (no
  // "thanks": its lines are a game's, "Best game ever!", and gochisousama said it).
  const done = (i: number, at: number): Act => line(cat(i) ? { g: "groom", m: "happy" } : { g: "listen", m: "happy" }, "full", at, 1.9);
  push(2.4, done(0, 0), done(1, 0.6));
  if (b) push(2.6, { g: "none", m: "happy" }, { g: "none", m: "happy" });
  else push(1.6, { g: "none", m: "happy" }, { g: "none" });
  return { game: "meal", steps: steps.slice(0, MEAL_STEPS), meal: kind };
}

/** How long a meal's table stands, seconds: to the start of the last step (it fades during that last happy moment). */
export function mealSeconds(plan: Plan): number {
  const n = plan.steps.length;
  return n > 1 ? planLength(plan) - plan.steps[n - 1].d : planLength(plan);
}

/**
 * A meal session's table, the same in both windows: from the meet both
 * have, who stands where, the plan and the shared start. Its size comes from
 * the spots' distance (MEAL_GAP of the taller woman's height for two women,
 * MEAL_CAT_OFFSET of hers beside Kuro), so neither needs the other's height.
 * Alone (`invited` null), she stands at `meet.x0` and `height` sizes it.
 * Null when no table fits these diners.
 */
export function mealTable(meet: Meet, inviter: Kind, invited: Kind | null, plan: Plan, start: number, height = 0): MealTable | null {
  if (plan.game !== "meal" || !plan.meal) return null;
  const seconds = mealSeconds(plan);
  if (invited === null) {
    if (inviter !== "vrm" || !(height > 0)) return null;
    return makeMealTable(plan.meal, ["vrm"], [meet.x0], meet.y, height, start, seconds);
  }
  if (inviter === "cat" && invited === "cat") return null;
  const scale = Math.abs(meet.x1 - meet.x0) / (inviter === "vrm" && invited === "vrm" ? MEAL_GAP : MEAL_CAT_OFFSET);
  if (!(scale > 0) || !Number.isFinite(scale)) return null;
  const leftFirst = meet.x0 <= meet.x1;
  const places: Place[] = leftFirst ? [inviter, invited] : [invited, inviter];
  return makeMealTable(plan.meal, places, leftFirst ? [meet.x0, meet.x1] : [meet.x1, meet.x0], meet.y, scale, start, seconds);
}

/** What she really holds for a step: the plan's utensil or cup as served at this table (Kuro's treat stays a treat). */
export function servedItem(item: HandItem | undefined, meal: Meal, start: number): HandItem | null {
  if (!item) return null;
  if (item === "treat") return item;
  const d = mealDishes(meal, start);
  return item === "fork" || item === "spoon" || item === "chopsticks" ? d.utensil : d.cup;
}

// ------------------------------------------------------------------ palms (0.1.63)

/**
 * Where pat-a-cake palms meet above the floor: this share of the shorter
 * one's height (her chest), times the square root of how much taller her
 * friend is (who bends her knees for it, see the brain's `palmsLow`).
 */
const PAT_HEIGHT = 0.7;
/** Where high fives meet: this share of the shorter one's height (about her head), a touch higher beside a taller friend (who bends her knees, too). */
const HIGH_FIVE_HEIGHT = 0.88;
/**
 * Past this ratio of their heights the taller one's palm can't come down to
 * the shorter one's even on bent knees: no meeting point, the hands reach
 * toward each other as before (and the brain spaces them as before).
 */
export const PALMS_RATIO = 2;

/**
 * Where two women's palms meet for pat-a-cake (or a high five, `high`),
 * screen pixels, the same in both windows: from the meet both have and
 * their heights on screen (`h0` the inviter's, standing at `meet.x0`, and
 * `h1` the invited one's). Across, the spots' distance is shared in
 * proportion to their heights, so each reaches as far for her size (equal
 * heights meet halfway); up, about the shorter one's chest (her head for a
 * high five), a little higher beside a much taller friend. `size` is the
 * shorter one's height. Written into `out` when given; null without heights
 * or when one is more than `PALMS_RATIO` times the other's.
 */
export function palmsMeet(meet: Meet, h0: number, h1: number, high = false, out?: Contact): Contact | null {
  if (!(h0 > 0) || !(h1 > 0) || !Number.isFinite(h0 + h1 + meet.x0 + meet.x1 + meet.y)) return null;
  const short = Math.min(h0, h1);
  if (Math.max(h0, h1) > PALMS_RATIO * short) return null;
  const c = out ?? { x: 0, y: 0, size: 0 };
  c.x = meet.x0 + ((meet.x1 - meet.x0) * h0) / (h0 + h1);
  const taller = Math.max(h0, h1) / short;
  c.y = meet.y - (high ? HIGH_FIVE_HEIGHT * taller ** 0.1 : PAT_HEIGHT * Math.sqrt(taller)) * short;
  c.size = short;
  return c;
}

/** The act of `role` at `seconds` into a plan; null before the start or after the end. */
export function actAt(plan: Plan, seconds: number, role: 0 | 1): Act | null {
  if (!(seconds >= 0)) return null;
  let t = 0;
  for (const s of plan.steps) {
    t += s.d;
    if (seconds < t) return s.a[role];
  }
  return null;
}

// ------------------------------------------------------------------ session

let sessions = 0;

/** One companion's side of the games: at most one session at a time. */
export class Social {
  session: Session | null = null;

  constructor(
    private readonly index: number,
    private readonly host: SocialHost,
  ) {}

  /**
   * Asks `partner` to play; false when already busy with someone. `picked`:
   * the user chose her from the menu (she answers even when she can't);
   * `far`: she comes over from another monitor (more time to get there).
   */
  invite(partner: number, game: GameKind, meet: Meet, picked = false, far = false): boolean {
    if (this.session || partner === this.index) return false;
    const now = this.host.now();
    const id = `${this.index}.${++sessions}.${Math.round(now) % 1e9}`;
    const wait = far ? FAR_WAIT : MEET_WAIT;
    this.session = { id, game, role: 0, partner, meet, phase: "inviting", since: now, readyMe: false, readyThem: false, start: 0, plan: null, length: 0, wait, picked };
    this.host.send(partner, { kind: "invite", id, game, meet: { ...meet, ...(meet.edge ? { edge: { ...meet.edge } } : {}) }, picked, wait });
    return true;
  }

  /** A message from the companion whose index is `from`. */
  receive(from: number, msg: SocialMessage): void {
    if (!msg || typeof msg !== "object" || typeof msg.kind !== "string" || typeof msg.id !== "string") return;
    if (msg.kind === "invite") {
      this.invited(from, msg);
      return;
    }
    const s = this.session;
    if (!s || s.id !== msg.id || s.partner !== from) return;
    const now = this.host.now();
    switch (msg.kind) {
      case "accept":
        if (s.role !== 0 || s.phase !== "inviting") return;
        s.phase = "meeting";
        s.since = now;
        if (!this.host.goTo(s.meet, 0)) this.cancel("route");
        break;
      case "decline":
        if (s.role === 0 && s.phase === "inviting") this.end("declined");
        break;
      case "ready":
        if (s.role !== 0 || s.phase !== "meeting") return;
        s.readyThem = true;
        this.maybeGo();
        break;
      case "go": {
        if (s.role !== 1 || s.phase !== "meeting") return;
        const plan = readPlan(msg.plan);
        const start = msg.start;
        if (!plan || !num(start) || Math.abs(start - now) > 10000) {
          this.cancel("plan");
          return;
        }
        s.plan = plan;
        s.length = planLength(plan);
        s.start = start;
        s.phase = "starting";
        s.since = now;
        break;
      }
      case "cancel":
        this.end(typeof msg.why === "string" ? `partner:${msg.why.slice(0, 24)}` : "partner");
        break;
      default:
        break;
    }
  }

  private invited(from: number, msg: SocialMessage): void {
    const reply = (kind: string, extra?: Record<string, unknown>) => this.host.send(from, { kind, id: msg.id, ...extra });
    const game = msg.game;
    const meet = readMeet(msg.meet);
    if (!isGame(game) || !meet || from === this.index) {
      reply("decline", { why: "bad" });
      return;
    }
    this.host.settle?.(meet);
    const s = this.session;
    const picked = msg.picked === true;
    if (s) {
      if (s.role === 0 && s.phase === "inviting" && s.partner === from) {
        // Asked by the one she is asking herself: one the user picked beats one of their own;
        // otherwise the lower index's invite wins. Both work it out alike, so one goes on.
        const theirs = picked !== s.picked ? picked : from < this.index;
        if (!theirs) return;
        this.end("crossed");
      } else {
        // Busy with someone else. Picked from the user's menu, she says why herself.
        if (picked) this.host.willPlay(game, from, meet, true);
        reply("decline", { why: "busy" });
        return;
      }
    }
    if (!this.host.willPlay(game, from, meet, picked)) {
      reply("decline", { why: "busy" });
      return;
    }
    const now = this.host.now();
    const wait = num(msg.wait) ? Math.max(MEET_WAIT, Math.min(FAR_WAIT, msg.wait)) : MEET_WAIT;
    this.session = { id: msg.id, game, role: 1, partner: from, meet, phase: "meeting", since: now, readyMe: false, readyThem: false, start: 0, plan: null, length: 0, wait, picked };
    if (!this.host.goTo(meet, 1)) {
      this.session = null;
      reply("decline", { why: "route" });
      return;
    }
    reply("accept");
  }

  /** She stands at her spot, ready. */
  arrived(): void {
    const s = this.session;
    if (!s || s.phase !== "meeting" || s.readyMe) return;
    s.readyMe = true;
    if (s.role === 1) this.host.send(s.partner, { kind: "ready", id: s.id });
    else this.maybeGo();
  }

  private maybeGo(): void {
    const s = this.session;
    if (!s || s.role !== 0 || s.phase !== "meeting" || !s.readyMe || !s.readyThem) return;
    const plan = this.host.plan(s.game, s.partner);
    if (!plan || !plan.steps.length) {
      this.cancel("plan");
      return;
    }
    const now = this.host.now();
    s.plan = plan;
    s.length = planLength(plan);
    s.start = now + START_LEAD;
    s.phase = "starting";
    s.since = now;
    this.host.send(s.partner, { kind: "go", id: s.id, start: s.start, plan });
  }

  /** Timeouts and the start; cheap, called every frame while a session is on. */
  tick(): void {
    const s = this.session;
    if (!s) return;
    const now = this.host.now();
    if (s.phase === "inviting" && now - s.since > INVITE_WAIT) this.cancel("no answer");
    else if (s.phase === "meeting" && now - s.since > s.wait) this.cancel("late");
    else if (s.phase === "starting" && now >= s.start) {
      s.phase = "playing";
      s.since = now;
    } else if (s.phase === "playing" && now > s.start + (s.length + 3) * 1000) this.end("done");
  }

  /** The others out changed: a partner who is gone ends the session. */
  peers(list: readonly Peer[]): void {
    const s = this.session;
    if (!s) return;
    for (let i = 0; i < list.length; i++) if (list[i].index === s.partner) return;
    this.cancel("gone");
  }

  /** Ends the session here and tells the partner. */
  cancel(why: string): void {
    const s = this.session;
    if (!s) return;
    this.host.send(s.partner, { kind: "cancel", id: s.id, why });
    this.end(why);
  }

  /** The plan played to its end. */
  finish(): void {
    this.end("done");
  }

  private end(why: string): void {
    const s = this.session;
    if (!s) return;
    this.session = null;
    this.host.ended(why, s);
  }
}
