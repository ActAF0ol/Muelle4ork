// The companions' life together (0.1.61): who she'd like to spend time with
// and how, asked about once a second by the brain, which carries it out.
// Pure decisions only: no timers, no DOM, no desktop calls, no logging.
//
// Each companion runs her own Life and they never talk to each other here, so
// the group's pace comes from arithmetic: a kind of thing (a game, a chat, a
// visit) comes due on a random schedule counted only while she could do it
// (the user around, she and someone she can reach free), and her share of the
// group's rate is divided by how many of them could start one. Together they
// keep the rate the settings ask for however many are out.

import type { CompanionSettings, Peer } from "./desktop";
import type { Kind, LifeEvent } from "./chatter";
import type { Appetite } from "./profiles";
import { PAIR_GAMES, type Game, type Meal } from "./types";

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
  /**
   * Her personality's appetite (profiles.ts, 0.1.62): how often she starts
   * games, visits and chats herself, and which games she likes. Left out (or
   * all 1, like sweet), she is as she was.
   */
  appetite?: Appetite;
  /**
   * Meals together (0.1.62): she can sit down to one now (the brain says so
   * outside meetings, videos and games). Left out, Life never suggests one.
   * Never while the user types either way.
   */
  meals?: boolean;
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
  | { kind: "meal"; meal: Meal; with: number } // a meal together (0.1.62); `with` -1: on her own
  | null;

// ------------------------------------------------------------------ pacing

/**
 * Mean seconds between games for the whole group (counted while two of them
 * could play and the user is around): playAmount 0 … 1, geometric between.
 */
export const GAME_RARE = 1050;
export const GAME_OFTEN = 48;
/** Mean seconds between chats for the whole group: chattiness 0 … 1 (talk on). */
export const CHAT_RARE = 1500;
export const CHAT_OFTEN = 45;
/** Mean seconds between visits (one walking over to another) for the whole group: playAmount 0 … 1. */
export const VISIT_RARE = 1500;
export const VISIT_OFTEN = 150;
/**
 * Mean seconds between meals together for the whole group, and between a
 * woman's meals on her own (0.1.62): playAmount 0 … 1. Never while the user
 * types, and only when the brain says she can (`meals`).
 */
export const MEAL_RARE = 3600;
export const MEAL_OFTEN = 480;
export const SOLO_RARE = 10800;
export const SOLO_OFTEN = 1800;
/** While the user types, games come due this much slower (chats and visits don't). */
const TYPING_GAMES = 0.5;
/** A call this long after the last one counts as this long (she was away, or the brain paused). */
const MAX_STEP = 5;
/** Nothing of her own in her first seconds out, staggered by index. */
const START_QUIET = 20;
const START_STAGGER = 6;
/** A drawn wait, in units of the mean, is kept within these (exponential otherwise). */
const GAP_MIN = 0.12;
const GAP_MAX = 3.5;
/** After asking, nothing else for this long: the brain is getting it going. */
const ASK_HOLD = 6;
/** Not taken up (no `did` once she is free again): ask again after this, and let it go after MAX_TRIES. */
const RETRY_MIN = 8;
const RETRY_SPREAD = 12;
const MAX_TRIES = 3;
/** After taking part in anything, a breather before she starts something herself (seconds). */
const REST: Record<"game" | "chat" | "visit" | "react" | "meal", number> = { game: 10, chat: 6, visit: 4, react: 3, meal: 10 };
/** The same kind of thing again, from her, no sooner than this (game, chat, visit, meal together, meal alone). */
const COOL = [15, 12, 45, 300, 900];
/** How freely she reaches someone on another monitor: travel × this, at most 1 (travel 0: never). */
const CROSS_GAIN = 2;
/** Someone on another monitor, when someone on her own is free too. */
const CROSS_PREF = 0.35;
/** Within this many heights she is "nearby"; closer than VISIT_FAR they are together already. */
const NEAR = 2.2;
const VISIT_FAR = 1.6;
/** Someone who came out or over within this many seconds has "just arrived". */
const ARRIVED = 90;
/** Not done this together for this long: she'd like to again. */
const LATELY = 600;

