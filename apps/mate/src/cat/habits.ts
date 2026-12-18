// Kuro's habits (0.1.62): what a sweet, ordinary cat does next while she is
// left alone. Pure: the brain hands in how things are and a random source,
// and gets back what to do, for how long, her face, and how long to rest
// before she thinks of something else. Mostly calm (grooming, loafing, slow
// blinks), with short bursts of play; never while the user types.

import type { Gesture, Mood } from "../types";
import { BAT_CYCLE, BLINK_CYCLE, BUMP_CYCLE, CHASE_CYCLE, GROOM_CYCLE, POUNCE_CYCLE, ROLL_CYCLE, STRETCH_CYCLE } from "./pose";

/** Her cat habits, drawn by the cat body (pose.ts). */
export const HABITS = ["groom", "knead", "pounce", "bat", "slowBlink", "rollOver", "loaf", "catStretch", "tailChase", "headBump"] as const satisfies readonly Gesture[];
export type Habit = (typeof HABITS)[number];

/** Playing: only while the `play` setting is on. */
export const PLAY: readonly Gesture[] = ["pounce", "bat", "tailChase"];
/** Lively ones, which stop when the user starts typing. */
export const LIVELY: readonly Gesture[] = ["pounce", "bat", "tailChase", "rollOver", "catStretch"];

/** How things are for her, as the brain sees it (distances in the brain's character heights, H). */
export interface CatState {
  /** Sitting up on the floor ("stand"), on a window's edge ("sit"), or lying on the floor ("rest"). */
  pose: "stand" | "sit" | "rest";
  /** Seconds before the brain moves her on: a habit must fit in it. */
  room: number;
  /** The pointer from her middle (H), or Infinity when it is nowhere near her screen. */
  pointerDist: number;
  /** Seconds since the pointer moved. */
  pointerStill: number;
  /** Seconds since the pointer last went by her quickly, within reach (Infinity: not lately). */
  quickAgo: number;
  /** Seconds since she was last petted (the user's pats, or a friend's), Infinity if never. */
  pettedAgo: number;
  /** Whether those strokes were gentle (slow). */
  gentle: boolean;
  /** Seconds since she woke from a nap (Infinity: not lately). */
  wokeAgo: number;
  /** Whether she has had her stretch since waking. */
  stretched: boolean;
  /** Seconds until she would doze off from idling (Infinity: no nap coming). */
  napIn: number;
  /** A woman right beside her (to bump her head against). */
  womanNear: boolean;
  /** Settings: chasing and batting at the pointer, and how lively she is (0 lazy … 1 wild). */
  play: boolean;
  activity: number;
  /** The user is typing: she keeps still. */
  typing: boolean;
  /** A meeting, a video or a game in front: nothing lively. */
  quiet: boolean;
  /** Her last habit or idle gesture ("none" for none). */
  last: Gesture;
  /** Seconds since her last play (a pounce, a bat, a tail chase) ended: below 0 while it goes on. */
  playedAgo: number;
  /** Her support ahead of a pounce at the pointer: from her centre to its end (a screen floor's end, a window's edge), H; Infinity unknown. */
  ahead: number;
}

/** A calm, fresh state: nothing going on. */
export function catState(): CatState {
  return {
    pose: "stand",
    room: 10,
    pointerDist: Infinity,
    pointerStill: Infinity,
    quickAgo: Infinity,
    pettedAgo: Infinity,
    gentle: false,
    wokeAgo: Infinity,
    stretched: true,
    napIn: Infinity,
    womanNear: false,
    play: true,
    activity: 0.5,
    typing: false,
    quiet: false,
    last: "none",
    playedAgo: Infinity,
    ahead: Infinity,
  };
}

/** What she does next. */
export interface HabitPick {
  /** The habit (or another calm idle gesture), or null to just sit and breathe. */
  gesture: Gesture | null;
  seconds: number;
  mood: Mood;
  /** Seconds to rest before the next pick. */
  pause: number;
  /** What she looks at: the pointer (playing with it, greeting it), a friend beside her, or whatever she likes. */
  at: "pointer" | "woman" | null;
}

/** The pointer within reach to play with, and how near counts as resting near her (H). */
export const PLAY_REACH = 0.9;
export const PAW_REACH = 0.45;
export const REST_NEAR = 1.1;
/** A pointer passing this fast (H a second) is something to pounce at. */
export const QUICK = 1.2;
/** The support a pounce needs ahead of her (H): it lands about 0.28 H forward. Less, and she bats instead. */
export const POUNCE_ROOM = 0.3;

