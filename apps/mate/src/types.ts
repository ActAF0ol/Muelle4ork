// What the behavior engine asks a body to show, and what a body reports back.
// Positions are CSS pixels inside the companion's own window unless noted.

/** The pose family. The body blends smoothly between them. */
export type Base =
  | "stand"
  | "walk"
  | "sit" // on a window's top edge, legs over the side
  | "floorSit" // on the floor, knees up (also used to doze)
  | "air"
  | "dangle"
  | "peek"; // tucked at a screen edge, leaning in

/** A short upper-body action layered on the base. */
export type Gesture =
  | "none"
  | "wave"
  | "pat" // being patted on the head
  | "reach" // reaching for the pointer
  | "shy" // hands to face after many clicks
  | "stretch" // waking up
  | "cheer"
  | "talk" // telling the time or an alarm
  // Idle affection and curiosity (0.1.59). Each must read well on "stand",
  // "sit" (on a window edge) and "floorSit"; bodies may ignore them elsewhere.
  // They loop for as long as the brain keeps them on (gestureTime keeps
  // counting), so they need a soft start and no hard end.
  | "heart" // hands make a heart in front of the chest, beaming
  | "fingerHeart" // small finger heart held up by the cheek, wink or bright smile
  | "peace" // peace sign by the face, head tilted, big smile
  | "waveBoth" // waving with both hands, small and quick, up by the shoulders
  | "hug" // hugs herself, happy squeeze, eyes closed in a smile
  | "sway" // hands behind the back, gentle side-to-side sway and heel rock (humming); seated: rocks softly
  | "bounce" // small happy bounces on her toes; seated: little shoulder wiggle
  | "kick" // seated: legs swing and kick in turn, hands on the edge; standing: rocks heel to toe
  | "chin" // chin resting in her hands (seated: elbows on knees); standing: hand to chin, thinking
  | "tilt" // curious head tilt toward `look`, leaning in a little
  | "search" // hand above the eyes, looking into the distance toward `look`
  | "yawn"; // a small sleepy yawn, hand over the mouth

export type Mood = "neutral" | "happy" | "surprised" | "angry" | "sleepy" | "relaxed" | "sad";

export interface Point {
  x: number;
  y: number;
}

export interface Motion {
  base: Base;
  /** Walk cycle phase in radians; advances with the distance walked. */
  walkPhase: number;
  /** -1 rising fast … +1 falling fast, for the air pose. */
  airLift: number;
  /** 0 … 1 knee bend for a crouch before a jump or after landing. */
  crouch: number;
  /** Pendulum angle in radians while dangling (positive swings the feet right). */
  swing: number;
  /** Body turn in radians: 0 faces the viewer, positive turns toward screen right. */
  facing: number;
  /** Where to look, in window CSS pixels; null looks ahead. */
  look: Point | null;
  gesture: Gesture;
  /** Seconds since the gesture started, for its own timing. */
  gestureTime: number;
  mood: Mood;
  /** Eyes closed regardless of mood (sleeping). */
  eyesClosed: boolean;
  /** Seconds since the app started, for idle motion. */
  time: number;
}

export function restingMotion(): Motion {
  return {
    base: "stand",
    walkPhase: 0,
    airLift: 0,
    crouch: 0,
    swing: 0,
    facing: 0,
    look: null,
    gesture: "none",
    gestureTime: 0,
    mood: "neutral",
    eyesClosed: false,
    time: 0,
  };
}

/** The window layout every body draws into, in CSS pixels. */
export interface Frame {
  width: number;
  height: number;
  /** Character height (feet to top of the head) on screen. */
  character: number;
  /** Where the anchor sits: feet for standing, seat for sitting, grip while dangling. */
  anchor: Point;
}

export interface Body {
  readonly kind: "vrm" | "cat";
  layout(frame: Frame, pixelRatio: number): void;
  /** Moves the scene by a window move so hair and clothes swing (CSS pixels). */
  carry(dx: number, dy: number): void;
  update(dt: number, motion: Motion): void;
  /** Whether a point (window CSS pixels) is on the character, from the last frame. */
  hit(point: Point): boolean;
  /** Head center and radius in window CSS pixels, from the last frame. */
  head(): { x: number; y: number; r: number };
  /** Height of the grip (where a held character hangs from) as a share of her height. */
  readonly grip: number;
  /** Height of the seat above the soles when sitting, as a share of her height. */
  readonly seat: number;
  /** The canvas or drawing the body renders into. */
  readonly element: HTMLElement;
  dispose(): void;
}
