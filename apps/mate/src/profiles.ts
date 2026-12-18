// How each personality behaves (0.1.62): the brain's knobs per personality,
// for the women only (Kuro is always a sweet, playful, ordinary cat and keeps
// her own ways). Who each one is: see personality.ts. What they say: voices/.
//
// Pure data. Every number here scales or weighs something the brain already
// does; sweet is exactly the companion of 0.1.61 (every scale 1, every table
// today's), so her choices, and the random numbers they draw, are unchanged.
// No profile touches the house rules: those live in the brain and hold for
// everyone (no bubbles while the user types, clear of the caret, quiet in
// meetings, videos, games and full screen, never the user's cursor or focus).

import type { Personality } from "./personality";
import type { Game, Gesture, Mood } from "./types";

/** A weighted list of gestures (weights need not add up to anything). */
export type Weighted = readonly (readonly [Gesture, number])[];

/** What she shows for a moment: a gesture (null: today's way) and a face. */
export interface Moment {
  gesture: Gesture | null;
  mood: Mood;
}

export interface Profile {
  // ---- idle life
  /** Idle gestures standing, sitting on a window's edge, on the floor, and when the pointer is near. */
  stand: Weighted;
  edge: Weighted;
  floor: Weighted;
  near: Weighted;
  /** Her face when nothing else is on (awake). */
  rest: Mood;
  /** How likely the heart, finger heart or hug of an idle gesture comes with a little heart (× today's). */
  hearts: number;

  // ---- moments with the user
  /** Clicked once or twice: a gesture instead of the startled hop (null: the hop), and her face. */
  poked: Moment;
  /** Clicked many times in a row; `leave` walks away from the pointer afterwards (today's way). */
  pokedLots: Moment & { leave: boolean };
  /** Her face while being patted. */
  patted: Mood;
  /** Once the pats stop: a little something (null: nothing, today's way). */
  afterPat: Moment | null;
  /** Her face when picked up. */
  pickedUp: Mood;
  /** Once she lands after being put down or thrown (null: nothing, today's way). */
  dropped: Moment | null;
  /** A new window caught her eye. */
  curious: Gesture;
  /** Welcome back: the first gesture mostly (60 %), the other otherwise or right after the first. */
  back: readonly [Gesture, Gesture];
  /** The user patted, picked up or played with another companion while she was near: what she does when she minds. */
  otherGotAttention: Moment | null;
  /** How likely she minds (0: never): yandere strongly, tsundere and annoying a little, the others now and then good-naturedly. */
  jealousy: number;

  // ---- pace and attention
  /** Scales the "lively" slider (activity): above 1 livelier, below 1 lazier. */
  activity: number;
  /** Scales the pointer's pull on her attention (looking at it). */
  pointer: number;
  /** The least interest she keeps in the pointer while it is on her screen (0: none; yandere watches it). */
  watch: number;
  /** How often she walks over toward the pointer when choosing what to do (0: never; annoying follows it). */
  follow: number;
  /** Scales how often she hops onto a window. */
  hop: number;
  /** How often she peeks in from a screen's edge for a while (0: never; shy). */
  peek: number;
  /** Scales her own dances' rate. */
  dance: number;
  /** Scales her little phrases: how likely one comes, and how soon after the last. */
  talk: number;

  // ---- life together
  /** Scales how often she starts a game or a visit herself. */
  initiative: number;
  /** Scales how often she starts a chat herself. */
  chats: number;
  /** Her appetite for each game when she picks one (× the usual liking; missing: 1). */
  games: Readonly<Partial<Record<Game, number>>>;
  /** Scales how often she sits down to a meal (0.1.62): with someone, or alone. */
  meals: number;
  /** Her own take on a free pose in games and dances (the win cheer, the loser's pout, the pose after a dance). */
  swap: Readonly<Partial<Record<Gesture, Gesture>>>;
}

// ------------------------------------------------------------------ sweet

// Today's idle gestures by where she is, and when the pointer is near (0.1.59).
const SWEET_STAND: Weighted = [["sway", 3], ["bounce", 2], ["heart", 1.4], ["peace", 1.4], ["tilt", 2], ["search", 1.2]];
const SWEET_EDGE: Weighted = [["kick", 3.5], ["chin", 2.2], ["sway", 2], ["tilt", 1.6]];
const SWEET_FLOOR: Weighted = [["chin", 3], ["hug", 1.6], ["sway", 2.4]];
const SWEET_NEAR: Weighted = [["waveBoth", 2], ["fingerHeart", 1.6], ["peace", 1.6]];

