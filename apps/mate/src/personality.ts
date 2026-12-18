// Personalities (0.1.62): each woman can have her own, chosen in Settings →
// Companions. Kuro has none: she is always a sweet, playful, ordinary cat.
//
// This file is the shared contract. The behavior profiles live in
// `profiles.ts`, the lines in `voices/`.
//
// What each one is like. Every personality stays wholesome, kind at heart and
// easy to live with: nothing sexual or suggestive, no threats, no violence, no
// self-harm, no insults that sting. Every one keeps the house rules: no bubbles
// while the user types, out of the way of the caret, quiet in meetings, videos,
// games and full screen, and never in charge of the user's cursor, focus,
// windows or keyboard.
//
// - sweet: today's companion. Kawaii, affectionate and cheerful: hearts, finger
//   hearts, peace signs, little waves, "Kawaii ne~". The default for anyone the
//   user adds.
// - spunky: bursting with energy, bubbly, competitive and loud. Hops, bounces,
//   cheers, flexes and winks more, moves around more, challenges housemates to
//   games, loves to win ("Let's gooo!", "Again! Again!").
// - flirty: charming, teasing and confident, in a playful, PG way: winks, blows
//   kisses, twirls her hair, pays the user compliments ("Looking good today~"),
//   teases; hugs and cheek kisses with housemates a bit more often. Never
//   suggestive: no poses that show off the body, no innuendo.
// - tough: cool, blunt, confident and secretly protective. Arms crossed, hands
//   on hips, flexes; few hearts; gives the user pep talks ("Get it done. You've
//   got this."); likes winning; a grudging side hug at most.
// - tsundere: prickly on the outside, caring on the inside: "I-it's not like I
//   wanted to sit with you or anything!" Crosses her arms, pouts, looks away,
//   gets flustered (and then pouts) when patted; a rare heart she tries to hide.
// - yandere: the cute, comedic kind only. Sweetly devoted to the user: watches
//   the pointer, stays close, hearts; a pouty, jealous stare when the user pats
//   or plays with another companion ("Don't look at her~ Look at me~ ♡"),
//   "You're mine~ ♡", "I'll always be right here~". No threats, no knives, no
//   harm to anyone, ever.
// - shy: quiet, gentle and easily flustered. Fidgets, twirls her hair, hides
//   her face, peeks from screen edges more, talks less, "u-um…"; warms up and
//   beams when patted gently.
// - annoying: a playful little pest who wants attention: "Hey. Hey. Hey.",
//   "Are you done yet?", taps her foot, waves her arms, pokes housemates,
//   follows the pointer around, talks more. Still never blocks anything: she
//   keeps every house rule above, and "annoying" means silly, not mean.

export const PERSONALITIES = ["sweet", "spunky", "flirty", "tough", "tsundere", "yandere", "shy", "annoying"] as const;
export type Personality = (typeof PERSONALITIES)[number];

/** Anyone without a choice saved, and every character the user adds. */
export const DEFAULT_PERSONALITY: Personality = "sweet";

/**
 * The built-in women's own until the user picks another (the same table as
 * `muelle_config::companion_default_personality`): a good mix out of the box.
 */
export const BUILT_IN_PERSONALITY: Readonly<Record<string, Personality>> = {
  cutegirl: "spunky", // Lizzy
  chloe: "tsundere",
  plu: "sweet", // Ashley
};

export function isPersonality(value: unknown): value is Personality {
  return typeof value === "string" && (PERSONALITIES as readonly string[]).includes(value);
}

/**
 * A character's personality: the one the settings name for her, else her
 * built-in default, else sweet. Kuro (and any cat) has none and gets sweet,
 * which the cat ignores.
 */
export function personalityOf(personalities: Readonly<Record<string, string>> | undefined, id: string): Personality {
  const chosen = personalities?.[id];
  if (isPersonality(chosen)) return chosen;
  return BUILT_IN_PERSONALITY[id] ?? DEFAULT_PERSONALITY;
}

/**
 * The personalities map as sent by the companion process (0.1.63: it used to
 * be dropped on the way in, so Settings' choices never reached the windows):
 * only string values under non-empty ids, at most 64; anything else is none.
 */
export function personalitiesFrom(sent: unknown): Readonly<Record<string, string>> | undefined {
  if (!sent || typeof sent !== "object" || Array.isArray(sent)) return undefined;
  const out: Record<string, string> = {};
  let n = 0;
  for (const [id, value] of Object.entries(sent as Record<string, unknown>)) {
    if (!id || typeof value !== "string" || n >= 64) continue;
    out[id] = value;
    n++;
  }
  return out;
}
