// A personality's voice (0.1.62): the lines she says instead of, or as well
// as, the shared ones. Every field is optional: whatever a voice leaves out
// falls back to the shared tables (today's sweet, kawaii lines), so "sweet"
// needs nothing here.
//
// Writing rules (see `../personality.ts` for who each one is):
// - English, short, warm and funny; anime flavor welcome (~, ♡, ♪, "ne",
//   "baka", "ehehe") but readable by anyone.
// - Wholesome: nothing sexual or suggestive, no threats, violence, self-harm,
//   slurs or insults that sting; nothing about the user's body or looks beyond
//   a light compliment ("Looking sharp today~").
// - No real people, brands or copyrighted characters; no quotes from shows.
// - Never claim to see the screen's contents, window titles, what is typed or
//   who the user talks to: the companions only know the kind of app in front
//   (from the program's file name), the time, the weather and what happens on
//   the desktop (windows opening and moving, the pointer, pats, drags).
// - `{name}` stands for a housemate's or partner's name where a field says so,
//   nowhere else. No other placeholders.
// - Phrases (the `phrase` group) fit a small bubble: at most 28 characters.
//   Remarks: one sentence, at most 90 characters, plus an optional smaller
//   second line (`detail`) of at most 90.
// - Aim for variety: about 8–14 lines per list for phrases, 12–24 for
//   comments, 3–6 per greeting period and app kind.

import type { AppKind } from "../desktop";
import type { GameMoment, LifeEvent } from "../chatter";

/** A remark: the text, or the text and a smaller second line. */
export type VoiceLine = string | readonly [text: string, detail: string];

/** The apps she talks about (never meetings, videos or games). */
export type VoiceApp = Exclude<AppKind, "meeting" | "video" | "game">;

/** The once-a-day greetings' periods (as in chatter.ts). */
export type VoicePeriod = "morning" | "lunch" | "afternoon" | "evening" | "late" | "weekend";

export interface Voice {
  // ---- phrases: small bubbles the brain shows (≤ 28 characters, no detail)
  phrase?: {
    /** Little sounds and words of her own now and then ("Kawaii ne~"). */
    idle?: readonly string[];
    /** The user is back after a while away ("Okaeri~!"). */
    back?: readonly string[];
    /** The pointer came close and lingers ("Mmm~?"). */
    curious?: readonly string[];
    /** Patted on the head ("Meccha kawaii!"). */
    patted?: readonly string[];
    /** Clicked (poked) once. */
    poked?: readonly string[];
    /** Poked many times in a row. */
    pokedLots?: readonly string[];
    /** Picked up by the pointer. */
    pickedUp?: readonly string[];
    /** Put down again. */
    dropped?: readonly string[];
    /** Alone when the user asks her to play together ("No one to play with~"). */
    alone?: readonly string[];
    /** Her invite to eat together fell through, so she sits down to eat alone: light, never sad or guilt-trippy ("Hmph, more cake for me!"). */
    mealAlone?: readonly string[];
    /** About to nap. */
    sleepy?: readonly string[];
    /** Just woke up. */
    woken?: readonly string[];
    /** The user patted, picked up or played with another companion while she watched (`{name}` = that one). */
    otherGotAttention?: readonly string[];
  };

  // ---- remarks: what chatter says on its own (see chatter.ts)
  /** Little thoughts of her own. */
  comments?: readonly VoiceLine[];
  /** A word about another woman who is out (`{name}` = the housemate); never said about the cat. */
  aboutHousemate?: readonly VoiceLine[];
  /** A word about the cat who is out (`{name}` = the cat, a she: Kuro is an ordinary, playful cat). Without it, the shared cat lines. */
  aboutCat?: readonly VoiceLine[];
  /** A fuller welcome back after a long time away. */
  backRemarks?: readonly VoiceLine[];
  /** The once-a-day greetings, by period. */
  greetings?: Partial<Record<VoicePeriod, readonly VoiceLine[]>>;
  /** Said in front of a fun fact, the fact as the detail line ("Hmph. Fine, here's one:"). */
  factLeads?: readonly string[];
  /** A word about the kind of app in front. */
  apps?: Partial<Record<VoiceApp, readonly VoiceLine[]>>;
  /** A window just opened. */
  windowOpened?: readonly VoiceLine[];
  /** The window under her is moving (she rides along). */
  windowMoved?: readonly VoiceLine[];

  // ---- with housemates (see chatter.ts: gameLine, reactLine, chatScript)
  /** Game and affection moments, by moment (`{name}` = the partner where it fits). */
  games?: Partial<Record<GameMoment, readonly string[]>>;
  /** Her word about another companion's moment (`{name}` = that one). */
  reactions?: Partial<Record<LifeEvent, readonly string[]>>;
}