/** Today's companion: kawaii, affectionate, cheerful. Every scale 1, every table and moment today's. */
export const SWEET: Profile = {
  stand: SWEET_STAND,
  edge: SWEET_EDGE,
  floor: SWEET_FLOOR,
  near: SWEET_NEAR,
  rest: "neutral",
  hearts: 1,
  poked: { gesture: null, mood: "surprised" },
  pokedLots: { gesture: "shy", mood: "angry", leave: true },
  patted: "happy",
  afterPat: null,
  pickedUp: "surprised",
  dropped: null,
  curious: "tilt",
  back: ["waveBoth", "fingerHeart"],
  otherGotAttention: null,
  jealousy: 0,
  activity: 1,
  pointer: 1,
  watch: 0,
  follow: 0,
  hop: 1,
  peek: 0,
  dance: 1,
  talk: 1,
  initiative: 1,
  chats: 1,
  games: {},
  meals: 1,
  swap: {},
};

// ------------------------------------------------------------------ the others

const SPUNKY: Profile = {
  stand: [["bounce", 3], ["flex", 1.8], ["wink", 1.3], ["cheer", 1.4], ["peace", 1.4], ["sway", 1.2], ["heart", 0.8], ["tilt", 0.8], ["search", 1.1]],
  edge: [["kick", 4], ["bounce", 1.8], ["wink", 1.1], ["flex", 1], ["chin", 0.9], ["sway", 1.2]],
  floor: [["bounce", 1.8], ["sway", 1.8], ["flex", 1.1], ["chin", 1.1], ["wink", 0.9], ["hug", 0.7]],
  near: [["waveBoth", 2.2], ["wink", 1.6], ["peace", 1.6], ["flex", 1.2], ["fingerHeart", 0.8]],
  rest: "happy",
  hearts: 0.8,
  poked: { gesture: null, mood: "happy" },
  pokedLots: { gesture: "pout", mood: "angry", leave: true },
  patted: "happy",
  afterPat: { gesture: "bounce", mood: "happy" },
  pickedUp: "happy",
  dropped: { gesture: "flex", mood: "happy" },
  curious: "search",
  back: ["waveBoth", "wink"],
  otherGotAttention: { gesture: "pester", mood: "happy" },
  jealousy: 0.2,
  activity: 1.35,
  pointer: 1.1,
  watch: 0,
  follow: 0,
  hop: 1.6,
  peek: 0,
  dance: 1.9,
  talk: 1.2,
  initiative: 1.4,
  chats: 1.15,
  games: { pattyCake: 1.3, rps: 1.7, dance: 1.9, highFive: 1.6, hug: 0.9, kiss: 0.7 },
  meals: 1.4,
  swap: { peace: "wink", shy: "pout" },
};

const FLIRTY: Profile = {
  stand: [["hairTwirl", 2.4], ["wink", 2], ["blowKiss", 1.5], ["sway", 2], ["fingerHeart", 1.2], ["peace", 0.7], ["tilt", 0.9], ["heart", 0.6]],
  edge: [["kick", 2.4], ["hairTwirl", 2.2], ["wink", 1.4], ["chin", 1.6], ["blowKiss", 1], ["sway", 1]],
  floor: [["hairTwirl", 2.2], ["chin", 2], ["sway", 1.6], ["wink", 1.1], ["hug", 0.7]],
  near: [["wink", 2.2], ["blowKiss", 2], ["fingerHeart", 1.6], ["hairTwirl", 1], ["waveBoth", 0.7]],
  rest: "relaxed",
  hearts: 1.2,
  poked: { gesture: "wink", mood: "happy" },
  pokedLots: { gesture: "pout", mood: "angry", leave: true },
  patted: "happy",
  afterPat: { gesture: "wink", mood: "happy" },
  pickedUp: "happy",
  dropped: { gesture: "hairTwirl", mood: "relaxed" },
  curious: "tilt",
  back: ["blowKiss", "wink"],
  otherGotAttention: { gesture: "hairTwirl", mood: "relaxed" },
  jealousy: 0.2,
  activity: 1,
  pointer: 1.25,
  watch: 0,
  follow: 0,
  hop: 1,
  peek: 0,
  dance: 1.2,
  talk: 1.1,
  initiative: 1.1,
  chats: 1.2,
  games: { hug: 2, kiss: 2.6, dance: 1.2, pattyCake: 0.9, rps: 0.8, highFive: 0.9 },
  meals: 1.1,
  swap: { peace: "wink", cheer: "blowKiss" },
};

