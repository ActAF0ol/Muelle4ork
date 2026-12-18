// How a companion behaves on the desktop. It works in physical screen pixels:
// `pos` is the anchor (the feet when standing, the seat when sitting, the
// grip while held), and the window is placed around it every frame.

import {
  DANCES,
  EMBRACE_FACING,
  EMBRACE_GAP,
  FEED_AT,
  KISS_FACING,
  KISS_GAP,
  MEALS,
  MEAL_CAT_OFFSET,
  MEAL_GAP,
  MEAL_TABLE_TOP,
  MEAL_TABLE_WIDTH,
  PET_GAP,
  restingMotion,
  type Body,
  type Contact,
  type Dance,
  type Gesture,
  type HandItem,
  type Meal,
  type MealTable,
  type Motion,
  type Mood,
  type Point,
} from "./types";
import type {
  Command,
  CompanionSettings,
  Context,
  Desktop,
  Ledge,
  Peer,
  PeerStatus,
  Rect,
  Screen,
  SocialMessage,
  Surfaces,
  Typing,
} from "./desktop";
import type { Effects } from "./fx";
import { Chatter, gameLine, reactLine, type ChatterInput, type GameMoment, type Kind, type LifeEvent, type Remark, type Speaker } from "./chatter";
import {
  actAt,
  buildMealPlan,
  buildPlan,
  canPlay,
  gamesFor,
  isDance,
  isGame,
  MEAL_INVITES,
  MEET_WAIT,
  mealTable,
  plays,
  PHRASE_SECONDS,
  planLength,
  servedItem,
  sideBySide,
  palmsMeet,
  PALMS_RATIO,
  Social,
  START_LEAD,
  type Act,
  type GameKind,
  type Meet,
  type Phase,
  type Plan,
  type Session,
} from "./social";
import { Life, type LifeInput, type LifeIntent } from "./life";
import { MEAL_FADE_OUT } from "./meal/geometry";
import { personalityOf, type Personality } from "./personality";
import { profileOf, type Profile } from "./profiles";
import { pickPhrase, voiceOf, type PhraseKey } from "./voices";
import { catState, greeting, LIVELY, nextHabit, PLAY, PLAY_REACH, QUICK, urgent, type CatState } from "./cat/habits";

/** The part of a window's top edge she can use (visible, on a screen, not at its very top). */
interface Spot {
  window: number;
  left: number;
  right: number;
  top: number;
  /** The top of the work area of the screen it is on. */
  roof: number;
}

type Support =
  | { kind: "floor"; screen: number; left: number; right: number; top: number }
  | {
      kind: "ledge";
      window: number;
      left: number;
      right: number;
      top: number;
      /** The window's top edge as last reported, to tell a move from a resize. */
      edgeLeft: number;
      edgeRight: number;
      /**
       * Whether that edge came from the window itself (a `ledge` event) or is
       * only the uncovered piece the surfaces listed; then which of the
       * piece's ends were cut (by a window in front or a screen's edge).
       */
      edgeKnown: boolean;
      cutLeft: boolean;
      cutRight: boolean;
    };

type Mode =
  | "idle" // standing on a support, thinking about what to do next
  | "walk"
  | "sit" // on a ledge, legs over the side
  | "rest" // on the floor, knees up
  | "crouch" // about to jump
  | "air"
  | "land"
  | "held"
  | "nap"
  | "tucked"
  | "hidden";

/**
 * Why she is tucked away: a maximized window, the menu, the user typing
 * where she was (0.1.60), or a shy one peeking in from the edge for a
 * while (0.1.62; she comes back by herself).
 */
type TuckReason = "maximized" | "asked" | "typing" | "shy";

type Step =
  | {
      kind: "walk";
      x: number;
      fast?: boolean;
      /** May go up to the work area's edge (leaving the screen). */
      wide?: boolean;
      /** Allowed through the typing zone (out of it, to tuck away, to a game's spot). */
      free?: boolean;
    }
  /** A jump; `screen` names the floor to land on when it is another monitor's. */
  | { kind: "jump"; to: Point; ledge: Ledge | null; screen?: number; free?: boolean }
  | { kind: "tuck"; side: -1 | 1; reason: TuckReason }
  | { kind: "sit" }
  /** Steps over the seam onto the next monitor's floor (same height), then walks to x. */
  | { kind: "cross"; screen: number; x: number }
  /** Pops out at one monitor's edge and in at another's (not side by side). */
  | { kind: "warp"; screen: number; side: -1 | 1 }
  /** Falls asleep where the walk before it ended. */
  | { kind: "nap"; asked: boolean }
  /** Off to another monitor's floor, the way `planTravel` finds (planned when she gets to it) (0.1.61). */
  | { kind: "travel"; screen: number };

/** What she is looking at. */
type Attn = "pointer" | "window" | "spot" | "ahead";

/**
 * What the bubble shows: the time or an alarm (stays until it runs out), a
 * little phrase, a remark to the user, a game moment, or a line of a chat.
 */
type BubbleKind = "time" | "phrase" | "remark" | "game" | "chat";

/** What she says on her own: a `Chatter`, or a stand-in (tests). */
export interface ChatterLike {
  next(input: ChatterInput): Remark | null;
  now(input: ChatterInput): Remark;
  spoke(now: number): void;
  /** Her personality changed in the settings (0.1.62). */
  setPersonality?(personality: Personality): void;
  /** One of her character's own idle phrases now and then (0.1.63), else null. */
  scriptPhrase?(rand?: () => number): string | null;
}

export interface BrainOptions {
  /** Her name, for her remarks and her chats with the others. */
  name?: string;
  /** Her `companion_id` (a built-in name or `user-…`): her personality is `settings.personalities[id]` (0.1.62). */
  id?: string;
  /** The wall clock in ms, the same for every companion on the machine (`Date.now`); shared game starts use it. */
  clock?: () => number;
  /** What she says on her own; a `Chatter` when left out. */
  chatter?: ChatterLike;
  /** Seeds her own random stream for the 0.1.60 behaviors (games, dances, typing, chatter). */
  seed?: number;
  /** Her life with the others (who to spend time with, and how); a `Life` when left out (0.1.61). */
  life?: LifeLike;
}

/** A meal on now, for the page to draw (0.1.62): the table, what each place holds, and what she holds. */
export interface MealView {
  table: MealTable;
  /** What each place (left to right) holds now: off the table while in a hand. */
  held: (HandItem | null)[];
  /** What she holds (drawn at her hands), and her gesture and its time (for a bite on the fork, a cup's tilt). */
  item: HandItem | null;
  gesture: Gesture;
  gestureTime: number;
  /** Her own height on screen, physical pixels (sizes what she holds; Kuro is smaller than her window's H). */
  height: number;
  /** Seconds into the gesture before `item` shows (Kuro's treat, handed over at FEED_AT); 0 or left out: at once. */
  itemFrom?: number;
  /** 1 or left out; less while the table of a meal cut short fades out (the whole layer). */
  fade?: number;
}

/** What the brain needs of `Life` (tests bring their own). */
export interface LifeLike {
  next(input: LifeInput): LifeIntent;
  did(kind: "game" | "chat" | "visit" | "react" | "meal", now: number, partner?: number, game?: GameKind): void;
  saw(event: LifeEvent, about: number, now: number): void;
}

/** The moments companions tell each other about (chatter.ts LifeEvent). */
const MOMENTS: readonly LifeEvent[] = ["arrive", "back", "wake", "nap", "dance", "held", "dropped", "patted", "petted", "won", "remark", "leave", "meal"];
/**
 * A moment of hers only the brains use (0.1.62): the user started playing
 * with her (chasing the pointer). With "patted" and "held" it makes a
 * jealous one look over. Sent as a "moment" like the others; Life ignores it.
 */
type Attention = "played";

type Weighted = readonly (readonly [Gesture, number])[];

// Idle gestures by where she is, and when the pointer is near: her
// personality's (profiles.ts; sweet's are today's, 0.1.59).
/** Today's little phrases: now and then while calm, welcome back, curious, patted a lot. Kuro has a cat's. Her personality's voice may have its own. */
const PHRASES = {
  vrm: { idle: ["Kawaii ne~", "Ehehe~", "♪~", "Kawaii!"], back: "Okaeri~!", curious: "Mmm~?", patted: "Meccha kawaii!", alone: "No one to play with~" },
  cat: { idle: ["Nya~", "Nyaa~♪", "Purr~"], back: "Okaeri nya~!", curious: "Mrrp?", patted: "Purrrr~♪", alone: "Mrrp…" },
} as const;

/** Shares of the character's height. */
const WINDOW_WIDTH = 0.95;
const WINDOW_HEIGHT = 2.15;
const ANCHOR_X = 0.55; // of the window width
const ANCHOR_Y = 1.3; // of the character height
const GRAVITY = 6.5; // character heights per second squared
const WALK_SPEED = 0.72;
const STRIDE = 0.65; // distance per walk cycle, in heights (anime legs reach about this far)
/** A drop with the feet this far inside a window's top still puts her on it. */
const DROP_REACH = 0.3;
/** Falling, a ledge passed by this much in one frame still catches her. */
const LAND_TOLERANCE = 0.06;
/** Below this release speed (heights per second) a drop onto a window sits her on its edge. */
const GENTLE_DROP = 1.2;
/** How strongly the pointer's acceleration swings a held character. */
const SWING_GAIN = 0.3;
/** Pointer samples kept (a ring), enough for the 0.12 s speed window at any feed rate. */
const SAMPLES = 24;
/** The highest hop she picks by herself, in heights; a planned one may land a little higher. */
const HOP_RISE = 2.2;
const JUMP_RISE = 2.45;
/** Idle seconds after which input means the user is back. */
const AWAY = 60;
/** Seconds between phrases she says unprompted, at least; prompted ones (welcome back, pats). */
const PHRASE_GAP = 180;
/** A phrase of her own no sooner than this after any other bubble of hers came up (seconds). */
const PHRASE_AFTER = 8;
const REPLY_GAP = 30;
/** A nap from the menu ends by itself after this long at most (30 … 60 minutes). */
const NAP_LONGEST = 1800;

// Companions together, dances, typing, chatter (0.1.60).
/** Seconds between status reports while she moves (at most ~4 a second; `free` flips go at once). */
const STATUS_GAP = 0.25;
/** Outside a game, a dance or watching one, where she is matters less: about once a second. */
const STATUS_GAP_IDLE = 1;
/** The room a bubble took stays this long after it (and through a game), so the window isn't resized twice a line. */
const PAD_GRACE = 1.8;
/** How far apart two stand to play, as a share of the taller one's height. */
const PLAY_GAP = 0.56;
/** Kuro is small: with a woman she plays a little closer (shares of her height). */
const PLAY_GAP_CAT = 0.42;
/**
 * Pat-a-cake and high fives between two women (0.1.63): their centres this
 * share of their mean height apart (each reaches half of it, for her size),
 * close enough that their palms really meet, and turned this much to each other.
 */
const PALMS_GAP = 0.42;
const PALMS_FACING = 0.9;
/** The taller one bends her knees (Motion.crouch, at most PALMS_CROUCH) when pat-a-cake palms meet lower than this share of her height (a high five's, PALMS_LOW_HIGH). */
const PALMS_LOW = 0.64;
const PALMS_LOW_HIGH = 0.66;
const PALMS_CROUCH = 0.7;
/** How far she bends her knees for hand games with Kuro, down toward her paws (a gentle bend: deeper reads as a squat). */
const KNEEL = 0.4;
/** Dancing together they stand wider, arms out (shares of the taller one's height): a little line of dancers. */
const DANCE_GAP = 0.9;
const DANCE_GAP_CAT = 0.7;
/** Kuro is drawn at this share of the character height (her `height` in a status is her own). */
const CAT_SHARE = 0.4;
/** The head's middle above the feet, as a share of a companion's own height. */
const HEAD_SHARE: Record<Kind, number> = { vrm: 0.9, cat: 0.72 };
/** A woman's lips as she leans in for a bite she is fed: this share of her height toward the one feeding her, and up from her feet (0.1.63, measured on the three women). */
const FED_LIPS = [0.13, 0.81] as const;
/** Turned toward a partner this much while playing, so both faces stay in view. */
const FACE_PARTNER = 0.7;
/** The user counts as here with input this recently (seconds): their life together goes on only then (0.1.61). */
const USER_HERE = 120;
/** The same moment of hers is told to the others at most this often (seconds). */
const MOMENT_GAP = 4;
/** Mean seconds between dances of her own at activity 0.5. */
const DANCE_EVERY = 1200;
/** The cute pose after a dance, seconds. */
const DANCE_POSE = 1.7;
/** Typing: her body's half width, the margin that starts a walk out, and the clearance she walks to (shares of her height). */
const BODY_HALF = 0.3;
const TYPING_TRIGGER = 0.15;
const TYPING_CLEAR = 0.35;
/** A zone this wide and tall (shares of her screen's work area) is a window frame with no caret: no clue where the typing is. */
const VAGUE_WIDE = 0.7;
const VAGUE_TALL = 0.45;
/** Typing's first zones can be a window's frame shrinking to the caret's band: she waits this long for it to settle (seconds). */
const ZONE_SETTLE = 0.35;
/** Tucking away is for typing that goes on (a click or Alt+Tab can look like a few keys). */
const TUCK_AFTER = 1.2;
// Personalities (0.1.62).
/** A jealous look at another one getting the user's attention, at most this often (seconds). */
const JEALOUS_GAP = 12;
/** She minds only when the other one is this close (her heights), on her screen. */
const JEALOUS_NEAR = 8;
/** Apps she keeps quiet for (as the chatter does): her little phrases too. */
const QUIET_APPS: ReadonlySet<string> = new Set(["meeting", "video", "game"]);

/** A meal she asked "whoever" to, called off this way, she eats on her own (not when the user asked her for something else, or she was picked up). */
function aloneAfter(why: string): boolean {
  return why === "declined" || why === "no answer" || why === "late" || why === "route" || why === "gone" || why === "plan" || why === "typing" || why.startsWith("partner");
}
/**
 * Moves a ledge meet's spots as its window moved from `meet.edge` to
 * [left, right] (a move shifts both ends alike; a resize, one: then the spots
 * stay, as she does), and makes that the edge they're set against. The shift.
 */
function lineUp(meet: Meet, left: number, right: number): number {
  const e = meet.edge;
  if (!e) return 0;
  const dl = left - e.left;
  const dr = right - e.right;
  const dx = Math.abs(dl - dr) <= 2 ? (dl + dr) / 2 : 0;
  meet.x0 += dx;
  meet.x1 += dx;
  meet.edge = { left, right };
  return dx;
}

/**
 * The window's whole top edge under her, where she knows it: reported since
 * she landed, or the piece she landed on with neither end cut by something in
 * front (then it is the whole edge, and any move since would have been reported).
 */
function wholeEdge(s: Support & { kind: "ledge" }): { left: number; right: number } | null {
  return s.edgeKnown || (!s.cutLeft && !s.cutRight) ? { left: s.edgeLeft, right: s.edgeRight } : null;
}

/** What a woman says as she sits down alone after all. */
const ALONE_LINES = ["Guess it's just me~", "Table for one, then~ ♪", "Just me today~"];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const finite = (...values: number[]) => values.every(Number.isFinite);
const pick = <T,>(items: [T, number][]): T => {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [item, w] of items) {
    r -= w;
    if (r <= 0) return item;
  }
  return items[items.length - 1][0];
};
/** A share setting, or its default when the bridge does not send it (older Muelle). */
const share = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, 0, 1) : fallback);

/** A random stream of her own (mulberry32), so the 0.1.60 behaviors leave `Math.random`'s sequence to the rest. */
/** A peer's kind as the chatter and games know it. */
function kindOf(p: Peer): Kind {
  return p.kind === "cat" ? "cat" : "vrm";
}

/** How far she turns to her partner for a gesture of a game (Motion.facing magnitude). */
/** How far she turns to her partner at a meal: mostly forward while eating, more to clink, feed or be fed. */
function mealFacing(g: Gesture): number {
  if (g === "cheers" || g === "feedBite" || g === "takeBite") return 0.55;
  if (g === "lap" || g === "nibble" || g === "groom") return 0.25;
  return 0.22;
}

function facingFor(g: Gesture, withCat = false): number {
  if (isDance(g)) return 0.4;
  // Palms that meet (0.1.63): turned more to each other; with Kuro as before.
  if (!withCat && (g === "pattyCake" || g === "highFive")) return PALMS_FACING;
  if (g === "embrace") return EMBRACE_FACING;
  if (g === "cheekKiss") return KISS_FACING;
  if (g === "purr") return 0.5;
  return FACE_PARTNER;
}