/** Time scale from activity, as the brain's: 4 lazy … 1 … 0.25 wild. */
function pace(activity: number): number {
  return Math.pow(4, 1 - 2 * Math.min(1, Math.max(0, activity)));
}

/** Seconds of rest between habits: longer when lazy, after play and while a nap is near. */
function rest(s: CatState, rand: () => number, after: Gesture | null): number {
  const base = (2 + 4 * rand()) * Math.sqrt(pace(s.activity));
  return after && PLAY.includes(after) ? base * 1.6 : base;
}

/** Whether something is worth reacting to at once, even mid-habit: a quick pointer to play with (not mid-play). */
export function urgent(s: CatState): boolean {
  return playCue(s);
}

/** Seconds of rest after a burst of play before the next one (shorter when lively). */
function cooldown(s: CatState): number {
  return 5 * Math.sqrt(pace(s.activity));
}

/**
 * A quick pointer close by and play allowed (not too soon after the last
 * burst). Play doesn't wait for room: the brain holds her plans for it.
 */
function playCue(s: CatState): boolean {
  return s.play && !s.typing && !s.quiet && s.quickAgo < 1.2 && s.pointerDist < PLAY_REACH && s.playedAgo > cooldown(s);
}

type Table = [Gesture, number][];

/** Calm habits by where she is (weights), the old curious ones mixed in. */
function calm(s: CatState): Table {
  const a = s.activity;
  const play = s.play && s.playedAgo > cooldown(s) ? 0.25 * (0.3 + a) : 0;
  switch (s.pose) {
    case "sit":
      // On a window's edge: loafing, washing, watching, paws over the edge.
      return [["loaf", 3], ["groom", 2.4], ["slowBlink", 1.4], ["kick", 1], ["chin", 1], ["tilt", 0.9], ["search", 0.7]];
    case "rest":
      return [["loaf", 2.4], ["groom", 2.4], ["chin", 1.4], ["slowBlink", 1.3], ["knead", 1], ["rollOver", 0.5 * (0.4 + a)], ["yawn", 0.5]];
    default:
      return [
        ["groom", 3],
        ["slowBlink", 1.6],
        ["loaf", 1.4],
        ["tilt", 1.1],
        ["search", 0.7],
        ["catStretch", 0.5],
        ["knead", 0.5],
        ["rollOver", 0.4 * (0.4 + a)],
        ["tailChase", play],
      ];
  }
}

/** The least room each needs (seconds): the ones that end in a pose of their own play whole loops. */
function needs(g: Gesture): number {
  switch (g) {
    case "rollOver":
      return ROLL_CYCLE + 0.3;
    case "tailChase":
      return CHASE_CYCLE + 0.3;
    case "catStretch":
      return STRETCH_CYCLE + 0.3;
    case "pounce":
      return POUNCE_CYCLE + 0.3;
    case "loaf":
      return 4.5;
    case "knead":
      return 3.2;
    default:
      return 2.3;
  }
}

/** How long each plays (seconds), before fitting it in `room`. */
function span(g: Gesture, s: CatState, rand: () => number): number {
  switch (g) {
    case "groom":
      return GROOM_CYCLE * (1 + Math.floor(rand() * 2)) + 0.2;
    case "knead":
      return 4 + rand() * 4;
    case "pounce":
      return POUNCE_CYCLE * (rand() < 0.5 + 0.3 * s.activity ? 2 : 1);
    case "bat":
      return BAT_CYCLE * 2 + 0.2;
    case "slowBlink":
      return BLINK_CYCLE * (1 + Math.floor(rand() * 2)) - 0.6;
    case "rollOver":
      return ROLL_CYCLE;
    case "loaf":
      return 7 + rand() * 12;
    case "catStretch":
      return STRETCH_CYCLE - 0.2;
    case "tailChase":
      return CHASE_CYCLE;
    case "headBump":
      return BUMP_CYCLE * (1 + Math.floor(rand() * 2)) - 0.2;
    case "kick":
    case "chin":
      return 3.5 + rand() * 3.5;
    case "yawn":
      return 2.2;
    default:
      return 2 + rand() * 1.8;
  }
}

/** Her face for each. */
export function habitMood(g: Gesture): Mood {
  switch (g) {
    case "groom":
    case "slowBlink":
    case "loaf":
    case "chin":
    case "tilt":
      return "relaxed";
    case "pounce":
    case "bat":
    case "search":
      return "neutral";
    case "catStretch":
    case "yawn":
      return "sleepy";
    default:
      return "happy";
  }
}

