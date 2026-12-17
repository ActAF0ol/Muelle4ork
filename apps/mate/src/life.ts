// The companions' life together (0.1.61): who she'd like to spend time with
// and how, asked about once a second by the brain, which carries it out.
// Pure decisions only: no timers, no DOM, no desktop calls, no logging.
//
// STUB: the API below is FIXED (the brain codes against it); the Life agent
// fills in the bodies and may add private helpers and exports.

import type { CompanionSettings, Peer } from "./desktop";
import type { Kind, LifeEvent } from "./chatter";
import type { Game } from "./types";

export interface LifeSelf {
  index: number;
  kind: Kind;
  name: string;
  /** Her screen (index into the desktop's screens). */
  screen: number;
  /** Her feet on screen, physical pixels. */
  x: number;
  /** Free to do something with the others (not held, asleep, tucked, busy in a game or dance). */
  free: boolean;
}

export interface LifeInput {
  /** Brain seconds (the clock the brain's tests control). */
  now: number;
  /** Wall clock, ms since 1970 (time of day). */
  wall: number;
  self: LifeSelf;
  /** The other companions out, as the brain last heard (any screen). */
  peers: readonly Peer[];
  settings: Pick<CompanionSettings, "social" | "playAmount" | "talk" | "chattiness" | "travel">;
  /** The user has been at the computer lately (input within about two minutes). */
  userHere: boolean;
  /** The user is typing right now (games still fine away from where they type; the brain checks the spot). */
  typing: boolean;
  /** Her height on screen, physical pixels, for distances. */
  height: number;
}

/**
 * What she'd like to do now, if anything. `with`/`about` are the other
 * companion's index. The brain may still refuse (no room, partner busy) and
 * then reports nothing to `did`.
 */
export type LifeIntent =
  | { kind: "game"; game: Game; with: number } // play this with her (the brain invites; a peer on another monitor comes over or she goes)
  | { kind: "chat"; with: number } // a little conversation (chatScript), side by side
  | { kind: "visit"; with: number } // wander over and hang out near her for a while (stand, sit, sway together)
  | { kind: "react"; event: LifeEvent; about: number } // say something about another one's moment (reactLine)
  | null;

export class Life {
  constructor(index: number, kind: Kind, rand: () => number = Math.random) {
    void index;
    void kind;
    void rand;
  }

  /** Asked about once a second while she is out: what she'd like to do with the others now. */
  next(input: LifeInput): LifeIntent {
    void input;
    return null;
  }

  /** Something with the others happened (whoever started it): a game, chat, visit or reaction, at brain time `now`. */
  did(kind: "game" | "chat" | "visit" | "react", now: number): void {
    void kind;
    void now;
  }

  /** Another companion's moment, seen at brain time `now`; she may react to it on a later `next`. */
  saw(event: LifeEvent, about: number, now: number): void {
    void event;
    void about;
    void now;
  }
}