function stream(seed: number): () => number {
  let a = (Math.floor(seed % 4294967296) ^ 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const overlaps = (l: number, t: number, r: number, b: number, z: Rect) => l < z.right && r > z.left && t < z.bottom && b > z.top;

/** A weighted pick from a table (her personality's, `Profile.stand` and so on) that never repeats `not` (no allocation). */
function pickGesture(table: Weighted, not: Gesture): Gesture {
  let total = 0;
  for (let i = 0; i < table.length; i++) if (table[i][0] !== not) total += table[i][1];
  let r = Math.random() * total;
  let last: Gesture = table[0][0];
  for (let i = 0; i < table.length; i++) {
    const [g, w] = table[i];
    if (g === not) continue;
    last = g;
    r -= w;
    if (r <= 0) return g;
  }
  return last;
}

/** How long an idle gesture plays, about 2 … 7 s. */
function idleSpan(g: Gesture): number {
  switch (g) {
    case "kick":
    case "chin":
    case "sway":
      return 3.5 + Math.random() * 3.5;
    case "bounce":
    case "hug":
    case "search":
      return 2.4 + Math.random() * 2;
    case "yawn":
      return 2.2;
    // Personality gestures held a while (0.1.62).
    case "armsCrossed":
    case "handsOnHips":
    case "stare":
    case "tapFoot":
    case "fidget":
    case "hairTwirl":
      return 3 + Math.random() * 3;
    default:
      return 2 + Math.random() * 1.8;
  }
}

/** The face that goes with an idle gesture. */
function idleMood(g: Gesture): Mood {
  switch (g) {
    case "chin":
    case "tilt":
      return "relaxed";
    case "search":
      return "neutral";
    case "yawn":
      return "sleepy";
    case "armsCrossed":
    case "tapFoot":
    case "fidget":
      return "neutral";
    case "hairTwirl":
      return "relaxed";
    case "pout":
      return "angry";
    default:
      return "happy";
  }
}

export class Brain {
  private settings: CompanionSettings;
  private surfaces: Surfaces = { screens: [], ledges: [] };
  /** The usable ledges, rebuilt when the surfaces or her size change. */
  private spots: Spot[] = [];
  private surfacesAt = -10;
  private refreshing = false;
  private refreshStarted = -10;
  private refreshSeq = 0;
  /** When the followed window last reported its edge, and what it said. */
  private liveLedge: { ledge: Ledge; at: number } | null = null;

  private pos: Point = { x: 0, y: 0 };
  private vel: Point = { x: 0, y: 0 };
  private support: Support | null = null;
  private mode: Mode = "idle";
  private modeTime = 0;
  private time = 0;
  private lastDt = 1 / 30;
  private started = false;
  private ideaIn = 2;
  private plan: Step[] = [];
  private walkTo = 0;
  private walkFast = false;
  private jumpTarget: { to: Point; ledge: Ledge | null; screen?: number } | null = null;
  private tuckSide: -1 | 1 = 1;
  private tuckReason: TuckReason = "asked";
  private beforeHidden: Mode = "idle";
  private maximized = false;
  /** A gentle drop by the pointer: sit on the window she lands on. */
  private placedByHand = false;
  private sitAfterLanding = false;

  /** Character height and window layout, physical pixels. */
  private H = 300;
  private scale = 1;
  private layoutScreen = -1;
  private win = { x: 0, y: 0, w: 0, h: 0 };
  private placed = { x: NaN, y: NaN };

  private readonly motion: Motion = restingMotion();
  private readonly lookAt: Point = { x: 0, y: 0 };
  /** Where her palms meet her partner's (0.1.63): screen pixels, and in her window for the body. */
  private readonly palmsPoint: Contact = { x: 0, y: 0, size: 0 };
  private readonly contactAt: Contact = { x: 0, y: 0, size: 0 };
  /** How far she bends her knees for that (Motion.crouch). */
  private palmsLow = 0;
  /** Held still over a window: the spot she would land on (she eyes it). */
  private readonly hoverAt: Point = { x: 0, y: 0 };
  private hovering = false;
  private readonly headAt = { x: 0, y: 0, r: 0 };
  private facing = 0;
  private walkPhase = 0;
  private crouch = 0;
  private swing = 0;
  private swingVel = 0;
  private gripVel = 0;
  private gestureName: Gesture = "none";
  private gestureAt = 0;
  private gestureUntil = 0;
  private moodName: Mood = "neutral";
  private moodUntil = 0;

  // Pointer.
  private readonly cursor: Point = { x: -1e6, y: -1e6 };
  private readonly cursorVel: Point = { x: 0, y: 0 };
  private readonly sampleT = new Float64Array(SAMPLES);
  private readonly sampleX = new Float64Array(SAMPLES);
  private readonly sampleY = new Float64Array(SAMPLES);
  private sampleHead = 0;
  private sampleCount = 0;
  private samplesNew = false;
  private cursorMovedAt = -100;
  /** Wiggling: the last horizontal and vertical directions and when one turned. */
  private wiggleX = 0;
  private wiggleY = 0;
  private turnedAt = -100;
  private lastNearAt = -1000;
  private excitement = 0;
  private chaseTime = 0;
  private chaseCooldown = 0;
  private reachCooldown = 0;
  private hopCooldown = 0;
  private readonly grabOffset: Point = { x: 0, y: 0 };
  private pressed: { at: Point; time: number } | null = null;
  private clicks: number[] = [];
  private lastClickAt = -10;
  private rub = 0;
  private rubDir = 0;
  private rubTurns = 0;
  private lastRubAt = -10;
  private patUntil = -10;
  private heartIn = 0;
  private zIn = 0;
  private idleSeconds = 0;
  /** When the last idle report came (brain time), to tell the idle seconds between reports. */
  private idleAt = 0;
  private noNapUntil = 0;
  /** A nap the user asked for lasts until she is woken on purpose; one from idling ends with input. */
  private napAsked = false;
  private napUntil = Infinity;
  /** After a yawn, when she may doze off; -1 when not about to. */
  private dozeAt = -1;
  /** A "welcome back" waiting for the waking stretch to end; -1 when none. */
  private welcomeAt = -1;
  private bubbleUntil = -10;
  private bubbleText: [string, string | null] | null = null;
  /** What the bubble shows: anything but the time and alarms gives way to a click. */
  private bubbleKind: BubbleKind | null = null;
  /** The bubble's size in CSS pixels as the effects last measured it, and when to ask again. */
  private bubbleW = 0;
  private bubbleH = 0;
  private bubbleSizeAt = 0;
  /** Where the bubble points, window CSS pixels. */
  private readonly bubbleAt: Point = { x: 0, y: 0 };
  private readonly bubbleWithin = { left: 0, right: 0 };
  /** The middle of the bubble as placed (window CSS px). */
  private bubbleCx = 0;
  /**
   * Room the window grows by while a bubble shows (physical pixels, left,
   * top, right), so the bubble is never cut off; her body keeps its place on
   * screen. The real window is `frameRect`; `win` stays her body's box.
   */
  private readonly pad = { l: 0, t: 0, r: 0 };
  private padMoved = false;
  private readonly frameRect = { x: 0, y: 0, w: 0, h: 0 };
  private readonly stageAt: Point = { x: 0, y: 0 };
  private readonly headOut = { x: 0, y: 0, r: 0 };
  private phraseAt = -1000;
  /** Last sign of the user at the computer (pointer moved or input reported). */
  private inputAt = -1000;

  // Idle life: little gestures while calm.
  /** The gesture on now is an idle one, which anything else may take over. */
  private ambient = false;
  private lastAmbient: Gesture = "none";
  private ambientIn = 2.5;
  /** Last click, press or pat on her: idle gestures wait a little after one. */
  private pokedAt = -100;
  private heartAt = -1;
  private nextHeartAt = 30;
  private noteAt = -1;
  private nextNoteAt = 20;
  private patTime = 0;
  /** Kuro's habits (0.1.62, cat/habits.ts): what her planner goes by, filled in place, and what she noticed. */
  private readonly catNow: CatState = catState();
  private readonly kuro = { napping: false, wokeAt: -1000, stretched: true, pettedAt: -1000, stroke: 0, quickAt: -1000, playedAt: -1000 };

  // Curiosity: what she looks at, in screen pixels.
  private attn: Attn = "ahead";
  private attnSince = 0;
  private attnUntil = 0;
  private readonly attnAt: Point = { x: 0, y: 0 };
  private pointerInterest = 0;
  private windowInterest = 0;
  private readonly windowAt: Point = { x: 0, y: 0 };
  private buttonsWas = 0;
  private clickedAt = -100;
  /** The window she walks or hops over to look at; -1 for none. */
  private inspecting = -1;
  private ledgesSeen = false;
  /** Walking over a monitor's edge: her floor reaches past its usual margins. */
  private crossing = false;
  /** An alarm that went off while she was hidden, shown when she is back. */
  private pendingAlarm: { label: string; at: number } | null = null;
  private lastSave = -100;
  private saved: { screen: number; across: number } | null = null;

  // ------------------------------------------------ companions together (0.1.60)
  private readonly kind: Kind;
  private readonly name: string;
  private readonly clock: () => number;
  /** The wall clock this frame, ms (read once a frame). */
  private wall = 0;
  private readonly rand: () => number;
  private readonly chatter: ChatterLike;
  private readonly social: Social;
  /** The other companions out, as the mate process last reported them. */
  private peers: Peer[] = [];
  private context: Context | null = null;
  /** The once-a-second work: chatter, games and dances of her own. */
  private slowIn = 1;
  /** The status last sent, and when. */
  private readonly sent: PeerStatus = { x: NaN, y: NaN, height: 0, screen: -1, on: "none", window: 0, free: false, facing: 0 };
  private statusAt = -10;
  /** Her spot in a game, screen x; and how often she set off for it. */
  private meetX = NaN;
  private routeTries = 0;
  /** The step of the plan playing, its start and end (seconds into the plan), and the step whose gesture and line are on. */
  private playStep = -1;
  private stepStart = 0;
  /** When (plan seconds) the gesture going on started: a continued one keeps its time across steps. */
  private gestureFrom = 0;
  private stepEnd = 0;
  private playShown = -1;
  private lineShown = false;
  private noteIn = 0;
  /** The rock-paper-scissors hand. */
  private variant = 0;
  /** Her turn while playing or watching (NaN: back to facing the viewer). */
  private faceTarget = NaN;
  /** Looking at a partner's (or a dancer's) head, screen pixels. */
  private lookPeer = false;
  private readonly peerHead: Point = { x: 0, y: 0 };
  /** "Play" from the menu: a shrug if nobody plays. */
  private forcedPlay = false;
  /** The partner was picked from the menu: if she can't, her own answer says so (no shrug). */
  private pickedPlay = false;
  // Life together (0.1.61).
  private readonly life: LifeLike;
  private readonly lifeInput: LifeInput;
  /** The game she last told Life about (its id). */
  private lifeDid = "";
  /** When she last told the others of each of her moments (brain time). */
  private readonly momentAt = new Map<LifeEvent | Attention, number>();
  /** Told the others she is out (once there were others). */
  private arrived0 = false;
  private lastScreen = -1;
  /** A visit: the companion she goes to and hangs out with (-1 none), until when, whether she is there yet. */
  private visitWith = -1;
  private visitUntil = 0;
  private visitThere = false;
  private visitTries = 0;
  /** Turned to someone she just said something to, until then. */
  private turnUntil = 0;
  private momentCount = 0;
  /** When her last bubble came up (any kind). */
  private saidAt = -100;
  /** For her chatter: the others out (kind and name, a new array only when that changes), windows seen for the first time, moves of her window. */
  private others: readonly Speaker[] = [];
  private readonly windowIds = new Set<number>();
  private windowsPrimed = false;
  private windowsOpened = 0;
  private windowMoved = 0;
  /** "Play" from the menu while she was in the air: once she is down (-1 the nearest one, -2 none). */
  private pendingPlay = -2;
  private pendingGame: GameKind | undefined = undefined;
  /**
   * Meals (0.1.62). `mealWanted`: the meal of an invite of hers (the plan
   * she makes serves it). `solo`: a meal on her own, run here like a
   * session with nobody (partner -1). `heldItem`: what she holds now
   * (Motion.item); `mealLook`: the table in front of her while she eats.
   */
  private mealWanted: Meal = "cafe";
  private solo: Session | null = null;
  private soloCount = 0;
  private heldItem: HandItem | null = null;
  private mealLook: Point | null = null;
  private readonly mealAt: Point = { x: 0, y: 0 };
  private mealView: MealView | null = null;
  private mealTableOf = "";
  private mealTableNow: MealTable | null = null;
  /** Seconds into the step's gesture before what she holds shows (a treat handed to Kuro). */
  private heldFrom = 0;
  /** A meal that ended before its time: its table fades out (wall ms it is gone by). */
  private mealFading: MealView | null = null;
  private mealFadeUntil = 0;
  /** A meal she asked "whoever" to (a woman): alone if nobody comes. */
  private mealAlone: Meal | null = null;
  /** …then: she eats on her own from this time (her clock). */
  private soloLater: { meal: Meal; at: number } | null = null;
  /** Hearts during a hug or while purring, and the one heart of a peck, in the step playing. */
  private gameHeartIn = 0;
  private popShown = false;
  /** A dance she does (hers, or one she joined); null when not dancing. */
  private danceName: Dance | null = null;
  /** Wall ms the dance's beat counts from, and its length in seconds (the cute pose follows). */
  private danceStart = 0;
  private danceLength = 0;
  private dancePose: Gesture = "peace";
  private posing = false;
  /** The dancer she joined, or -1 for a dance of her own. */
  private danceWith = -1;
  private danceCount = 0;
  /** A dance asked for while she was on her way (out of a tuck, landing). */
  private pendingDance: Dance | null = null;
  private danceNextAt = 120;
  /** The dancer she watches and claps for (-1 none), until when. */
  private watchFrom = -1;
  private watchUntil = 0;
  /** Two others play here (screen px, on the support at y) until then (wall ms): she keeps out of their way. */
  private readonly keepOut = { x0: 0, x1: 0, y: 0, until: 0 };
  /** The game she told the others about (its id). */
  private playAnnounced = "";
  /** Playing hand games with Kuro: she bends her knees, down to his height. */
  private kneelPlay = false;
  /** Tucked away from typing out of a nap the user asked for: back out, she lies down again. */
  private napAfterTuck = false;
  /** The dance going on, or waiting to, was asked from the menu: nothing but the user ends it (0.1.61). */
  private danceAsked = false;
  /** When she last came back out of a tuck (her walk in). */
  private backAt = -10;
  private keepOutCheck = 0;
  // Typing, screen pixels.
  private typingOn = false;
  private hasZone = false;
  private readonly zone: Rect = { left: 0, top: 0, right: 0, bottom: 0 };
  private typingCheckIn = 0;
  private typingSince = 0;
  private zoneMovedAt = 0;
  private comebackAt = 0;
  /** Tucked away for typing again soon after coming back: she stays away longer each time (0–3), and when she came back. */
  private typingTucks = 0;
  private typingBackAt = -100;
  /** The side she walked out to this spell of typing (-1 left, 1 right, 0 none yet), and when. */
  private avoidSide: -1 | 0 | 1 = 0;
  private avoidAt = -10;
  /** Walks out of the zone this spell: each one goes farther, so a zone that keeps growing her way doesn't keep her stepping. */
  private avoidWalks = 0;
  /** When the room a bubble took may be given back. */
  private padUntil = 0;
  /** The walk going on may pass through the typing zone (out of it, to tuck away, to a game). */
  private walkFree = false;
  // Chatter.
  /** Since when the user has been at the computer without a break of 5 minutes (-1: away now). */
  private activeSince = 0;
  private readonly chatterInput: ChatterInput;
  // Personality (0.1.62).
  /** Her `companion_id`, to find her personality in the settings ("" when not known: sweet). */
  private readonly id: string;
  /** Her personality (always sweet for Kuro) and how it behaves. */
  private personality: Personality = "sweet";
  private prof: Profile;
  /** Being patted, the frame before (for what she does once the pats stop). */
  private wasPatted = false;
  /** Chasing the pointer, the frame before (the user playing with her: the others hear of it). */
  private wasChasing = false;
  /** When she was put down or thrown (-1: not since landing), for what she does on landing. */
  private droppedAt = -1;
  /** A shy peek from a screen's edge lasts until then. */
  private peekUntil = 0;
  /** When she last minded another one getting the user's attention. */
  private jealousAt = -100;

  constructor(
    private readonly body: Body,
    private readonly desktop: Desktop,
    private readonly fx: Effects,
    settings: CompanionSettings,
    private readonly index: number,
    options: BrainOptions = {},
  ) {
    this.settings = settings;
    this.kind = body.kind;
    this.name = options.name ?? (body.kind === "cat" ? "Kuro" : "Mate");
    this.id = typeof options.id === "string" ? options.id : "";
    this.personality = this.personalityIn(settings);
    this.prof = profileOf(this.personality, this.kind);
    this.clock = options.clock ?? Date.now;
    this.wall = this.clock();
    const seed = options.seed ?? (this.wall % 2147483647) + 7919 * (index + 1);
    this.rand = stream(seed);
    // Her id also gives a built-in character her script's own lines (0.1.63).
    this.chatter = options.chatter ?? new Chatter(this.kind, this.name, index, this.rand, this.personality, this.id || undefined);
    // Life has a stream of its own, so the rest of her doesn't change with it.
    this.life = options.life ?? new Life(index, this.kind, stream(seed + 4241));
    this.lifeInput = {
      now: 0,
      wall: this.wall,
      self: { index, kind: this.kind, name: this.name, screen: 0, x: 0, free: false },
      peers: [],
      settings: this.settings,
      userHere: false,
      typing: false,
      height: 0,
      appetite: this.prof,
    };
    this.chatterInput = {
      now: 0,
      wall: new Date(this.wall),
      settings: this.settings,
      context: null,
      activeFor: 0,
      idle: 0,
      typing: false,
      canSpeak: false,
      company: 1,
    };
    this.social = new Social(index, {
      now: () => this.clock(),
      send: (to, message) => this.desktop.social(to, message),
      willPlay: (game, from, meet, picked) => this.willPlay(game, from, meet, picked),
      goTo: (meet, role) => this.goMeet(meet, role),
      settle: (meet) => this.settleMeet(meet),
      plan: (game, partner) => this.makePlan(game, partner),
      ended: (why, session) => this.gameEnded(why, session),
    });
    // The bridge replays the latest state events as soon as a handler is
    // added, so these may run right here, before start().
    desktop.on("cursor", (p, buttons) => this.onCursor(p, buttons));
    desktop.on("idle", (s) => this.onIdle(s));
    desktop.on("ledge", (l) => this.onLedge(l));
    desktop.on("fullscreen", (c) => this.onFullscreen(c));
    desktop.on("maximized", (c) => this.onMaximized(c));
    desktop.on("alarm", (a) => this.onAlarm(a.label));
    desktop.on("settings", (s) => this.onSettings(s));
    desktop.on("command", (c) => this.onCommand(c));
    desktop.on("peers", (list) => this.onPeers(list));
    desktop.on("social", (from, message) => this.onSocial(from, message));
    desktop.on("typing", (t) => this.onTyping(t));
    desktop.on("context", (c) => this.onContext(c));
  }

  // ---------------------------------------------------------------- set-up

  async start(saved: { screen: number; across: number } | null): Promise<void> {
    await this.refresh(true);
    const screens = this.surfaces.screens;
    const index = saved && Number.isInteger(saved.screen) && saved.screen >= 0 && saved.screen < screens.length ? saved.screen : 0;
    const s = screens[index] ?? fallbackScreen();
    const across = clamp(saved && Number.isFinite(saved.across) ? saved.across : 0.62 + 0.12 * this.index, 0, 1);
    this.relayout(s);
    const floor = this.floorOf(screens.indexOf(s));
    this.pos.x = clamp(s.work.left + across * (s.work.right - s.work.left), floor.left, floor.right);
    this.pos.y = s.work.top;
    // Drop in from the top of the screen.
    this.setSupport(null);
    this.plan = [];
    this.vel.x = 0;
    this.vel.y = 0;
    this.saved = { screen: index, across };
    this.started = true;
    if (this.mode === "hidden") {
      // A full-screen app was already up: drop in once it is gone.
      this.beforeHidden = "air";
      return;
    }
    this.enter("air");
    this.mood("surprised", 0.6);
  }

  /** Index of the nearest screen to a point. */
  private screenAt(x: number, y?: number): number {
    const screens = this.surfaces.screens;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < screens.length; i++) {
      const s = screens[i];
      const dx = x < s.bounds.left ? s.bounds.left - x : x > s.bounds.right ? x - s.bounds.right : 0;
      const dy = y === undefined ? 0 : y < s.bounds.top ? s.bounds.top - y : y > s.bounds.bottom ? y - s.bounds.bottom : 0;
      const d = dx + dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** Index of the screen holding a point, or -1. */
  private screenHolding(x: number, y: number): number {
    const screens = this.surfaces.screens;
    for (let i = 0; i < screens.length; i++) {
      const b = screens[i].bounds;
      if (x >= b.left && x < b.right && y >= b.top && y <= b.bottom) return i;
    }
    return -1;
  }

  /** Like `screenHolding`, but a point above a screen (a high throw) counts as on it. */
  private screenUnder(x: number, y: number): number {
    const held = this.screenHolding(x, y);
    if (held >= 0) return held;
    const screens = this.surfaces.screens;
    for (let i = 0; i < screens.length; i++) {
      const b = screens[i].bounds;
      if (x >= b.left && x < b.right && y < b.top && y >= b.top - this.H * 2) return i;
    }
    return -1;
  }

  /** The screen holding a point, else the one above or below it in its column, else the nearest. */
  private columnScreen(x: number, y: number): number {
    const held = this.screenUnder(x, y);
    if (held >= 0) return held;
    const screens = this.surfaces.screens;
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < screens.length; i++) {
      const b = screens[i].bounds;
      if (x < b.left || x >= b.right) continue;
      const d = y < b.top ? b.top - y : y - b.bottom;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best >= 0 ? best : this.screenAt(x, y);
  }

  private sizeOn(s: Screen): number {
    return Math.max(40, Math.round((s.work.bottom - s.work.top) * clamp(this.settings.size, 0.12, 0.85)));
  }

  private relayout(screen?: Screen): void {
    const index = screen ? this.surfaces.screens.indexOf(screen) : this.windowScreen();
    const s = screen ?? this.surfaces.screens[index] ?? fallbackScreen();
    const was = this.H;
    const moved = index !== this.layoutScreen;
    this.layoutScreen = index;
    this.scale = s.scale;
    this.H = this.sizeOn(s);
    // At the table already, she no longer fits it (the size setting, the work area): the meal ends, the table fades.
    if (this.H !== was) this.mealOutgrown(moved);
    this.win.w = Math.round(this.H * WINDOW_WIDTH);
    this.win.h = Math.round(this.H * WINDOW_HEIGHT);
    const k = 1 / this.scale;
    this.body.layout(
      {
        width: this.win.w * k,
        height: this.win.h * k,
        character: this.H * k,
        anchor: { x: this.win.w * ANCHOR_X * k, y: this.H * ANCHOR_Y * k },
      },
      this.scale,
    );
    this.fx.setScale(this.H * k);
    this.placed.x = NaN;
    this.placed.y = NaN;
    // Margins and usable ledges depend on her size.
    this.rebuildSpots();
    this.refitSupport();
  }

  /**
   * The screen the window is mostly on, which is the one Windows takes the
   * window's scale from: the window's middle, a little above the anchor.
   */
  private windowScreen(): number {
    const x = this.pos.x + this.win.w * (0.5 - ANCHOR_X);
    const y = this.pos.y + this.H * (WINDOW_HEIGHT / 2 - ANCHOR_Y);
    const held = this.screenHolding(x, y);
    return held >= 0 ? held : this.screenAt(x, y);
  }

  /** Relayouts when her window moved onto a screen with another size or scale. */
  private relayoutIfScreenChanged(): void {
    const screens = this.surfaces.screens;
    if (screens.length < 2) {
      if (screens.length === 1 && (this.sizeOn(screens[0]) !== this.H || screens[0].scale !== this.scale)) this.relayout(screens[0]);
      return;
    }
    const i = this.windowScreen();
    if (i === this.layoutScreen) return;
    // A little hysteresis, so a window on the seam does not flip back and forth.
    const old = screens[this.layoutScreen];
    if (old) {
      const x = this.pos.x + this.win.w * (0.5 - ANCHOR_X);
      const y = this.pos.y + this.H * (WINDOW_HEIGHT / 2 - ANCHOR_Y);
      const m = this.H * 0.08;
      const b = old.bounds;
      if (x > b.left - m && x < b.right + m && y > b.top - m && y < b.bottom + m) return;
    }
    const s = screens[i];
    if (this.sizeOn(s) !== this.H || s.scale !== this.scale) this.relayout(s);
    else this.layoutScreen = i;
  }

  private async refresh(force = false): Promise<void> {
    // A call the bridge never answers must not stop all later ones.
    if (this.refreshing && this.time - this.refreshStarted < 5) return;
    if (!force && this.time - this.surfacesAt < (this.mode === "air" || this.mode === "crouch" ? 0.3 : 1.5)) return;
    this.refreshing = true;
    this.refreshStarted = this.time;
    const seq = ++this.refreshSeq;
    const askedAt = this.time;
    try {
      const fresh = await this.desktop.surfaces();
      if (seq !== this.refreshSeq) return;
      this.apply(fresh, askedAt);
      this.surfacesAt = this.time;
    } catch {
      // Keep the last surfaces; try again later.
      this.surfacesAt = this.time;
    } finally {
      if (seq === this.refreshSeq) this.refreshing = false;
    }
  }

  /** Takes new surfaces, keeping the last screens if the new ones make no sense. */
  private apply(fresh: Surfaces, askedAt: number): void {
    const screens = (fresh?.screens ?? []).filter(
      (s) =>
        s &&
        finite(s.bounds.left, s.bounds.top, s.bounds.right, s.bounds.bottom, s.work.left, s.work.top, s.work.right, s.work.bottom) &&
        s.work.right - s.work.left >= 64 &&
        s.work.bottom - s.work.top >= 64,
    );
    for (const s of screens) if (!(s.scale > 0 && s.scale < 16)) s.scale = 1;
    const ledges = (fresh?.ledges ?? []).filter((l) => l && finite(l.left, l.right, l.top) && l.right > l.left);
    // The followed window told us where it is since this was asked: that wins.
    const live = this.liveLedge;
    if (live && live.at > askedAt && this.support?.kind === "ledge" && live.ledge.window === this.support.window) {
      for (let i = ledges.length - 1; i >= 0; i--) if (ledges[i].window === live.ledge.window) ledges.splice(i, 1);
      ledges.push({ ...live.ledge });
    }
    const changed = screens.length > 0 && !sameScreens(screens, this.surfaces.screens);
    const before = this.surfaces.ledges;
    this.surfaces = { screens: screens.length ? screens : this.surfaces.screens, ledges };
    if (changed && this.started) this.screensChanged();
    else this.rebuildSpots();
    // The uncovered stretch of the window she is on, as it is now.
    const s = this.support;
    if (s?.kind === "ledge" && this.mode !== "held") {
      for (const p of this.spots) {
        if (p.window !== s.window || Math.abs(p.top - s.top) > 1 || this.pos.x < p.left || this.pos.x > p.right) continue;
        const t = this.ledgeSupport(p);
        const margin = this.H * 0.12;
        const left = s.edgeKnown ? Math.max(t.left, s.edgeLeft + margin) : t.left;
        const right = s.edgeKnown ? Math.min(t.right, s.edgeRight - margin) : t.right;
        if (left <= right) {
          s.left = left;
          s.right = right;
        }
        break;
      }
    }
    // A window that appeared, moved or changed size catches her eye.
    if (this.started && this.ledgesSeen && !changed) this.noticeWindows(before, ledges);
    if (this.started) this.countWindows(ledges);
    if (this.started) this.ledgesSeen = true;
  }

  /** Counts windows seen for the first time since she came out (ids only, for her chatter). */
  private countWindows(ledges: readonly Ledge[]): void {
    // Bounded: after very many, start again (the next refresh only fills it back in).
    if (this.windowIds.size > 4000) {
      this.windowIds.clear();
      this.windowsPrimed = false;
    }
    for (let i = 0; i < ledges.length; i++) {
      const id = ledges[i].window;
      if (this.windowIds.has(id)) continue;
      this.windowIds.add(id);
      if (this.windowsPrimed) this.windowsOpened++;
    }
    this.windowsPrimed = true;
  }

  /** The usable pieces of the ledges: on a screen, below its top, above its floor, wide enough. */
  private rebuildSpots(): void {
    this.spots = [];
    for (const l of this.surfaces.ledges) this.addSpots(l);
  }

  private addSpots(l: Ledge): void {
    for (const s of this.surfaces.screens) {
      const b = s.bounds;
      if (l.top < b.top || l.top >= b.bottom) continue;
      const left = Math.max(l.left, b.left);
      const right = Math.min(l.right, b.right);
      // Her head would be off the screen, or she would stand in the taskbar.
      if (right - left < this.H * 0.3 || l.top < s.work.top + this.H * 0.35 || l.top > s.work.bottom - this.H * 0.1) continue;
      this.spots.push({ window: l.window, left, right, top: l.top, roof: s.work.top });
    }
  }

  /** The screens changed (a monitor came or went, a resolution, a taskbar): find her footing again. */
  private screensChanged(): void {
    // A trip to another monitor was planned with the old screen list.
    if (this.crossing || this.plan.some((p) => p.kind === "cross" || p.kind === "warp" || (p.kind === "jump" && p.screen !== undefined))) {
      this.crossing = false;
      this.plan = [];
      if (this.jumpTarget?.screen !== undefined) this.jumpTarget.screen = undefined;
    }
    this.relayoutIfScreenChanged();
    this.rebuildSpots();
    const s = this.support;
    const onAScreen = this.screenUnder(this.pos.x, this.pos.y - 1) >= 0;
    if (!onAScreen && this.mode !== "held") {
      // Her screen went away: drop in again on the nearest one, at the same share of its width.
      const i = this.screenAt(this.pos.x, this.pos.y);
      const screen = this.surfaces.screens[i];
      const floor = this.floorOf(i);
      this.setSupport(null);
      this.plan = [];
      const across = this.saved?.across ?? 0.5;
      this.pos.x = clamp(screen.work.left + across * (screen.work.right - screen.work.left), floor.left, floor.right);
      this.pos.y = screen.work.top;
      this.vel.x = 0;
      this.vel.y = 0;
      this.relayout(screen);
      this.fall();
      return;
    }
    if (s?.kind === "floor") {
      const i = this.screenAt(this.pos.x, this.pos.y);
      const floor = this.floorOf(i);
      if (floor.top < this.pos.y - 1 || Math.abs(floor.top - this.pos.y) < this.H * 0.1 || this.mode === "tucked") {
        // Higher (the Dock grew) or about the same: step onto it.
        this.pos.y = floor.top;
        this.setSupport(floor);
        if (this.mode === "tucked") this.pos.x = this.tuckX(i);
        else this.pos.x = clamp(this.pos.x, floor.left, floor.right);
      } else if (floor.top > this.pos.y) {
        // Lower (a taskbar hid): the floor dropped away.
        this.setSupport(null);
        this.fall();
      }
    }
  }

  private floorOf(screen: number): Support & { kind: "floor" } {
    const s = this.surfaces.screens[screen] ?? fallbackScreen();
    const margin = this.H * 0.22;
    let left = s.work.left + margin;
    let right = s.work.right - margin;
    if (left > right) left = right = (s.work.left + s.work.right) / 2;
    return { kind: "floor", screen: Math.max(0, screen), left, right, top: s.work.bottom };
  }

  private ledgeSupport(l: Spot, edge?: { left: number; right: number }): Support & { kind: "ledge" } {
    const margin = this.H * 0.12;
    let left = l.left + margin;
    let right = l.right - margin;
    if (left > right) left = right = (l.left + l.right) / 2;
    return {
      kind: "ledge",
      window: l.window,
      left,
      right,
      top: l.top,
      edgeLeft: edge ? edge.left : l.left,
      edgeRight: edge ? edge.right : l.right,
      edgeKnown: edge !== undefined,
      cutLeft: false,
      cutRight: false,
    };
  }

  /** Whether an end of a surfaces piece is where something cut it, not the window's own corner. */
  private cutAt(piece: Spot, x: number, side: -1 | 1): boolean {
    const near = (a: number) => Math.abs(a - x) <= 2;
    for (const s of this.surfaces.screens) {
      if (near(s.work.left) || near(s.work.right) || near(s.bounds.left) || near(s.bounds.right)) return true;
    }
    for (const o of this.surfaces.ledges) {
      if (o.window === piece.window) {
        // Another piece of the same window on that side: something in front splits it.
        if (Math.abs(o.top - piece.top) <= 1 && (side < 0 ? o.right <= x + 2 && o.left < x - 2 : o.left >= x - 2 && o.right > x + 2)) return true;
      } else if (o.top <= piece.top && near(side < 0 ? o.right : o.left)) {
        // A window in front (its top no lower) whose side is right there.
        return true;
      }
    }
    return false;
  }

  /** After a size change the margins differ: recompute her support and stay inside it. */
  private refitSupport(): void {
    const s = this.support;
    if (!s) return;
    if (s.kind === "floor") {
      const f = this.floorOf(this.screenAt(this.pos.x, this.pos.y));
      if (f.top === s.top) {
        // Over a monitor's edge she keeps the stretch she is on.
        if (this.crossing) {
          f.left = Math.min(f.left, this.pos.x);
          f.right = Math.max(f.right, this.pos.x);
        }
        this.support = f;
      }
    } else {
      const spot = this.spotOf(s.window, this.pos.x, s.top);
      if (spot) {
        const next = this.ledgeSupport(spot, { left: s.edgeLeft, right: s.edgeRight });
        next.edgeKnown = s.edgeKnown;
        next.cutLeft = s.cutLeft;
        next.cutRight = s.cutRight;
        this.support = next;
      }
    }
    const n = this.support!;
    if (this.mode !== "held" && this.mode !== "air" && this.mode !== "tucked") this.pos.x = clamp(this.pos.x, n.left, n.right);
  }

  /** The usable piece of a window's ledge nearest to x (at a given top, if known). */
  private spotOf(window: number, x: number, top?: number): Spot | null {
    let best: Spot | null = null;
    let bestD = Infinity;
    for (const s of this.spots) {
      if (s.window !== window || (top !== undefined && Math.abs(s.top - top) > 1)) continue;
      const d = x < s.left ? s.left - x : x > s.right ? x - s.right : 0;
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  private setSupport(s: Support | null): void {
    const was = this.support;
    this.support = s;
    if (s?.kind === "ledge") {
      if (was?.kind !== "ledge" || was.window !== s.window) this.desktop.follow(s.window, s.top);
    } else if (was?.kind === "ledge") {
      this.desktop.follow(null, 0);
      this.liveLedge = null;
    }
  }

  private enter(mode: Mode): void {
    this.mode = mode;
    this.modeTime = 0;
  }

  /** Lost her footing: fall from where she is. */
  private fall(): void {
    if (this.mode === "hidden") {
      this.beforeHidden = "air";
      return;
    }
    if (this.mode === "held") return;
    this.vel.x = 0;
    this.vel.y = Math.max(0, this.vel.y);
    this.enter("air");
  }

  private gesture(name: Gesture, seconds: number): void {
    if (this.gestureName !== name) this.gestureAt = this.time;
    this.gestureName = name;
    this.gestureUntil = this.time + seconds;
    this.ambient = false;
    this.heartAt = -1;
    this.noteAt = -1;
  }

  /** An idle gesture: it gives way to anything else, and the face follows unless another mood is on. */
  private ambientGesture(name: Gesture, seconds: number, face: Mood = idleMood(name)): void {
    this.gesture(name, seconds);
    this.ambient = true;
    this.lastAmbient = name;
    if (this.moodUntil < this.time) this.mood(face, seconds);
    // Now and then a heart for the loving ones (as her personality has them), a note for the humming.
    const loving = name === "heart" || name === "fingerHeart" || name === "hug" || name === "stare" || name === "blowKiss";
    if (loving && this.time >= this.nextHeartAt && Math.random() < 0.65 * this.prof.hearts) {
      this.heartAt = this.time + Math.min(seconds * 0.5, name === "hug" ? 1.3 : 0.9);
    } else if (name === "sway" && this.time >= this.nextNoteAt && Math.random() < 0.5) {
      this.noteAt = this.time + Math.min(seconds * 0.5, 1.4);
    }
  }

  /** Whether a gesture of her own may start: nothing on, or only an idle one (and no game or dance). */
  private free(): boolean {
    return !this.engaged() && (this.gestureName === "none" || this.ambient || this.time > this.gestureUntil);
  }

  private mood(name: Mood, seconds: number): void {
    this.moodName = name;
    this.moodUntil = this.time + seconds;
  }

  /** 0 lazy … 1 wild: the "lively" slider, as her personality takes it (spunky livelier, shy calmer). */
  private activity(): number {
    return clamp(share(this.settings.activity, 0.5) * this.prof.activity, 0, 1);
  }

  // ---------------------------------------------------------------- personality (0.1.62)

  /** Her personality as the settings name it (her built-in one, else sweet); Kuro is always sweet. */
  private personalityIn(s: CompanionSettings): Personality {
    if (this.kind === "cat") return "sweet";
    return personalityOf(s && typeof s.personalities === "object" ? s.personalities : undefined, this.id);
  }

  /** Settings came: a new personality takes over at once (her current idle gesture gives way). */
  private followPersonality(s: CompanionSettings): void {
    const next = this.personalityIn(s);
    if (next === this.personality) return;
    this.personality = next;
    this.prof = profileOf(next, this.kind);
    this.lifeInput.appetite = this.prof;
    this.chatter.setPersonality?.(next);
    if (this.ambient && this.gestureUntil > this.time) this.gestureUntil = this.time;
    this.ambientIn = Math.min(this.ambientIn, 0.6);
  }

  /**
   * A little phrase in her own words: her voice's for `key` when it has
   * some (now and then today's instead), else today's `fallback`, drawn as
   * it always was (so sweet draws the same numbers). Null: nothing to say.
   */
  private words(key: PhraseKey, fallback: readonly string[] | string | null, name?: string): string | null {
    // A built-in character's own idle phrases, about half the time (0.1.63; none for a custom one).
    if (key === "idle") {
      const own = this.chatter.scriptPhrase?.(Math.random);
      if (own) return own;
    }
    if (this.kind === "cat" || !voiceOf(this.personality).phrase?.[key]?.length) {
      if (fallback === null || typeof fallback === "string") return fallback;
      return fallback.length ? fallback[Math.floor(Math.random() * fallback.length)] : null;
    }
    return pickPhrase(this.personality, key, fallback, Math.random, name);
  }

  /** A line for a game moment in her own words (`partner`: the other one's name, where the line uses it). */
  private gameWords(moment: GameMoment, partner?: string): string {
    return gameLine(moment, this.kind, this.rand, this.personality, partner);
  }

  /** Herself as the chats and reactions know her. */
  private speaker(): Speaker {
    const me: Speaker = this.kind === "cat" ? { kind: "cat", name: this.name } : { kind: "vrm", name: this.name, personality: this.personality };
    // Her character id, for chats of their own with another built-in (0.1.63).
    if (this.id) me.id = this.id;
    return me;
  }

  /**
   * Another one as the chats and reactions know her: with her personality
   * when the peer names her `companion_id` (`id`, should the mate process
   * relay it), else without (the lines then take her as sweet).
   */
  private speakerOf(p: Peer): Speaker {
    const kind = kindOf(p);
    const name = String(p.name ?? "");
    const id = (p as Peer & { id?: unknown }).id;
    if (kind === "vrm" && typeof id === "string" && id) return { kind, name, personality: personalityOf(this.settings.personalities, id), id };
    if (typeof id === "string" && id) return { kind, name, id };
    return { kind, name };
  }

  /** Her own take on a free pose (the win cheer, the loser's pout, the pose after a dance). */
  private own(g: Gesture): Gesture {
    return this.prof.swap[g] ?? g;
  }

  /** Whether the app in front is one she keeps quiet for (a meeting, a video, a game). */
  private quietApp(): boolean {
    const app = this.context?.app;
    return typeof app === "string" && QUIET_APPS.has(app);
  }

  /** Whether a point (screen px) is on her screen. */
  private onHerScreen(p: Point): boolean {
    const s = this.surfaces.screens[this.screenAt(this.pos.x, this.pos.y)];
    return !!s && p.x >= s.bounds.left && p.x <= s.bounds.right && p.y >= s.bounds.top && p.y <= s.bounds.bottom;
  }

  /** Time scale from `activity`: 4 lazy (slower decisions, longer lounging) … 1 … 0.25 wild. */
  private pace(): number {
    return Math.pow(4, 1 - 2 * this.activity());
  }

  // ---------------------------------------------------------------- events

  private onCursor(p: Point, buttons = -1): void {
    if (!finite(p.x, p.y)) return;
    const now = this.time;
    if (buttons >= 0 && !(buttons & 1)) {
      // The button came up somewhere the window did not see it (it can move
      // out from under a fast drag): end the drag or the press here.
      if (this.mode === "held" && this.modeTime > 0.1) {
        this.pressed = null;
        this.cursor.x = p.x;
        this.cursor.y = p.y;
        this.addSample(now, p.x, p.y);
        this.drop();
        return;
      }
      if (this.pressed && now - this.pressed.time > 0.4) this.pressed = null;
    }
    this.addSample(now, p.x, p.y);
    if (p.x !== this.cursor.x || p.y !== this.cursor.y) {
      this.cursorMovedAt = now;
      this.inputAt = now;
    }
    // A click anywhere on the screen catches her eye.
    if (buttons >= 0) {
      if (buttons & 1 && !(this.buttonsWas & 1)) this.clickedAt = now;
      this.buttonsWas = buttons;
    }
    this.cursor.x = p.x;
    this.cursor.y = p.y;
    if (this.pressed && this.mode !== "held") {
      const d = Math.hypot(p.x - this.pressed.at.x, p.y - this.pressed.at.y);
      if (d > 6 * this.scale) this.pickUp();
    }
  }

  private addSample(t: number, x: number, y: number): void {
    const i = this.sampleHead;
    this.sampleT[i] = t;
    this.sampleX[i] = x;
    this.sampleY[i] = y;
    this.sampleHead = (i + 1) % SAMPLES;
    this.sampleCount = Math.min(SAMPLES, this.sampleCount + 1);
    this.samplesNew = true;
  }

  /** The pointer's speed over about the last 0.12 s (zero if it was still). */
  private pointerVelocity(out: Point): void {
    const n = this.sampleCount;
    out.x = 0;
    out.y = 0;
    if (n < 2) return;
    const newest = (this.sampleHead - 1 + SAMPLES) % SAMPLES;
    const t = this.sampleT[newest];
    let oldest = newest;
    for (let k = 1; k < n; k++) {
      oldest = (newest - k + SAMPLES) % SAMPLES;
      if (t - this.sampleT[oldest] > 0.12) break;
    }
    // Several reports can arrive within one frame (same time stamp).
    const span = Math.max(t - this.sampleT[oldest], this.lastDt);
    out.x = (this.sampleX[newest] - this.sampleX[oldest]) / span;
    out.y = (this.sampleY[newest] - this.sampleY[oldest]) / span;
  }

  private onIdle(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    // Idle seconds just before this report (they come about once a second).
    const was = this.idleSeconds + Math.min(2, this.time - this.idleAt);
    this.idleSeconds = seconds;
    this.idleAt = this.time;
    const back = seconds < 2;
    // At the computer since the last break of five minutes or more.
    if (seconds >= 300) this.activeSince = -1;
    else if (this.activeSince < 0) this.activeSince = this.time - Math.max(0, seconds);
    // The report says when the last input was.
    this.inputAt = this.time - Math.max(0, seconds);
    if (this.mode === "hidden") return;
    if (back && this.dozeAt >= 0) {
      // Back before she dozed off.
      this.dozeAt = -1;
      if (this.gestureName === "yawn") this.gestureUntil = this.time;
    }
    if (this.mode === "nap") {
      // Only a nap that came from idling ends because the user is back. A nap
      // the user asked for lasts until they wake her on purpose: a click or
      // pat, picking her up, "wake" or an alarm (the mouse moving or typing
      // used to end it too).
      if (!this.napAsked && back) {
        this.wake(false, was >= AWAY);
        if (was >= AWAY) this.welcomeAt = this.time + 2.4;
      }
      return;
    }
    if (back && was >= AWAY && this.welcomeAt < 0) this.welcomeBack();
    const napAfter = this.settings.napMinutes * 60;
    // A yawn first, then she dozes off once the idle time is up.
    if (napAfter > 0 && seconds >= napAfter - 2 && this.dozeAt < 0 && this.canDoze()) {
      this.ambientGesture("yawn", 2.2);
      this.mood("sleepy", 2.2);
      this.dozeAt = this.time + 1.5;
    }
  }

  /** Whether she may fall asleep from idling now. */
  private canDoze(): boolean {
    return this.calm() && !this.engaged() && !this.pendingDance && this.time >= this.noNapUntil && !(this.bubbleUntil >= this.time && this.bubbleKind !== "phrase");
  }

  /** The user is back after a while away: a happy greeting. */
  private welcomeBack(): void {
    if (!this.support || !(this.mode === "idle" || this.mode === "sit" || this.mode === "rest") || !this.free()) return;
    const [first, second] = this.prof.back;
    this.ambientGesture(this.lastAmbient === first ? second : Math.random() < 0.6 ? first : second, 2.6, "happy");
    this.mood("happy", 2.6);
    this.pointerInterest = 1;
    this.phrase(this.words("back", PHRASES[this.body.kind].back), true);
  }

  private onLedge(l: Ledge | null): void {
    const s = this.support;
    if (s?.kind !== "ledge") return;
    if (l && (!finite(l.left, l.right, l.top) || l.window !== s.window)) return;
    if (l) this.liveLedge = { ledge: { ...l }, at: this.time };
    // Keep the landing spots in step with the followed window.
    for (let i = this.surfaces.ledges.length - 1; i >= 0; i--) if (this.surfaces.ledges[i].window === s.window) this.surfaces.ledges.splice(i, 1);
    for (let i = this.spots.length - 1; i >= 0; i--) if (this.spots[i].window === s.window) this.spots.splice(i, 1);
    if (l) {
      this.surfaces.ledges.push({ ...l });
      this.addSpots(l);
    }
    // A move shifts both edges alike; a resize moves one.
    const dl = l ? l.left - s.edgeLeft : 0;
    const dr = l ? l.right - s.edgeRight : 0;
    let dx = Math.abs(dl - dr) <= 2 ? (dl + dr) / 2 : 0;
    if (l && !s.edgeKnown && Math.abs(dl - dr) > 2) {
      // The first report after landing on a partly covered piece: the
      // piece's uncut end is the window's own, and moved as much as it did.
      if (s.cutLeft && !s.cutRight) dx = dr;
      else if (s.cutRight && !s.cutLeft) dx = dl;
      else dx = clamp(0, Math.min(dl, dr), Math.max(dl, dr));
    }
    const spot = l && this.spotOf(s.window, this.pos.x + dx, l.top);
    if (!l || !spot) {
      // The window closed, minimized, was covered, or went where she cannot stand: fall.
      this.setSupport(null);
      this.plan = [];
      if (this.mode !== "held" && this.mode !== "hidden") this.mood("surprised", 0.8);
      this.fall();
      return;
    }
    // The window she stands on was moved (for her chatter: a count, nothing else).
    if (Math.abs(dx) > 0.5) this.windowMoved++;
    // Her stretch of the edge moves with the window, inside its new edge.
    const next = this.ledgeSupport(spot, l);
    const left = Math.max(next.left, s.left + dx);
    const right = Math.min(next.right, s.right + dx);
    if (left <= right) {
      next.left = left;
      next.right = right;
    }
    this.support = next;
    if (this.mode === "held" || this.mode === "air" || this.mode === "crouch") return;
    this.pos.x = clamp(this.pos.x + dx, next.left, next.right);
    this.pos.y = next.top;
    this.walkTo += dx;
    for (const step of this.plan) if (step.kind === "walk") step.x += dx;
    const game = this.social.session;
    if (game && game.meet.on === "ledge" && game.meet.window === s.window) {
      // Spots set against a known edge follow the window from that edge: the same in
      // both windows, whichever heard of a move first (the invite on its way or not).
      const lined = game.meet.edge !== undefined;
      const mdx = lined ? lineUp(game.meet, l.left, l.right) : dx;
      this.meetX += mdx;
      game.meet.y = next.top;
      if (game.game === "meal") this.shiftMeal(game, mdx, next.top, !lined);
    }
    const solo = this.solo;
    if (solo && solo.meet.on === "ledge" && solo.meet.window === s.window) {
      this.meetX += dx;
      this.shiftMeal(solo, dx, next.top);
    }
  }

  /**
   * The window a meal is on moved: the table rides along with it. Both diners
   * stand on that window and hear of the same move, so each window shifts its
   * spots and its table alike (a table made after the move starts from the
   * shifted spots: the same).
   */
  private shiftMeal(s: Session, dx: number, top: number, spots = true): void {
    if (spots) {
      s.meet.x0 += dx;
      s.meet.x1 += dx;
    }
    s.meet.y = top;
    const t = this.mealTableNow;
    if (t && this.mealTableOf === s.id) this.mealTableNow = { ...t, x: t.x + dx, ground: top };
  }

  /**
   * An invite's spots on the window she stands on, lined up with that window's
   * edge as she knows it (it may have moved since the inviter set them, or she
   * may not have heard of a move the inviter had).
   */
  private settleMeet(meet: Meet): void {
    const s = this.support;
    if (meet.on !== "ledge" || !meet.edge || s?.kind !== "ledge" || s.window !== meet.window) return;
    const edge = wholeEdge(s);
    if (edge) lineUp(meet, edge.left, edge.right);
  }

  private onFullscreen(covered: boolean): void {
    if (covered && this.mode !== "hidden") {
      this.endEngaged("hidden");
      this.pendingDance = null;
      this.pendingPlay = -2;
      this.pressed = null;
      if (this.mode === "held") {
        // Let go of her: she will be standing (falling) when shown again.
        this.pos.y += this.H * this.body.grip;
        this.vel.x = 0;
        this.vel.y = 0;
        this.beforeHidden = "air";
      } else this.beforeHidden = this.mode;
      this.endVisit();
      this.moment("leave");
      this.enter("hidden");
      this.desktop.show(false);
      // The others hear she is gone at once (nothing runs while hidden).
      this.report(true);
    } else if (!covered && this.mode === "hidden") {
      this.desktop.show(true);
      let mode = this.beforeHidden;
      const footed = mode !== "air" && mode !== "crouch" && mode !== "held";
      if (footed && !this.support) mode = "air";
      this.enter(mode);
      this.placed.x = NaN;
      this.placed.y = NaN;
      // Windows that changed behind the full-screen app are not news.
      this.ledgesSeen = false;
      if (mode === "air") this.vel.x = 0;
      // Things that changed while she was away.
      if (mode === "tucked" && this.tuckReason === "maximized" && (!this.maximized || !this.settings.tuckWhenMaximized)) this.comeBack();
      else if (mode === "tucked" && this.tuckReason === "typing" && !this.typingOn) this.comebackAt = Math.min(this.comebackAt, this.time + 2);
      else if (mode === "tucked" && this.tuckReason === "shy" && this.keptTucked()) this.tuckReason = "maximized";
      else if (mode !== "tucked" && this.keptTucked()) this.tuckAway("maximized");
      const alarm = this.pendingAlarm;
      this.pendingAlarm = null;
      if (alarm && this.time - alarm.at < 600) this.onAlarm(alarm.label);
    }
  }

  private onMaximized(covered: boolean): void {
    this.maximized = covered;
    if (!this.settings.tuckWhenMaximized || this.mode === "hidden") return;
    // Peeking (shy) already: she stays tucked for the window now.
    if (covered) this.tuckAway("maximized");
    else if (this.mode === "tucked" && this.tuckReason === "maximized") this.comeBack();
  }

  /** A maximized window in front, and she tucks away for those (the setting). */
  private keptTucked(): boolean {
    return this.maximized && this.settings.tuckWhenMaximized;
  }

  private onSettings(s: CompanionSettings): void {
    const before = this.settings;
    this.settings = s;
    this.followPersonality(s);
    if (s.size !== before.size || !this.started) this.relayout();
    if (!s.tuckWhenMaximized && this.mode === "tucked" && this.tuckReason === "maximized") this.comeBack();
    else if (s.tuckWhenMaximized && !before.tuckWhenMaximized && this.maximized && this.mode !== "hidden") this.tuckAway("maximized");
    if (!s.social) {
      // Games and the others' dances stop; a dance of her own goes on.
      this.social.cancel("off");
      this.stopWatch();
      if (this.danceWith >= 0) this.stopDance();
    }
    if (!s.avoidTyping && this.typingOn) this.onTyping({ active: false, zone: null });
  }

  private onCommand(name: Command): void {
    if (this.mode === "hidden") return;
    if (name === "tuck") this.tuckAway("asked");
    else if (name === "return") this.comeBack();
    else if (name === "nap") this.napNow(true);
    else if (name === "wake") this.wake();
    else if (name === "time") this.tellTime();
    else if (name === "chat") this.chatNow();
    else if (name === "play") this.play();
    else if (typeof name === "string" && name.startsWith("play:")) {
      const m = /^play:(\d{1,4})(?::(\w{1,24}))?$/.exec(name);
      if (m) this.playWith(Number(m[1]), m[2]);
    }
    else if (typeof name === "string" && (name === "meal" || name.startsWith("meal:"))) {
      // "Eat together": a surprise, a meal, or a meal with someone (her own index: on her own).
      const m = /^meal(?::(cafe|meal|dessert)(?::(\d{1,4}))?)?$/.exec(name);
      if (m) this.mealCommand(m[1] as Meal | undefined, m[2] === undefined ? -1 : Number(m[2]));
    }
    else if (name === "dance") this.danceNow(DANCES[Math.min(DANCES.length - 1, Math.floor(this.rand() * DANCES.length))]);
    else if (typeof name === "string" && name.startsWith("dance:")) {
      const id = name.slice(6);
      if (isDance(id)) this.danceNow(id);
    }
  }

  private onAlarm(label: string): void {
    if (this.mode === "hidden") {
      this.pendingAlarm = { label: String(label ?? ""), at: this.time };
      return;
    }
    if (this.mode === "tucked") this.comeBack();
    if (this.mode === "nap") this.wake();
    this.endEngaged("alarm");
    const time = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const text = String(label ?? "");
    const short = text.length > 28 ? `${text.slice(0, 27)}…` : text;
    this.dozeAt = -1;
    this.say(`⏰ ${time}`, short || null, 60);
    this.gesture("wave", 2.2);
    this.mood("happy", 3);
  }

  // ------------------------------------------------------------- pointer

  /** Whether a screen point is on the character. */
  hits(p: Point): boolean {
    if (this.mode === "hidden") return false;
    const x = (p.x - this.win.x) / this.scale;
    const y = (p.y - this.win.y) / this.scale;
    if (x < 0 || y < 0 || x > this.win.w / this.scale || y > this.win.h / this.scale) return false;
    return this.body.hit({ x, y });
  }

  /** Her body's box on screen (physical pixels): what `Body.head()` and `Body.hit()` measure from. */
  get window(): { x: number; y: number; w: number; h: number } {
    return this.win;
  }

  /**
   * The real window on screen (physical pixels): her body's box, grown
   * while a bubble needs the room. Page coordinates count from here.
   */
  get frame(): { x: number; y: number; w: number; h: number } {
    return this.frameRect;
  }

  /** Where her body's box sits in the window, CSS pixels (not 0 while the window has grown for a bubble). */
  get stage(): Point {
    return this.stageAt;
  }

  /** Her height on screen, physical pixels. */
  get height(): number {
    return this.H;
  }

  /** A meal on now, for the page to draw (0.1.62); null otherwise (cheap: a field). */
  get meal(): MealView | null {
    return this.mode === "hidden" ? null : this.mealView;
  }

  /** Whether the pointer should stay caught (held, or over the character). */
  /** Asleep and settled into it, so only breathing moves: the page can draw
   * fewer frames. The first seconds of a nap (lying down) keep the full rate. */
  get dozing(): boolean {
    return this.mode === "nap" && this.modeTime > 2 && !this.pressed;
  }

  get holding(): boolean {
    return this.mode === "held" || this.pressed !== null;
  }

  pointerDown(screen: Point, button: number): void {
    if (this.mode === "hidden") return;
    if (button === 2) {
      this.desktop.menu(screen);
      return;
    }
    if (button !== 0) return;
    this.pressed = { at: { x: screen.x, y: screen.y }, time: this.time };
    this.pokedAt = this.time;
    this.onCursor(screen);
  }

  pointerUp(screen: Point): void {
    this.onCursor(screen);
    const pressed = this.pressed;
    this.pressed = null;
    if (this.mode === "held") {
      this.drop();
      return;
    }
    if (pressed && this.time - pressed.time < 0.45) this.click();
  }

  private click(): void {
    if (this.bubbleUntil > this.time) {
      const phrase = this.bubbleKind !== "time";
      this.say(null, null, 0);
      // A little phrase is not in the way: the click is for her.
      if (!phrase) return;
    }
    const now = this.time;
    this.pokedAt = now;
    if (now - this.lastClickAt < 0.35) {
      // A double click tells the time.
      this.clicks.pop();
      this.tellTime();
      this.lastClickAt = -10;
      return;
    }
    this.lastClickAt = now;
    this.clicks = this.clicks.filter((t) => now - t < 3);
    this.clicks.push(now);
    if (this.mode === "nap") {
      this.wake();
      return;
    }
    if (this.mode === "tucked") {
      this.comeBack();
      return;
    }
    const n = this.clicks.length;
    const head = this.headCss();
    if (this.danceAsked) {
      // Dancing for the user: a happy little start, and the dance goes on.
      this.mood("happy", 1);
      this.fx.bang({ x: head.x + head.r * 0.9, y: head.y - head.r * 1.4 });
      return;
    }
    // Clicked a lot while playing: she has had enough of the game.
    if (n > 2) this.endEngaged("clicked");
    if (n <= 2) {
      // Her personality's answer to a poke: today's startled hop, or a gesture of her own.
      const poke = this.prof.poked;
      this.mood(poke.mood, 0.7);
      this.fx.bang({ x: head.x + head.r * 0.9, y: head.y - head.r * 1.4 });
      // Busy playing or dancing, a startle is all.
      if (this.support && (this.mode === "idle" || this.mode === "walk") && !this.engaged()) {
        // Whatever she was on her way to do ends: a little startled hop (today's), or her gesture.
        this.plan = [];
        this.inspecting = -1;
        this.settleFloor();
        if (poke.gesture === null) {
          this.vel.x = 0;
          this.vel.y = -1.5 * this.H;
          this.setSupport(null);
          this.enter("air");
        } else {
          // She stops and answers with a gesture instead.
          if (this.mode === "walk") this.enter("idle");
          this.ideaIn = Math.max(this.ideaIn, 2.4);
          this.gesture(poke.gesture, 2);
          this.mood(poke.mood, 2);
        }
      }
      this.phrase(this.words("poked", null), true);
    } else if (n <= 4) {
      this.mood("angry", 2.2);
      this.gesture("none", 0);
      this.facing = this.cursor.x > this.pos.x ? -0.5 : 0.5;
    } else {
      const lots = this.prof.pokedLots;
      this.mood(lots.mood, 3);
      this.gesture(lots.gesture ?? "shy", 2.6);
      this.clicks = [];
      this.phrase(this.words("pokedLots", null), true);
      // Then walk away from the pointer (not those who love the attention).
      if (this.support && lots.leave) {
        const away = this.pos.x + (this.cursor.x > this.pos.x ? -1 : 1) * this.H * 1.4;
        this.plan = [{ kind: "walk", x: clamp(away, this.support.left, this.support.right) }];
        if (this.mode === "walk") this.enter("idle");
        this.ideaIn = 2.6;
      }
    }
  }

  private pickUp(): void {
    if (this.mode === "hidden" || this.mode === "held") return;
    // A word as she is lifted (not out of a nap, not while the user types).
    this.phrase(this.words("pickedUp", null), true);
    this.endEngaged("held");
    this.pendingDance = null;
    this.pendingPlay = -2;
    if (this.mode === "nap") this.mood("surprised", 1);
    // The anchor moves from the feet (or seat) up to the grip, where she hangs.
    const lift = this.H * this.body.grip - (this.isSeated() ? this.H * this.body.seat : 0);
    this.pos.y -= lift;
    this.grabOffset.x = this.cursor.x - this.pos.x;
    this.grabOffset.y = this.cursor.y - this.pos.y;
    this.setSupport(null);
    this.plan = [];
    this.jumpTarget = null;
    this.crossing = false;
    this.inspecting = -1;
    this.dozeAt = -1;
    this.swing = 0;
    this.swingVel = 0;
    this.gripVel = 0;
    this.vel.x = 0;
    this.vel.y = 0;
    this.sitAfterLanding = false;
    this.enter("held");
    this.gesture("none", 0);
    this.mood(this.prof.pickedUp, 0.7);
    this.endVisit();
    this.moment("held");
  }

  private drop(): void {
    // Throw with the pointer's recent speed.
    this.pointerVelocity(this.vel);
    const limit = this.H * 4;
    this.vel.x = clamp(this.vel.x, -limit, limit);
    this.vel.y = clamp(this.vel.y, -limit, limit);
    this.pos.y += this.H * this.body.grip;
    // Carried low, her feet can hang into the taskbar or below the screen:
    // she lets go standing on the floor, not under it.
    if (this.surfaces.screens.length) {
      const top = this.floorTop(this.columnScreen(this.pos.x, this.pos.y - 1));
      if (this.pos.y > top) this.pos.y = top;
    }
    const speed = Math.hypot(this.vel.x, this.vel.y);
    this.placedByHand = speed < GENTLE_DROP * this.H;
    this.droppedAt = this.time;
    this.enter("air");
    this.moment("dropped");
    void this.refresh(true);
    // Put down onto a window: people aim at the window, not at its exact top
    // line, so feet a little inside it still mean "on it".
    if (speed < 2 * this.H && this.vel.y > -0.6 * this.H) {
      let best: Spot | null = null;
      for (const s of this.spots) {
        const t = this.ledgeSupport(s);
        if (this.pos.x < t.left - this.H * 0.1 || this.pos.x > t.right + this.H * 0.1) continue;
        if (s.top > this.pos.y + 1 || s.top < this.pos.y - this.H * DROP_REACH) continue;
        if (!best || s.top < best.top) best = s;
      }
      if (best) {
        this.pos.y = best.top;
        this.land(this.ledgeSupport(best), Math.max(0, this.vel.y));
      }
    }
  }

  // ------------------------------------------------------------- actions

  private calm(): boolean {
    return this.mode === "idle" || this.mode === "sit" || this.mode === "rest" || this.mode === "walk";
  }

  private isSeated(): boolean {
    return this.mode === "sit" || this.mode === "rest" || (this.mode === "nap" && this.support !== null);
  }

  /** Falls asleep where she is; `asked` is a nap from the menu, which input does not end. */
  private napNow(asked: boolean): void {
    if (!this.support || this.mode === "hidden" || this.mode === "held" || this.mode === "air") return;
    this.endEngaged("nap");
    this.pendingDance = null;
    this.pendingPlay = -2;
    if (this.mode === "tucked") {
      // Not half off the screen: out first, then the nap.
      this.comeBack();
      this.plan.push({ kind: "nap", asked });
      return;
    }
    this.plan = [];
    this.jumpTarget = null;
    this.inspecting = -1;
    this.dozeAt = -1;
    this.welcomeAt = -1;
    // Asked to nap: a sleepy word as she lies down (a nap from idling comes with nobody there).
    if (asked) this.phrase(this.words("sleepy", null), true);
    this.enter("nap");
    this.napAsked = asked;
    this.napUntil = asked ? this.time + NAP_LONGEST * (1 + Math.random()) : Infinity;
    this.gesture("none", 0);
    this.moment("nap");
  }

  /**
   * `drowsy`: up only to get out of the way, the nap to go on (no start, no
   * stretch). `quiet`: no word of her own (a welcome back follows).
   */
  private wake(drowsy = false, quiet = false): void {
    if (this.mode !== "nap") return;
    this.enter(this.support?.kind === "ledge" ? "sit" : "idle");
    this.ideaIn = 3;
    this.noNapUntil = this.time + 30;
    this.napAsked = false;
    if (drowsy) {
      this.mood("sleepy", 4);
      return;
    }
    this.mood("surprised", 0.5);
    this.gesture("stretch", 2.3);
    this.moment("wake");
    if (!quiet) this.phrase(this.words("woken", null), true);
  }

  private tellTime(): void {
    const now = new Date();
    const time = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const day = now.toLocaleDateString([], { weekday: "long", month: "short", day: "numeric" });
    this.say(time, day, 5);
    this.gesture("talk", 2.5);
    this.mood("happy", 2.5);
  }

  private say(text: string | null, detail: string | null, seconds: number, kind: BubbleKind = "time"): void {
    if (text === null) {
      if (this.bubbleText === null && this.bubbleKind === null) return;
      this.bubbleText = null;
      this.bubbleUntil = -10;
      this.bubbleKind = null;
      this.bubbleW = 0;
      this.bubbleH = 0;
      this.fx.bubble(null, null, this.bubbleAt);
      // The window gives back the room it took a little later (the next line may want it).
      this.padUntil = this.time + PAD_GRACE;
      return;
    }
    this.bubbleText = [text, detail];
    this.bubbleUntil = this.time + seconds;
    this.saidAt = this.time;
    this.bubbleKind = kind;
    // Remarks keep their distance from anything else she says.
    if (kind !== "remark") this.chatter.spoke(this.time);
    const head = this.headCss();
    this.bubbleAt.x = head.x;
    this.bubbleAt.y = head.y - head.r * 1.5;
    this.fx.bubble(text, detail, this.bubbleAt, kind === "chat" ? "chat" : kind === "phrase" || kind === "game");
    // The window makes room for it as long as it shows.
    this.bubbleSizeAt = -1;
    this.placeBubble();
  }

  /** The bubble's size from the effects (measured there once per bubble, and again after a resize of the window). */
  private readBubbleSize(): void {
    const size = this.fx.bubbleSize?.();
    this.bubbleW = size && Number.isFinite(size.width) ? Math.max(0, size.width) : 0;
    this.bubbleH = size && Number.isFinite(size.height) ? Math.max(0, size.height) : 0;
    this.bubbleSizeAt = this.time + 0.25;
  }

  /**
   * Points the bubble at her head, kept on her screen, and grows the window
   * when the bubble needs more room than it has (never shrinking while it
   * shows, so it is laid out about once per bubble). No allocation.
   */
  private placeBubble(): void {
    if (this.time >= this.bubbleSizeAt) this.readBubbleSize();
    const k = 1 / this.scale;
    const h = this.body.head();
    const ax = h.x;
    let ay = h.y - h.r * 1.5;
    // Where the bubble's middle goes (kept on her screen); its tail still points at her head.
    let cx = ax;
    const w = this.bubbleW;
    const bh = this.bubbleH;
    const edge = 6;
    const screen = this.surfaces.screens[this.screenAt(this.pos.x, this.pos.y)];
    const within = this.bubbleWithin;
    within.left = -Infinity;
    within.right = Infinity;
    if (w > 0 && bh > 0) {
      if (screen) {
        const left = (screen.bounds.left - this.win.x) * k + w / 2 + edge;
        const right = (screen.bounds.right - this.win.x) * k - w / 2 - edge;
        cx = left <= right ? clamp(ax, left, right) : (left + right) / 2;
        const top = (screen.bounds.top - this.win.y) * k + bh + edge;
        if (ay < top) ay = top;
      }
      const slack = this.H * k * 0.06;
      const needL = Math.ceil((w / 2 + edge + slack - cx) * this.scale);
      const needR = Math.ceil((cx + w / 2 + edge + slack - this.win.w * k) * this.scale);
      const needT = Math.ceil((bh + edge + slack - ay) * this.scale);
      if (needL > this.pad.l || needR > this.pad.r || needT > this.pad.t) {
        this.pad.l = Math.max(this.pad.l, needL, 0);
        this.pad.r = Math.max(this.pad.r, needR, 0);
        this.pad.t = Math.max(this.pad.t, needT, 0);
        this.padMoved = true;
      }
    }
    const px = this.pad.l * k;
    if (screen) {
      within.left = (screen.bounds.left - this.win.x) * k + px + edge;
      within.right = (screen.bounds.right - this.win.x) * k + px - edge;
    }
    this.bubbleCx = cx + px;
    this.bubbleAt.x = ax + px;
    this.bubbleAt.y = ay + this.pad.t * k;
    this.fx.moveBubble(this.bubbleAt, within);
  }

  /** Whether the bubble, as it shows now, covers part of the typing zone. */
  private bubbleOverZone(): boolean {
    if (!this.hasZone || this.bubbleText === null) return false;
    const w = this.bubbleW > 0 ? this.bubbleW : this.H / this.scale;
    const bh = this.bubbleH > 0 ? this.bubbleH : (this.H / this.scale) * 0.15;
    // From her body's box: the window may not have grown yet this frame.
    const x = this.win.x + this.bubbleCx * this.scale - this.pad.l;
    const y = this.win.y + this.bubbleAt.y * this.scale - this.pad.t;
    return overlaps(x - (w / 2) * this.scale, y - bh * this.scale, x + (w / 2) * this.scale, y + bh * 0.3 * this.scale, this.zone);
  }

  /** A line of a game or a chat, unless it would cover where the user types. */
  private gameSay(text: string, seconds: number, kind: "game" | "chat"): void {
    // Quiet in meetings, videos and games (as her little phrases are): the motions go on, without bubbles.
    if (!text || this.quietApp()) return;
    this.say(text, null, seconds, kind);
    if (this.typingOn && this.bubbleOverZone()) this.say(null, null, 0);
  }

  /**
   * A little phrase in the bubble, rarely: only while the user is at the
   * computer, never over the time or an alarm, never asleep or tucked away.
   * `prompted` ones answer the user (welcome back, pats) and may come sooner.
   */
  private phrase(text: string | null, prompted: boolean): boolean {
    if (!text) return false;
    const m = this.mode;
    if (m === "hidden" || m === "nap" || m === "tucked" || m === "held" || this.bubbleUntil >= this.time) return false;
    // Never while the user types, nor in the middle of a game; quiet in meetings, videos and games.
    if (this.typingOn || this.social.session || this.quietApp()) return false;
    if (this.time - this.inputAt > 20) return false;
    // A chatty personality's own words come a little sooner, a shy one's later.
    if (this.time - this.phraseAt < (prompted ? REPLY_GAP : PHRASE_GAP / this.prof.talk)) return false;
    // A little word of her own not right after something else she said.
    if (!prompted && this.time - this.saidAt < PHRASE_AFTER) return false;
    // Not the moment she appears, either (several companions not all at once).
    if (!prompted && this.time < 60 + this.index * 50) return false;
    this.phraseAt = this.time;
    this.say(text, null, 2.4, "phrase");
    return true;
  }

  /** Where she peeks from at a screen's edge. */
  private tuckX(screen: number): number {
    const s = this.surfaces.screens[screen] ?? fallbackScreen();
    return this.tuckSide < 0 ? s.work.left + this.H * 0.1 : s.work.right - this.H * 0.1;
  }

  private tuckAway(reason: TuckReason, toward?: -1 | 1): void {
    if (this.mode === "hidden" || this.mode === "held") return;
    this.endEngaged("tuck");
    this.pendingDance = null;
    this.pendingPlay = -2;
    if (this.mode === "tucked") {
      // Asked while already tucked for a maximized window: stay, for the stronger reason.
      // Peeking (shy) when a window is maximized: she stays for the window, not for a peek's while.
      if (reason === "asked" || (reason === "maximized" && this.tuckReason === "shy")) this.tuckReason = reason;
      return;
    }
    const i = this.screenAt(this.pos.x, this.pos.y);
    const screen = this.surfaces.screens[i] ?? fallbackScreen();
    const mid = (screen.work.left + screen.work.right) / 2;
    const side: -1 | 1 = toward ?? (this.pos.x < mid ? -1 : 1);
    const floor = this.floorOf(i);
    this.plan = [];
    if (this.support?.kind === "ledge") {
      // Hop down first.
      const x = clamp(this.pos.x + side * this.H * 0.6, floor.left, floor.right);
      this.plan.push({ kind: "jump", to: { x, y: floor.top }, ledge: null, free: true });
    }
    this.plan.push({ kind: "walk", x: side < 0 ? floor.left : floor.right, fast: true, free: true }, { kind: "tuck", side, reason });
    if (this.mode === "nap" || this.mode === "sit" || this.mode === "rest" || this.mode === "walk") this.enter("idle");
    this.ideaIn = 0;
    this.inspecting = -1;
    this.dozeAt = -1;
    this.napAsked = false;
  }

  /** Out of a tuck; `asked` from the menu (a dance), quickly, even into where they type. */
  private comeBack(asked = false): void {
    if (this.mode !== "tucked") return;
    this.napAfterTuck = false;
    const floor = this.floorOf(this.screenAt(this.pos.x, this.pos.y));
    const x = clamp(this.pos.x - this.tuckSide * this.H * 1.5, floor.left, floor.right);
    // The user types right where she would come out: she stays tucked until they stop.
    if (!asked && this.typingOn && this.hasZone && this.bodyIn(x, floor.top, TYPING_TRIGGER)) {
      this.tuckReason = "typing";
      this.comebackAt = Infinity;
      return;
    }
    this.enter("idle");
    this.setSupport(floor);
    this.pos.y = floor.top;
    this.plan = [{ kind: "walk", x, free: true, fast: asked }];
    this.backAt = this.time;
    this.gesture("wave", 1.6);
    this.ideaIn = 0;
    this.moment("back");
  }

  /** Chooses what to do next when nothing else is going on. */
  private think(): void {
    const s = this.support;
    if (!s) return;
    if (this.maximized && this.settings.tuckWhenMaximized) {
      this.tuckAway("maximized");
      return;
    }
    const a = this.activity();
    const pace = this.pace();
    // Lazy lounges and rarely moves; wild is always on the go.
    const move = 0.25 + 1.5 * a;
    this.ideaIn = (2.5 + Math.random() * 6) * pace;
    const room = s.right - s.left;
    // While the user types she keeps to her side of the floor: no hops, no trips.
    const hop = this.settings.hop && this.hopCooldown <= 0 && !this.typingOn ? this.hopTarget() : null;
    // In front of a maximized window she mostly hangs out at the bottom.
    const busy = this.maximized ? 0.6 : 1;
    // Her personality: some hop more (spunky), some less (shy); one who follows the
    // pointer (annoying, yandere) wanders off less while it is about on her screen.
    const hops = this.prof.hop;
    const lured = this.prof.follow > 0 && !this.typingOn && this.pointerAbout();
    const roam = lured ? 1 / (1 + this.prof.follow) : 1;
    const choices: [string, number][] =
      s.kind === "ledge"
        ? [["sit", 2 + 3 * (1 - a)], ["walk", room > this.H ? 2.5 * move * roam : 0], ["hop", hop ? 2.6 * move * hops : 0], ["stay", 1.5], ["stretch", 0.3]]
        : [
            ["walk", 3.5 * move * busy * roam],
            ["hop", hop ? 2.4 * move * busy * hops : 0],
            ["rest", 0.8 + 2.4 * (1 - a) + (this.idleSeconds > 60 ? 2 : 0) + (this.maximized ? 1.5 : 0)],
            ["stay", 1.4],
            ["travel", this.typingOn ? 0 : this.wanderlust()],
            ["stretch", 0.3],
          ];
    // Ideas only some personalities have (none for sweet): over to the pointer, a peek from the screen's edge.
    const follow = lured ? this.followX(s) : NaN;
    if (Number.isFinite(follow)) choices.push(["follow", 1.5 * this.prof.follow * move]);
    if (this.prof.peek > 0 && s.kind === "floor" && !this.typingOn && !this.maximized && !this.pendingDance) choices.push(["peek", this.prof.peek]);
    const choice = pick<string>(choices);
    if (choice === "follow") {
      // Hurrying when it is far.
      this.plan = [{ kind: "walk", x: follow, fast: Math.abs(follow - this.pos.x) > this.H * 2.5 }];
      this.pointerInterest = 1;
    } else if (choice === "peek") {
      this.tuckAway("shy");
    } else if (choice === "sit") {
      this.enter("sit");
      this.ideaIn = (10 + Math.random() * 25) * Math.pow(pace, 0.8);
    } else if (choice === "rest") {
      this.enter("rest");
      this.ideaIn = (8 + Math.random() * 16) * Math.pow(pace, 0.8);
    } else if (choice === "walk") {
      const span = Math.min(room, this.H * 3);
      let x = this.pos.x + (Math.random() < 0.5 ? -1 : 1) * (this.H * 0.6 + Math.random() * span * 0.6);
      if (x < s.left || x > s.right) x = this.pos.x - (x - this.pos.x);
      const to = clamp(x, s.left, s.right);
      const end = this.besidePeers(to, s);
      if (end === to || Math.abs(end - this.pos.x) > this.H * 0.25) this.plan = [{ kind: "walk", x: end }];
    } else if (choice === "hop" && hop) {
      this.plan = [{ kind: "walk", x: clamp(hop.takeoff, s.left, s.right) }, { kind: "jump", to: hop.to, ledge: hop.ledge }];
      this.hopCooldown = 12 * Math.pow(pace, 0.7);
    } else if (choice === "travel") {
      if (this.planTravel()) this.moment("leave");
    } else if (choice === "stretch") {
      this.gesture("stretch", 2.3);
    }
  }

  /**
   * Where she would walk to be near the pointer (beside it, on her side, on
   * what she stands on); NaN when it is not on her screen, still a while, or
   * she is near it already. Only ever reads the pointer.
   */
  private followX(s: Support): number {
    const c = this.cursor;
    if (!this.pointerAbout()) return NaN;
    const side = c.x < this.pos.x ? 1 : -1;
    const to = clamp(c.x + side * this.H * 0.55, s.left, s.right);
    if (Math.abs(to - this.pos.x) < this.H * 0.6) return NaN;
    const end = this.besidePeers(to, s);
    return Math.abs(end - this.pos.x) < this.H * 0.4 ? NaN : end;
  }

  /** The pointer is on her screen and moved within the last few seconds. */
  private pointerAbout(): boolean {
    return this.cursor.x > -1e5 && this.time - this.cursorMovedAt <= 6 && this.onHerScreen(this.cursor);
  }

  /** How much she wants to visit another monitor now: 0 never (one monitor, or `travel` 0). */
  private wanderlust(): number {
    const t = share(this.settings.travel, 0.3);
    const screens = this.surfaces.screens;
    if (screens.length < 2 || t <= 0) return 0;
    const here = this.screenAt(this.pos.x, this.pos.y);
    for (let i = 0; i < screens.length; i++) if (i !== here && !this.floorless(i)) return 4 * t * t;
    return 0;
  }

  /**
   * Plans a trip from her floor to another monitor's: she walks over the seam
   * when the floors meet side by side, hops when they are side by side at
   * different heights, and otherwise pops out at one edge and in at the other.
   */
  private planTravel(target = -1): boolean {
    const s = this.support;
    const screens = this.surfaces.screens;
    if (s?.kind !== "floor" || screens.length < 2) return false;
    const from = this.screenAt(this.pos.x, this.pos.y);
    const A = screens[from];
    let to = -1;
    if (target >= 0) {
      // That one (a companion there).
      if (target === from || target >= screens.length || this.floorless(target)) return false;
      to = target;
    } else {
      // A random other monitor with a floor of its own, the side-by-side ones twice as likely.
      let total = 0;
      for (let i = 0; i < screens.length; i++) if (i !== from && !this.floorless(i)) total += this.besideSide(A, screens[i]) ? 2 : 1;
      let r = Math.random() * total;
      for (let i = 0; i < screens.length && to < 0 && total > 0; i++) {
        if (i === from || this.floorless(i)) continue;
        r -= this.besideSide(A, screens[i]) ? 2 : 1;
        if (r <= 0) to = i;
      }
    }
    if (to < 0) return false;
    const B = screens[to];
    const side = this.besideSide(A, B);
    const H = this.H;
    const floorA = this.floorOf(from);
    const floorB = this.floorOf(to);
    const yA = A.work.bottom;
    const yB = B.work.bottom;
    const inside = side > 0 ? floorB.left + H * (0.6 + Math.random() * 1.2) : floorB.right - H * (0.6 + Math.random() * 1.2);
    if (side !== 0) {
      const seam = side > 0 ? A.bounds.right : A.bounds.left;
      // Her floor's height is on the other monitor too: she can walk straight over.
      if (Math.abs(yA - yB) <= 2 && this.screenUnder(seam + side, yA - 1) === to) {
        const edge = side > 0 ? A.work.right - 1 : A.work.left + 1;
        this.plan = [{ kind: "walk", x: edge, wide: true }, { kind: "cross", screen: to, x: clamp(inside, floorB.left, floorB.right) }];
        return true;
      }
      if (this.settings.hop && yA - yB <= H * HOP_RISE && yB - yA <= H * 4) {
        // Far enough back from the seam that the whole jump is over the monitors.
        const land = side > 0 ? floorB.left + H * 0.35 : floorB.right - H * 0.35;
        for (const back of [0, 0.4, 0.8, 1.3]) {
          const takeoff = side > 0 ? floorA.right - H * back : floorA.left + H * back;
          if ((side > 0 ? takeoff < floorA.left : takeoff > floorA.right) || !this.clearJump(from, takeoff, yA, land, yB)) continue;
          this.plan = [{ kind: "walk", x: takeoff }, { kind: "jump", to: { x: land, y: yB }, ledge: null, screen: to }];
          return true;
        }
      }
    }
    // Out at the side facing the other monitor (the nearer one if it is above
    // or below), in at the side facing back.
    const dx = (B.bounds.left + B.bounds.right) / 2 - (A.bounds.left + A.bounds.right) / 2;
    const overlap = B.bounds.left < A.bounds.right && B.bounds.right > A.bounds.left;
    const out: -1 | 1 = overlap ? (this.pos.x - A.work.left < A.work.right - this.pos.x ? -1 : 1) : dx < 0 ? -1 : 1;
    const enter: -1 | 1 = overlap ? out : out > 0 ? -1 : 1;
    this.plan = [{ kind: "walk", x: out < 0 ? A.work.left + 1 : A.work.right - 1, fast: true, wide: true }, { kind: "warp", screen: to, side: enter }];
    return true;
  }

  /**
   * Whether a jump (as `launch` flies it) from one floor point to another
   * stays over the monitors and clear of their outer sides the whole way.
   */
  private clearJump(from: number, x0: number, y0: number, x1: number, y1: number): boolean {
    const H = this.H;
    const g = GRAVITY * H;
    const apex = Math.min(y0, y1) - H * 0.38;
    const up = Math.sqrt(2 * g * Math.max(1, y0 - apex));
    const total = up / g + Math.sqrt((2 * Math.max(1, y1 - apex)) / g);
    if (Math.abs(x1 - x0) > H * 3.2 || y0 - y1 > H * JUMP_RISE) return false;
    const vx = (x1 - x0) / total;
    const A = this.surfaces.screens[from].bounds;
    const m = H * 0.2;
    for (let k = 1; k < 24; k++) {
      const t = (total * k) / 24;
      const x = x0 + vx * t;
      const y = y0 - up * t + 0.5 * g * t * t;
      if (this.screenUnder(x, y) < 0) return false;
      // The wall at her monitor's side (see stepAir).
      const wall = vx > 0 ? x > A.right - m && x <= A.right : x < A.left + m && x >= A.left;
      if (wall && this.screenUnder(vx > 0 ? A.right + 1 : A.left - 1, clamp(y, A.top, A.bottom)) < 0) return false;
    }
    return true;
  }

  /** A monitor without a taskbar at its bottom and another one below has no floor of its own. */
  private floorless(i: number): boolean {
    const s = this.surfaces.screens[i];
    return s.work.bottom >= s.bounds.bottom - 1 && this.screenHolding((s.bounds.left + s.bounds.right) / 2, s.bounds.bottom + 1) >= 0;
  }

  /** Which side of `a` the monitor `b` touches (-1 left, 1 right), or 0 if they do not meet side by side. */
  private besideSide(a: Screen, b: Screen): -1 | 0 | 1 {
    const overlap = Math.min(a.bounds.bottom, b.bounds.bottom) - Math.max(a.bounds.top, b.bounds.top);
    if (overlap <= 0) return 0;
    if (Math.abs(b.bounds.left - a.bounds.right) <= 2) return 1;
    if (Math.abs(b.bounds.right - a.bounds.left) <= 2) return -1;
    return 0;
  }

  /** A ledge (or the floor) within jumping reach, and where to jump from; `only` limits it to one window. */
  private hopTarget(only?: number): { to: Point; ledge: Ledge | null; takeoff: number } | null {
    const s = this.support;
    if (!s) return null;
    const H = this.H;
    let best: { to: Point; ledge: Ledge | null; takeoff: number } | null = null;
    let bestScore = -1;
    for (const l of this.spots) {
      if ((s.kind === "ledge" && l.window === s.window) || (only !== undefined && l.window !== only)) continue;
      // Of her own accord, only where all of her stays on screen.
      if (l.top < l.roof + H * 0.9) continue;
      const t = this.ledgeSupport(l);
      if (t.right - t.left < H * 0.3) continue;
      const rise = s.top - t.top; // positive: higher than here
      if (rise > H * HOP_RISE || rise < -H * 4) continue;
      const x = clamp(this.pos.x, t.left, t.right);
      const takeoff = clamp(x, s.left, s.right);
      const gap = Math.abs(x - takeoff);
      if (gap > H * 2.6) continue;
      const score = Math.random() + (rise > 0 ? 0.3 : 0);
      if (score > bestScore) {
        bestScore = score;
        const to = clamp(x + Math.sign(x - takeoff || 1) * H * 0.25, t.left, t.right);
        best = { to: { x: to, y: t.top }, ledge: { window: l.window, left: l.left, right: l.right, top: l.top }, takeoff };
      }
    }
    if (s.kind === "ledge" && only === undefined) {
      // Down to the floor.
      const floor = this.floorOf(this.screenAt(this.pos.x, this.pos.y));
      const edge = Math.random() < 0.5 ? s.left : s.right;
      const x = clamp(edge + Math.sign(edge - this.pos.x || 1) * H * 0.7, floor.left, floor.right);
      const score = Math.random() * 0.8;
      if (score > bestScore) best = { to: { x, y: floor.top }, ledge: null, takeoff: edge };
    }
    return best;
  }

  private nextStep(): boolean {
    const step = this.plan.shift();
    if (!step) return false;
    // While the user types, nothing she planned takes her into where they type (nor into the others' game).
    if ((this.typingOn && this.hasZone && this.intoZone(step)) || this.intoTheirGame(step)) {
      this.plan = [];
      this.inspecting = -1;
      return false;
    }
    if (step.kind === "walk") {
      this.walkTo = step.x;
      this.walkFast = step.fast ?? false;
      this.walkFree = step.free ?? false;
      const s = this.support;
      if (step.wide && s?.kind === "floor") {
        // Out to the work area's edge, past the usual margin.
        const screen = this.surfaces.screens[this.screenAt(this.pos.x, this.pos.y)];
        if (screen) {
          s.left = Math.min(s.left, Math.max(screen.work.left, step.x));
          s.right = Math.max(s.right, Math.min(screen.work.right, step.x));
          this.crossing = true;
        }
      }
      this.enter("walk");
    } else if (step.kind === "jump") {
      this.jumpTarget = { to: step.to, ledge: step.ledge, screen: step.screen };
      this.enter("crouch");
      // Look again just before jumping: the target may have moved or gone.
      void this.refresh(true);
    } else if (step.kind === "tuck") {
      this.tuckSide = step.side;
      this.tuckReason = step.reason;
      // A shy peek: a little while, then she comes back by herself.
      if (step.reason === "shy") this.peekUntil = this.time + (7 + this.rand() * 13) * Math.sqrt(this.pace());
      this.crossing = false;
      const i = this.screenAt(this.pos.x, this.pos.y);
      const screen = this.surfaces.screens[i] ?? fallbackScreen();
      this.pos.x = this.tuckX(i);
      this.pos.y = screen.work.bottom;
      this.setSupport(this.floorOf(i));
      this.enter("tucked");
    } else if (step.kind === "sit") {
      this.enter(this.support?.kind === "ledge" ? "sit" : "rest");
    } else if (step.kind === "cross") {
      const next = this.surfaces.screens[step.screen];
      if (!next || this.support?.kind !== "floor" || Math.abs(next.work.bottom - this.pos.y) > 2) {
        this.settleFloor();
        return this.nextStep();
      }
      // Over the seam: the next monitor's floor, reaching back to where she is.
      const floor = this.floorOf(step.screen);
      floor.left = Math.min(floor.left, this.pos.x);
      floor.right = Math.max(floor.right, this.pos.x);
      this.setSupport(floor);
      this.crossing = true;
      this.walkTo = step.x;
      this.walkFast = false;
      this.walkFree = false;
      this.enter("walk");
    } else if (step.kind === "warp") {
      this.warp(step.screen, step.side);
    } else if (step.kind === "nap") {
      this.napNow(step.asked);
    } else if (step.kind === "travel") {
      const rest = this.plan;
      if (step.screen === this.screenAt(this.pos.x, this.pos.y)) return this.nextStep();
      if (this.support?.kind !== "floor" || !this.planTravel(step.screen)) {
        this.plan = [];
        return false;
      }
      for (const r of rest) this.plan.push(r);
      return this.nextStep();
    }
    return true;
  }

  /** Pops in at a monitor's edge (she just left another one at its edge) and walks in. */
  private warp(index: number, side: -1 | 1): void {
    const screen = this.surfaces.screens[index];
    const here = this.surfaces.screens[this.screenAt(this.pos.x, this.pos.y)];
    const atEdge = here !== undefined && Math.min(Math.abs(this.pos.x - here.work.left), Math.abs(this.pos.x - here.work.right)) <= this.H * 0.1;
    if (!screen || this.support?.kind !== "floor" || !atEdge) {
      this.settleFloor();
      return;
    }
    this.setSupport(null);
    this.pos.x = side < 0 ? screen.work.left + 1 : screen.work.right - 1;
    this.pos.y = screen.work.bottom;
    this.relayout(screen);
    const floor = this.floorOf(index);
    floor.left = Math.min(floor.left, this.pos.x);
    floor.right = Math.max(floor.right, this.pos.x);
    this.setSupport(floor);
    this.crossing = true;
    if (this.floorTop(index) === Infinity) {
      // No floor here (a monitor below without a taskbar between): drop to it.
      this.crossing = false;
      this.setSupport(null);
      this.plan = [];
      this.fall();
      return;
    }
    this.walkTo = side < 0 ? floor.left + this.H * (0.8 + Math.random()) : floor.right - this.H * (0.8 + Math.random());
    this.walkFast = true;
    this.walkFree = false;
    this.enter("walk");
  }

  /** Back to her monitor's usual floor after walking over an edge (keeping where she stands on it). */
  private settleFloor(): void {
    if (!this.crossing) return;
    // Her size follows the monitor she is on now (while the wider floor still holds her).
    this.relayoutIfScreenChanged();
    this.crossing = false;
    const s = this.support;
    if (s?.kind !== "floor") return;
    const f = this.floorOf(this.screenAt(this.pos.x, this.pos.y));
    if (Math.abs(f.top - s.top) > 1) return;
    f.left = Math.min(f.left, this.pos.x);
    f.right = Math.max(f.right, this.pos.x);
    this.support = f;
  }

  /** Where a planned jump lands now, from fresh surfaces; null if it can no longer be made. */
  private jumpGoal(target: { to: Point; ledge: Ledge | null; screen?: number }): Point | null {
    const H = this.H;
    let to: Point;
    if (target.ledge) {
      const spot = this.spotOf(target.ledge.window, target.to.x);
      if (!spot) return null;
      const t = this.ledgeSupport(spot);
      // A window that moved keeps her landing point on it.
      const dx = spot.left - target.ledge.left === spot.right - target.ledge.right ? spot.left - target.ledge.left : 0;
      to = { x: clamp(target.to.x + dx, t.left, t.right), y: spot.top };
    } else {
      const known = target.screen !== undefined && target.screen < this.surfaces.screens.length;
      const floor = this.floorOf(known ? target.screen! : this.screenAt(target.to.x, this.pos.y));
      to = { x: clamp(target.to.x, floor.left, floor.right), y: floor.top };
    }
    const rise = this.pos.y - to.y;
    if (rise > H * JUMP_RISE || Math.abs(to.x - this.pos.x) > H * 3.2) return null;
    return to;
  }

  private launch(): void {
    const target = this.jumpTarget;
    const to = target && this.jumpGoal(target);
    if (!to) {
      // Nothing to jump to any more: shrug it off.
      this.jumpTarget = null;
      this.plan = [];
      this.enter("idle");
      this.ideaIn = 1 + Math.random() * 2;
      this.mood("surprised", 0.6);
      return;
    }
    target!.to = to;
    const g = GRAVITY * this.H;
    const apex = Math.min(this.pos.y, to.y) - this.H * 0.38;
    const up = Math.sqrt(2 * g * Math.max(1, this.pos.y - apex));
    const t1 = up / g;
    const t2 = Math.sqrt((2 * Math.max(1, to.y - apex)) / g);
    this.vel.x = (to.x - this.pos.x) / (t1 + t2);
    this.vel.y = -up;
    this.setSupport(null);
    this.enter("air");
  }

  // ------------------------------------------------------------- physics

  private stepAir(dt: number): void {
    const H = this.H;
    const g = GRAVITY * H;
    const beforeX = this.pos.x;
    const before = this.pos.y;
    this.vel.y += g * dt;
    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;
    const screens = this.surfaces.screens;
    if (!screens.length) {
      // No screens known yet: just the fallback's floor.
      const floor = this.floorOf(-1);
      if (this.pos.y >= floor.top) this.land(floor, this.vel.y);
      return;
    }
    // Walls: the outer sides of the screens, and the gaps beside a screen
    // that sits higher or lower than its neighbor.
    const m = H * 0.2;
    let i = this.screenUnder(this.pos.x, this.pos.y);
    if (i < 0) {
      i = this.columnScreen(beforeX, before);
      const b = screens[i].bounds;
      this.pos.x = clamp(this.pos.x, b.left + m, b.right - m);
      this.vel.x *= -0.35;
    } else {
      const b = screens[i].bounds;
      const y = clamp(this.pos.y, b.top, b.bottom);
      if (this.pos.x < b.left + m && this.vel.x <= 0 && this.screenUnder(b.left - 1, y) < 0) {
        this.pos.x = b.left + m;
        this.vel.x *= -0.35;
      } else if (this.pos.x > b.right - m && this.vel.x >= 0 && this.screenUnder(b.right + 1, y) < 0) {
        this.pos.x = b.right - m;
        this.vel.x *= -0.35;
      }
    }
    const s = screens[i];
    // Ceiling: a high throw stops while her body is still mostly on screen
    // (a planned jump is aimed and needs no ceiling).
    if (!this.jumpTarget && this.vel.y < 0 && this.pos.y < s.bounds.top + H * 0.6 && this.screenHolding(this.pos.x, s.bounds.top - 1) < 0) {
      this.vel.y = 0;
    }
    if (this.vel.y <= 0) return;
    // Landing: the highest support crossed this frame under her. A planned
    // jump goes to its target: hopping down onto a lower window, she passes
    // in front of the one she left (and anything else on the way).
    let land: Spot | null = null;
    const tolerance = H * LAND_TOLERANCE;
    const margin = H * 0.12;
    const aim = this.jumpTarget;
    if (aim && this.pos.y > aim.to.y + H * 0.5) this.jumpTarget = null; // missed it: anything below catches her
    for (const l of this.spots) {
      if (l.top < before - tolerance || l.top > this.pos.y || (land && l.top >= land.top)) continue;
      if (this.jumpTarget && this.jumpTarget.ledge?.window !== l.window) continue;
      const mid = (l.left + l.right) / 2;
      if (this.pos.x < Math.min(l.left + margin, mid) - H * 0.1 || this.pos.x > Math.max(l.right - margin, mid) + H * 0.1) continue;
      land = l;
    }
    if (land) {
      this.pos.y = land.top;
      this.land(this.ledgeSupport(land), this.vel.y);
      return;
    }
    // The floor of the screen she is over, or of the one she was over at the
    // start of the frame (a fast fall can pass a taskbar and the seam below it
    // in one frame).
    let floor = this.floorTop(i) <= this.pos.y ? i : -1;
    const was = this.screenUnder(beforeX, before);
    if (was >= 0 && was !== i) {
      const top = this.floorTop(was);
      if (top >= before - tolerance && top <= this.pos.y && (floor < 0 || top < this.floorTop(floor))) floor = was;
    }
    if (floor >= 0) {
      this.pos.y = this.floorTop(floor);
      this.land(this.floorOf(floor), this.vel.y);
    }
  }

  /** A screen's floor; none (Infinity) when it has no taskbar at its bottom and another screen lies below. */
  private floorTop(i: number): number {
    const s = this.surfaces.screens[i];
    if (s.work.bottom >= s.bounds.bottom - 1) {
      const below = this.screenHolding(this.pos.x, s.bounds.bottom + 1);
      if (below >= 0 && below !== i) return Infinity;
    }
    return s.work.bottom;
  }

  private land(on: Support, fallSpeed: number): void {
    const impact = fallSpeed / this.H;
    if (on.kind === "ledge" && !on.edgeKnown) {
      const piece: Spot = { window: on.window, left: on.edgeLeft, right: on.edgeRight, top: on.top, roof: 0 };
      on.cutLeft = this.cutAt(piece, on.edgeLeft, -1);
      on.cutRight = this.cutAt(piece, on.edgeRight, 1);
    }
    this.pos.x = clamp(this.pos.x, on.left, on.right);
    this.pos.y = on.top;
    this.vel.x = 0;
    this.vel.y = 0;
    this.setSupport(on);
    this.crouch = clamp(impact / 4, 0.15, 0.85);
    if (impact > 3.2) this.mood("surprised", 0.8);
    // Put gently on a window by hand: sit on its edge, legs over the side.
    this.sitAfterLanding = this.placedByHand && on.kind === "ledge";
    this.placedByHand = false;
    this.enter("land");
    this.jumpTarget = null;
    this.relayoutIfScreenChanged();
    if (this.droppedAt >= 0) {
      const put = this.time - this.droppedAt < 4;
      this.droppedAt = -1;
      if (put) this.landedFromHand(impact);
    }
  }

  /** Down again after the user carried or threw her: her personality's way of taking it (sweet: nothing). */
  private landedFromHand(impact: number): void {
    const d = this.prof.dropped;
    if (d) {
      if (d.gesture) this.gesture(d.gesture, 2.2);
      if (impact <= 3.2) this.mood(d.mood, 2.2);
    }
    this.phrase(this.words("dropped", null), true);
  }

  private stepHeld(dt: number): void {
    const H = this.H;
    // The grip eases under the pointer.
    const k = Math.exp(-7 * dt);
    this.grabOffset.x *= k;
    this.grabOffset.y = this.grabOffset.y * k + -0.03 * H * (1 - k);
    const x = this.cursor.x - this.grabOffset.x;
    const y = this.cursor.y - this.grabOffset.y;
    const vx = (x - this.pos.x) / dt;
    this.vel.x = vx;
    this.vel.y = (y - this.pos.y) / dt;
    this.pos.x = x;
    this.pos.y = y;
    // A pendulum from the grip: the feet trail the grip's acceleration. The
    // grip's speed is smoothed first, so uneven pointer reports (two in one
    // frame, none in the next) do not shake her.
    const smooth = 1 - Math.exp(-dt / 0.05);
    const gripVel = this.gripVel + (vx - this.gripVel) * smooth;
    const acc = clamp((gripVel - this.gripVel) / dt, -60 * H, 60 * H);
    this.gripVel = gripVel;
    const L = 0.55 * H;
    const g = GRAVITY * H;
    this.swingVel += (-(g / L) * Math.sin(this.swing) - 3.2 * this.swingVel - (acc / L) * Math.cos(this.swing) * SWING_GAIN) * dt;
    this.swing += this.swingVel * dt;
    if (Math.abs(this.swing) > 1.1) {
      this.swing = Math.sign(this.swing) * 1.1;
      this.swingVel *= -0.3;
    }
    const shaking = Math.abs(this.swingVel) > 5;
    if (this.modeTime > 0.7 && this.moodUntil < this.time) this.mood(shaking ? "sad" : "relaxed", 0.4);
    // Held still above a window's top (or with her feet just inside it): she
    // looks down at where she would land, so a drop there feels intended.
    this.hovering = false;
    if (this.time - this.cursorMovedAt > 0.3) {
      const feet = this.pos.y + H * this.body.grip;
      let best: Spot | null = null;
      for (const s of this.spots) {
        if (s.top < feet - H * DROP_REACH || s.top > feet + H * 0.8 || this.pos.x < s.left || this.pos.x > s.right) continue;
        if (!best || s.top < best.top) best = s;
      }
      if (best) {
        this.hoverAt.x = this.pos.x;
        this.hoverAt.y = best.top;
        this.hovering = true;
      }
    }
  }

  // ------------------------------------------------------------- frame

  tick(dt: number): void {
    // A zero or broken frame time would divide by zero below.
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    this.lastDt = dt;
    this.time += dt;
    this.modeTime += dt;
    this.hopCooldown -= dt;
    this.reachCooldown -= dt;
    this.chaseCooldown -= dt;
    if (this.mode === "hidden") return;
    this.wall = this.clock();
    if (this.mode === "air" || this.mode === "crouch" || this.time - this.surfacesAt > 2.5) void this.refresh();
    this.trackPointer(dt);
    this.keepClear(dt);
    this.keepOutOfTheWay(dt);
    this.step(dt);
    this.interact(dt);
    this.together();
    this.attend(dt);
    this.idleLife(dt);
    this.slow(dt);
    this.compose();
    this.body.update(dt, this.motion);
    if (this.bubbleText) {
      if (this.time > this.bubbleUntil) this.say(null, null, 0);
      else this.placeBubble();
    } else this.releasePad();
    this.placeWindow();
    this.report();
    if (this.support && this.time - this.lastSave > 15) this.save();
  }

  private save(): void {
    this.lastSave = this.time;
    const i = this.screenAt(this.pos.x, this.pos.y);
    const s = this.surfaces.screens[i];
    if (!s) return;
    const across = clamp((this.pos.x - s.work.left) / (s.work.right - s.work.left), 0, 1);
    // Only when she really moved: it is written to disk.
    if (this.saved && this.saved.screen === i && Math.abs(this.saved.across - across) < 0.01) return;
    this.saved = { screen: i, across };
    this.desktop.save({ screen: i, across });
  }

  private step(dt: number): void {
    const H = this.H;
    // Standing modes need something to stand on.
    if (!this.support && this.mode !== "air" && this.mode !== "held" && this.mode !== "hidden") this.fall();
    switch (this.mode) {
      case "idle":
        this.ideaIn -= dt;
        // Busy with someone (or dancing), she only follows her plan: no ideas of her own.
        if (this.ideaIn <= 0 && !this.nextStep() && !this.engaged() && !this.pendingDance) {
          if (this.visitWith >= 0) this.hangOut();
          else this.think();
        }
        break;
      case "walk": {
        const s = this.support!;
        const target = clamp(this.walkTo, s.left, s.right);
        const dx = target - this.pos.x;
        const speed = (this.walkFast ? 1.25 : WALK_SPEED) * H;
        const stepX = Math.sign(dx) * Math.min(Math.abs(dx), speed * dt);
        this.pos.x += stepX;
        this.walkPhase = (this.walkPhase + (Math.abs(stepX) / (STRIDE * H)) * Math.PI * 2) % (Math.PI * 64);
        this.facing += (Math.sign(dx) * 1.15 - this.facing) * (1 - Math.exp(-8 * dt));
        // Over a monitor's edge her size follows the monitor she walks onto.
        if (this.crossing) this.relayoutIfScreenChanged();
        if (Math.abs(dx) < 1) {
          this.enter("idle");
          const next = this.plan[0]?.kind;
          if (next !== "cross" && next !== "warp") this.settleFloor();
          this.ideaIn = this.plan.length ? 0.15 : (2 + Math.random() * 5) * Math.sqrt(this.pace());
          if (!this.plan.length && this.inspecting >= 0) this.arrived();
        }
        break;
      }
      case "sit":
      case "rest":
        this.ideaIn -= dt;
        if (this.ideaIn <= 0) {
          this.enter("idle");
          this.ideaIn = 1.5;
        }
        break;
      case "crouch":
        this.crouch = Math.min(0.75, this.crouch + dt * 4);
        if (this.jumpTarget) this.facing += (Math.sign(this.jumpTarget.to.x - this.pos.x) * 0.9 - this.facing) * (1 - Math.exp(-8 * dt));
        if (this.modeTime > 0.24) this.launch();
        break;
      case "air":
        this.stepAir(dt);
        if (Math.abs(this.vel.x) > H * 0.2) this.facing += (Math.sign(this.vel.x) * 0.8 - this.facing) * (1 - Math.exp(-5 * dt));
        break;
      case "land":
        if (this.modeTime > 0.38) {
          if (this.sitAfterLanding && this.support?.kind === "ledge" && !this.plan.length) {
            this.enter("sit");
            this.ideaIn = 18 + Math.random() * 40;
          } else {
            this.enter("idle");
            this.ideaIn = this.plan.length ? 0.2 : 1.5 + Math.random() * 3;
            if (!this.plan.length && this.inspecting >= 0) this.arrived();
          }
          this.sitAfterLanding = false;
        }
        break;
      case "held":
        this.stepHeld(dt);
        break;
      case "nap":
        // A nap from the menu ends by itself only after a long while.
        if (this.time >= this.napUntil) this.wake();
        break;
      case "tucked":
        // Peeked long enough (shy): back out (unless the user types where she would come out).
        if (this.tuckReason === "shy" && this.time >= this.peekUntil) {
          // Not out over a maximized window she tucks away for: she stays for it instead.
          if (this.keptTucked()) this.tuckReason = "maximized";
          else this.comeBack();
        }
        break;
      default:
        break;
    }
    if (this.mode === "held" || this.mode === "air") this.relayoutIfScreenChanged();
    if (this.mode !== "crouch" && this.mode !== "land") {
      // Down to Kuro's height for a hand game, gently; otherwise back up.
      const low = this.kneelPlay && this.mode === "idle" ? KNEEL : this.mode === "idle" ? this.palmsLow : 0;
      this.crouch = this.crouch < low ? Math.min(low, this.crouch + dt * 1.6) : Math.max(low, this.crouch - dt * 2.6);
    }
    if (this.mode !== "held") {
      this.swingVel += (-30 * this.swing - 5 * this.swingVel) * dt;
      this.swing += this.swingVel * dt;
    }
    if (this.mode === "idle" || this.mode === "sit" || this.mode === "rest" || this.mode === "nap" || this.mode === "land") {
      // Settle back to facing the viewer, or turn to whoever she plays with.
      if (Number.isNaN(this.faceTarget) || this.mode === "nap") this.facing += (0 - this.facing) * (1 - Math.exp(-2.5 * dt));
      else this.facing += (this.faceTarget - this.facing) * (1 - Math.exp(-5 * dt));
    }
  }

  private trackPointer(dt: number): void {
    if (this.samplesNew) {
      this.samplesNew = false;
      this.pointerVelocity(this.cursorVel);
      // Turns in direction tell a wiggle (teasing) from a pointer going somewhere.
      const fast = this.H * 0.8;
      const dx = this.cursorVel.x > fast ? 1 : this.cursorVel.x < -fast ? -1 : 0;
      const dy = this.cursorVel.y > fast ? 1 : this.cursorVel.y < -fast ? -1 : 0;
      if (dx !== 0) {
        if (this.wiggleX !== 0 && dx !== this.wiggleX) this.turnedAt = this.time;
        this.wiggleX = dx;
      }
      if (dy !== 0) {
        if (this.wiggleY !== 0 && dy !== this.wiggleY) this.turnedAt = this.time;
        this.wiggleY = dy;
      }
    } else if (this.time - this.cursorMovedAt > 0.15) {
      // No reports: the pointer stopped.
      const k = Math.exp(-10 * dt);
      this.cursorVel.x *= k;
      this.cursorVel.y *= k;
    }
  }

  /** Her head in window CSS pixels (where the effects layer draws). */
  private headCss(): { x: number; y: number; r: number } {
    const h = this.body.head();
    const k = 1 / this.scale;
    this.headOut.x = h.x + this.pad.l * k;
    this.headOut.y = h.y + this.pad.t * k;
    this.headOut.r = h.r;
    return this.headOut;
  }

  private headScreen(): { x: number; y: number; r: number } {
    const h = this.body.head();
    this.headAt.x = this.win.x + h.x * this.scale;
    this.headAt.y = this.win.y + h.y * this.scale;
    this.headAt.r = h.r * this.scale;
    return this.headAt;
  }

  private interact(dt: number): void {
    const H = this.H;
    const c = this.cursor;
    const head = this.headScreen();
    const dx = c.x - this.pos.x;
    const nearBody = Math.abs(dx) < H * 2.2 && c.y > head.y - H * 0.8 && c.y < this.pos.y + H * 0.4;
    if (nearBody) {
      // The pointer comes by after a while: a happy little greeting aimed at it.
      if (this.time - this.lastNearAt > 60 && this.calm() && this.mode !== "walk" && this.free() && this.time - this.pokedAt > 1) {
        if (this.kind === "cat") this.catGreet();
        else this.ambientGesture(pickGesture(this.prof.near, this.lastAmbient), 2 + Math.random(), "happy");
        this.pointerInterest = 1;
      }
      this.lastNearAt = this.time;
    }

    // Head pats: rubbing back and forth over the head.
    const overHead = Math.hypot(c.x - head.x, c.y - head.y) < head.r * 1.5;
    const moving = this.time - this.cursorMovedAt < 0.05;
    if (overHead && moving && this.mode !== "held" && this.mode !== "air") {
      const step = this.cursorVel.x * dt;
      this.rub += Math.abs(step) + Math.abs(this.cursorVel.y * dt) * 0.5;
      const dir = Math.sign(this.cursorVel.x);
      if (dir !== 0 && dir !== this.rubDir && Math.abs(this.cursorVel.x) > H * 0.2) {
        this.rubTurns += 1;
        this.rubDir = dir;
      }
      this.lastRubAt = this.time;
    }
    if (this.time - this.lastRubAt > 0.6) {
      this.rub *= Math.exp(-3 * dt);
      this.rubTurns = Math.max(0, this.rubTurns - dt * 2);
    }
    if (this.rub > H * 0.45 && this.rubTurns >= 2 && this.time - this.lastRubAt < 0.3) {
      if (this.patUntil < this.time) {
        this.chaseTime = 0;
        this.moment("patted");
      }
      this.patUntil = this.time + 1.1;
    }
    const patting = this.patUntil > this.time;
    if (patting) {
      // A pat wakes her gently, whichever nap it is.
      if (this.mode === "nap") this.wake();
      // Busy playing or dancing, she takes the pat without stopping.
      if (!this.engaged()) this.gesture("pat", 0.4);
      this.mood(this.prof.patted, 1.6);
      this.pokedAt = this.time;
      this.heartIn -= dt;
      if (this.heartIn <= 0) {
        const h = this.headCss();
        this.fx.heart({ x: h.x, y: h.y - h.r * 1.2 });
        this.heartIn = 0.32;
      }
      // Patted a lot: she says so.
      this.patTime += dt;
      if (this.patTime > 3.5 && this.phrase(this.words("patted", PHRASES[this.body.kind].patted), true)) this.patTime = 0;
    } else this.patTime = Math.max(0, this.patTime - dt * 0.5);
    // The pats stopped: her personality's little something after them (a tsundere's pout).
    if (this.wasPatted && !patting) this.afterPat();
    this.wasPatted = patting;

    // Playing: a pointer wiggled fast near her makes her chase it along her support.
    const speed = Math.hypot(this.cursorVel.x, this.cursorVel.y);
    const seated = this.mode === "sit" || this.mode === "rest";
    const canPlay =
      this.settings.play && this.support && (this.mode === "idle" || this.mode === "walk" || seated) && !patting && !this.engaged();
    const teasing = this.time - this.turnedAt < 1.2;
    // Wilder means more playful.
    const playful = 0.6 + 0.8 * this.activity();
    if (canPlay && nearBody && teasing && speed > H * 1.4) this.excitement = Math.min(1.5, this.excitement + (speed / (H * 3)) * dt * 2 * playful);
    else this.excitement = Math.max(0, this.excitement - dt * 0.35);
    if (canPlay && seated && this.excitement > 0.45 && this.chaseCooldown <= 0) {
      // Something to play with: get up first.
      this.enter("idle");
      this.ideaIn = 3;
      this.mood("happy", 1);
    }
    const chasing = !!(canPlay && this.chaseCooldown <= 0 && this.excitement > 0.6 && this.support);
    // The user started playing with her: the others hear of it (a jealous one may look over).
    if (chasing && !this.wasChasing) this.moment("played");
    this.wasChasing = chasing;
    if (canPlay && this.chaseCooldown <= 0 && this.excitement > 0.6 && this.support) {
      const s = this.support;
      this.plan = [];
      this.inspecting = -1;
      this.walkTo = clamp(c.x, s.left, s.right);
      this.walkFast = true;
      this.walkFree = false;
      if (this.mode !== "walk" && Math.abs(this.walkTo - this.pos.x) > H * 0.25) this.enter("walk");
      this.chaseTime += dt;
      if (Math.abs(dx) < H * 0.5) this.gesture("reach", 0.5);
      // Jump at a pointer just above her head.
      if (Math.abs(dx) < H * 0.45 && c.y < head.y - head.r && c.y > head.y - H * 0.9 && this.mode !== "walk" && this.hopCooldown < 18) {
        this.vel.x = dx * 1.5;
        this.vel.y = -2.5 * H;
        this.setSupport(null);
        this.enter("air");
        this.hopCooldown = 19;
      }
      if (this.chaseTime > 7) {
        // Tired: sit down for a while.
        this.excitement = 0;
        this.chaseTime = 0;
        this.chaseCooldown = 25 * Math.sqrt(this.pace());
        this.plan = [];
        this.enter(s.kind === "ledge" ? "sit" : "rest");
        this.ideaIn = 8 + Math.random() * 6;
        this.mood("happy", 2);
      }
    } else if (this.excitement < 0.2) {
      this.chaseTime = Math.max(0, this.chaseTime - dt);
    }

    // Curious: a still pointer within reach gets reached for.
    const still = speed < H * 0.15 && this.time - this.cursorMovedAt > 0.6;
    const reachable = Math.abs(dx) < H * 0.9 && c.y > head.y && c.y < this.pos.y - H * 0.2;
    if (still && reachable && !overHead && this.reachCooldown <= 0 && this.free() && (this.mode === "idle" || this.mode === "sit")) {
      // The hit test can read a pixel back from the GPU: not every frame.
      if (!this.hits(c)) {
        this.gesture("reach", 1.8);
        this.reachCooldown = 9;
      } else this.reachCooldown = 1.5;
    }

    // Napping: Zs drifting up.
    if (this.mode === "nap") {
      this.zIn -= dt;
      if (this.zIn <= 0) {
        const h = this.headCss();
        this.fx.z({ x: h.x + h.r * 0.6, y: h.y - h.r });
        this.zIn = 1.4;
      }
    }
  }

  /** Once the pats stop: her personality's little something (sweet: nothing). */
  private afterPat(): void {
    const a = this.prof.afterPat;
    if (!a || this.engaged() || !this.support) return;
    const m = this.mode;
    if (m !== "idle" && m !== "sit" && m !== "rest") return;
    if (a.gesture) this.gesture(a.gesture, 2.4);
    this.mood(a.mood, 2.4);
  }

  // ------------------------------------------------------------- curiosity

  /** Curiosity: what catches her eye, and glancing from one thing to the next. */
  private attend(dt: number): void {
    const H = this.H;
    const t = this.time;
    // Interest fades: the pointer's in a few seconds, a window's a little slower.
    this.pointerInterest *= Math.exp(-dt / 2.5);
    this.windowInterest *= Math.exp(-dt / 5);
    const c = this.cursor;
    let near = false;
    if (c.x > -1e5) {
      const speed = Math.hypot(this.cursorVel.x, this.cursorVel.y);
      if (speed > H * 2) this.pointerInterest = Math.max(this.pointerInterest, Math.min(1, speed / (H * 7)));
      if (t - this.clickedAt < 0.1) this.pointerInterest = 1;
      near = Math.abs(c.x - this.pos.x) < H * 2 && Math.abs(c.y - (this.pos.y - H * 0.5)) < H * 1.5;
      if (near && t - this.cursorMovedAt < 0.5) this.pointerInterest = Math.max(this.pointerInterest, 0.65);
      // Her personality: some keep an eye on the pointer however still it is (yandere), on her screen.
      if (this.prof.watch > 0 && this.onHerScreen(c)) this.pointerInterest = Math.max(this.pointerInterest, this.prof.watch);
    }
    // Something sudden gets a quick look right away.
    const sudden =
      (this.attn !== "pointer" && this.pointerInterest > (near ? 0.6 : 0.85) && t - this.attnSince > (near ? 0.6 : 0.3)) ||
      (this.attn !== "window" && this.windowInterest > 0.8 && t - this.attnSince > 0.3);
    if (t < this.attnUntil && !sudden) return;
    this.chooseAttention();
  }

  /** Picks the next thing to look at, a little bored of the current one. */
  private chooseAttention(): void {
    const t = this.time;
    const bored = 0.35;
    let best: Attn = "ahead";
    let bestScore = 0.12 + Math.random() * 0.25 - (this.attn === "ahead" ? bored : 0);
    // Her personality scales the pointer's pull (yandere and annoying more, shy less).
    let score = this.cursor.x > -1e5 ? this.pointerInterest * (0.7 + 0.6 * Math.random()) * this.prof.pointer - (this.attn === "pointer" ? bored : 0) : -1;
    if (score > bestScore) {
      best = "pointer";
      bestScore = score;
    }
    score = this.windowInterest * (0.7 + 0.6 * Math.random()) - (this.attn === "window" ? bored : 0);
    if (score > bestScore) {
      best = "window";
      bestScore = score;
    }
    score = 0.1 + Math.random() * 0.32 - (this.attn === "spot" ? bored * 0.5 : 0);
    if (score > bestScore) best = "spot";
    let dwell: number;
    if (best === "pointer") dwell = 1.2 + Math.random() * 2.3;
    else if (best === "window") dwell = 1.5 + Math.random() * 1.5;
    else if (best === "spot") dwell = 0.7 + Math.random() * 1.5;
    else dwell = 1 + Math.random() * 2;
    if (best === "spot") this.lookAround();
    this.attn = best;
    this.attnSince = t;
    this.attnUntil = t + dwell * Math.pow(this.pace(), 0.4);
  }

  /** A spot somewhere on her screen to look at, now and then an edge or a corner. */
  private lookAround(): void {
    const s = this.surfaces.screens[this.screenAt(this.pos.x, this.pos.y)];
    if (!s) return;
    const b = s.bounds;
    const w = b.right - b.left;
    const h = b.bottom - b.top;
    const r = Math.random();
    if (r < 0.15) {
      // A corner.
      this.attnAt.x = Math.random() < 0.5 ? b.left + w * 0.04 : b.right - w * 0.04;
      this.attnAt.y = Math.random() < 0.6 ? b.top + h * 0.05 : b.bottom - h * 0.06;
    } else if (r < 0.3) {
      // An edge.
      const side = Math.random() < 0.5;
      this.attnAt.x = side ? (Math.random() < 0.5 ? b.left + w * 0.03 : b.right - w * 0.03) : b.left + w * (0.15 + Math.random() * 0.7);
      this.attnAt.y = side ? b.top + h * (0.2 + Math.random() * 0.6) : b.top + h * 0.04;
    } else {
      this.attnAt.x = b.left + w * (0.08 + Math.random() * 0.84);
      this.attnAt.y = b.top + h * (0.1 + Math.random() * 0.7);
    }
    // Far away: now and then a hand above her eyes to see it.
    if (Math.abs(this.attnAt.x - this.pos.x) > this.H * 3 && this.settled() && this.gestureUntil < this.time && this.lastAmbient !== "search" && Math.random() < 0.22) {
      this.ambientGesture("search", 2.2 + Math.random() * 1.5);
      this.attnUntil = this.gestureUntil;
    }
  }

  /** Compares the windows' ledges with the last ones: one that appeared, moved or resized is news. */
  private noticeWindows(before: Ledge[], now: Ledge[]): void {
    const own = this.support?.kind === "ledge" ? this.support.window : null;
    const H = this.H;
    const here = this.screenAt(this.pos.x, this.pos.y);
    let news: Ledge | null = null;
    let newsScore = 0;
    let fresh = false;
    for (const l of now) {
      if (l.window === own) continue;
      let known = false;
      let same = false;
      for (const o of before) {
        if (o.window !== l.window) continue;
        known = true;
        if (Math.abs(o.top - l.top) <= 2 && Math.abs(o.left - l.left) <= 2 && Math.abs(o.right - l.right) <= 2) {
          same = true;
          break;
        }
      }
      if (same) continue;
      let score = known ? 0.6 : 1;
      if (this.screenAt((l.left + l.right) / 2, l.top) !== here) score *= 0.4;
      if (score > newsScore) {
        newsScore = score;
        news = l;
        fresh = !known;
      }
    }
    if (!news) return;
    // Look at its title bar, toward her side.
    this.windowAt.x = (clamp(this.pos.x, news.left, news.right) + (news.left + news.right) / 2) / 2;
    this.windowAt.y = news.top + H * 0.08;
    this.windowInterest = Math.max(this.windowInterest, newsScore);
    if (!fresh) return;
    const dx = this.pos.x < news.left ? news.left - this.pos.x : this.pos.x > news.right ? this.pos.x - news.right : 0;
    const close = dx < H && news.top > this.pos.y - H * 2.4 && news.top < this.pos.y + H * 0.2;
    if (close && this.calm() && this.support && !this.pressed && this.excitement < 0.2 && this.time - this.pokedAt > 1 && !this.engaged()) {
      // It popped up right next to her: a surprised little hop (standing or walking).
      this.windowInterest = 1;
      this.mood("surprised", 0.9);
      const head = this.headCss();
      this.fx.bang({ x: head.x + head.r * 0.9, y: head.y - head.r * 1.4 });
      if ((this.mode === "idle" || this.mode === "walk") && !this.typingOn && !this.pendingDance && !(this.mode === "walk" && this.walkFree)) {
        this.plan = [];
        this.inspecting = -1;
        this.settleFloor();
        this.vel.x = 0;
        this.vel.y = -1.3 * H;
        this.setSupport(null);
        this.enter("air");
      }
      return;
    }
    if (close || !this.settled()) return;
    if (this.screenAt((news.left + news.right) / 2, news.top) !== here) return;
    // Something new: a curious tilt (her personality's look), and now and then a closer look.
    const look = this.prof.curious;
    if (this.free() && this.lastAmbient !== look) {
      this.ambientGesture(look, 1.8 + Math.random() * 0.8);
      const head = this.headCss();
      this.fx.wonder({ x: head.x + head.r * 1.1, y: head.y - head.r * 1.3 });
      if (Math.random() < 0.4 * this.prof.talk) this.phrase(this.words("curious", PHRASES[this.body.kind].curious), false);
    }
    if (Math.random() < 0.15 + 0.35 * this.activity() && !this.typingOn && !this.engaged() && !this.pendingDance) this.inspect(news);
  }

  /** Walks over to a new window for a look, or hops onto it when that makes sense. */
  private inspect(l: Ledge): void {
    const s = this.support;
    if (!s) return;
    const hop = this.settings.hop && this.hopCooldown <= 0 ? this.hopTarget(l.window) : null;
    if (hop) {
      this.plan = [{ kind: "walk", x: clamp(hop.takeoff, s.left, s.right) }, { kind: "jump", to: hop.to, ledge: hop.ledge }];
      this.hopCooldown = 12 * Math.pow(this.pace(), 0.7);
    } else {
      const x = this.besidePeers(clamp(clamp(this.pos.x, l.left - this.H * 0.4, l.right + this.H * 0.4), s.left, s.right), s);
      if (Math.abs(x - this.pos.x) < this.H * 0.4) return;
      this.plan = [{ kind: "walk", x }];
    }
    this.inspecting = l.window;
    this.enter("idle");
    this.ideaIn = 0.4;
  }

  /** At the window she went to see: a good look at it. */
  private arrived(): void {
    const id = this.inspecting;
    this.inspecting = -1;
    const s = this.support;
    for (const l of this.surfaces.ledges) {
      if (l.window !== id) continue;
      this.windowAt.x = (clamp(this.pos.x, l.left, l.right) + (l.left + l.right) / 2) / 2;
      this.windowAt.y = l.top + this.H * 0.08;
      this.windowInterest = 0.9;
      this.attn = "window";
      this.attnSince = this.time;
      this.attnUntil = this.time + 2.5;
      break;
    }
    // On top of it: a happy bounce. Beside it: a curious tilt.
    const on = s?.kind === "ledge" && s.window === id;
    const g: Gesture = on ? "bounce" : "tilt";
    if (this.free() && this.lastAmbient !== g) {
      this.ambientGesture(g, 2.2 + Math.random());
      this.ideaIn = Math.max(this.ideaIn, this.gestureUntil - this.time + 0.5);
    }
  }

  // ------------------------------------------------------------- idle life

  /** Calm and left alone: standing still, sitting on an edge or on the floor. */
  private settled(): boolean {
    const m = this.mode;
    return (
      ((m === "idle" && !this.plan.length) || m === "sit" || m === "rest") &&
      !this.engaged() &&
      this.support !== null &&
      !this.pressed &&
      this.patUntil < this.time &&
      this.excitement < 0.2 &&
      this.time - this.pokedAt > 2.5 &&
      this.dozeAt < 0
    );
  }

  /** Little gestures while she is calm, so she always looks alive; dozing off; greetings. */
  private idleLife(dt: number): void {
    const t = this.time;
    if (this.dozeAt >= 0 && t >= this.dozeAt) {
      // Dozes off after the yawn, once the idle time is really up.
      const napAfter = this.settings.napMinutes * 60;
      const idle = this.idleSeconds + (t - this.idleAt);
      if (napAfter <= 0 || idle < napAfter - 4) this.dozeAt = -1;
      else if (idle >= napAfter && this.canDoze()) this.napNow(false);
    }
    if (this.welcomeAt >= 0 && t >= this.welcomeAt) {
      this.welcomeAt = -1;
      this.welcomeBack();
    }
    // The heart or note the gesture promised, if it is still on.
    if (this.heartAt >= 0 && t >= this.heartAt) {
      this.heartAt = -1;
      if (this.ambient && this.gestureUntil > t) {
        const h = this.headCss();
        const g = this.gestureName;
        this.fx.heart({ x: h.x + (g === "fingerHeart" ? h.r : 0), y: h.y + (g === "hug" ? -h.r * 1.2 : h.r * 0.6) });
        this.nextHeartAt = t + 20 + Math.random() * 25;
      }
    }
    if (this.noteAt >= 0 && t >= this.noteAt) {
      this.noteAt = -1;
      if (this.ambient && this.gestureUntil > t) {
        const h = this.headCss();
        this.fx.note({ x: h.x + h.r * 1.2, y: h.y - h.r * 0.4 });
        this.nextNoteAt = t + 15 + Math.random() * 20;
      }
    }
    if (this.kind === "cat") this.catNotice(dt);
    if (!this.settled()) {
      // Moving on (walking, held, about to jump): an idle gesture stops.
      const m = this.mode;
      const calm = (m === "idle" && !this.plan.length) || m === "sit" || m === "rest";
      if (this.ambient && this.gestureUntil > t && !calm) this.gestureUntil = t;
      return;
    }
    // Kuro has a cat's habits instead (0.1.62).
    if (this.kind === "cat") {
      this.catIdle(dt);
      return;
    }
    if (this.gestureUntil >= t) return;
    this.ambientIn -= dt;
    if (this.ambientIn > 0) return;
    // Only what fits before she moves on.
    const room = this.ideaIn;
    if (room < 2.3) {
      this.ambientIn = 0.4;
      return;
    }
    const c = this.cursor;
    const near = t - this.cursorMovedAt < 4 && Math.abs(c.x - this.pos.x) < this.H * 2.2 && Math.abs(c.y - (this.pos.y - this.H * 0.5)) < this.H * 1.6;
    // Her personality's gestures (sweet's are today's).
    const prof = this.prof;
    const table = near && Math.random() < 0.5 ? prof.near : this.mode === "sit" ? prof.edge : this.mode === "rest" ? prof.floor : prof.stand;
    const g = pickGesture(table, this.lastAmbient);
    this.ambientGesture(g, Math.min(idleSpan(g), room - 0.3), table === prof.near ? "happy" : idleMood(g));
    if (table === prof.near) this.pointerInterest = Math.max(this.pointerInterest, 0.9);
    // A pause after it, breathing and looking around.
    this.ambientIn = (1.5 + Math.random() * 3.5) * Math.sqrt(this.pace());
    if (idleMood(g) === "happy" && Math.random() < 0.3 * prof.talk) this.phrase(this.words("idle", PHRASES[this.body.kind].idle), false);
  }

  // ------------------------------------------------------------- Kuro's habits (0.1.62)

  /** Every frame: what her habits go by (waking, pats, a quick pointer going by). Lively ones stop when the user types. */
  private catNotice(dt: number): void {
    const k = this.kuro;
    const t = this.time;
    if (this.mode === "nap") k.napping = true;
    else if (k.napping) {
      k.napping = false;
      k.wokeAt = t;
      k.stretched = false;
    }
    const g = this.gestureName;
    if (g === "stretch" || g === "catStretch") k.stretched = true;
    const speed = Math.hypot(this.cursorVel.x, this.cursorVel.y);
    if (this.patUntil > t) {
      // How fast the strokes go, over this petting.
      k.stroke = t - k.pettedAt > 3 ? speed : k.stroke + (speed - k.stroke) * (1 - Math.exp(-4 * dt));
      k.pettedAt = t;
      // She answers it soon after (a wash, or belly up).
      this.ambientIn = Math.min(this.ambientIn, 1);
    } else if (g === "purr" && this.gestureUntil > t) {
      // A friend's gentle hand.
      k.stroke = 0;
      k.pettedAt = t;
    }
    if (speed > QUICK * this.H && this.catPointer() < PLAY_REACH) k.quickAt = t;
    if (this.typingOn && this.ambient && this.gestureUntil > t && LIVELY.includes(g)) this.gestureUntil = t;
  }

  /** Settled and left alone: her next habit when the last one is over, or at once for something to play with. */
  private catIdle(dt: number): void {
    const t = this.time;
    const s = this.catFacts();
    const now = urgent(s) && (this.ambient || this.gestureUntil < t);
    if (this.gestureUntil >= t && !now) return;
    this.ambientIn -= dt;
    if (this.ambientIn > 0 && !now) return;
    const pick = nextHabit(s, Math.random);
    this.ambientIn = pick.pause;
    if (!pick.gesture) return;
    // A petting is answered once.
    if (s.pettedAgo < 8) this.kuro.pettedAt = -1000;
    if (pick.at) this.catAim(pick.gesture, pick.at, pick.seconds);
    this.ambientGesture(pick.gesture, pick.seconds, pick.mood);
    if (PLAY.includes(pick.gesture)) this.kuro.playedAt = t + pick.seconds;
    // Play doesn't wait: her own plans wait for it.
    this.ideaIn = Math.max(this.ideaIn, pick.seconds + 0.3);
    if (pick.mood === "happy" && Math.random() < 0.2) this.phrase(this.words("idle", PHRASES.cat.idle), false);
  }

  /** How things are for her planner. */
  private catFacts(): CatState {
    const s = this.catNow;
    const k = this.kuro;
    const t = this.time;
    s.pose = this.mode === "sit" ? "sit" : this.mode === "rest" ? "rest" : "stand";
    s.room = this.ideaIn;
    s.pointerDist = this.catPointer();
    s.pointerStill = t - this.cursorMovedAt;
    s.quickAgo = t - k.quickAt;
    s.pettedAgo = t - k.pettedAt;
    s.gentle = k.stroke < 2.5 * this.H;
    s.wokeAgo = t - k.wokeAt;
    s.stretched = k.stretched;
    // The nap that idling brings, while the idle reports keep coming.
    const napAfter = this.settings.napMinutes * 60;
    s.napIn = napAfter > 0 && t - this.idleAt < 3 ? napAfter - (this.idleSeconds + (t - this.idleAt)) : Infinity;
    s.womanNear = this.womanBeside() !== null;
    s.play = this.settings.play;
    s.activity = this.activity();
    s.typing = this.typingOn;
    s.quiet = this.quietApp();
    s.last = this.lastAmbient;
    s.playedAgo = t - k.playedAt;
    s.ahead = this.catAhead();
    return s;
  }

  /**
   * Her support ahead of a pounce at the pointer, in heights: from her centre
   * to the screen floor's end or the window's edge (a piece cut by a window in
   * front ends where she may stand); both ways for a pointer right above her.
   */
  private catAhead(): number {
    const s = this.support;
    const c = this.cursor;
    if (!s || c.x < -1e5) return Infinity;
    const work = s.kind === "floor" ? this.surfaces.screens[s.screen]?.work : null;
    const lo = s.kind === "ledge" ? (s.cutLeft ? s.left : s.edgeLeft) : work ? work.left : s.left;
    const hi = s.kind === "ledge" ? (s.cutRight ? s.right : s.edgeRight) : work ? work.right : s.right;
    const x = this.pos.x;
    const dx = c.x - x;
    const ahead = Math.abs(dx) > this.H * 0.05 ? (dx > 0 ? hi - x : x - lo) : Math.min(hi - x, x - lo);
    return Math.max(0, ahead) / this.H;
  }

  /** The pointer's distance from her middle, in heights (Infinity when there is none). */
  private catPointer(): number {
    const c = this.cursor;
    if (c.x < -1e5) return Infinity;
    return Math.hypot(c.x - this.pos.x, c.y - (this.pos.y - this.H * CAT_SHARE * 0.5)) / this.H;
  }

  /** A woman free and right beside her on the same floor or window, for a head bump (with `social` on); or null. */
  private womanBeside(): Peer | null {
    const s = this.support;
    if (!s || !this.settings.social) return null;
    for (const p of this.peers) {
      if (p.kind !== "vrm" || !p.free || p.on !== s.kind || Math.abs(p.y - this.pos.y) > this.H * 0.05) continue;
      if (s.kind === "ledge" && p.window !== s.window) continue;
      if (Math.abs(p.x - this.pos.x) < Math.max(p.height, this.H) * 0.45) return p;
    }
    return null;
  }

  /** Looks at what a habit is for (the pointer, or a friend's shin), turned to it for a pounce. */
  private catAim(g: Gesture, at: "pointer" | "woman", seconds: number): void {
    const t = this.time;
    let x = this.cursor.x;
    if (at === "woman") {
      const p = this.womanBeside();
      if (!p) return;
      this.attnAt.x = p.x;
      this.attnAt.y = p.y - p.height * 0.22;
      this.attn = "spot";
      x = p.x;
    } else {
      this.pointerInterest = 1;
      this.attn = "pointer";
    }
    this.attnSince = t;
    this.attnUntil = t + seconds;
    // The pounce is drawn side on, toward where she faces.
    if (g === "pounce" && Math.abs(x - this.pos.x) > this.H * 0.05) this.facing = Math.sign(x - this.pos.x) * 0.45;
  }

  /** Her hello for the pointer coming by after a while: a slow blink, or a head rub when it is right beside her. */
  private catGreet(): void {
    const g = greeting({ pointerDist: this.catPointer(), last: this.lastAmbient }, Math.random);
    this.catAim(g, "pointer", 2.8);
    this.ambientGesture(g, 2.8, "happy");
  }

  private compose(): void {
    const m = this.motion;
    m.time = this.time;
    const seated = this.support?.kind === "ledge" ? "sit" : "floorSit";
    switch (this.mode) {
      case "walk":
        m.base = "walk";
        break;
      case "sit":
        m.base = "sit";
        break;
      case "rest":
        m.base = "floorSit";
        break;
      case "nap":
        m.base = seated;
        break;
      case "air":
        m.base = "air";
        break;
      case "held":
        m.base = "dangle";
        break;
      case "tucked":
        m.base = "peek";
        break;
      default:
        m.base = "stand";
        break;
    }
    m.walkPhase = this.walkPhase;
    m.airLift = clamp(this.vel.y / (2.2 * this.H), -1, 1);
    m.crouch = this.crouch;
    m.swing = this.swing;
    m.facing = this.mode === "tucked" ? -this.tuckSide * 0.7 : this.facing;
    if (this.time > this.gestureUntil) this.gestureName = "none";
    m.gesture = this.gestureName;
    m.gestureTime = this.time - this.gestureAt;
    // The last hand stays after rock-paper-scissors, so it does not turn into a fist while the gesture fades out.
    m.variant = this.variant;
    if (this.time > this.moodUntil) this.moodName = this.mode === "nap" ? "sleepy" : this.prof.rest;
    m.mood = this.moodName;
    m.eyesClosed = this.mode === "nap" && this.moodName !== "surprised";
    // At a meal (0.1.62): what she holds, drawn by the meal layer.
    if (this.heldItem !== null || m.item) m.item = this.heldItem;
    let at: Point | null = null;
    const mode = this.mode;
    if (this.mealLook && mode === "idle") {
      // Eating: her plate or saucer in front of her.
      at = this.mealLook;
    } else if (this.lookPeer && (mode === "idle" || mode === "sit" || mode === "rest")) {
      // Playing, waiting to play or watching a dance: the other one's face.
      at = this.peerHead;
    } else if (mode === "idle" || mode === "sit" || mode === "rest" || (mode === "walk" && this.inspecting >= 0)) {
      // Calm: whatever caught her eye (on the way to a window, that window).
      if (mode === "walk") at = this.windowAt;
      else if (this.attn === "pointer") at = this.cursor.x > -1e5 ? this.cursor : null;
      else if (this.attn === "window") at = this.windowAt;
      else if (this.attn === "spot") at = this.attnAt;
    } else if (mode !== "nap") {
      // Busy: the pointer when it is near (held still over a window, the spot
      // she would land on), otherwise ahead.
      const c = mode === "held" && this.hovering ? this.hoverAt : this.cursor;
      if (Math.abs(c.x - this.pos.x) < this.H * 3.2 && Math.abs(c.y - this.pos.y) < this.H * 2.6) at = c;
    }
    if (at) {
      this.lookAt.x = (at.x - this.win.x) / this.scale;
      this.lookAt.y = (at.y - this.win.y) / this.scale;
      m.look = this.lookAt;
    } else m.look = null;
    // Pat-a-cake and high fives with another woman (0.1.63): where their palms meet, the same spot on screen for both.
    const touch = this.palmsAt();
    if (touch) {
      this.contactAt.x = (touch.x - this.win.x) / this.scale;
      this.contactAt.y = (touch.y - this.win.y) / this.scale;
      this.contactAt.size = touch.size / this.scale;
      m.contact = this.contactAt;
    } else if (m.contact) m.contact = null;
  }

  /**
   * Where her palms meet her partner's (screen pixels), playing pat-a-cake or
   * a high five with another woman; null otherwise. Both windows work it out
   * alike, from the meet both have and the two heights (social.ts
   * `palmsMeet`). Sets `palmsLow`: the taller one bends her knees to a much
   * shorter friend's hands.
   */
  private palmsAt(): Contact | null {
    this.palmsLow = 0;
    const s = this.social.session;
    const g = this.gestureName;
    if (!s || s.phase !== "playing" || this.mode !== "idle" || this.kind !== "vrm" || (g !== "pattyCake" && g !== "highFive")) return null;
    const p = this.peer(s.partner);
    if (!p || p.kind === "cat") return null;
    const mine = this.ownHeight();
    const c = palmsMeet(s.meet, s.role === 0 ? mine : p.height, s.role === 0 ? p.height : mine, g === "highFive", this.palmsPoint);
    if (c) {
      const drop = (g === "pattyCake" ? PALMS_LOW : PALMS_LOW_HIGH) - (s.meet.y - c.y) / mine;
      if (drop > 0) this.palmsLow = Math.min(PALMS_CROUCH, Math.sqrt(drop / 0.19));
    }
    return c;
  }

  /** The room a bubble took, given back once no bubble wants it for a while (and no game is on). */
  private releasePad(): void {
    if (this.bubbleText || this.time < this.padUntil || this.engaged()) return;
    if (!this.pad.l && !this.pad.t && !this.pad.r) return;
    this.pad.l = this.pad.t = this.pad.r = 0;
    this.padMoved = true;
  }

  private placeWindow(): void {
    const x = Math.round(this.pos.x - this.win.w * ANCHOR_X);
    const y = Math.round(this.pos.y - this.H * ANCHOR_Y);
    if (x === this.placed.x && y === this.placed.y && !this.padMoved) return;
    if (!Number.isNaN(this.placed.x)) this.body.carry((x - this.placed.x) / this.scale, (y - this.placed.y) / this.scale);
    this.padMoved = false;
    this.placed.x = x;
    this.placed.y = y;
    this.win.x = x;
    this.win.y = y;
    // The real window: her body's box, grown while a bubble needs the room.
    const f = this.frameRect;
    f.x = x - this.pad.l;
    f.y = y - this.pad.t;
    f.w = this.win.w + this.pad.l + this.pad.r;
    f.h = this.win.h + this.pad.t;
    this.stageAt.x = this.pad.l / this.scale;
    this.stageAt.y = this.pad.t / this.scale;
    this.desktop.place(f.x, f.y, f.w, f.h);
  }

  // ------------------------------------------------------------- together (0.1.60)

  private onPeers(list: Peer[]): void {
    const out: Peer[] = [];
    if (Array.isArray(list)) {
      for (const p of list) {
        if (!p || !Number.isInteger(p.index) || p.index === this.index || !finite(p.x, p.y, p.height)) continue;
        out.push(p);
      }
    }
    this.peers = out;
    this.social.peers(out);
    // Who is out, by kind, name and character id (0.1.63), for her chatter: a new list only when that changes.
    const idOf = (p: Peer): string | undefined => (typeof p.id === "string" && p.id ? p.id : undefined);
    let same = this.others.length === out.length;
    for (let i = 0; same && i < out.length; i++) same = this.others[i].kind === kindOf(out[i]) && this.others[i].name === String(out[i].name ?? "") && this.others[i].id === idOf(out[i]);
    if (!same) this.others = out.map((p) => (idOf(p) ? { kind: kindOf(p), name: String(p.name ?? ""), id: idOf(p) } : { kind: kindOf(p), name: String(p.name ?? "") }));
    // The dancer she joined or claps for went away, or was picked up.
    const dancer = this.watchFrom >= 0 ? this.watchFrom : this.danceWith;
    if (dancer >= 0) {
      const p = this.peer(dancer);
      if (!p || p.on === "none") {
        this.stopWatch();
        if (this.danceWith >= 0) this.stopDance();
      }
    }
  }

  private onSocial(from: number, message: SocialMessage): void {
    if (!message || typeof message !== "object" || !Number.isInteger(from)) return;
    if (message.kind === "dancing") this.onDancing(from, message);
    else if (message.kind === "playing") this.onPlaying(message);
    else if (message.kind === "moment") this.onMoment(from, message);
    else if (message.kind === "visiting") this.onVisited(from);
    else this.social.receive(from, message);
  }

  private onContext(c: Context): void {
    this.context = c && typeof c === "object" ? c : null;
  }

  /** The companion out whose index is `index`, or null (no allocation). */
  private peer(index: number): Peer | null {
    for (let i = 0; i < this.peers.length; i++) if (this.peers[i].index === index) return this.peers[i];
    return null;
  }

  /** Her height as the others see it (Kuro is drawn smaller than her box). */
  private ownHeight(): number {
    return this.kind === "cat" ? this.H * CAT_SHARE : this.H;
  }

  /** Points `peerHead` at a companion's head, from her last status. */
  private aimAt(p: Peer): void {
    this.peerHead.x = p.x;
    this.peerHead.y = p.y - HEAD_SHARE[p.kind === "cat" ? "cat" : "vrm"] * p.height;
  }

  /** Playing, on her way to play, dancing or watching someone dance. */
  private engaged(): boolean {
    return this.social.session !== null || this.danceName !== null || this.watchFrom >= 0 || this.solo !== null;
  }

  /** Ends whatever she is doing with the others (and a dance, a meal on her own), telling a partner. */
  private endEngaged(why: string): void {
    this.social.cancel(why);
    this.stopDance();
    this.stopWatch();
    this.endSolo(why);
    this.soloLater = null;
  }

  /**
   * Free to play with the others (what her status says): games on, awake,
   * on her feet on a floor or a window, nothing else going on, no bubble
   * but a little phrase.
   */
  private available(): boolean {
    if (!this.settings.social || !this.started) return false;
    const m = this.mode;
    if ((m !== "idle" && m !== "walk" && m !== "sit" && m !== "rest") || !this.support) return false;
    if (this.pressed || this.crossing || this.dozeAt >= 0 || this.excitement >= 0.6 || this.engaged() || this.pendingDance) return false;
    if (this.bubbleUntil >= this.time && (this.bubbleKind === "time" || this.bubbleKind === "remark")) return false;
    if (m === "walk" && this.walkFree) return false;
    for (let i = 0; i < this.plan.length; i++) {
      const k = this.plan[i].kind;
      if (k === "tuck" || k === "nap" || k === "cross" || k === "warp" || k === "travel") return false;
    }
    return true;
  }

  /**
   * Tells the others where she is and whether she is free, on change: about
   * once a second (4 times while playing or dancing), a change of `free` at once.
   */
  private report(force = false): void {
    const m = this.mode;
    const s = this.support;
    const away = m === "hidden" || m === "held" || m === "air" || m === "tucked" || s === null;
    const on: PeerStatus["on"] = away ? "none" : s.kind;
    const free = !away && this.available();
    const x = Math.round(this.pos.x);
    const y = Math.round(this.pos.y);
    const height = Math.round(this.ownHeight());
    const screen = this.surfaces.screens.length ? this.screenAt(this.pos.x, this.pos.y) : 0;
    const window = on === "ledge" && s?.kind === "ledge" ? s.window : 0;
    const facing = Math.round(this.motion.facing * 20) / 20;
    const was = this.sent;
    const flipped = free !== was.free;
    const presence = flipped || on !== was.on || window !== was.window || screen !== was.screen || height !== was.height;
    // Where she is matters even with her own social play off (0.1.63, each her own):
    // the others pick spots for their games clear of her, and tell her to step aside.
    if (!presence && Math.abs(x - was.x) < 2 && Math.abs(y - was.y) < 2 && Math.abs(facing - was.facing) < 0.1) return;
    const gap = this.engaged() ? STATUS_GAP : STATUS_GAP_IDLE;
    if (!force && !flipped && this.time - this.statusAt < gap) return;
    if (!this.started) return;
    this.statusAt = this.time;
    was.x = x;
    was.y = y;
    was.height = height;
    was.screen = screen;
    was.on = on;
    was.window = window;
    was.free = free;
    was.facing = facing;
    this.desktop.status({ x, y, height, screen, on, window, free, facing });
  }

  /** Games, dances and watching, every frame. */
  private together(): void {
    if (this.social.session) {
      this.social.tick();
      if (this.social.session) this.runSession(this.social.session);
    }
    if (this.solo) this.runSolo(this.solo);
    if (this.soloLater && this.time >= this.soloLater.at) this.aloneAfterAll();
    this.updateMealView();
    if (this.danceName) this.runDance();
    else if (this.pendingDance && (!this.plan.length || this.danceAsked) && (this.mode === "idle" || this.mode === "sit" || this.mode === "rest")) {
      const id = this.pendingDance;
      this.pendingDance = null;
      this.plan = [];
      this.startDance(id, 2 + Math.floor(this.rand() * 3), true);
    }
    if (this.watchFrom >= 0) this.runWatch();
    if (this.pendingPlay > -2 && (this.mode === "idle" || this.mode === "sit" || this.mode === "rest")) {
      const who = this.pendingPlay;
      const game = this.pendingGame;
      this.pendingPlay = -2;
      if (game === "meal") this.mealCommand(this.mealWanted, who);
      else if (who >= 0) this.playWith(who, game);
      else this.play(game);
    }
    if (this.visitWith >= 0) this.runVisit();
    if (this.turnUntil > 0 && this.time >= this.turnUntil) {
      this.turnUntil = 0;
      if (!this.engaged() && !this.visitThere) {
        this.lookPeer = false;
        this.faceTarget = NaN;
      }
    }
  }

  // ---------------------------------------------------------------- games

  /**
   * Asks the nearest free companion on her screen to play (the menu's
   * "play"; `game` picks one, else she chooses). With nobody to ask, a
   * little shrug when `forced`. Returns whether she asked someone.
   */
  play(game?: GameKind, forced = true): boolean {
    if (this.mode === "hidden" || this.mode === "held" || this.social.session) return false;
    this.readyToPlay();
    if (forced && (this.mode === "air" || this.mode === "land" || this.mode === "crouch")) {
      // Once she is down.
      this.pendingPlay = -1;
      this.pendingGame = game;
      return true;
    }
    // Her own "play with each other" off (0.1.63): nobody to ask.
    const p = this.support && this.settings.social ? this.nearestFree(game) : null;
    if (!p) {
      if (forced) this.shrug();
      return false;
    }
    return this.inviteTo(p, this.pickGame(p, game), forced);
  }

  /**
   * "Play together ▸ her ▸ …" from the menu: that one, that game (or one
   * the two of them play), wherever she is: one goes over to the other.
   */
  private playWith(index: number, game?: string): boolean {
    if (this.mode === "hidden" || this.mode === "held") return false;
    // Only someone out now (not herself), and only a game the two of them play: otherwise nothing at all.
    const p = index !== this.index ? this.peer(index) : null;
    if (!p) return false;
    let wanted: GameKind | undefined;
    if (game !== undefined) {
      if (!isGame(game) || !canPlay(this.kind, kindOf(p), game)) return false;
      wanted = game;
    }
    const s = this.social.session;
    if (s) {
      if (s.partner === index && (!wanted || s.game === wanted)) return true;
      this.social.cancel("menu");
    }
    this.readyToPlay();
    if (this.mode === "air" || this.mode === "land" || this.mode === "crouch") {
      this.pendingPlay = index;
      this.pendingGame = wanted;
      return true;
    }
    if (!this.settings.social || !this.support) {
      this.shrug();
      return false;
    }
    return this.inviteTo(p, this.pickGame(p, wanted), true, true);
  }

  /** Asked to play from the menu: awake, out, and nothing else going on. */
  private readyToPlay(): void {
    if (this.mode === "nap") this.wake();
    if (this.mode === "tucked") this.comeBack(true);
    this.endSolo("menu");
    this.soloLater = null;
    this.stopDance();
    this.stopWatch();
    this.endVisit();
    this.pendingDance = null;
    this.pendingPlay = -2;
  }

  /** `game` if the two of them play it, else one they do (a game, not a chat). */
  private pickGame(p: Peer, game?: GameKind): GameKind {
    const games = gamesFor(this.kind, kindOf(p));
    if (game && canPlay(this.kind, kindOf(p), game)) return game;
    const n = games.includes("chat") ? games.length - 1 : games.length;
    let i = Math.min(n - 1, Math.floor(this.rand() * n));
    if (games[i] === "chat") i = 0;
    return games[i];
  }

  /** The nearest free companion who plays `game` with her: on her screen first, else on another. */
  private nearestFree(game?: GameKind): Peer | null {
    const screen = this.screenAt(this.pos.x, this.pos.y);
    let best: Peer | null = null;
    let bestD = Infinity;
    for (const p of this.peers) {
      if (!p.free || p.on === "none") continue;
      if (game && !canPlay(this.kind, kindOf(p), game)) continue;
      const d = (p.screen === screen ? 0 : 1e6) + Math.abs(p.x - this.pos.x) + Math.abs(p.y - this.pos.y) * 0.5;
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  /**
   * Where she and `p` would play: side by side on a window they share (if
   * it is wide enough), else her screen's floor. One on another monitor
   * comes over to her floor, in at the side facing hers.
   */
  private meetWith(p: Peer, game: GameKind): Meet | null {
    const s = this.support;
    if (!s) return null;
    const screen = this.screenAt(this.pos.x, this.pos.y);
    const far = p.screen !== screen;
    const H = this.H;
    const gap = this.gapFor(p, game, far);
    // A meal's table reaches past the spots by this much: it must fit on the floor or window too.
    const room = game === "meal" ? (MEAL_TABLE_WIDTH / 2) * (gap / (this.kind === "vrm" && p.kind !== "cat" ? MEAL_GAP : MEAL_CAT_OFFSET)) : 0;
    if (!far && s.kind === "ledge" && p.on === "ledge" && p.window === s.window && Math.abs(p.y - s.top) <= 2 && p.x >= s.left - H * 0.3 && p.x <= s.right + H * 0.3) {
      const spots = sideBySide(this.pos.x, p.x, s.left + room, s.right - room, gap);
      if (spots) {
        const [x0, x1] = this.clearOfOthers(spots, p.index, "ledge", screen, s.window, s.top, s.left + room, s.right - room);
        const meet: Meet = { on: "ledge", screen, window: s.window, y: s.top, x0, x1 };
        const edge = wholeEdge(s);
        if (edge) meet.edge = edge;
        return meet;
      }
    }
    if (this.floorless(screen)) return null;
    const f = this.floorOf(screen);
    const px = far ? (p.x < this.pos.x ? f.left : f.right) : p.x;
    const spots = sideBySide(this.pos.x, px, f.left + room, f.right - room, gap);
    if (!spots) return null;
    const [x0, x1] = this.clearOfOthers(spots, p.index, "floor", screen, 0, f.top, f.left + room, f.right - room);
    return { on: "floor", screen, window: 0, y: f.top, x0, x1 };
  }

  /**
   * The two spots, moved along the support if need be so that nobody else
   * stands on them or between them (else she would have to step out of the
   * way as they arrive); as they were when there is no clear place nearby.
   */
  private clearOfOthers(spots: [number, number], partner: number, on: "floor" | "ledge", screen: number, window: number, y: number, left: number, right: number): [number, number] {
    const H = this.H;
    const pad = (BODY_HALF + 0.3) * H;
    const lo = Math.min(spots[0], spots[1]);
    const hi = Math.max(spots[0], spots[1]);
    const blocked = (d: number): boolean => {
      for (let i = 0; i < this.peers.length; i++) {
        const p = this.peers[i];
        if (p.index === partner || p.on !== on || p.screen !== screen || Math.abs(p.y - y) > 2 || (on === "ledge" && p.window !== window)) continue;
        if (p.x > lo + d - pad && p.x < hi + d + pad) return true;
      }
      return false;
    };
    if (!blocked(0)) return spots;
    for (let k = 1; k <= 8; k++) {
      for (const sign of [1, -1]) {
        const d = sign * k * 0.35 * H;
        if (lo + d < left || hi + d > right || blocked(d)) continue;
        return [spots[0] + d, spots[1] + d];
      }
    }
    return spots;
  }

  /** How far apart the two of them stand for a game (screen px). */
  private gapFor(p: Peer, game: GameKind, far = false): number {
    const cat = this.kind === "cat" || p.kind === "cat";
    // One on another monitor comes over and takes this screen's size: her height
    // there, not on hers (a 4K screen at 200 % would make the table twice too big),
    // at her own size (0.1.63: each may have her own), so scaled by the two screens.
    const here = this.surfaces.screens[this.screenAt(this.pos.x, this.pos.y)];
    const there = this.surfaces.screens[p.screen];
    const scale = here && there && there.work.bottom > there.work.top ? (here.work.bottom - here.work.top) / (there.work.bottom - there.work.top) : NaN;
    const theirs = !far ? p.height : scale > 0 && p.height > 0 ? p.height * scale : p.kind === "cat" ? this.H * CAT_SHARE : this.H;
    const tall = Math.max(this.ownHeight(), theirs);
    // At a meal: two women MEAL_GAP of the taller apart; Kuro MEAL_CAT_OFFSET of the woman's height from her (the table's size follows from it).
    if (game === "meal") return cat ? MEAL_CAT_OFFSET * (this.kind === "cat" ? theirs : this.ownHeight()) : MEAL_GAP * tall;
    if (game === "hug") return EMBRACE_GAP * tall;
    if (game === "kiss") return KISS_GAP * tall;
    // The woman's centre from the cat's.
    if (game === "pet") return PET_GAP * (this.kind === "cat" ? theirs : this.ownHeight());
    // Palms that meet (0.1.63): each reaches half the gap for her own size (one much taller: as before, see `palmsMeet`).
    const short = Math.min(this.ownHeight(), theirs);
    if (!cat && (game === "pattyCake" || game === "highFive") && tall <= PALMS_RATIO * short) return Math.max((PALMS_GAP * (this.ownHeight() + theirs)) / 2, 0.3 * this.H);
    const share = game === "dance" ? (cat ? DANCE_GAP_CAT : DANCE_GAP) : cat ? PLAY_GAP_CAT : PLAY_GAP;
    return Math.max(share * tall, 0.3 * this.H);
  }

  private inviteTo(p: Peer, game: GameKind, forced: boolean, picked = false): boolean {
    const meet = canPlay(this.kind, kindOf(p), game) ? this.meetWith(p, game) : null;
    const far = meet !== null && p.screen !== meet.screen;
    // While the user types: only where both spots, and her way there, are clear of it.
    const clear = !meet || !this.typingOn || (!far && !this.bodyIn(meet.x0, meet.y, TYPING_TRIGGER) && !this.bodyIn(meet.x1, meet.y, TYPING_TRIGGER) && !this.walkConflicts(meet.x0));
    if (!meet || !clear || !this.social.invite(p.index, game, meet, picked, far)) {
      if (forced) this.shrug();
      return false;
    }
    this.forcedPlay = forced;
    this.pickedPlay = picked;
    this.endVisit();
    // She stops where she is, turns to her and asks.
    this.plan = [];
    this.inspecting = -1;
    this.avoidSide = 0;
    if (this.mode === "walk") {
      this.enter("idle");
      this.settleFloor();
    }
    if (this.mode === "rest" || (this.mode === "sit" && meet.on === "floor")) this.enter("idle");
    this.aimAt(p);
    this.lookPeer = true;
    this.faceTarget = Math.sign(p.x - this.pos.x || 1) * FACE_PARTNER;
    this.gesture("wave", 1.4);
    this.mood("happy", 2);
    this.gameSay(this.gameWords(game === "meal" ? MEAL_INVITES[this.mealWanted] : "invite", String(p.name ?? "")), 2.2, "game");
    return true;
  }

  /** Nobody to play with: a little shrug and a word. */
  private shrug(): void {
    if (this.mode === "hidden" || this.mode === "held") return;
    this.forcedPlay = false;
    if (this.free() || this.gestureName === "stretch") this.gesture("tilt", 1.6);
    this.mood("sad", 1.6);
    const alone = this.words("alone", PHRASES[this.kind].alone);
    if (alone && !this.typingOn && !(this.bubbleUntil >= this.time && this.bubbleKind === "time")) this.say(alone, null, 2.4, "phrase");
  }

  /**
   * Asked to play: whether she would, and can get to her spot. Picked by
   * the user from the menu, she comes whatever she was up to, unless she
   * can't (asleep from a nap they asked for, tucked away, held, dancing):
   * then she says so.
   */
  private willPlay(game: GameKind, from: number, meet: Meet, picked = false): boolean {
    const p = this.peer(from);
    if (this.mode === "hidden" || !p || !canPlay(this.kind, kindOf(p), game) || !this.settings.social) return false;
    let ok: boolean;
    if (picked) {
      if (this.mode === "nap" && !this.napAsked) this.wake();
      const m = this.mode;
      if (m === "nap" || m === "tucked" || m === "held" || this.danceName || this.pendingDance || this.social.session || this.solo) {
        this.sayBusy(m === "nap" ? "sleepy" : "busy", p);
        return false;
      }
      ok = (m === "idle" || m === "walk" || m === "sit" || m === "rest") && this.support !== null && !this.pressed && !this.crossing;
      if (ok) {
        this.stopWatch();
        this.endVisit();
      }
    } else ok = this.available();
    // Her own Talk off (0.1.63, each her own): she stays out of chats the others start; one picked from the menu still happens.
    if (ok && !picked && game === "chat" && !this.settings.talk) ok = false;
    // Her own travel at 0 (0.1.63, each her own): another's game doesn't take her to another monitor, unless the user picked it.
    if (ok && !picked && meet.screen !== this.screenAt(this.pos.x, this.pos.y) && share(this.settings.travel, 0.3) <= 0) ok = false;
    // While the user types: only where it's clear of where they type.
    if (ok && this.typingOn) ok = meet.screen === this.screenAt(this.pos.x, this.pos.y) && !this.bodyIn(meet.x1, meet.y, TYPING_TRIGGER) && !this.walkConflicts(meet.x1);
    if (ok) ok = this.reachable(meet, meet.x1);
    if (!ok && picked) this.sayBusy("busy", p);
    return ok;
  }

  /** Picked from the menu but can't: a short word (even asleep, mumbled) to the one who asked. */
  private sayBusy(moment: "busy" | "sleepy", asker?: Peer): void {
    if (this.mode === "hidden") return;
    if (this.mode !== "nap" && this.free()) this.gesture("tilt", 1.4);
    this.gameSay(this.gameWords(moment, asker ? String(asker.name ?? "") : undefined), 2.4, "game");
  }

  /** The name of the one she plays with now, if any (for her lines). */
  private partnerName(): string | undefined {
    const s = this.social.session;
    const p = s ? this.peer(s.partner) : null;
    return p ? String(p.name ?? "") : undefined;
  }

  /** Whether she can get to a spot of a meeting: her own floor, or the window she is on. */
  private reachable(meet: Meet, x: number): boolean {
    const s = this.support;
    if (!s || !Number.isFinite(x)) return false;
    const H = this.H;
    if (meet.screen !== this.screenAt(this.pos.x, this.pos.y)) {
      // Over on another monitor: its floor.
      const screens = this.surfaces.screens;
      if (meet.on !== "floor" || meet.screen < 0 || meet.screen >= screens.length || this.floorless(meet.screen)) return false;
      const f = this.floorOf(meet.screen);
      return Math.abs(f.top - meet.y) <= 2 && x >= f.left - H * 0.3 && x <= f.right + H * 0.3;
    }
    if (meet.on === "ledge") {
      return s.kind === "ledge" && s.window === meet.window && Math.abs(s.top - meet.y) <= 2 && x >= s.left - H * 0.3 && x <= s.right + H * 0.3;
    }
    const f = this.floorOf(meet.screen);
    return Math.abs(f.top - meet.y) <= 2 && x >= f.left - H * 0.3 && x <= f.right + H * 0.3;
  }

  /** Sets off to her spot of a game. */
  private goMeet(meet: Meet, role: 0 | 1): boolean {
    const x = role === 0 ? meet.x0 : meet.x1;
    if (!this.reachable(meet, x)) return false;
    this.stopDance();
    this.stopWatch();
    this.pendingDance = null;
    this.forcedPlay = false;
    this.meetX = x;
    this.routeTries = 0;
    this.playStep = -1;
    this.playShown = -1;
    this.endVisit();
    const far = meet.screen !== this.screenAt(this.pos.x, this.pos.y);
    this.route(meet);
    // Asked, she says yes (a no stays quiet); from another monitor, she's coming.
    if (role === 1 && !this.typingOn) this.gameSay(this.gameWords(far ? "coming" : "accept", this.partnerName()), 1.8, "game");
    return true;
  }

  /** Plans the way to her spot: along her support, or down from her window first. */
  private route(meet: Meet): void {
    const s = this.support;
    if (!s) return;
    const H = this.H;
    this.inspecting = -1;
    this.lookPeer = false;
    this.faceTarget = NaN;
    if (meet.screen !== this.screenAt(this.pos.x, this.pos.y)) {
      // Over to the other monitor, then to her spot there.
      this.travelTo(meet.screen, { kind: "walk", x: this.meetX, free: true });
      return;
    }
    if (meet.on === "floor" && s.kind === "ledge") {
      // Down to the floor first, off the end of the window nearer her spot.
      const f = this.floorOf(meet.screen);
      const x = clamp(this.meetX, f.left, f.right);
      // From her own side of her partner's spot, so she never walks back through her.
      const other = meet.x0 === this.meetX ? meet.x1 : meet.x0;
      const side = x < other ? -1 : 1;
      let edge: number;
      let land: number;
      if (x < s.left || x > s.right) {
        // Her spot is past the end of the window: off that end, landing no farther than the spot.
        edge = x < s.left ? s.left : s.right;
        land = edge + Math.sign(x - edge) * Math.min(H * 0.6, Math.abs(x - edge));
      } else {
        // Her spot is under the window: off the end on her side, just past it.
        edge = side < 0 ? s.left : s.right;
        land = edge + side * H * 0.35;
      }
      land = clamp(land, f.left, f.right);
      this.plan = [
        { kind: "walk", x: edge, free: true },
        { kind: "jump", to: { x: land, y: f.top }, ledge: null, free: true },
        { kind: "walk", x, free: true },
      ];
    } else {
      this.plan = [{ kind: "walk", x: clamp(this.meetX, s.left, s.right), free: true }];
    }
    if (this.mode === "walk") this.settleFloor();
    if (this.mode === "walk" || this.mode === "sit" || this.mode === "rest") this.enter("idle");
    this.ideaIn = 0;
  }

  /** At her spot: on the meeting's floor or window, close to her x. */
  private atSpot(meet: Meet): boolean {
    const s = this.support;
    if (!s || this.plan.length) return false;
    if (meet.on === "ledge" ? s.kind !== "ledge" || s.window !== meet.window : s.kind !== "floor" || this.screenAt(this.pos.x, this.pos.y) !== meet.screen) return false;
    return Math.abs(this.pos.x - clamp(this.meetX, s.left, s.right)) <= this.H * 0.12;
  }

  /** The plan, as the one who invited decides it once both are ready. */
  private makePlan(game: GameKind, partner: number): Plan | null {
    const p = this.peer(partner);
    if (!p) return null;
    const theirs: Kind = p.kind === "cat" ? "cat" : "vrm";
    if (!plays(this.kind, game) || !plays(theirs, game)) return null;
    // A meal: what she asked for, served from about when it starts (each window maps it from the real start).
    if (game === "meal") return buildMealPlan(this.mealWanted, this.speaker(), this.speakerOf(p), this.rand, this.clock() + START_LEAD);
    return buildPlan(game, this.speaker(), this.speakerOf(p), this.context, this.rand);
  }

  /** A session going on, every frame: getting to her spot, waiting, playing. */
  private runSession(s: Session): void {
    const m = this.mode;
    if (m === "held" || m === "hidden" || m === "nap" || m === "tucked") {
      this.social.cancel("busy");
      return;
    }
    const partner = this.peer(s.partner);
    if (partner) this.aimAt(partner);
    const face = Math.sign((partner ? partner.x : s.role === 0 ? s.meet.x1 : s.meet.x0) - this.pos.x || (s.role === 0 ? s.meet.x1 - s.meet.x0 : s.meet.x0 - s.meet.x1)) * FACE_PARTNER;
    if (s.phase === "inviting") {
      // Waiting for an answer, looking at her.
      if (m === "walk" || m === "air" || m === "crouch") {
        this.social.cancel("moved");
        return;
      }
      this.faceTarget = face;
      this.lookPeer = partner !== null;
      return;
    }
    if (s.phase === "meeting") {
      // Where they will play, told to anyone standing there now (until the meeting would time out).
      if (s.role === 0 && this.playAnnounced !== `${s.id}:meet` && this.playAnnounced !== `${s.id}:play`) this.announcePlay(s, "meet", s.since + s.wait + 2000);
      if (m === "walk" || m === "air" || m === "crouch" || m === "land" || this.plan.length) {
        this.lookPeer = false;
        return;
      }
      if (this.atSpot(s.meet)) {
        if (m === "sit" || m === "rest") this.enter("idle");
        this.faceTarget = face;
        this.lookPeer = partner !== null;
        this.social.arrived();
        return;
      }
      // Not there (a window moved, she fell): set off again, a few times at most.
      if (this.routeTries >= 3 || !this.reachable(s.meet, this.meetX)) {
        this.social.cancel("route");
        return;
      }
      this.routeTries++;
      this.route(s.meet);
      return;
    }
    // Starting or playing: standing at her spot.
    if (m !== "idle") {
      this.social.cancel("moved");
      return;
    }
    if (s.role === 0 && s.plan && this.playAnnounced !== `${s.id}:play`) this.announcePlay(s, "play", s.start + s.length * 1000);
    if (this.lifeDid !== s.id) {
      this.lifeDid = s.id;
      this.life.did(s.game === "chat" ? "chat" : s.game === "meal" ? "meal" : "game", this.time, s.partner, s.game);
      // Sitting down to a meal: the others nearby may say something (told by a woman, the one who asked first).
      if (s.game === "meal" && this.kind === "vrm" && (s.role === 0 || partner?.kind === "cat")) this.moment("meal");
    }
    if (partner) this.kneelPlay = this.kind === "vrm" && partner.kind === "cat" && (s.game === "pattyCake" || s.game === "highFive");
    this.faceTarget = face;
    this.lookPeer = partner !== null;
    if (s.phase === "starting" || !s.plan) {
      if (this.moodUntil < this.time + 0.2) this.mood("happy", 0.6);
      return;
    }
    this.playPlan(s, s.plan);
  }

  /** Plays the plan on the shared clock: each step's gesture time counts from the step's start for both. */
  private playPlan(s: Session, plan: Plan): void {
    const e = (this.wall - s.start) / 1000;
    if (this.playStep < 0) {
      this.playStep = 0;
      this.stepStart = 0;
      this.stepEnd = plan.steps[0].d;
      this.playShown = -1;
    }
    while (this.playStep < plan.steps.length && e >= this.stepEnd) {
      this.playStep++;
      this.stepStart = this.stepEnd;
      if (this.playStep < plan.steps.length) this.stepEnd += plan.steps[this.playStep].d;
    }
    if (this.playStep >= plan.steps.length) {
      if (s.partner < 0) this.endSolo("done");
      else this.social.finish();
      return;
    }
    const act = plan.steps[this.playStep].a[s.role];
    const into = Math.max(0, e - this.stepStart);
    const left = this.stepEnd - e;
    const meal = plan.game === "meal" && plan.meal ? plan.meal : null;
    // Dancing together, they turn less to each other (a dance is for whoever watches); hands that meet need ±0.7.
    // At a meal they face mostly forward, a little toward each other (alone: forward).
    if (meal) this.faceTarget = s.partner < 0 ? 0 : Math.sign(this.faceTarget || 1) * mealFacing(act.g);
    else if (Number.isFinite(this.faceTarget)) this.faceTarget = Math.sign(this.faceTarget || 1) * facingFor(act.g, this.kind === "cat" || this.peer(s.partner)?.kind === "cat");
    if (meal) this.mealGaze(s, act);
    if (this.playShown !== this.playStep) {
      // A chat line ends exactly where the next one starts.
      if (this.playShown >= 0 && this.bubbleText && this.bubbleKind === "chat") this.say(null, null, 0);
      this.playShown = this.playStep;
      this.lineShown = false;
      // A gesture that goes on keeps its time (the hand stays shown); a new one starts with the step.
      // A free pose (the win cheer, the loser's pout) is her personality's own.
      const g = this.own(act.g);
      if (!act.cont || this.gestureName !== g) this.gestureFrom = this.stepStart;
      this.gestureName = g;
      this.ambient = false;
      this.heartAt = -1;
      this.noteAt = -1;
      if (act.g === "rps" || act.g === "embrace" || act.g === "cheekKiss") this.variant = act.v ?? 0;
      if (act.m) this.mood(act.m, left + 0.3);
      // At a meal: the utensil or cup in her hand, as served at this table.
      if (meal) {
        this.heldItem = servedItem(act.item, meal, s.start);
        // Kuro's treat from a woman's hand: in her paws once it is handed over, not before (the woman holds it till then).
        this.heldFrom = act.say === "fed" && act.item ? FEED_AT : 0;
      }
      this.noteIn = 0.6 + this.rand() * 1.2;
      // A hug, a kiss, petting: whoever must be drawn in front asks for it.
      if (act.raise) this.desktop.raise();
      this.gameHeartIn = 0.5 + this.rand() * 0.5;
      this.popShown = false;
    }
    if (act.heart) {
      this.gameHeartIn -= this.lastDt;
      if (this.gameHeartIn <= 0) {
        this.gameHeartIn = 0.9 + this.rand() * 0.7;
        const h = this.headCss();
        this.fx.heart({ x: h.x + h.r * (this.rand() - 0.5), y: h.y - h.r * 1.3 });
      }
    }
    if (act.pop !== undefined && !this.popShown && into >= act.pop) {
      this.popShown = true;
      const h = this.headCss();
      this.fx.heart({ x: h.x + h.r * 0.6, y: h.y - h.r * 0.9 });
    }
    if (!this.lineShown && into >= (act.at ?? 0)) {
      this.lineShown = true;
      // Moments the others may say something about.
      if (act.say === "win") this.moment("won");
      else if (act.say === "petted" && this.kind === "cat") this.moment("petted");
      if (s.partner < 0 && !s.picked) {
        // A meal of her own nobody asked for: quiet, but for an "itadakimasu" as one of her little phrases (as rare as they are).
        if (act.say === "itadakimasu") this.phrase(this.gameWords(act.say), false);
      } else if (s.told && this.playStep === 0) {
        // Alone after all: she said so already.
      } else {
        const text = act.text ?? (act.say ? this.gameWords(act.say, this.partnerName()) : "");
        if (text) this.gameSay(text, act.for ?? Math.max(0.8, left), plan.game === "chat" ? "chat" : "game");
      }
    }
    // The gesture keeps the shared time, whatever her own frames did.
    this.gestureAt = this.time - Math.max(0, e - this.gestureFrom);
    this.gestureUntil = this.time + left + 0.15;
    if (act.note) this.notes();
  }

  /** A note drifting up now and then while dancing. */
  private notes(): void {
    this.noteIn -= this.lastDt;
    if (this.noteIn > 0) return;
    this.noteIn = 1.5 + this.rand() * 2;
    const h = this.headCss();
    this.fx.note({ x: h.x + h.r * (this.rand() < 0.5 ? -1.3 : 1.3), y: h.y - h.r * 0.6 });
  }

  /** A session ended, played to the end or not: back to her own life. */
  private gameEnded(why: string, s: Session): void {
    const done = why === "done";
    // A meal cut short while they ate: its table fades out where it stood (eaten up, it faded already).
    const v = this.mealView;
    if (!done && v && v !== this.mealFading && this.mealTableOf === s.id) {
      this.mealFading = { ...v, held: v.held.map(() => null), item: null, fade: 1 };
      this.mealFadeUntil = this.wall + MEAL_FADE_OUT * 1000;
      this.mealView = this.mealFading;
    }
    this.heldFrom = 0;
    // "Eat together" with whoever, and whoever said no, never came or could not: she eats on her own.
    const alone = this.mealAlone;
    this.mealAlone = null;
    if (alone && s.game === "meal" && s.partner >= 0 && s.role === 0 && s.phase !== "playing" && s.phase !== "starting" && aloneAfter(why)) {
      this.soloLater = { meal: alone, at: this.time + 0.9 };
    }
    // Called off after telling the others where: the spot is free again.
    if (!done && s.role === 0 && (this.playAnnounced === `${s.id}:meet` || this.playAnnounced === `${s.id}:play`)) this.announcePlay(s, "off", this.wall);
    this.kneelPlay = false;
    this.playStep = -1;
    this.playShown = -1;
    this.meetX = NaN;
    this.heldItem = null;
    this.mealLook = null;
    this.lookPeer = this.watchFrom >= 0;
    this.faceTarget = NaN;
    if (!done) {
      if (this.bubbleKind === "game" || this.bubbleKind === "chat") this.say(null, null, 0);
      if (!this.ambient && this.gestureUntil > this.time && this.gestureName !== "stretch") this.gestureUntil = this.time;
      // On her way to her spot: she stops where she is.
      if (s.phase === "meeting" || s.phase === "inviting") {
        let walking = false;
        for (const step of this.plan) if (step.kind === "walk" && step.free) walking = true;
        if (walking || (this.mode === "walk" && this.walkFree)) {
          this.plan = [];
          if (this.mode === "walk") {
            this.enter("idle");
            this.settleFloor();
          }
        }
      }
    } else this.mood("happy", 1.5);
    const missed = why === "declined" || why === "no answer";
    const shrug = this.forcedPlay && missed;
    const picked = this.pickedPlay;
    this.forcedPlay = false;
    this.pickedPlay = false;
    if (this.mode === "idle") this.ideaIn = Math.max(this.ideaIn, 1 + this.rand() * 2);
    if (shrug && picked && why === "declined") {
      // The one she picked said why herself: just a little sigh.
      if (this.free()) this.gesture("tilt", 1.4);
      this.mood("sad", 1.4);
    } else if (shrug) this.shrug();
  }

  // ---------------------------------------------------------------- meals (0.1.62)

  /**
   * "Eat together" from the menu: `meal` (a surprise when left out) with
   * whoever is free nearby, else on her own (`index` -1); on her own (her
   * own index); or with that one (she comes over from another monitor; busy
   * or asleep, she says so). Kuro never eats alone: with no woman free, a
   * little sad mrrp.
   */
  private mealCommand(meal: Meal | undefined, index: number): void {
    if (this.mode === "hidden" || this.mode === "held") return;
    const kind: Meal = meal ?? MEALS[Math.min(MEALS.length - 1, Math.floor(this.rand() * MEALS.length))];
    const alone = index === this.index;
    const p = index >= 0 && !alone ? this.peer(index) : null;
    // Someone not out now: nothing at all (as for games).
    if (index >= 0 && !alone && !p) return;
    if (p && !canPlay(this.kind, kindOf(p), "meal")) {
      this.mealDecline();
      return;
    }
    const s = this.social.session;
    if (p && s && s.partner === index && s.game === "meal") return;
    if (s) this.social.cancel("menu");
    this.readyToPlay();
    this.mealWanted = kind;
    if (this.mode === "air" || this.mode === "land" || this.mode === "crouch") {
      // Once she is down.
      this.pendingPlay = index;
      this.pendingGame = "meal";
      return;
    }
    if (p) {
      if (!this.settings.social || !this.support) this.shrug();
      else this.inviteTo(p, "meal", true, true);
      return;
    }
    if (!alone && this.settings.social && this.support) {
      const q = this.nearestFree("meal");
      if (q && this.inviteTo(q, "meal", false)) {
        // Turned down after all: Kuro, a little sad mrrp; a woman eats on her own.
        if (this.kind === "cat") this.forcedPlay = true;
        else this.mealAlone = kind;
        return;
      }
    }
    if (this.kind === "cat") this.mealDecline();
    else if (!this.startSolo(kind, true)) this.shrug();
  }

  /** The one she asked to eat with said no (or never came): she sits down on her own, with a light word. */
  private aloneAfterAll(): void {
    const later = this.soloLater;
    this.soloLater = null;
    if (!later || this.social.session || !this.startSolo(later.meal, true) || !this.solo) return;
    // Her invite was said already: the meal's own opening line stays quiet.
    this.solo.told = true;
    this.gameSay(pickPhrase(this.personality, "mealAlone", ALONE_LINES, this.rand) ?? ALONE_LINES[0], 2.2, "game");
  }

  /**
   * Her size changed with a meal on (`moved`: she went over to another monitor):
   * at the table she no longer fits it, and on the way there its spots were set
   * for her old size, so it ends, a little surprised, and a table fades. Coming
   * over from another monitor to eat is the one size change it waits through.
   */
  private mealOutgrown(moved: boolean): void {
    const ss = this.social.session;
    const at = (p: Phase) => p === "starting" || p === "playing" || !moved;
    const pair = !!ss && ss.game === "meal" && at(ss.phase);
    const solo = !!this.solo && at(this.solo.phase);
    if (!pair && !solo) return;
    if (pair) this.social.cancel("resized");
    if (solo) this.endSolo("resized");
    if (this.mode === "idle") this.mood("surprised", 1.2);
  }

  /** Kuro asked to eat with nobody free (or two cats): a little sad mrrp, and nothing else. */
  private mealDecline(): void {
    if (this.mode === "hidden" || this.mode === "held") return;
    this.forcedPlay = false;
    if (this.free()) this.gesture("tilt", 1.4);
    this.mood("sad", 1.6);
    this.gameSay(this.gameWords("busy"), 2.2, "game");
  }

  /**
   * A meal on her own (a woman): where she stands, or a step along her
   * floor or window to where the table has room, clear of the others and of
   * where the user types. Whether she set off.
   */
  private startSolo(meal: Meal, asked: boolean): boolean {
    const sup = this.support;
    if (this.kind !== "vrm" || !sup || this.solo || this.social.session || this.danceName || this.watchFrom >= 0) return false;
    const m = this.mode;
    if (m !== "idle" && m !== "walk" && m !== "sit" && m !== "rest") return false;
    const H = this.H;
    const half = (MEAL_TABLE_WIDTH / 2) * this.ownHeight();
    const left = sup.left + half;
    const right = sup.right - half;
    if (!(right >= left)) return false;
    const screen = this.screenAt(this.pos.x, this.pos.y);
    const window = sup.kind === "ledge" ? sup.window : 0;
    const [x] = this.clearOfOthers([clamp(this.pos.x, left, right), clamp(this.pos.x, left, right)], -1, sup.kind, screen, window, sup.top, left, right);
    if (this.typingOn && (this.bodyIn(x, sup.top, TYPING_TRIGGER) || this.walkConflicts(x))) return false;
    const now = this.clock();
    const meet: Meet = { on: sup.kind, screen, window, y: sup.top, x0: x, x1: x };
    this.solo = {
      id: `m${this.index}.${++this.soloCount}.${Math.round(now) % 1e9}`,
      game: "meal",
      role: 0,
      partner: -1,
      meet,
      phase: "meeting",
      since: now,
      readyMe: false,
      readyThem: true,
      start: 0,
      plan: null,
      length: 0,
      wait: MEET_WAIT,
      picked: asked,
    };
    this.mealWanted = meal;
    this.endVisit();
    this.pendingDance = null;
    this.forcedPlay = false;
    this.pickedPlay = false;
    this.meetX = x;
    this.routeTries = 0;
    this.playStep = -1;
    this.playShown = -1;
    this.inspecting = -1;
    if (Math.abs(this.pos.x - x) > H * 0.12) this.route(meet);
    else {
      this.plan = [];
      if (m === "walk") {
        this.enter("idle");
        this.settleFloor();
      }
      if (m === "sit" || m === "rest") this.enter("idle");
    }
    return true;
  }

  /** A meal on her own, every frame: to her spot, then the plan from its start. */
  private runSolo(s: Session): void {
    const m = this.mode;
    if (m === "held" || m === "hidden" || m === "nap" || m === "tucked") {
      this.endSolo("busy");
      return;
    }
    const now = this.wall;
    if (s.phase === "meeting") {
      if (m === "walk" || m === "air" || m === "crouch" || m === "land" || this.plan.length) return;
      if (this.atSpot(s.meet)) {
        if (m === "sit" || m === "rest") this.enter("idle");
        const start = now + 400;
        const plan = buildMealPlan(this.mealWanted, this.speaker(), null, this.rand, start);
        s.plan = plan;
        s.length = planLength(plan);
        s.start = start;
        s.phase = "starting";
        s.since = now;
        this.faceTarget = 0;
        // The others keep out of her table's way.
        this.announcePlay(s, "play", start + s.length * 1000);
        return;
      }
      if (now - s.since > s.wait || this.routeTries >= 3 || !this.reachable(s.meet, this.meetX)) {
        this.endSolo("route");
        return;
      }
      this.routeTries++;
      this.route(s.meet);
      return;
    }
    if (m !== "idle") {
      this.endSolo("moved");
      return;
    }
    this.faceTarget = 0;
    this.lookPeer = false;
    if (s.phase === "starting") {
      if (now < s.start) return;
      s.phase = "playing";
      s.since = now;
      this.life.did("meal", this.time);
      this.moment("meal");
    }
    if (s.plan) this.playPlan(s, s.plan);
  }

  /** A meal on her own ends (eaten up, or she was picked up, asked for something else…). */
  private endSolo(why: string): void {
    const s = this.solo;
    if (!s) return;
    this.solo = null;
    this.gameEnded(why, s);
  }

  /** Where she looks at a meal: her plate (Kuro her saucer) while she eats, her friend's lips while she feeds her a bite, else her partner (alone, wherever she likes). */
  private mealGaze(s: Session, act: Act): void {
    const eating = (act.g === "eat" || act.g === "lap" || act.g === "nibble") && act.say === undefined;
    if (!eating) {
      this.mealLook = act.g === "feedBite" ? this.fedLips(s) : null;
      return;
    }
    const t = this.mealTableNow;
    const at = this.mealAt;
    if (this.kind === "cat") {
      at.x = this.pos.x;
      at.y = s.meet.y;
    } else {
      at.x = this.pos.x + (t ? clamp(t.x - this.pos.x, -0.08 * this.H, 0.08 * this.H) : 0);
      at.y = t ? t.ground - MEAL_TABLE_TOP * t.scale : s.meet.y - MEAL_TABLE_TOP * this.H;
    }
    this.mealLook = at;
  }

  /** Feeding another woman a bite: her lips as she leans in for it, where the fork goes (0.1.63); null for Kuro (her face). */
  private fedLips(s: Session): Point | null {
    const p = this.kind === "vrm" ? this.peer(s.partner) : null;
    if (!p || p.kind !== "vrm") return null;
    const at = this.mealAt;
    at.x = p.x + Math.sign(this.pos.x - p.x) * FED_LIPS[0] * p.height;
    at.y = p.y - FED_LIPS[1] * p.height;
    return at;
  }

  /** The meal on now, for the page (the table both windows draw alike, and who holds what); every frame, cheap without one. */
  private updateMealView(): void {
    const ss = this.social.session;
    const s = ss && ss.game === "meal" ? ss : this.solo;
    if (!s || s.phase !== "playing" || !s.plan || !s.plan.meal) {
      // A meal cut short: its table fades where it stood, then nothing.
      const f = this.mealFading;
      const left = f ? (this.mealFadeUntil - this.wall) / (MEAL_FADE_OUT * 1000) : 0;
      if (f && left > 0) f.fade = Math.min(1, left);
      else this.mealFading = null;
      this.mealView = this.mealFading;
      return;
    }
    if (this.mealFading) {
      this.mealFading = null;
      this.mealView = null;
    }
    const plan = s.plan;
    const meal = s.plan.meal;
    if (this.mealTableOf !== s.id) {
      const p = s.partner >= 0 ? this.peer(s.partner) : null;
      if (s.partner >= 0 && !p) {
        this.mealView = null;
        return;
      }
      const theirs: Kind | null = p ? kindOf(p) : null;
      this.mealTableNow =
        theirs === null
          ? mealTable(s.meet, this.kind, null, plan, s.start, this.ownHeight())
          : mealTable(s.meet, s.role === 0 ? this.kind : theirs, s.role === 0 ? theirs : this.kind, plan, s.start);
      this.mealTableOf = s.id;
    }
    const t = this.mealTableNow;
    if (!t) {
      this.mealView = null;
      return;
    }
    const v = this.mealView ?? { table: t, held: [], item: null, gesture: "none", gestureTime: 0, height: 0, itemFrom: 0, fade: 1 };
    this.mealView = v;
    v.table = t;
    v.held.length = t.places.length;
    if (s.partner < 0) v.held[0] = this.heldItem;
    else {
      const mine = s.role === 0 ? s.meet.x0 : s.meet.x1;
      const other = s.role === 0 ? s.meet.x1 : s.meet.x0;
      const i = mine <= other ? 0 : 1;
      v.held[i] = this.heldItem;
      const act = actAt(plan, (this.wall - s.start) / 1000, s.role === 0 ? 1 : 0);
      v.held[1 - i] = act ? servedItem(act.item, meal, s.start) : null;
    }
    v.item = this.heldItem;
    v.gesture = this.gestureName;
    v.gestureTime = this.time - this.gestureAt;
    v.height = this.ownHeight();
    v.itemFrom = this.heldFrom;
    v.fade = 1;
  }

  // ---------------------------------------------------------------- dances

  /**
   * "Dance" from the menu: she wakes, comes out, stands up if she can, and
   * dances, whatever she was doing (within about a second), unless she is
   * held or put away. A peer's invite never takes its place.
   */
  private danceNow(id: Dance): void {
    if (this.mode === "held" || this.mode === "hidden") return;
    this.social.cancel("dance");
    this.endSolo("dance");
    this.soloLater = null;
    this.stopWatch();
    this.stopDance();
    if (this.mode === "nap") this.wake();
    if (this.mode === "tucked") {
      this.comeBack(true);
      // Straight into the walk in (half off the screen there): the dance once she is in.
      const step = this.plan[0];
      if ((this.mode as Mode) === "idle" && step?.kind === "walk") {
        this.plan.shift();
        this.walkTo = step.x;
        this.walkFast = true;
        this.walkFree = true;
        this.enter("walk");
      }
    }
    // The dance is the last thing asked: no game asked before she landed.
    this.pendingPlay = -2;
    this.pendingDance = id;
    this.danceAsked = true;
    this.inspecting = -1;
    const m = this.mode;
    if (m === "crouch") {
      // About to jump: she stays where she is.
      this.jumpTarget = null;
      this.plan = [];
      this.enter("idle");
    } else if (m === "air" || m === "land") {
      // Once she is down.
      this.plan = [];
      return;
    } else if (m === "walk") {
      if (this.walkFree && !this.plan.length && this.time - this.backAt < 3) {
        // Just out of a tuck, half off the screen: in first (quickly), then the dance.
        this.walkFast = true;
        return;
      }
      this.plan = [];
      this.enter("idle");
      this.settleFloor();
    } else this.plan = [];
    if (this.mode === "idle" || this.mode === "sit" || this.mode === "rest") {
      this.pendingDance = null;
      this.startDance(id, 2 + Math.floor(this.rand() * 3), true);
    }
  }

  /**
   * Starts a dance of `phrases` phrases: her own, or one she joins (`with`
   * the dancer's index, keeping the dancer's beat from `start`, wall ms).
   */
  private startDance(id: Dance, phrases: number, prompted: boolean, start = this.wall, withIndex = -1, length = phrases * PHRASE_SECONDS): void {
    const s = this.support;
    if (!s) {
      // Nothing under her after all: the dance is off (nothing left waiting for it).
      this.danceAsked = false;
      return;
    }
    this.danceName = id;
    this.danceStart = start;
    this.danceLength = length;
    this.danceWith = withIndex;
    this.posing = false;
    this.dancePose = this.own(this.rand() < 0.5 ? "peace" : "cheer");
    this.noteIn = 1 + this.rand() * 1.5;
    this.plan = [];
    this.inspecting = -1;
    this.dozeAt = -1;
    // On her feet when there is room; seated on a narrow window, the upper-body version.
    if (this.mode === "rest" || (this.mode === "sit" && s.right - s.left >= this.H * 0.6)) this.enter("idle");
    this.gestureName = id;
    this.gestureAt = this.time - (this.wall - start) / 1000;
    this.gestureUntil = this.time + 0.3;
    this.ambient = false;
    this.heartAt = -1;
    this.noteAt = -1;
    this.mood("happy", 2);
    if (prompted && !this.typingOn) {
      this.say(this.gameWords("dance"), null, 2.2, "phrase");
      this.phraseAt = this.time;
    }
    if (withIndex < 0) {
      this.announceDance(id, start, length);
      this.moment("dance");
    }
  }

  /** Tells the others on her screen where she and her partner play, so nobody stands in the middle of it. */
  private announcePlay(s: Session, stage: "meet" | "play" | "off", until: number): void {
    this.playAnnounced = `${s.id}:${stage}`;
    const screen = s.meet.screen;
    const x0 = Math.round(Math.min(s.meet.x0, s.meet.x1));
    const x1 = Math.round(Math.max(s.meet.x0, s.meet.x1));
    for (const p of this.peers) {
      if (p.index === s.partner || p.screen !== screen || Math.abs(p.x - (x0 + x1) / 2) > this.H * 6) continue;
      this.desktop.social(p.index, { kind: "playing", id: `${s.id}.p`, x0, x1, y: s.meet.y, until: Math.round(until) });
    }
  }

  /** Two others play close by: out of their way if she stands there, and no walking into it. */
  private onPlaying(msg: SocialMessage): void {
    const { x0, x1, y, until } = msg;
    if (typeof x0 !== "number" || typeof x1 !== "number" || typeof y !== "number" || typeof until !== "number") return;
    if (!finite(x0, x1, y, until) || x1 < x0 || x1 - x0 > this.H * 3 || until - this.wall > 130000) return;
    const k = this.keepOut;
    if (until <= this.wall) {
      // Called off: that spot is free again (another game's spot stays kept).
      if (k.x0 === x0 && k.x1 === x1 && k.y === y) k.until = until;
      return;
    }
    k.x0 = x0;
    k.x1 = x1;
    k.y = y;
    k.until = until;
    this.keepOutCheck = 0.2 + this.rand() * 0.4;
  }

  /** Whether x (feet, on the support at y) is in the way of a game going on there. */
  private inTheirWay(x: number, y: number): boolean {
    const k = this.keepOut;
    if (this.wall >= k.until || Math.abs(y - k.y) > 2) return false;
    const pad = (BODY_HALF + 0.35) * this.H;
    return x > k.x0 - pad && x < k.x1 + pad;
  }

  /** Standing in the middle of the others' game: she steps aside, to the nearer end. */
  private keepOutOfTheWay(dt: number): void {
    if (this.wall >= this.keepOut.until || this.engaged()) return;
    this.keepOutCheck -= dt;
    if (this.keepOutCheck > 0) return;
    this.keepOutCheck = 0.5;
    const s = this.support;
    const m = this.mode;
    if (!s || (m !== "idle" && m !== "sit" && m !== "rest") || this.plan.length || !this.inTheirWay(this.pos.x, s.top)) return;
    const k = this.keepOut;
    const pad = (BODY_HALF + 0.45) * this.H;
    const mid = (k.x0 + k.x1) / 2;
    // Out on her own side of them, never across them; right in the middle, to the side with more room.
    const side = Math.abs(this.pos.x - mid) > this.H * 0.05 ? Math.sign(this.pos.x - mid) : s.right - k.x1 >= k.x0 - s.left ? 1 : -1;
    const x = side < 0 ? Math.max(k.x0 - pad, s.left) : Math.min(k.x1 + pad, s.right);
    // No room to speak of on her side: she stays put.
    if (Math.abs(x - this.pos.x) < this.H * 0.2) return;
    this.plan = [{ kind: "walk", x }];
    this.enter("idle");
    this.ideaIn = 0;
  }

  /** Tells the free companions nearby that she dances: they may watch and clap, or join in. */
  private announceDance(id: Dance, start: number, length: number): void {
    if (!this.settings.social || !this.peers.length) return;
    const screen = this.screenAt(this.pos.x, this.pos.y);
    this.danceCount++;
    for (const p of this.peers) {
      if (!p.free || p.screen !== screen || Math.abs(p.x - this.pos.x) > this.H * 6) continue;
      this.desktop.social(p.index, { kind: "dancing", id: `${this.index}.d${this.danceCount}`, dance: id, start, until: start + length * 1000 });
    }
  }

  private runDance(): void {
    const m = this.mode;
    if (this.danceAsked && this.plan.length && (m === "idle" || m === "sit")) this.plan = [];
    if ((m !== "idle" && m !== "sit") || this.plan.length) {
      // Asked from the menu and knocked off her feet (her window went away): she dances again once down.
      const again = this.danceAsked && (m === "air" || m === "land" || m === "crouch" || m === "walk") ? this.danceName : null;
      this.stopDance();
      if (again) {
        this.pendingDance = again;
        this.danceAsked = true;
      }
      return;
    }
    const e = (this.wall - this.danceStart) / 1000;
    if (e < this.danceLength) {
      this.gestureName = this.danceName!;
      this.gestureAt = this.time - Math.max(0, e);
      this.gestureUntil = this.time + 0.3;
      this.ambient = false;
      if (this.moodUntil < this.time + 0.3) this.mood("happy", 1);
      if (this.danceWith >= 0) {
        const p = this.peer(this.danceWith);
        if (p) {
          this.aimAt(p);
          this.lookPeer = true;
          this.faceTarget = Math.sign(p.x - this.pos.x || 1) * 0.35;
        }
      }
      this.notes();
    } else if (e < this.danceLength + DANCE_POSE) {
      if (!this.posing) {
        // Done: a cute pose, and a note.
        this.posing = true;
        this.gesture(this.dancePose, this.danceLength + DANCE_POSE - e);
        this.mood("happy", 2);
        const h = this.headCss();
        this.fx.note({ x: h.x + h.r * 1.2, y: h.y - h.r * 0.5 });
      }
    } else {
      this.danceName = null;
      this.danceWith = -1;
      this.posing = false;
      this.danceAsked = false;
      if (this.watchFrom < 0 && !this.social.session) {
        this.lookPeer = false;
        this.faceTarget = NaN;
      }
      this.ideaIn = Math.max(this.ideaIn, 1.5 + this.rand() * 2);
    }
  }

  private stopDance(): void {
    this.danceAsked = false;
    if (!this.danceName) return;
    const dancing = this.gestureName === this.danceName || (this.posing && this.gestureName === this.dancePose);
    this.danceName = null;
    this.danceWith = -1;
    this.posing = false;
    if (dancing) this.gestureUntil = this.time;
    if (this.watchFrom < 0 && !this.social.session) {
      this.lookPeer = false;
      this.faceTarget = NaN;
    }
  }

  /** Another companion dances nearby: she may watch and clap, or join in. */
  private onDancing(from: number, msg: SocialMessage): void {
    const dance = msg.dance;
    const start = msg.start;
    const until = msg.until;
    if (!isDance(dance) || typeof start !== "number" || typeof until !== "number" || !Number.isFinite(start) || !Number.isFinite(until)) return;
    if (this.mode === "hidden" || this.typingOn || !this.available()) return;
    const p = this.peer(from);
    const s = this.support;
    if (!p || !s || p.screen !== this.screenAt(this.pos.x, this.pos.y)) return;
    const d = Math.abs(p.x - this.pos.x);
    const left = (until - this.wall) / 1000;
    if (d > this.H * 6 || left < 3 || until - start > 60000) return;
    const together = p.on === s.kind && (s.kind === "floor" || p.window === (s.kind === "ledge" ? s.window : -1));
    const r = this.rand();
    // Joining in where she stands: not so close that their arms meet.
    if (together && d < this.H * 3 && d >= this.H * DANCE_GAP * 0.9 && r < 0.3) {
      this.startDance(dance, 0, false, start, from, (until - start) / 1000);
      this.aimAt(p);
      this.lookPeer = true;
      this.faceTarget = Math.sign(p.x - this.pos.x || 1) * 0.35;
      return;
    }
    if (r >= 0.85) return;
    // Watching: she turns to her and claps.
    this.watchFrom = from;
    this.watchUntil = this.time + Math.min(left, 3.5 + this.rand() * 3);
    this.plan = [];
    this.inspecting = -1;
    if (this.mode === "walk") {
      this.enter("idle");
      this.settleFloor();
    }
    if (this.mode === "sit" || this.mode === "rest") this.enter("idle");
    this.gesture("clap", this.watchUntil - this.time);
    this.mood("happy", this.watchUntil - this.time);
    this.aimAt(p);
    this.lookPeer = true;
    this.faceTarget = Math.sign(p.x - this.pos.x || 1) * 0.5;
    this.gameSay(this.gameWords("applause", String(p.name ?? "")), 2.2, "game");
  }

  private runWatch(): void {
    const p = this.peer(this.watchFrom);
    if (this.mode !== "idle" || this.plan.length || !p || p.on === "none") {
      this.stopWatch();
      return;
    }
    this.aimAt(p);
    if (this.time >= this.watchUntil) {
      this.stopWatch();
      this.gesture(this.own("cheer"), 1.2);
    }
  }

  private stopWatch(): void {
    if (this.watchFrom < 0) return;
    this.watchFrom = -1;
    if (this.gestureName === "clap") this.gestureUntil = this.time;
    if (!this.social.session && this.danceWith < 0) {
      this.lookPeer = false;
      this.faceTarget = NaN;
    }
  }

  // ---------------------------------------------------------------- once a second

  /** The chatter, and games and dances of her own: about once a second. */
  private slow(dt: number): void {
    this.slowIn -= dt;
    if (this.slowIn > 0) return;
    this.slowIn += 1;
    if (this.slowIn < 0) this.slowIn = 1;
    const r = this.chatter.next(this.chatterFacts());
    if (r) this.remark(r, false);
    this.lifeTick();
    this.maybeDance();
  }

  /** Now and then a dance of her own, while the user is around (never while they type). */
  private maybeDance(): void {
    if (this.typingOn || this.time < this.danceNextAt || this.time - this.inputAt > USER_HERE || !this.available() || !this.settled()) return;
    const mean = DANCE_EVERY * Math.pow(this.pace(), 0.7);
    // Her personality: some dance more (spunky), some less (shy).
    if (this.rand() >= this.prof.dance / mean) return;
    this.danceNextAt = this.time + 90;
    this.startDance(DANCES[Math.min(DANCES.length - 1, Math.floor(this.rand() * DANCES.length))], this.rand() < 0.5 ? 2 : 3, false);
  }

  // ---------------------------------------------------------------- life together (0.1.61)

  /** The user has been at the computer lately (input within about two minutes), not away while she naps. */
  private userHere(): boolean {
    return this.time - this.inputAt <= USER_HERE && !(this.mode === "nap" && !this.napAsked);
  }

  /** Once a second: tells Life how things are and carries out what she'd like to do. */
  private lifeTick(): void {
    if (this.mode === "hidden") return;
    this.trackScreen();
    const L = this.lifeInput;
    L.now = this.time;
    L.wall = this.wall;
    L.self.screen = this.screenAt(this.pos.x, this.pos.y);
    L.self.x = this.pos.x;
    L.self.free = this.available();
    L.peers = this.peers;
    L.settings = this.settings;
    L.userHere = this.userHere();
    L.typing = this.typingOn;
    L.height = this.ownHeight();
    L.appetite = this.prof;
    // Meals: not in a meeting, a video or a game (typing, Life already knows).
    L.meals = !this.quietApp();
    const intent = this.life.next(L);
    if (intent) this.carryOut(intent);
  }

  /** What Life asked for, if she can (if not, Life hears nothing and asks again later). */
  private carryOut(intent: NonNullable<LifeIntent>): void {
    if (intent.kind === "react") {
      const p = this.peer(intent.about);
      if (p) this.react(intent.event, p);
      return;
    }
    if (intent.kind === "meal") {
      // A meal: never while the user types or in a meeting, a video or a game; free, and room for the table.
      if (!this.available() || this.typingOn || this.quietApp()) return;
      if (intent.with < 0 || intent.with === this.index) {
        this.startSolo(intent.meal, false);
        return;
      }
      const q = this.peer(intent.with);
      if (!q || q.on === "none") return;
      this.mealWanted = intent.meal;
      this.inviteTo(q, "meal", false);
      return;
    }
    const p = this.peer(intent.with);
    if (!p || p.on === "none" || !this.available()) return;
    if (intent.kind === "game") this.inviteTo(p, intent.game, false);
    else if (intent.kind === "chat") this.inviteTo(p, "chat", false);
    else this.visit(p);
  }

  /** Tells the others she came out (once, early) or came over from another monitor. */
  private trackScreen(): void {
    if (this.mode === "tucked" || !this.support) return;
    const screen = this.screenAt(this.pos.x, this.pos.y);
    if (!this.arrived0) {
      // Out just now, once she hears of the others (or never, if she was out alone a while).
      if (this.peers.length || this.time > 20) {
        this.arrived0 = true;
        this.lastScreen = screen;
        if (this.time <= 20) this.moment("arrive");
      }
      return;
    }
    if (screen !== this.lastScreen && this.mode !== "air" && this.mode !== "held") {
      this.lastScreen = screen;
      this.moment("arrive");
    }
  }

  /** One of her moments, told to the others so their Life (and a jealous one) can see it (each kind at most every few seconds). */
  private moment(event: LifeEvent | Attention): void {
    if (!this.settings.social || !this.peers.length) return;
    const last = this.momentAt.get(event);
    if (last !== undefined && this.time - last < MOMENT_GAP && this.time >= last) return;
    this.momentAt.set(event, this.time);
    const message: SocialMessage = { kind: "moment", id: `m${this.index}.${++this.momentCount}`, event };
    for (let i = 0; i < this.peers.length; i++) this.desktop.social(this.peers[i].index, message);
  }

  /** Another companion's moment. */
  private onMoment(from: number, message: SocialMessage): void {
    const event = message.event;
    if (from === this.index) return;
    // The user patted, picked up or played with her: a jealous one minds.
    if (event === "patted" || event === "held" || event === "played") this.jealous(from);
    if (typeof event !== "string" || !(MOMENTS as readonly string[]).includes(event)) return;
    this.life.saw(event as LifeEvent, from, this.time);
  }

  /**
   * Another one nearby got the user's attention: a jealous personality turns
   * to look, with a stare or a pout and a word (as a phrase: never while the
   * user types, in a game, in a meeting or a video). Sweet never minds.
   */
  private jealous(from: number): void {
    const prof = this.prof;
    const show = prof.otherGotAttention;
    if (!show || prof.jealousy <= 0 || this.kind === "cat" || !this.settings.social) return;
    const p = this.peer(from);
    const m = this.mode;
    if (!p || !this.support || (m !== "idle" && m !== "sit" && m !== "rest") || this.plan.length || this.engaged() || this.pressed) return;
    if (p.screen !== this.screenAt(this.pos.x, this.pos.y) || Math.abs(p.x - this.pos.x) > this.H * JEALOUS_NEAR) return;
    if (this.time - this.jealousAt < JEALOUS_GAP || this.rand() >= prof.jealousy) return;
    this.jealousAt = this.time;
    this.turnTo(p, 3);
    if (show.gesture) this.gesture(show.gesture, 2.8);
    this.mood(show.mood, 2.8);
    this.phrase(this.words("otherGotAttention", null, String(p.name ?? "")), true);
  }

  /** Someone came over to hang out with her: she turns to her with a wave. */
  private onVisited(from: number): void {
    const p = this.peer(from);
    if (!p || !this.settings.social || this.mode === "hidden") return;
    this.life.did("visit", this.time, from);
    if (this.free() && !this.engaged() && !this.plan.length) {
      this.turnTo(p, 4);
      this.gesture("wave", 1.4);
      this.mood("happy", 2);
    }
  }

  /** Turns to `p` and looks at her for a few seconds. */
  private turnTo(p: Peer, seconds: number): void {
    if (this.engaged()) return;
    this.aimAt(p);
    this.lookPeer = true;
    this.faceTarget = Math.sign(p.x - this.pos.x || 1) * 0.5;
    this.turnUntil = this.time + seconds;
  }

  /** A word about another one's moment (reactLine), in her bubble; whether it showed. */
  private react(event: LifeEvent, p: Peer): boolean {
    const m = this.mode;
    if (m === "hidden" || m === "nap" || m === "tucked" || m === "held" || m === "air" || this.engaged()) return false;
    if (this.bubbleUntil >= this.time) return false;
    const line = reactLine(event, this.speaker(), this.speakerOf(p), this.context, this.rand);
    if (!line) return false;
    this.gameSay(line, 3.2, "chat");
    if (this.bubbleText === null || this.bubbleKind !== "chat") return false;
    if (p.screen === this.screenAt(this.pos.x, this.pos.y) && this.free() && !this.plan.length) {
      this.turnTo(p, 3.2);
      this.gesture(this.rand() < 0.55 ? "wave" : "tilt", 1.4);
    }
    this.life.did("react", this.time, p.index);
    return true;
  }

  /** Walks over (or goes to her monitor) to hang out with `p` a while; whether she set off. */
  private visit(p: Peer): boolean {
    if (!this.support || p.on === "none" || this.engaged() || this.pendingDance) return false;
    const far = p.screen !== this.screenAt(this.pos.x, this.pos.y);
    this.visitWith = p.index;
    this.visitThere = false;
    this.visitTries = 0;
    this.visitUntil = this.time + 20 + this.rand() * 40 + (far ? 30 : 0);
    if (!this.goVisit(p)) {
      this.visitWith = -1;
      return false;
    }
    this.life.did("visit", this.time, p.index);
    this.desktop.social(p.index, { kind: "visiting", id: `v${this.index}.${++this.momentCount}` });
    return true;
  }

  /** Plans the way to `p`: over to her monitor, or to a spot beside her. */
  private goVisit(p: Peer): boolean {
    const s = this.support;
    if (!s) return false;
    if (p.screen !== this.screenAt(this.pos.x, this.pos.y)) return this.travelTo(p.screen);
    const plan = this.visitSpot(p, s);
    if (!plan) return false;
    this.plan = plan;
    this.inspecting = -1;
    this.lookPeer = false;
    this.faceTarget = NaN;
    if (this.mode === "walk") this.settleFloor();
    if (this.mode === "walk" || this.mode === "sit" || this.mode === "rest") this.enter("idle");
    this.ideaIn = 0;
    return true;
  }

  /**
   * The way to a spot beside `p` (on her own side when there is room): along
   * the window they share, up onto hers, or on the floor below it.
   */
  private visitSpot(p: Peer, s: Support): Step[] | null {
    const H = this.H;
    const side = this.pos.x < p.x ? -1 : 1;
    const off = H * 0.65;
    const spotOn = (t: { left: number; right: number; top: number }): number => {
      for (const d of [side, -side]) {
        const x = p.x + d * off;
        if (x < t.left || x > t.right) continue;
        if (this.typingOn && this.hasZone && this.bodyIn(x, t.top, TYPING_TRIGGER)) continue;
        return x;
      }
      return NaN;
    };
    if (p.on === "ledge") {
      const spot = this.spotOf(p.window, p.x, p.y);
      if (spot) {
        const t = this.ledgeSupport(spot);
        const x = spotOn(t);
        if (Number.isFinite(x)) {
          if (s.kind === "ledge" && s.window === p.window) return Math.abs(x - this.pos.x) < H * 0.15 ? [] : [{ kind: "walk", x }];
          const rise = s.top - t.top;
          const onScreen = t.top >= spot.roof + H * 0.9;
          const takeoff = clamp(x, s.left, s.right);
          if (this.settings.hop && onScreen && rise <= H * HOP_RISE && rise >= -H * 4 && Math.abs(x - takeoff) <= H * 2.6) {
            return [
              { kind: "walk", x: takeoff },
              { kind: "jump", to: { x, y: t.top }, ledge: { window: spot.window, left: spot.left, right: spot.right, top: spot.top } },
            ];
          }
        }
      }
      // Can't get up there: the floor below her.
    }
    const f = this.floorOf(this.screenAt(this.pos.x, this.pos.y));
    const x = spotOn(f);
    if (!Number.isFinite(x)) return null;
    if (s.kind === "floor") return Math.abs(x - this.pos.x) < H * 0.15 ? [] : [{ kind: "walk", x }];
    const plan = this.downFrom(s, x);
    plan.push({ kind: "walk", x });
    return plan;
  }

  /** Off the end of her window nearer `x`, down to the floor. */
  private downFrom(s: Support, x: number): Step[] {
    const f = this.floorOf(this.screenAt(this.pos.x, this.pos.y));
    const edge = x < s.left ? s.left : x > s.right ? s.right : x - s.left < s.right - x ? s.left : s.right;
    const land = clamp(edge + (edge === s.left ? -1 : 1) * this.H * 0.5, f.left, f.right);
    return [
      { kind: "walk", x: edge },
      { kind: "jump", to: { x: land, y: f.top }, ledge: null },
    ];
  }

  /** A visit going on, every frame: on her way, there (turned to her), or off again when it's over. */
  private runVisit(): void {
    const p = this.peer(this.visitWith);
    const m = this.mode;
    if (!p || p.on === "none" || this.time >= this.visitUntil || !this.settings.social || this.engaged() || this.pendingDance || m === "held" || m === "hidden" || m === "nap" || m === "tucked") {
      this.endVisit();
      return;
    }
    if ((m !== "idle" && m !== "sit" && m !== "rest") || this.plan.length) return;
    const H = this.H;
    const near = p.screen === this.screenAt(this.pos.x, this.pos.y) && Math.abs(p.x - this.pos.x) <= H * 1.4 && Math.abs(p.y - this.pos.y) <= H * 3;
    if (near) {
      if (!this.visitThere) {
        this.visitThere = true;
        this.visitTries = 0;
        this.ideaIn = Math.min(this.ideaIn, 0.6);
        this.mood("happy", 2);
      }
      this.aimAt(p);
      this.lookPeer = true;
      this.faceTarget = Math.sign(p.x - this.pos.x || 1) * 0.5;
      return;
    }
    // Not there (she moved on, or the way was cut): again, a few times at most.
    this.visitThere = false;
    this.lookPeer = false;
    this.faceTarget = NaN;
    if (this.visitTries >= 3 || !this.goVisit(p)) {
      this.endVisit();
      return;
    }
    this.visitTries++;
  }

  /** Hanging out beside her: sitting together on a window, a rest on the floor, a little sway. */
  private hangOut(): void {
    const s = this.support;
    const p = this.peer(this.visitWith);
    if (!s || !p || !this.visitThere) {
      this.ideaIn = 0.5;
      return;
    }
    if (s.kind === "ledge" && this.rand() < 0.75) {
      this.enter("sit");
      this.ideaIn = 8 + this.rand() * 10;
      return;
    }
    if (s.kind === "floor" && this.rand() < 0.25) {
      this.enter("rest");
      this.ideaIn = 6 + this.rand() * 8;
      return;
    }
    this.ideaIn = 3 + this.rand() * 4;
    if (this.rand() < 0.45) this.gesture("sway", Math.min(4, this.ideaIn - 0.3));
  }

  /** The visit is over (or something else came up). */
  private endVisit(): void {
    if (this.visitWith < 0) return;
    this.visitWith = -1;
    this.visitThere = false;
    this.visitUntil = 0;
    this.visitTries = 0;
    if (!this.engaged()) {
      this.lookPeer = false;
      this.faceTarget = NaN;
    }
  }

  /** Off to another monitor (down from her window first), then `then` there. */
  private travelTo(screen: number, then?: Step): boolean {
    const s = this.support;
    const screens = this.surfaces.screens;
    if (!s || screen < 0 || screen >= screens.length || this.floorless(screen)) return false;
    const plan: Step[] = s.kind === "ledge" ? this.downFrom(s, this.pos.x) : [];
    plan.push({ kind: "travel", screen });
    if (then) plan.push(then);
    this.plan = plan;
    this.inspecting = -1;
    if (this.mode === "walk") this.settleFloor();
    if (this.mode === "walk" || this.mode === "sit" || this.mode === "rest") this.enter("idle");
    this.ideaIn = 0;
    this.moment("leave");
    return true;
  }

  // ---------------------------------------------------------------- chatter

  /** What the chatter needs to know, in one object kept for it (only the date is new). */
  private chatterFacts(): ChatterInput {
    const c = this.chatterInput;
    const m = this.mode;
    c.now = this.time;
    c.wall = new Date(this.wall);
    c.settings = this.settings;
    c.context = this.context;
    c.idle = Math.max(0, this.idleSeconds + (this.time - this.idleAt));
    c.activeFor = this.activeSince < 0 || c.idle >= 300 ? 0 : Math.max(0, this.time - this.activeSince);
    c.typing = this.typingOn;
    c.canSpeak =
      m !== "hidden" &&
      m !== "nap" &&
      m !== "tucked" &&
      m !== "held" &&
      m !== "air" &&
      m !== "crouch" &&
      this.support !== null &&
      !this.engaged() &&
      !this.pendingDance &&
      !this.typingOn &&
      this.dozeAt < 0 &&
      this.bubbleUntil < this.time;
    c.company = 1 + this.peers.length;
    c.others = this.others;
    c.windowsOpened = this.windowsOpened;
    c.windowMoved = this.windowMoved;
    return c;
  }

  /** Shows a remark: its words, gesture and face. `asked` from the menu, so she talks whatever she was doing. */
  private remark(r: Remark, asked: boolean): void {
    if (!r || typeof r.text !== "string" || !r.text) return;
    const seconds = clamp(Number.isFinite(r.seconds) ? r.seconds : 5, 2, 20);
    this.say(r.text, typeof r.detail === "string" && r.detail ? r.detail : null, seconds, "remark");
    if (this.typingOn && this.bubbleOverZone()) {
      this.say(null, null, 0);
      return;
    }
    if (r.gesture && r.gesture !== "none" && (asked || this.free())) this.gesture(r.gesture, Math.min(seconds, 4));
    if (r.mood) this.mood(r.mood, Math.min(seconds, 6));
    this.moment("remark");
  }

  /** "Tell me something" from the menu: right away (awake first). */
  private chatNow(): void {
    if (this.mode === "nap") this.wake();
    if (this.mode === "tucked") this.comeBack();
    this.endEngaged("chat");
    this.pendingDance = null;
    this.pendingPlay = -2;
    this.remark(this.chatter.now(this.chatterFacts()), true);
  }

  // ---------------------------------------------------------------- typing

  private onTyping(t: Typing): void {
    const on = this.settings.avoidTyping !== false && t?.active === true;
    const z = t?.zone;
    if (on && z && finite(z.left, z.top, z.right, z.bottom) && z.right > z.left && z.bottom > z.top) {
      const zone = this.zone;
      const jump = 0.2 * this.H;
      if (
        !this.hasZone ||
        Math.abs(z.left - zone.left) > jump ||
        Math.abs(z.right - zone.right) > jump ||
        Math.abs(z.top - zone.top) > jump ||
        Math.abs(z.bottom - zone.bottom) > jump
      )
        this.zoneMovedAt = this.time;
      zone.left = z.left;
      zone.top = z.top;
      zone.right = z.right;
      zone.bottom = z.bottom;
      this.hasZone = true;
    } else this.hasZone = false;
    if (on !== this.typingOn) {
      this.typingOn = on;
      if (on) {
        this.avoidSide = 0;
        this.avoidWalks = 0;
        this.typingSince = this.time;
        // A look within the second (not at once, like noticing, and the first zone may still change).
        this.typingCheckIn = 0.55 + this.rand() * 0.3;
      }
      // Tucked away for it: she comes back calmly a few seconds after it stops (later if it keeps coming back).
      else this.comebackAt = this.time + 3 + this.rand() * 2.5 + 6 * this.typingTucks;
    }
  }

  /** Whether the zone is too big to tell where the typing is (a window with no caret, maybe maximized). */
  private vagueZone(): boolean {
    const s = this.surfaces.screens[this.screenAt(this.pos.x, this.pos.y)];
    if (!s) return false;
    const z = this.zone;
    const w = s.work;
    return z.right - z.left >= VAGUE_WIDE * (w.right - w.left) && z.bottom - z.top >= VAGUE_TALL * (w.bottom - w.top);
  }

  /** Her body (feet at x, y) with a margin, as shares of her height, over the typing zone? */
  private bodyIn(x: number, y: number, margin: number): boolean {
    if (!this.hasZone) return false;
    const H = this.H;
    const half = (BODY_HALF + margin) * H;
    const legs = this.mode === "sit" && this.support?.kind === "ledge" ? 0.45 * H : 0;
    return overlaps(x - half, y - this.ownHeight() - margin * H, x + half, y + legs + margin * H, this.zone);
  }

  /** Whether walking from where she is to x (on her support) passes through the typing zone. */
  private walkConflicts(x: number): boolean {
    if (!this.hasZone || !this.support) return false;
    const half = (BODY_HALF + TYPING_TRIGGER) * this.H;
    const y = this.support.top;
    return overlaps(Math.min(this.pos.x, x) - half, y - this.ownHeight(), Math.max(this.pos.x, x) + half, y, this.zone);
  }

  /** Whether a step of her own plan would end in the middle of the others' game, or walk right across it. */
  private intoTheirGame(step: Step): boolean {
    if (this.wall >= this.keepOut.until || this.engaged()) return false;
    if (step.kind === "walk") {
      const s = this.support;
      if (step.free || !s) return false;
      const k = this.keepOut;
      // Right across the two of them: never, even from where she stands in their way.
      if (Math.abs(s.top - k.y) <= 2 && Math.min(this.pos.x, step.x) < k.x0 && Math.max(this.pos.x, step.x) > k.x1) return true;
      // Into their space from outside it (stepping about in it, or out of it, is fine).
      return this.inTheirWay(step.x, s.top) && !this.inTheirWay(this.pos.x, s.top);
    }
    if (step.kind === "jump") return !step.free && this.inTheirWay(step.to.x, step.to.y);
    return false;
  }

  /** x, or a spot just short of another companion standing there on her support (so she never ends up on top of them). */
  private besidePeers(x: number, s: { left: number; right: number; top: number }): number {
    const gap = 0.45 * this.H;
    const step = 0.5 * this.H;
    for (let tries = 0; tries < 3; tries++) {
      let near: Peer | null = null;
      for (const p of this.peers) {
        if (p.on === "none" || Math.abs(p.y - s.top) > 2) continue;
        if (Math.abs(p.x - x) < gap) {
          near = p;
          break;
        }
      }
      if (!near) return x;
      const side = this.pos.x < near.x ? -1 : 1;
      let next = near.x + side * step;
      if (next < s.left || next > s.right) next = near.x - side * step;
      if (next < s.left || next > s.right) return x;
      x = next;
    }
    return x;
  }

  /** Whether a step of a plan would take her into the typing zone. */
  private intoZone(step: Step): boolean {
    if (step.kind === "walk") return !step.free && this.walkConflicts(step.x);
    if (step.kind === "jump") return !step.free && this.bodyIn(step.to.x, step.to.y, TYPING_TRIGGER);
    return step.kind === "cross" || step.kind === "warp";
  }

  /** A spot on `s` clear of the typing zone (the side she chose this spell first, else the nearer), or NaN. */
  private clearX(s: { left: number; right: number; top: number }): number {
    const H = this.H;
    const z = this.zone;
    // The zone is above or below her there: anywhere is fine.
    if (!overlaps(s.left - H, s.top - this.ownHeight() - H * 0.15, s.right + H, s.top + H * 0.15, z)) return clamp(this.pos.x, s.left, s.right);
    // A little apart from the others (who walk out too), and farther each time this spell; just clear when that is all there is room for.
    const lead = Math.min(2.5, 0.45 * (this.index % 3) + 0.7 * this.avoidWalks) * H;
    // The side she chose this spell first, as long as it has room.
    if (this.avoidSide !== 0) {
      const x = this.clearSide(this.avoidSide, lead, s);
      if (Number.isFinite(x)) return x;
    }
    // Else the nearer side with room.
    const xl = this.clearSide(-1, lead, s);
    const xr = this.clearSide(1, lead, s);
    if (Number.isFinite(xl) && (!Number.isFinite(xr) || Math.abs(this.pos.x - xl) <= Math.abs(xr - this.pos.x))) {
      this.avoidSide = -1;
      return xl;
    }
    if (Number.isFinite(xr)) {
      this.avoidSide = 1;
      return xr;
    }
    return NaN;
  }

  /** A spot on `s` past that side of the zone (`lead` farther if there is room), or NaN. */
  private clearSide(dir: -1 | 1, lead: number, s: { left: number; right: number }): number {
    const away = (BODY_HALF + TYPING_CLEAR) * this.H;
    const edge = dir < 0 ? this.zone.left - away : this.zone.right + away;
    const end = dir < 0 ? s.left : s.right;
    const far = edge + dir * lead;
    const x = (dir < 0 ? far >= end : far <= end) ? far : edge;
    if (dir < 0 ? x < end : x > end) return NaN;
    return this.roomFrom(x, dir, end);
  }

  /** From x on outward (`dir`), the first spot not taken by another companion standing there (within `end`). */
  private roomFrom(x: number, dir: -1 | 1, end: number): number {
    const H = this.H;
    const s = this.support;
    for (let tries = 0; tries < 3; tries++) {
      let taken = false;
      for (const p of this.peers) {
        if (p.on === "none" || (s && Math.abs(p.y - s.top) > 2)) continue;
        if (Math.abs(p.x - x) < 0.45 * H) taken = true;
      }
      if (!taken) return x;
      const next = x + dir * 0.5 * H;
      if (dir < 0 ? next < end : next > end) return x;
      x = next;
    }
    return x;
  }

  /**
   * While the user types: she keeps clear of where they type, walking out
   * to the nearer side (or hopping down, or tucking away when there is no
   * room), calmly: a little margin keeps small moves of the zone from
   * sending her back and forth. Games and bubbles there give way.
   */
  private keepClear(dt: number): void {
    if (!this.typingOn) {
      if (this.mode === "tucked" && this.tuckReason === "typing" && this.time >= this.comebackAt) {
        const resume = this.napAfterTuck;
        this.comeBack();
        if (this.mode !== "tucked") {
          this.typingBackAt = this.time;
          if (resume) this.plan.push({ kind: "nap", asked: true });
        }
      }
      return;
    }
    // A dance asked from the menu: the user wants to see it.
    if (this.danceAsked) return;
    this.typingCheckIn -= dt;
    if (this.typingCheckIn > 0 || !this.hasZone) return;
    this.typingCheckIn = 0.25;
    // The zone just changed a lot (the frame shrinking to the caret's band): a moment more, unless it keeps on.
    if (this.time - this.zoneMovedAt < ZONE_SETTLE && this.time - this.typingSince < 1.5) return;
    const m = this.mode;
    if (this.bubbleText && this.bubbleKind !== "time" && this.bubbleOverZone()) this.say(null, null, 0);
    if (m === "hidden" || m === "held" || m === "air" || m === "crouch" || m === "land" || m === "tucked") return;
    const s = this.support;
    if (!s) return;
    const H = this.H;
    const inZone = this.bodyIn(this.pos.x, s.top, TYPING_TRIGGER);
    // A game where they type, or on the way through it, is off.
    const game = this.social.session;
    if (game) {
      const spot = Number.isFinite(this.meetX) ? this.meetX : this.pos.x;
      if (inZone || this.bodyIn(spot, game.meet.y, TYPING_TRIGGER) || (game.phase === "meeting" && this.walkConflicts(spot))) this.social.cancel("typing");
      else return;
    }
    if (inZone) {
      this.stopDance();
      this.stopWatch();
      this.pendingDance = null;
    }
    // A huge zone (no caret, a window's frame) says little: no walking about, but no running off either.
    if (!inZone || this.vagueZone()) {
      // On her way into it: she stops (a walk out of it, to tuck away or to play goes on).
      if (m === "walk" && !this.walkFree && this.walkConflicts(this.walkTo)) {
        this.plan = [];
        this.enter("idle");
        this.settleFloor();
        this.ideaIn = 2 + this.rand() * 3;
      }
      return;
    }
    // Already walking out of it.
    if (m === "walk" && this.walkFree && !this.bodyIn(this.walkTo, s.top, TYPING_TRIGGER)) return;
    if (this.plan.length && this.time - this.avoidAt < 1.2) return;
    this.avoidAt = this.time;
    // Asleep in the way: up and out (the user wants to see what they type); a nap they asked for goes on over
    // there, also when she is already on her way out of such a nap and sets off again.
    const resume = (m === "nap" && this.napAsked) || (m === "walk" && (this.napAfterTuck || this.napQueued()));
    this.napAfterTuck = false;
    this.inspecting = -1;
    const x = this.clearX(s);
    if (Number.isFinite(x)) {
      this.plan = [{ kind: "walk", x, free: true }];
      this.avoidWalks++;
    } else if (s.kind === "ledge") {
      // No room on her window: down to a clear spot on the floor, or tucked away.
      const screen = this.screenAt(this.pos.x, this.pos.y);
      const f = this.floorOf(screen);
      const fx = this.clearX(f);
      if (!Number.isFinite(fx)) {
        this.typingTuck(screen, resume);
        return;
      }
      const edge = fx < s.left ? s.left : fx > s.right ? s.right : fx - s.left < s.right - fx ? s.left : s.right;
      const land = clamp(clamp(fx, edge - H * 2.5, edge + H * 2.5), f.left, f.right);
      this.plan = [
        { kind: "walk", x: edge, free: true },
        { kind: "jump", to: { x: land, y: f.top }, ledge: null, free: true },
        { kind: "walk", x: fx, free: true },
      ];
    } else {
      this.typingTuck(this.screenAt(this.pos.x, this.pos.y), resume);
      return;
    }
    if (m === "nap") this.wake(resume);
    if (resume) this.plan.push({ kind: "nap", asked: true });
    if (m === "walk") this.settleFloor();
    if (m === "walk" || m === "sit" || m === "rest" || m === "nap") this.enter("idle");
    this.ideaIn = 0;
  }

  /** Whether her plan ends in a nap the user asked for. */
  private napQueued(): boolean {
    for (const step of this.plan) if (step.kind === "nap" && step.asked) return true;
    return false;
  }

  /** No room anywhere near: she tucks away at the far edge (once typing has gone on a moment). */
  private typingTuck(screen: number, resume = false): void {
    if (this.time - this.typingSince < TUCK_AFTER) {
      this.avoidAt = -10;
      return;
    }
    this.typingTucks = this.time - this.typingBackAt < 45 ? Math.min(3, this.typingTucks + 1) : 0;
    if (this.mode === "nap") this.wake(resume);
    this.tuckAway("typing", this.farSide(screen));
    this.napAfterTuck = resume;
  }

  /** The side of a screen farther from the typing zone. */
  private farSide(screen: number): -1 | 1 {
    const s = this.surfaces.screens[screen] ?? fallbackScreen();
    return (this.zone.left + this.zone.right) / 2 < (s.work.left + s.work.right) / 2 ? 1 : -1;
  }

  /** Starts an action now, if she is free to (the menu and the harness use it). */
  suggest(action: "sit" | "rest" | "walk" | "hop" | "stand"): void {
    const s = this.support;
    if (!s || !this.calm()) return;
    this.plan = [];
    if (action === "stand") {
      this.enter("idle");
      this.ideaIn = 4;
    } else if (action === "sit") {
      this.enter(s.kind === "ledge" ? "sit" : "rest");
      this.ideaIn = 30;
    } else if (action === "rest") {
      this.enter("rest");
      this.ideaIn = 20;
    } else if (action === "walk") {
      const x = this.pos.x + (this.pos.x - s.left > s.right - this.pos.x ? -1 : 1) * this.H * 1.2;
      this.plan = [{ kind: "walk", x: clamp(x, s.left, s.right) }];
      this.enter("idle");
      this.ideaIn = 0;
    } else {
      const hop = this.hopTarget();
      if (!hop) return;
      this.plan = [{ kind: "walk", x: clamp(hop.takeoff, s.left, s.right) }, { kind: "jump", to: hop.to, ledge: hop.ledge }];
      this.enter("idle");
      this.ideaIn = 0;
      this.hopCooldown = 20;
    }
  }

  /** Whether anything moves enough to need the full frame rate. */
  get busy(): boolean {
    return this.mode !== "idle" && this.mode !== "sit" && this.mode !== "rest" && this.mode !== "nap" && this.mode !== "tucked" && this.mode !== "hidden";
  }

  get hidden(): boolean {
    return this.mode === "hidden";
  }
}

function sameScreens(a: Screen[], b: Screen[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const p = a[i];
    const q = b[i];
    if (
      p.scale !== q.scale ||
      p.bounds.left !== q.bounds.left ||
      p.bounds.top !== q.bounds.top ||
      p.bounds.right !== q.bounds.right ||
      p.bounds.bottom !== q.bounds.bottom ||
      p.work.left !== q.work.left ||
      p.work.top !== q.work.top ||
      p.work.right !== q.work.right ||
      p.work.bottom !== q.work.bottom
    )
      return false;
  }
  return true;
}

function fallbackScreen(): Screen {
  const ratio = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const w = (window.screen?.width || 1920) * ratio;
  const h = (window.screen?.height || 1080) * ratio;
  return { bounds: { left: 0, top: 0, right: w, bottom: h }, work: { left: 0, top: 0, right: w, bottom: h }, scale: ratio };
}