function pickFrom(table: Table, not: Gesture, s: CatState, rand: () => number): Gesture | null {
  const ok = (g: Gesture, w: number) => g !== not && w > 0 && needs(g) <= s.room && !(s.quiet && LIVELY.includes(g));
  let total = 0;
  for (const [g, w] of table) if (ok(g, w)) total += w;
  if (total <= 0) return null;
  let r = rand() * total;
  let last: Gesture | null = null;
  for (const [g, w] of table) {
    if (!ok(g, w)) continue;
    last = g;
    r -= w;
    if (r <= 0) return g;
  }
  return last;
}

/** A habit fitted in her room (`free`: not, the brain holds her plans for it). */
function plan(g: Gesture, s: CatState, rand: () => number, at: HabitPick["at"] = null, free = false): HabitPick {
  const seconds = span(g, s, rand);
  return { gesture: g, seconds: free ? seconds : Math.min(seconds, s.room - 0.3), mood: habitMood(g), pause: rest(s, rand, g), at };
}

function nothing(s: CatState, rand: () => number, pause = rest(s, rand, null)): HabitPick {
  return { gesture: null, seconds: 0, mood: "neutral", pause, at: null };
}

/**
 * What she does next. In order: still while the user types; playing with a
 * quick pointer close by (pounce, or bat when it is within paw's reach or
 * her support ends too soon ahead), only with `play` on; her stretch after waking; kneading (then a loaf) as a nap
 * comes near; washing after being petted, or rolling over for more when the
 * strokes were gentle; a head bump for a friend beside her; a slow blink (or
 * a head rub) for a pointer resting near her; otherwise a calm habit, or
 * nothing at all for a while.
 */
export function nextHabit(s: CatState, rand: () => number): HabitPick {
  if (s.typing) return nothing(s, rand, 2);
  const last = s.last;
  // Something quick to play with: at once, whatever she was about to do.
  if (playCue(s)) {
    const close = s.pointerDist < PAW_REACH;
    let g: Gesture = rand() < (close ? 0.7 : 0.25) ? "bat" : "pounce";
    if (g === last) g = g === "bat" ? "pounce" : "bat";
    // No pounce off the end of a window or the screen: a bat (not twice running), or she just watches.
    if (g === "pounce" && s.ahead < POUNCE_ROOM) {
      if (last === "bat") return nothing(s, rand, 1);
      g = "bat";
    }
    return plan(g, s, rand, "pointer", true);
  }
  if (s.room < 2.3) return nothing(s, rand, 0.4);
  const fits = (g: Gesture) => needs(g) <= s.room && !(s.quiet && LIVELY.includes(g));
  // Up from a nap: a big stretch first.
  if (s.wokeAgo < 40 && !s.stretched && fits("catStretch")) return plan("catStretch", s, rand);
  // A nap coming: making biscuits, then settling into a loaf.
  if (s.napIn <= 45 && s.napIn > 2) {
    if (last !== "knead" && fits("knead")) return plan("knead", s, rand);
    if (last !== "loaf" && fits("loaf")) return plan("loaf", s, rand);
    return nothing(s, rand);
  }
  // Just petted: a wash, or belly up for more after gentle strokes.
  if (s.pettedAgo < 8) {
    const r = rand();
    if (s.gentle && r < 0.35 && last !== "rollOver" && fits("rollOver")) return plan("rollOver", s, rand);
    if (r < 0.8) return plan("groom", s, rand);
  }
  // Just up and stretched: a wash now and then.
  if (s.wokeAgo < 30 && last !== "groom" && rand() < 0.5) return plan("groom", s, rand);
  // A friend right beside her: a head bump and a cheek rub.
  if (s.womanNear && last !== "headBump" && rand() < 0.35) return plan("headBump", s, rand, "woman");
  // The pointer resting near her: "I love you" (or a rub against it when it is right there).
  if (s.pointerDist < REST_NEAR && s.pointerStill > 1.2) {
    const r = rand();
    if (s.pointerDist < PAW_REACH && r < 0.25 && last !== "headBump") return plan("headBump", s, rand, "pointer");
    if (r < 0.6 && last !== "slowBlink") return plan("slowBlink", s, rand, "pointer");
  }
  // Mostly calm: sometimes nothing at all, more so when lazy.
  if (rand() < 0.22 + 0.2 * (1 - s.activity)) return nothing(s, rand);
  const g = pickFrom(calm(s), last, s, rand);
  return g ? plan(g, s, rand) : nothing(s, rand);
}

/** A cat's hello for the pointer coming by after a while: a slow blink, or a head rub when it is right beside her. */
export function greeting(s: Pick<CatState, "pointerDist" | "last">, rand: () => number): Gesture {
  if (s.pointerDist < PAW_REACH && s.last !== "headBump" && rand() < 0.5) return "headBump";
  return s.last === "slowBlink" ? "tilt" : "slowBlink";
}
