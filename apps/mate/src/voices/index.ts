// Every personality's voice (0.1.62). Sweet is the shared tables themselves.

import type { Personality } from "../personality";
import { annoying } from "./annoying";
import { flirty } from "./flirty";
import { shy } from "./shy";
import { spunky } from "./spunky";
import { tough } from "./tough";
import { tsundere } from "./tsundere";
import type { Voice } from "./types";
import { yandere } from "./yandere";

export type { Voice, VoiceApp, VoiceLine, VoicePeriod } from "./types";

export const VOICES: Readonly<Record<Personality, Voice>> = {
  sweet: {},
  spunky,
  flirty,
  tough,
  tsundere,
  yandere,
  shy,
  annoying,
};

export function voiceOf(personality: Personality): Voice {
  return VOICES[personality] ?? {};
}

/** The phrase keys a voice can fill (small bubbles the brain shows). */
export type PhraseKey = keyof NonNullable<Voice["phrase"]>;

/**
 * A phrase for `key`: from her voice when it has some (the shared one instead
 * `share` of the time, so the old favourites still turn up now and then), else
 * from `fallback`. `{name}` becomes `name` when given. Null when there is
 * nothing to say (no lines anywhere, or a `{name}` line without a name).
 */
export function pickPhrase(
  personality: Personality,
  key: PhraseKey,
  fallback: readonly string[] | string | null,
  rand: () => number = Math.random,
  name?: string,
  share = 0.25,
): string | null {
  const own = voiceOf(personality).phrase?.[key] ?? [];
  const shared = fallback === null ? [] : typeof fallback === "string" ? [fallback] : fallback;
  const pool = own.length && (shared.length === 0 || rand() >= share) ? own : shared;
  if (!pool.length) return null;
  const text = pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))];
  if (text.includes("{name}")) return name ? text.split("{name}").join(name) : null;
  return text;
}
