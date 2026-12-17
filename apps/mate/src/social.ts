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
import {
  CHEEK_KISS_AT,
  DANCES,
  DANCE_BPM,
  DANCE_PHRASE_BEATS,
  EMBRACE_BACK,
  EMBRACE_FRONT,
  KISS_GIVER,
  KISS_RECEIVER,
  PAIR_GAMES,
  RPS_REVEAL,
  type Dance,
  type Game,
  type Gesture,
  type Mood,
} from "./types";

/** The games (types.ts GAMES); hug, kiss and pet from 0.1.61. */
export type GameKind = Game;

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
};
const GAMES: Record<GameKind, true> = { pattyCake: true, rps: true, dance: true, chat: true, highFive: true, hug: true, kiss: true, pet: true };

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

/** Whether two companions of these kinds play this game together. */
export function canPlay(a: Kind, b: Kind, game: GameKind): boolean {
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
  return { on: o.on, screen: Math.round(o.screen), window: o.window, y: o.y, x0: o.x0, x1: o.x1 };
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
    this.host.send(partner, { kind: "invite", id, game, meet: { ...meet }, picked, wait });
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