/** A reaction comes this soon after the moment or not at all (seconds). */
export const REACT_WINDOW = 6;
/** How likely the best-placed one says something about each moment (before chattiness). */
const REACT_CHANCE: Record<LifeEvent, number> = {
  arrive: 0.9,
  back: 0.75,
  wake: 0.45,
  nap: 0.4,
  dance: 0.6,
  held: 0.5,
  dropped: 0.3,
  patted: 0.35,
  petted: 0.45,
  won: 0.65,
  remark: 0, // by chattiness alone, see reactChance
  leave: 0.55,
  meal: 0.3, // a housemate sitting down to eat nearby: an envious or cute remark now and then
};
/** The second-best placed one answers this much as often; nobody further away does. */
const REACT_SECOND = 0.2;
/** Moments heard across monitors (a hello, a welcome back), this much as often. */
const REACT_AFAR = 0.5;
/** Seconds between two reactions of hers: chattiness 0 … 1. */
const REACT_GAP_QUIET = 30;
const REACT_GAP_CHATTY = 8;
/** After a reaction, nothing else for this long (the line is on screen). */
const REACT_HOLD = 4;

/** Which games she likes to start, by pair (the cat's own way with a woman apart). "chat" has its own pace. */
const VV_LIKES: Partial<Record<Game, number>> = { pattyCake: 1, rps: 1, dance: 0.8, highFive: 0.9, hug: 0.55, kiss: 0.3 };
const VC_LIKES: Partial<Record<Game, number>> = { pet: 3, pattyCake: 0.7, dance: 0.6 };
const CV_LIKES: Partial<Record<Game, number>> = { pet: 1.4, pattyCake: 0.7, dance: 0.6 };

const GAME = 0;
const CHAT = 1;
const VISIT = 2;
/** Meals (0.1.62): together, and on her own. Their waits come from a stream of their own, so the rest goes as before. */
const MEAL = 3;
const SOLO = 4;
type Slot = typeof GAME | typeof CHAT | typeof VISIT | typeof MEAL | typeof SOLO;

/**
 * What a meal is at this time of day (local clock): café in the morning, a
 * meal at lunch (11:30 … 13:30) and dinner (18:00 … 20:00), café or dessert
 * in the afternoon, dessert late in the evening and at night.
 */
export function mealFor(wall: number, rand: () => number = Math.random): Meal {
  const d = new Date(Number.isFinite(wall) ? wall : 0);
  const h = d.getHours() + d.getMinutes() / 60;
  if (h >= 5 && h < 11.5) return "cafe";
  if (h >= 11.5 && h < 13.5) return "meal";
  if (h >= 13.5 && h < 18) return rand() < 0.5 ? "cafe" : "dessert";
  if (h >= 18 && h < 20) return "meal";
  return "dessert";
}