const TOUGH: Profile = {
  stand: [["armsCrossed", 3], ["handsOnHips", 2.6], ["flex", 1.6], ["search", 1.4], ["sway", 0.7], ["tilt", 0.7], ["heart", 0.12]],
  edge: [["kick", 2.2], ["armsCrossed", 2.6], ["chin", 1.6], ["flex", 0.9], ["handsOnHips", 0.7]],
  floor: [["armsCrossed", 2.4], ["chin", 2], ["flex", 0.8], ["sway", 0.7]],
  near: [["handsOnHips", 2], ["flex", 1.6], ["armsCrossed", 1.3], ["peace", 0.5], ["waveBoth", 0.4]],
  rest: "neutral",
  hearts: 0.3,
  poked: { gesture: "handsOnHips", mood: "neutral" },
  pokedLots: { gesture: "armsCrossed", mood: "angry", leave: true },
  patted: "relaxed",
  afterPat: { gesture: "armsCrossed", mood: "happy" },
  pickedUp: "angry",
  dropped: { gesture: "handsOnHips", mood: "neutral" },
  curious: "search",
  back: ["handsOnHips", "flex"],
  otherGotAttention: { gesture: "armsCrossed", mood: "neutral" },
  jealousy: 0.12,
  activity: 0.9,
  pointer: 0.8,
  watch: 0,
  follow: 0,
  hop: 1.2,
  peek: 0,
  dance: 0.6,
  talk: 0.85,
  initiative: 1,
  chats: 0.8,
  games: { rps: 1.9, highFive: 1.8, pattyCake: 0.7, dance: 0.6, hug: 0.3, kiss: 0.12 },
  meals: 0.9,
  swap: { cheer: "flex", shy: "armsCrossed", peace: "handsOnHips" },
};

const TSUNDERE: Profile = {
  stand: [["armsCrossed", 3], ["pout", 1.3], ["sway", 1.6], ["tilt", 1.3], ["search", 1], ["handsOnHips", 0.8], ["heart", 0.22]],
  edge: [["kick", 2.6], ["armsCrossed", 2.2], ["chin", 2], ["tilt", 1], ["pout", 0.7]],
  floor: [["chin", 2.4], ["armsCrossed", 2], ["sway", 1], ["pout", 0.7], ["hug", 0.5]],
  near: [["armsCrossed", 2], ["pout", 1.4], ["tilt", 1], ["waveBoth", 0.7], ["fingerHeart", 0.25]],
  rest: "neutral",
  hearts: 0.5,
  poked: { gesture: "pout", mood: "angry" },
  pokedLots: { gesture: "pout", mood: "angry", leave: true },
  patted: "surprised",
  afterPat: { gesture: "pout", mood: "angry" },
  pickedUp: "angry",
  dropped: { gesture: "armsCrossed", mood: "angry" },
  curious: "tilt",
  back: ["armsCrossed", "waveBoth"],
  otherGotAttention: { gesture: "pout", mood: "angry" },
  jealousy: 0.35,
  activity: 1,
  pointer: 0.9,
  watch: 0,
  follow: 0,
  hop: 1,
  peek: 0,
  dance: 0.9,
  talk: 1,
  initiative: 0.9,
  chats: 1,
  games: { rps: 1.4, highFive: 1, pattyCake: 0.9, dance: 0.8, hug: 0.5, kiss: 0.3 },
  meals: 1,
  swap: { shy: "pout", peace: "armsCrossed" },
};

const YANDERE: Profile = {
  stand: [["stare", 3], ["heart", 2.2], ["sway", 1.5], ["fingerHeart", 1.2], ["tilt", 1.1], ["hug", 0.8]],
  edge: [["stare", 2.4], ["chin", 2.4], ["kick", 2], ["heart", 1], ["sway", 0.9]],
  floor: [["chin", 2.4], ["stare", 2.2], ["hug", 1.6], ["heart", 1], ["sway", 0.9]],
  near: [["stare", 2.4], ["heart", 2], ["fingerHeart", 1.6], ["waveBoth", 0.9]],
  rest: "happy",
  hearts: 1.4,
  poked: { gesture: "stare", mood: "happy" },
  pokedLots: { gesture: "stare", mood: "happy", leave: false },
  patted: "happy",
  afterPat: { gesture: "heart", mood: "happy" },
  pickedUp: "happy",
  dropped: { gesture: "stare", mood: "sad" },
  curious: "tilt",
  back: ["heart", "stare"],
  otherGotAttention: { gesture: "stare", mood: "angry" },
  jealousy: 0.9,
  activity: 0.95,
  pointer: 1.7,
  watch: 0.55,
  follow: 1.4,
  hop: 0.9,
  peek: 0,
  dance: 1,
  talk: 1.1,
  initiative: 1,
  chats: 1,
  games: { hug: 1.8, kiss: 1.6, pattyCake: 1, dance: 1, rps: 0.7, highFive: 0.9 },
  meals: 1.2,
  swap: { peace: "heart", shy: "pout" },
};

