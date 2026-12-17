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
  | "yawn" // a small sleepy yawn, hand over the mouth
  // Dances (0.1.60): see DANCES. Each loops whole phrases of
  // DANCE_PHRASE_BEATS beats at DANCE_BPM, counted from gestureTime 0, so two
  // companions who start the same dance at the same moment stay in step.
  // Soft start (ease in over ~0.3 s); the body's usual blending covers the
  // stop. Full body on "stand"; on "sit" and "floorSit" an upper-body version
  // (arms, shoulders, head; legs stay put). Bodies may ignore them elsewhere.
  | "danceStep" // side-to-side two-step, arms swinging, a clap on beats 4 and 8
  | "danceSpin" // sways, then a full twirl on the spot (one turn per phrase), arms out
  | "danceWave" // arm wave rippling shoulder to shoulder, hips grooving
  | "danceHop" // bunny hops: hands up as ears, little hops forward and back
  | "danceIdol" // idol pop: point up, heart hands, wink and sway, a cute pose on beat 8
  | "danceRobot" // robot: stiff arm angles snapping on each beat, head ticks
  // Games and moments with another companion (0.1.60), on "stand". `look` is
  // the partner's head and `facing` turns her toward them. They loop or hold
  // until the brain stops them.
  | "pattyCake" // pat-a-cake at DANCE_BPM: beat 1 own clap, beat 2 both palms forward toward the partner,
  //              beat 3 own clap, beat 4 right palm across, beat 5 own clap, beat 6 left palm across,
  //              beat 7 own clap, beat 8 both palms; loops
  | "rps" // rock-paper-scissors: fist pumps at 0, 0.45, 0.9 s, the hand in `variant` shown at RPS_REVEAL and held
  | "highFive" // one hand up toward `look`, the slap at HIGH_FIVE_SLAP s, a happy bounce back, done by 1.4 s
  | "clap" // applauding, small and quick in front of the chest, big smile; loops
  | "listen" // attentive while the other one talks: hands together, small nods now and then; loops
  // Affection between companions (0.1.61), on "stand". Two windows draw two
  // bodies, so whoever is in front (her window raised, see Desktop.raise)
  // must never need a limb behind her partner, and whoever is behind keeps
  // every limb that reaches the partner hidden behind the partner's body.
  // Wholesome and brief: friends hugging, a peck on the cheek. Nothing else.
  | "embrace" // a side hug with another woman, EMBRACE_GAP apart, facing ±EMBRACE_FACING: variant EMBRACE_FRONT
  //           (window in front) rests her near hand on the partner's shoulder and leans her head toward
  //           the partner's; variant EMBRACE_BACK wraps her near arm around the partner's waist behind
  //           the partner's body; both sway gently, eyes closed in a smile; soft start, loops
  | "cheekKiss" // KISS_GAP apart, facing ±KISS_FACING: variant KISS_GIVER rises on her toes, leans in and pecks the
  //             partner's cheek at CHEEK_KISS_AT, then steps back with a giggle; variant KISS_RECEIVER
  //             turns her cheek a little, blushes at CHEEK_KISS_AT and puts a hand to her cheek; done by 2.4 s
  | "petCat" // a woman with the cat, PET_GAP from the cat's centre, facing it: knees bent low (her own crouch, not
  //          Motion.crouch), one hand gently stroking down the cat's head and back toward `look` (the cat's
  //          head), a stroke every ~1.1 s, the other hand on her knee, soft smile; loops
  | "purr"; // the cat being petted: eyes closed happily, leaning into the hand (toward `look`), slow tail curl,
//          a little knead of the front paws; the brain adds hearts; loops

/** The games companions play together (0.1.61), the menu's order. */
export const GAMES = ["pattyCake", "rps", "dance", "highFive", "hug", "kiss", "pet", "chat"] as const;
export type Game = (typeof GAMES)[number];
/**
 * Which games a pair can play, in menu order: "vv" two women, "vc" a woman
 * and the cat (either asking). The Rust menu lists the same games.
 */
export const PAIR_GAMES: Record<"vv" | "vc", readonly Game[]> = {
  vv: ["pattyCake", "rps", "dance", "highFive", "hug", "kiss", "chat"],
  vc: ["pattyCake", "dance", "pet", "chat"],
};
/** Seconds into "cheekKiss" when the peck lands (giver) and the blush comes (receiver). */
export const CHEEK_KISS_AT = 0.8;
/** Partners' centres for "embrace", as a share of the taller one's height. */
export const EMBRACE_GAP = 0.24;
/** How far each turns toward the other for "embrace" (Motion.facing magnitude). */
export const EMBRACE_FACING = 0.5;
/** Partners' centres for "cheekKiss", as a share of the taller one's height. */
export const KISS_GAP = 0.3;
/** How far each turns toward the other for "cheekKiss". */
export const KISS_FACING = 0.6;
/** "petCat": the woman's centre this share of her height from the cat's. */
export const PET_GAP = 0.32;
/** `Motion.variant` for "embrace" and "cheekKiss". */
export const EMBRACE_FRONT = 0;
export const EMBRACE_BACK = 1;
export const KISS_GIVER = 0;
export const KISS_RECEIVER = 1;

/** The dances, in menu order. Every body draws all of them. */
export const DANCES = ["danceStep", "danceSpin", "danceWave", "danceHop", "danceIdol", "danceRobot"] as const;
export type Dance = (typeof DANCES)[number];
/** The tempo every dance and pat-a-cake keeps, in beats a minute. */
export const DANCE_BPM = 116;
/** Dances loop phrases of this many beats. */
export const DANCE_PHRASE_BEATS = 8;
/** Seconds into "rps" when the hand (`variant`) is shown. */
export const RPS_REVEAL = 1.35;
/** Seconds into "highFive" when the hands meet. */
export const HIGH_FIVE_SLAP = 0.6;
/** Rock-paper-scissors hands, for `Motion.variant` while the gesture is "rps". */
export const RPS_ROCK = 0;
export const RPS_PAPER = 1;
export const RPS_SCISSORS = 2;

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
  /** The gesture's variant: the hand for "rps" (RPS_ROCK, RPS_PAPER, RPS_SCISSORS), kept after the game so the hand fades out; the role for "embrace" and "cheekKiss"; ignored by other gestures. */
  variant: number;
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
    variant: 0,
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