/** A small seeded stream (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** "vv" two women, "vc" a woman and the cat (either way round), null otherwise. */
export function pairOf(a: Kind, b: Kind): "vv" | "vc" | null {
  if (a === "vrm" && b === "vrm") return "vv";
  if (a !== b) return "vc";
  return null;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function share(x: number, fallback: number): number {
  return Number.isFinite(x) ? clamp(x, 0, 1) : fallback;
}

/** A scale from a profile: finite and not below 0 (1 when broken). */
function positive(x: number): number {
  return Number.isFinite(x) ? Math.max(0, x) : 1;
}

/** Geometric between `rare` (at 0) and `often` (at 1). */
function between(rare: number, often: number, t: number): number {
  return rare * Math.pow(often / rare, t);
}

function gameMean(settings: LifeInput["settings"]): number {
  return between(GAME_RARE, GAME_OFTEN, share(settings.playAmount, 0.5));
}

function chatMean(settings: LifeInput["settings"]): number {
  return settings.talk ? between(CHAT_RARE, CHAT_OFTEN, share(settings.chattiness, 0.35)) : Infinity;
}

function visitMean(settings: LifeInput["settings"]): number {
  return between(VISIT_RARE, VISIT_OFTEN, share(settings.playAmount, 0.5));
}

function mealMean(settings: LifeInput["settings"]): number {
  return between(MEAL_RARE, MEAL_OFTEN, share(settings.playAmount, 0.5));
}

function soloMean(settings: LifeInput["settings"]): number {
  return between(SOLO_RARE, SOLO_OFTEN, share(settings.playAmount, 0.5));
}

/** The group's mean seconds between games, chats and visits for these settings (chat Infinity with talk off). */
export function lifeMeans(settings: LifeInput["settings"]): { game: number; chat: number; visit: number } {
  return { game: gameMean(settings), chat: chatMean(settings), visit: visitMean(settings) };
}

/** What she remembers about one of the others. */
interface Memo {
  /** Brain time she was last in the peers list, and on which screen. */
  seen: number;
  screen: number;
  /** When she came out, came back or came over to this screen. */
  arrived: number;
  /** The last thing they did together: a game, "chat", "visit", or "game" when the game is unknown. */
  last: string | null;
  gameAt: number;
  chatAt: number;
  visitAt: number;
}

export class Life {
  private readonly rand: () => number;
  /** Meals' own stream (0.1.62): drawing from it leaves everything else as it was. */
  private readonly mealRand: () => number;
  private readonly memos = new Map<number, Memo>();
  /** The peers as of the last `next` (for `saw`, which has none). */
  private peers: readonly Peer[] = [];
  private start = 0;
  private last: number | null = null;

  /** Per kind (game, chat, visit, meal, meal alone): progress toward the drawn wait, both in units of the mean. */
  private readonly progress = [0, 0, 0, 0, 0];
  private readonly gap = [0, 0, 0, 0, 0];
  private readonly retryAt = [-Infinity, -Infinity, -Infinity, -Infinity, -Infinity];
  private readonly coolUntil = [-Infinity, -Infinity, -Infinity, -Infinity, -Infinity];
  private readonly tries = [0, 0, 0, 0, 0];
  /** What she last asked the brain for and hasn't heard back about (-1 none). */
  private ask = -1;
  private askWith = -1;
  private askGame: Game | null = null;
  /** Nothing new before these: an ask under way, a breather after taking part. */
  private holdUntil = -Infinity;
  private restUntil = -Infinity;
  private lastPartner = -1;
  private lastGame: Game | null = null;
  /** Her appetite as of the last `next` (0.1.62); null: today's. */
  private appetite: Appetite | null = null;

  /** This call's view of the others (from `scan`): how many she could start something with, weighted by `base`. */
  private count = 0;
  private reach = 0;
  private reachVisit = 0;
  private sameFree = false;
  private cross = 0;

  /** A moment she might say something about. */
  private pendEvent: LifeEvent | null = null;
  private pendAbout = -1;
  private pendAt = -Infinity;
  /** Where the one it's about was when it happened (-1 unknown). */
  private pendScreen = -1;
  private pendX = 0;
  /** When she says it: NaN not decided yet, Infinity she won't. */
  private pendFireAt = NaN;
  private reactAt = -Infinity;
  /** The last moment heard (the brain may tell the same one twice). */
  private heardEvent: LifeEvent | null = null;
  private heardAbout = -1;
  private heardAt = -Infinity;

  constructor(
    readonly index: number,
    readonly kind: Kind,
    rand: () => number = Math.random,
  ) {
    this.rand = rand;
    for (let k = 0; k < 3; k++) this.gap[k] = this.draw();
    this.mealRand = seeded(0x51ed27 + 7919 * (Number.isFinite(index) ? index : 0) + (kind === "cat" ? 1 : 0));
    this.gap[MEAL] = this.draw(this.mealRand);
    this.gap[SOLO] = this.draw(this.mealRand);
  }

  /** Asked about once a second while she is out: what she'd like to do with the others now. */
  next(input: LifeInput): LifeIntent {
    const now = input.now;
    if (!Number.isFinite(now)) return null;
    const prev = this.last;
    const step = prev === null ? 0 : clamp(now - prev, 0, MAX_STEP);
    this.last = now;
    if (prev === null) this.start = now;
    this.peers = input.peers;
    this.appetite = input.appetite ?? null;
    this.watch(input, prev);
    if (this.pendEvent !== null && (now - this.pendAt > REACT_WINDOW || now < this.pendAt - 1)) this.pendEvent = null;

    const self = input.self;
    // Asked, and free again without hearing back: the brain couldn't. Again later, or let it go.
    if (this.ask >= 0 && self.free && now >= this.holdUntil) this.refused(now);

    const s = input.settings;
    if (!s.social || !input.userHere || !self.free) return null;
    this.scan(input);
    if (this.count > 0 && step > 0) {
      // Her share: the others she could start something with, weighted by how freely she reaches them.
      const n = 1 + this.count;
      // Her personality: some start things more often than others (shy less, spunky more).
      const a = this.appetite;
      const starts = a ? positive(a.initiative) : 1;
      this.progress[GAME] += ((step * this.reach * (input.typing ? TYPING_GAMES : 1)) / (gameMean(s) * n)) * starts;
      if (s.talk) this.progress[CHAT] += ((step * this.reach) / (chatMean(s) * n)) * (a ? positive(a.chats) : 1);
      this.progress[VISIT] += ((step * this.reachVisit) / (visitMean(s) * n)) * starts;
      if (input.meals && !input.typing) this.progress[MEAL] += ((step * this.reach) / (mealMean(s) * n)) * this.mealAppetite();
    }
    // On her own (a woman): a meal now and then, rarely.
    if (this.kind === "vrm" && input.meals && !input.typing && step > 0) this.progress[SOLO] += (step / soloMean(s)) * this.mealAppetite();

    // A moment she saw is answered even when the one it's about has gone (left alone after a goodbye).
    const react = this.reaction(input);
    if (react) return react;
    if (now < this.holdUntil || now < this.restUntil || now - this.start < START_QUIET + START_STAGGER * clamp(this.index, 0, 4)) return null;
    if (!input.peers.length) return this.soloMeal(input);
    // While the user types: a chat or a visit before a game (and no meals).
    if (input.typing) return this.chat(input) ?? this.visit(input) ?? this.game(input);
    return this.meal(input) ?? this.game(input) ?? this.chat(input) ?? this.visit(input) ?? this.soloMeal(input);
  }

  /**
   * Something with the others happened (whoever started it): a game, chat,
   * visit or reaction, at brain time `now`. `partner` (her index) and `game`
   * are optional; without them, what she asked for last is assumed when it
   * was this kind.
   */
  did(kind: "game" | "chat" | "visit" | "react" | "meal", now: number, partner?: number, game?: Game | "meal"): void {
    if (!Number.isFinite(now) || !Object.prototype.hasOwnProperty.call(REST, kind)) return;
    let other = typeof partner === "number" && Number.isFinite(partner) ? partner : -1;
    // A meal (0.1.62): together, or on her own when there is nobody else.
    const together = other >= 0 && other !== this.index;
    const k = kind === "game" ? GAME : kind === "chat" ? CHAT : kind === "visit" ? VISIT : kind === "meal" ? (together || this.ask === MEAL ? MEAL : SOLO) : -1;
    let played: Game | null = game === "meal" ? null : (game ?? null);
    if (this.ask >= 0) {
      if (this.ask === k) {
        if (other < 0) other = this.askWith;
        if (played === null && k === GAME) played = this.askGame;
        this.tries[k] = 0;
      }
      this.ask = -1;
    }
    this.restUntil = Math.max(this.restUntil, now + REST[kind]);
    if (k < 0) {
      this.reactAt = now;
      this.pendEvent = null;
      return;
    }
    this.reset(k as Slot);
    this.coolUntil[k] = now + COOL[k];
    if (k === GAME && played !== null && played !== "chat") this.lastGame = played;
    if (other < 0 || other === this.index) return;
    if (k === MEAL || k === SOLO) {
      this.lastPartner = other;
      return;
    }
    const m = this.memo(other, now);
    this.lastPartner = other;
    if (k === GAME) {
      m.gameAt = now;
      m.last = played === "chat" ? "chat" : (played ?? "game");
    } else if (k === CHAT) {
      m.chatAt = now;
      m.last = "chat";
    } else {
      m.visitAt = now;
      m.last = "visit";
    }
  }

  /** Another companion's moment, seen at brain time `now`; she may react to it on a later `next`. */
  saw(event: LifeEvent, about: number, now: number): void {
    if (about === this.index || !Number.isFinite(now) || !(event in REACT_CHANCE)) return;
    // The same moment told twice is one moment.
    if (event === this.heardEvent && about === this.heardAbout && now - this.heardAt <= REACT_WINDOW) return;
    this.heardEvent = event;
    this.heardAbout = about;
    this.heardAt = now;
    this.pendEvent = event;
    this.pendAbout = about;
    this.pendAt = now;
    this.pendFireAt = NaN;
    this.pendScreen = -1;
    this.pendX = 0;
    for (let i = 0; i < this.peers.length; i++) {
      const p = this.peers[i];
      if (p.index !== about) continue;
      this.pendScreen = p.screen;
      this.pendX = p.x;
      break;
    }
    // Someone who just came out or back is the one to spend time with.
    if (event === "arrive" || event === "back") this.memo(about, now).arrived = now;
  }

  // ---------------------------------------------------------------- the others

  private memo(index: number, now: number): Memo {
    let m = this.memos.get(index);
    if (!m) {
      m = { seen: now, screen: -1, arrived: -Infinity, last: null, gameAt: -Infinity, chatAt: -Infinity, visitAt: -Infinity };
      this.memos.set(index, m);
    }
    return m;
  }

  /** Notes who came out, came back (missing from the last call's list) or came over to her screen. */
  private watch(input: LifeInput, prev: number | null): void {
    const now = input.now;
    for (let i = 0; i < input.peers.length; i++) {
      const p = input.peers[i];
      let m = this.memos.get(p.index);
      if (!m) {
        m = this.memo(p.index, now);
        if (prev !== null) m.arrived = now;
      } else if (prev !== null && m.seen < prev) {
        m.arrived = now;
      } else if (p.screen !== m.screen && m.screen >= 0 && p.screen === input.self.screen) {
        m.arrived = now;
      }
      m.seen = now;
      m.screen = p.screen;
    }
  }

  /** Who she could do something with now, and how freely (see `base`). */
  private scan(input: LifeInput): void {
    const self = input.self;
    this.cross = clamp(share(input.settings.travel, 0.3) * CROSS_GAIN, 0, 1);
    let count = 0;
    let reach = 0;
    let reachVisit = 0;
    let sameFree = false;
    for (let i = 0; i < input.peers.length; i++) {
      const p = input.peers[i];
      const b = this.base(p, self);
      if (b <= 0) continue;
      // Someone on another monitor counts only as much as she'd reach her, so a
      // little travel doesn't thin out the games on her own screen.
      count += b;
      const same = p.screen === self.screen;
      if (same) sameFree = true;
      if (b > reach) reach = b;
      if ((!same || Math.abs(p.x - self.x) >= VISIT_FAR * Math.max(input.height, p.height, 1)) && b > reachVisit) reachVisit = b;
    }
    this.count = count;
    this.reach = reach;
    this.reachVisit = reachVisit;
    this.sameFree = sameFree;
  }

  /** 1 for a free companion on her screen, `cross` (by travel) on another, 0 when not free or no pair. */
  private base(p: Peer, self: LifeSelf): number {
    if (!p.free || p.on === "none" || p.index === self.index || pairOf(this.kind, p.kind) === null) return 0;
    return p.screen === self.screen ? 1 : this.cross;
  }

  /** How much she'd like `p` for this kind of thing now (0: not her). */
  private like(input: LifeInput, p: Peer, slot: Slot): number {
    const self = input.self;
    let w = this.base(p, self);
    if (w <= 0) return 0;
    const now = input.now;
    const same = p.screen === self.screen;
    const near = same && Math.abs(p.x - self.x) < NEAR * Math.max(input.height, p.height, 1);
    if (slot === VISIT && same && Math.abs(p.x - self.x) < VISIT_FAR * Math.max(input.height, p.height, 1)) return 0;
    if (!same && this.sameFree) w *= CROSS_PREF;
    const m = this.memos.get(p.index);
    if (m) {
      if (now - m.arrived < ARRIVED) w *= slot === GAME ? 2 : 3;
      const at = slot === GAME ? m.gameAt : slot === CHAT ? m.chatAt : m.visitAt;
      if (now - at > LATELY) w *= 1.6;
      // Not the same thing twice in a row with her when someone else is there.
      if ((slot === CHAT && m.last === "chat") || (slot === VISIT && m.last === "visit")) w *= 0.35;
    }
    if (slot !== VISIT && near) w *= 1.5;
    if (p.index === this.lastPartner) w *= 0.6;
    return w;
  }

  /** A partner for this kind of thing, by `like`, or null. */
  private partner(input: LifeInput, slot: Slot, rand: () => number = this.rand): Peer | null {
    let total = 0;
    for (let i = 0; i < input.peers.length; i++) total += this.like(input, input.peers[i], slot);
    if (total <= 0) return null;
    let r = rand() * total;
    let chosen: Peer | null = null;
    for (let i = 0; i < input.peers.length; i++) {
      const w = this.like(input, input.peers[i], slot);
      if (w <= 0) continue;
      chosen = input.peers[i];
      r -= w;
      if (r < 0) break;
    }
    return chosen;
  }

  private gameLike(game: Game, pair: "vv" | "vc", last: string | null): number {
    if (game === "chat" || game === last) return 0;
    const likes = pair === "vv" ? VV_LIKES : this.kind === "cat" ? CV_LIKES : VC_LIKES;
    let w = likes[game] ?? 0;
    // Her personality's taste (flirty hugs more, tough high-fives more); the cat has none.
    const taste = this.kind === "cat" ? undefined : this.appetite?.games[game];
    if (taste !== undefined) w *= positive(taste);
    return game === this.lastGame ? w * 0.5 : w;
  }

  /** A game the two of them can play (PAIR_GAMES), not the one they played last together. */
  private chooseGame(p: Peer): Game | null {
    const pair = pairOf(this.kind, p.kind);
    if (pair === null) return null;
    const games = PAIR_GAMES[pair];
    const last = this.memos.get(p.index)?.last ?? null;
    let total = 0;
    for (let i = 0; i < games.length; i++) total += this.gameLike(games[i], pair, last);
    if (total <= 0) return null;
    let r = this.rand() * total;
    let chosen: Game | null = null;
    for (let i = 0; i < games.length; i++) {
      const w = this.gameLike(games[i], pair, last);
      if (w <= 0) continue;
      chosen = games[i];
      r -= w;
      if (r < 0) break;
    }
    return chosen;
  }

  // ---------------------------------------------------------------- schedule

  /** A wait in units of the mean: exponential, kept from the extremes. */
  private draw(rand: () => number = this.rand): number {
    const x = -Math.log(1 - Math.min(rand(), 0.999999));
    return clamp(x, GAP_MIN, GAP_MAX);
  }

  /** The stream a kind of thing draws from (meals their own). */
  private randOf(slot: Slot): () => number {
    return slot === MEAL || slot === SOLO ? this.mealRand : this.rand;
  }

  private reset(slot: Slot): void {
    this.progress[slot] = 0;
    this.gap[slot] = this.draw(this.randOf(slot));
    this.retryAt[slot] = -Infinity;
  }

  /** Whether this kind of thing is hers to start now. */
  private due(slot: Slot, now: number): boolean {
    return this.progress[slot] >= this.gap[slot] && now >= this.retryAt[slot] && now >= this.coolUntil[slot];
  }

  private asked(slot: Slot, now: number, other: number, game: Game | null): void {
    this.ask = slot;
    this.askWith = other;
    this.askGame = game;
    this.holdUntil = now + ASK_HOLD;
  }

  private refused(now: number): void {
    const slot = this.ask as Slot;
    this.ask = -1;
    if (++this.tries[slot] >= MAX_TRIES) {
      this.tries[slot] = 0;
      this.reset(slot);
    } else {
      this.retryAt[slot] = now + RETRY_MIN + this.randOf(slot)() * RETRY_SPREAD;
    }
  }

  private game(input: LifeInput): LifeIntent {
    if (!this.due(GAME, input.now)) return null;
    const p = this.partner(input, GAME);
    const game = p ? this.chooseGame(p) : null;
    if (!p || !game) return null;
    this.asked(GAME, input.now, p.index, game);
    return { kind: "game", game, with: p.index };
  }

  /** Her personality's appetite for meals (1 when she has none). */
  private mealAppetite(): number {
    const m = this.appetite?.meals;
    return m === undefined ? 1 : positive(m);
  }

  /** A meal with someone she can reach (two women, or a woman and Kuro), the meal by the time of day. */
  private meal(input: LifeInput): LifeIntent {
    if (!input.meals || input.typing || !this.due(MEAL, input.now)) return null;
    const p = this.partner(input, GAME, this.mealRand);
    if (!p) return null;
    const meal = mealFor(input.wall, this.mealRand);
    this.asked(MEAL, input.now, p.index, null);
    return { kind: "meal", meal, with: p.index };
  }

  /** A meal on her own, now and then (a woman; Kuro never eats alone). */
  private soloMeal(input: LifeInput): LifeIntent {
    if (this.kind !== "vrm" || !input.meals || input.typing || !this.due(SOLO, input.now)) return null;
    const meal = mealFor(input.wall, this.mealRand);
    this.asked(SOLO, input.now, -1, null);
    return { kind: "meal", meal, with: -1 };
  }

  private chat(input: LifeInput): LifeIntent {
    if (!input.settings.talk || !this.due(CHAT, input.now)) return null;
    const p = this.partner(input, CHAT);
    if (!p) return null;
    this.asked(CHAT, input.now, p.index, null);
    return { kind: "chat", with: p.index };
  }

  private visit(input: LifeInput): LifeIntent {
    if (!this.due(VISIT, input.now)) return null;
    const p = this.partner(input, VISIT);
    if (!p) return null;
    this.asked(VISIT, input.now, p.index, null);
    return { kind: "visit", with: p.index };
  }

  // ---------------------------------------------------------------- reactions

  /** Her answer to a moment she saw, when it's hers to give and its time has come. */
  private reaction(input: LifeInput): LifeIntent {
    const event = this.pendEvent;
    // Not while the brain is taking up something she just asked for.
    if (event === null || !input.settings.talk || (this.ask >= 0 && input.now < this.holdUntil)) return null;
    if (Number.isNaN(this.pendFireAt)) this.pendFireAt = this.decide(input, event);
    if (input.now < this.pendFireAt) return null;
    this.pendEvent = null;
    this.reactAt = input.now;
    this.holdUntil = Math.max(this.holdUntil, input.now + REACT_HOLD);
    return { kind: "react", event, about: this.pendAbout };
  }

  /**
   * Whether she answers and when: the free one best placed to see it (nearest
   * the one it's about on that screen, the lower index on a tie) usually
   * does, the next one now and then, nobody else. Each works out the same
   * order from what she knows, so about one of them speaks.
   */
  private decide(input: LifeInput, event: LifeEvent): number {
    const self = input.self;
    const now = input.now;
    const c = share(input.settings.chattiness, 0.35);
    if (now - this.reactAt < REACT_GAP_QUIET + (REACT_GAP_CHATTY - REACT_GAP_QUIET) * c) return Infinity;
    // Where the one it's about is now (she may have just come over), and where she was.
    let screenNow = -1;
    let xNow = 0;
    for (let i = 0; i < input.peers.length; i++) {
      const p = input.peers[i];
      if (p.index !== this.pendAbout) continue;
      screenNow = p.screen;
      xNow = p.x;
      break;
    }
    const afar = event === "arrive" || event === "back";
    const mine = this.distance(self.screen, self.x, screenNow, xNow);
    if (mine === Infinity && !afar) return Infinity;
    let rank = 0;
    for (let i = 0; i < input.peers.length; i++) {
      const p = input.peers[i];
      if (p.index === this.pendAbout || p.index === self.index || !p.free) continue;
      const d = this.distance(p.screen, p.x, screenNow, xNow);
      if (d === Infinity && !afar) continue;
      if (d < mine || (d === mine && p.index < self.index)) rank++;
    }
    if (rank > 1) return Infinity;
    let chance = event === "remark" ? 0.08 + 0.42 * c : REACT_CHANCE[event] * (0.5 + 0.5 * c);
    if (rank === 1) chance *= REACT_SECOND;
    if (mine === Infinity) chance *= REACT_AFAR;
    if (this.rand() >= chance) return Infinity;
    return now + (rank === 0 ? 0.6 + this.rand() * 1.6 : 2.4 + this.rand() * 2.2);
  }

  /** How far someone at (screen, x) is from the one the moment is about: Infinity on another screen. */
  private distance(screen: number, x: number, screenNow: number, xNow: number): number {
    if (screenNow < 0 && this.pendScreen < 0) return 0;
    let d = Infinity;
    if (screenNow >= 0 && screen === screenNow) d = Math.abs(x - xNow);
    if (this.pendScreen >= 0 && screen === this.pendScreen) d = Math.min(d, Math.abs(x - this.pendX));
    return d;
  }
}
