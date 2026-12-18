// Character scripts (0.1.63): who each built-in companion is, and the lines
// only she says: little bubbles and remarks of her own, words about each
// housemate, and conversations between two of them that fit their stories.
//
// They mix with the personality voices (`../voices`): her personality decides
// HOW she talks, her character script WHAT her own life is about, so every
// line here must read well in any personality (sweet, spunky, flirty, shy,
// tough, tsundere, yandere, annoying). The engineer's code decides how often
// a character line comes instead of a voice or shared one.
//
// Writing rules (the same as `../voices/types.ts`, plus):
// - English, short, warm and funny; anime flavor welcome (~, ♡, ♪, "ne",
//   "ehehe") but readable by anyone. Everyone is an adult; PG only.
// - Wholesome: nothing sexual or suggestive, no threats, violence, self-harm,
//   slurs, or insults that sting. Between the characters: friendship only.
// - No real people, brands, products, shows or copyrighted characters.
// - Never claim to see the screen's contents, window titles, what is typed or
//   who the user talks to. They know only the kind of app in front, the time,
//   the weather and what happens on the desktop (windows opening and moving,
//   the pointer, pats, drags, the Dock, the menu bar).
// - Placeholders: `{name}` in `about` lines (that housemate's name); `{a}`
//   and `{b}` in chat lines (the starter's and the other one's names). Never
//   write a character's name literally where a placeholder fits. No others.
// - Lengths: phrases ≤ 28 characters; remarks ≤ 90 (detail ≤ 90); chat lines
//   ≤ 80 characters, 3–6 lines per chat.
// - Kuro is a cat: her lines are cat sounds with a short meaning in
//   parentheses, e.g. "Mrrp? (Is that a sunbeam?)", within the same lengths.

import type { Gesture, Mood } from "../types";
import type { VoiceLine } from "../voices/types";

/** The built-in characters' ids (Lizzy is "cutegirl", Ashley is "plu"). */
export type CharacterId = "cutegirl" | "chloe" | "plu" | "kuro";

export const CHARACTER_IDS: readonly CharacterId[] = ["cutegirl", "chloe", "plu", "kuro"];

export interface CharacterScript {
  id: CharacterId;
  /** Her name as Settings shows it. */
  name: string;
  /** Her story in 3–6 sentences (English), for the code and the README. */
  backstory: string;
  /** Little bubbles of her own (≤ 28 characters), said at random. At least 60. */
  phrases: readonly string[];
  /** Random remarks of her own (≤ 90 characters, optional detail ≤ 90). At least 140. */
  remarks: readonly VoiceLine[];
  /** A word about a housemate who is out, by that one's id (`{name}` = her name). At least 8 for each other character. */
  about: Partial<Record<CharacterId, readonly VoiceLine[]>>;
  /** Conversations with housemates, written by her writer (see CharacterChat). */
  chats: readonly CharacterChat[];
}

/** A conversation between two characters. Either may start it in the app. */
export interface CharacterChat {
  /** Unique, kebab-case, starting with the writer's character: "lizzy-chloe-stargazing". */
  id: string;
  /** The two who talk; lines alternate, starting with `a`. */
  a: CharacterId;
  b: CharacterId;
  /** "text|gesture|mood"; gesture defaults to "talk", mood to "happy". {a} and {b} are the names. */
  lines: readonly string[];
  /** Only at these local hours (from ≤ hour < to; from > to wraps past midnight). */
  hours?: readonly [from: number, to: number];
}

/** Gestures a woman may use in a chat line. */
export const WOMAN_CHAT_GESTURES: readonly Gesture[] = [
  "talk", "wave", "shy", "cheer", "heart", "fingerHeart", "peace", "waveBoth", "hug", "sway", "bounce",
  "chin", "tilt", "search", "yawn", "listen", "clap", "wink", "hairTwirl", "armsCrossed", "handsOnHips",
  "flex", "fidget", "stare", "pout", "tapFoot",
];

/** Gestures the cat may use in a chat line. */
export const CAT_CHAT_GESTURES: readonly Gesture[] = [
  "talk", "sway", "bounce", "tilt", "yawn", "groom", "knead", "slowBlink", "loaf", "headBump",
];

export const CHAT_MOODS: readonly Mood[] = ["neutral", "happy", "surprised", "angry", "sleepy", "relaxed", "sad"];
