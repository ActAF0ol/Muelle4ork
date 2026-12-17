// What she says on her own (facts, the weather, the time, what the user is
// up to), and the lines companions say to each other. Pure: no timers, no
// DOM, no network. The brain asks about once a second and shows the answer.
//
// CONTRACT STUB (0.1.60): the signatures below are fixed; the bodies are
// placeholders to be replaced by the real tables and schedule.

import type { Context } from "./desktop";
import type { Gesture, Mood } from "./types";

export type Kind = "vrm" | "cat";

export interface ChatterInput {
  /** Brain clock, seconds (only differences matter). */
  now: number;
  /** Local wall-clock time, for the time of day. */
  wall: Date;
  settings: { talk: boolean; chattiness: number; appAware: boolean };
  context: Context | null;
  /** Seconds the user has been at the computer without a break of 5 minutes or more. */
  activeFor: number;
  /** Seconds since the last keyboard or mouse input. */
  idle: number;
  /** The user is typing: never a remark while they type. */
  typing: boolean;
  /** The brain allows a remark now: awake, on screen, free, not in a game, nothing full screen on her monitor. */
  canSpeak: boolean;
  /** How many companions are out, her included (1 …): together they talk no more than one would alone. */
  company: number;
}

export type RemarkTopic = "fact" | "weather" | "time" | "app" | "break" | "battery" | "greeting";

export interface Remark {
  text: string;
  /** A second, smaller line, or null. */
  detail: string | null;
  /** How long the bubble stays, in seconds (long enough to read). */
  seconds: number;
  /** What she does while saying it. */
  gesture: Gesture;
  mood: Mood;
  topic: RemarkTopic;
}

export class Chatter {
  constructor(
    readonly kind: Kind,
    readonly name: string,
    readonly index: number,
    private readonly rand: () => number = Math.random,
  ) {}

  /** Asked about once a second: a remark to say now, or null (most of the time). */
  next(input: ChatterInput): Remark | null {
    void input;
    return null;
  }

  /**
   * Something to say right away, for "Tell me something" in her menu:
   * ignores the schedule and `settings.talk`, never null.
   */
  now(input: ChatterInput): Remark {
    void input;
    void this.rand;
    return { text: "Did you know? Octopuses have three hearts!", detail: null, seconds: 5, gesture: "talk", mood: "happy", topic: "fact" };
  }

  /** She said something else (the time, an alarm, a phrase, a game line): remarks keep their distance. */
  spoke(now: number): void {
    void now;
  }
}

/** One line of a chat between two companions. */
export interface ScriptLine {
  /** 0 is the one who started the chat, 1 the other. */
  who: 0 | 1;
  text: string;
  /** Seconds the line shows; the next line starts when it ends. */
  seconds: number;
  gesture: Gesture;
  mood: Mood;
}

export interface Speaker {
  kind: Kind;
  name: string;
}

/** A short chat (3 to 6 lines) between companion `a` (who starts) and `b`. */
export function chatScript(a: Speaker, b: Speaker, context: Context | null, rand: () => number = Math.random): ScriptLine[] {
  void a;
  void b;
  void context;
  void rand;
  return [
    { who: 0, text: "Hi hi~!", seconds: 2.4, gesture: "waveBoth", mood: "happy" },
    { who: 1, text: "Hello~!", seconds: 2.4, gesture: "wave", mood: "happy" },
  ];
}

export type GameMoment =
  | "invite" // asking another companion to play
  | "accept"
  | "decline"
  | "rps" // the chant, shown while the fists pump
  | "win"
  | "lose"
  | "tie"
  | "pattyCake" // while playing pat-a-cake
  | "dance" // starting a dance (alone or together)
  | "applause" // watching another one dance
  | "highFive"
  | "thanks"; // after playing together

/** A short line (a few words) for a moment of a game. */
export function gameLine(moment: GameMoment, kind: Kind, rand: () => number = Math.random): string {
  void rand;
  if (moment === "rps") return "Rock, paper, scissors!";
  return kind === "cat" ? "Nya!" : "Yay~!";
}
