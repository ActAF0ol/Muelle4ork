// The built-in characters' scripts (0.1.63), by id. A custom .vrm character
// (or anything without an id) has none and talks exactly as before.

import { ASHLEY } from "./ashley";
import { CHLOE } from "./chloe";
import { KURO } from "./kuro";
import { LIZZY } from "./lizzy";
import type { CharacterId, CharacterScript } from "./types";

export type { CharacterChat, CharacterId, CharacterScript } from "./types";
export { CAT_CHAT_GESTURES, CHARACTER_IDS, CHAT_MOODS, WOMAN_CHAT_GESTURES } from "./types";

export const SCRIPTS: Readonly<Record<CharacterId, CharacterScript>> = {
  cutegirl: LIZZY,
  chloe: CHLOE,
  plu: ASHLEY,
  kuro: KURO,
};

/** Her script, or null for a custom character, an unknown id or no id at all. */
export function scriptOf(id: string | null | undefined): CharacterScript | null {
  if (!id || !Object.prototype.hasOwnProperty.call(SCRIPTS, id)) return null;
  return SCRIPTS[id as CharacterId];
}