const SHY: Profile = {
  stand: [["fidget", 3], ["hairTwirl", 2], ["sway", 2], ["shy", 1.1], ["tilt", 1.1], ["search", 0.5], ["heart", 0.5]],
  edge: [["kick", 2.2], ["fidget", 2], ["chin", 2], ["hairTwirl", 1.6], ["sway", 1]],
  floor: [["chin", 2.4], ["hug", 2.2], ["fidget", 1.6], ["hairTwirl", 1], ["sway", 1]],
  near: [["fidget", 2], ["shy", 1.6], ["hairTwirl", 1.4], ["waveBoth", 0.6], ["fingerHeart", 0.4]],
  rest: "neutral",
  hearts: 0.8,
  poked: { gesture: null, mood: "surprised" },
  pokedLots: { gesture: "shy", mood: "sad", leave: true },
  patted: "happy",
  afterPat: { gesture: "hairTwirl", mood: "happy" },
  pickedUp: "surprised",
  dropped: { gesture: "fidget", mood: "neutral" },
  curious: "tilt",
  back: ["fidget", "waveBoth"],
  otherGotAttention: { gesture: "fidget", mood: "neutral" },
  jealousy: 0.12,
  activity: 0.8,
  pointer: 0.7,
  watch: 0,
  follow: 0,
  hop: 0.7,
  peek: 0.9,
  dance: 0.5,
  talk: 0.5,
  initiative: 0.5,
  chats: 0.5,
  games: { pattyCake: 1, hug: 0.8, rps: 0.8, highFive: 0.8, dance: 0.6, kiss: 0.4 },
  meals: 0.6,
  swap: { peace: "hairTwirl", cheer: "fidget" },
};

const ANNOYING: Profile = {
  stand: [["pester", 2.4], ["tapFoot", 2.2], ["bounce", 1.6], ["waveBoth", 1.3], ["sway", 1], ["tilt", 0.9], ["peace", 0.8], ["search", 0.8]],
  edge: [["kick", 3], ["tapFoot", 2], ["pester", 1.6], ["chin", 1], ["sway", 1]],
  floor: [["tapFoot", 2], ["pester", 1.6], ["chin", 1.5], ["sway", 1.3], ["hug", 0.6]],
  near: [["pester", 2.4], ["waveBoth", 2], ["tapFoot", 1], ["peace", 1], ["fingerHeart", 0.6]],
  rest: "happy",
  hearts: 0.9,
  poked: { gesture: "bounce", mood: "happy" },
  pokedLots: { gesture: "pester", mood: "happy", leave: false },
  patted: "happy",
  afterPat: { gesture: "pester", mood: "happy" },
  pickedUp: "happy",
  dropped: { gesture: "tapFoot", mood: "angry" },
  curious: "tilt",
  back: ["pester", "waveBoth"],
  otherGotAttention: { gesture: "tapFoot", mood: "angry" },
  jealousy: 0.3,
  activity: 1.2,
  pointer: 1.35,
  watch: 0.2,
  follow: 2.2,
  hop: 1.1,
  peek: 0,
  dance: 1.2,
  talk: 1.6,
  initiative: 1.4,
  chats: 1.5,
  games: { pattyCake: 2.2, rps: 1.3, highFive: 1.2, hug: 1, dance: 1, kiss: 0.6 },
  meals: 1.5,
  swap: { cheer: "pester", shy: "pout" },
};

export const PROFILES: Readonly<Record<Personality, Profile>> = {
  sweet: SWEET,
  spunky: SPUNKY,
  flirty: FLIRTY,
  tough: TOUGH,
  tsundere: TSUNDERE,
  yandere: YANDERE,
  shy: SHY,
  annoying: ANNOYING,
};

/** Her profile: the women's by personality; Kuro (any cat) always sweet's, whose numbers are today's. */
export function profileOf(personality: Personality, kind: "vrm" | "cat" = "vrm"): Profile {
  if (kind === "cat") return SWEET;
  return PROFILES[personality] ?? SWEET;
}

/** What Life needs of a profile (life.ts `LifeInput.appetite`). */
export interface Appetite {
  initiative: number;
  chats: number;
  games: Readonly<Partial<Record<Game, number>>>;
  /** Meals (0.1.62): missing, 1. */
  meals?: number;
}
