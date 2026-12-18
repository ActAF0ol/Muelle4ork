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
  | "purr" // the cat being petted: eyes closed happily, leaning into the hand (toward `look`), slow tail curl,
  //          a little knead of the front paws; the brain adds hearts; loops
  // Personality gestures for the women (0.1.62, see personality.ts). Like the
  // idle ones: read well on "stand", "sit" and "floorSit" (an upper-body
  // version seated), soft start, loop for as long as the brain keeps them on,
  // no hard end. Wholesome: nothing that shows off the body.
  | "wink" // a playful wink (one eye closed, VRM blinkLeft/blinkRight) with a small point or peace sign toward the viewer, head tilt
  | "blowKiss" // fingertips to her lips, then a light toss of the hand toward `look` (or the viewer) with a wink; every ~2.2 s
  | "hairTwirl" // one finger twirling a lock of hair by her cheek, head tilted, small sway, eyes half-lidded or shy
  | "armsCrossed" // arms folded, chin up, head turned a little away from `look` ("hmph"), weight on one leg; seated: arms folded
  | "handsOnHips" // confident: fists on hips, chest up, a firm nod now and then, small grin
  | "flex" // one arm up flexing, the other hand patting the biceps, big grin; alternates arms every few seconds
  | "fidget" // shy: index fingertips poking together in front of the chest, shoulders in, eyes down and away, small sway
  | "stare" // devoted: hands clasped under her chin, head tilted, a soft smile and a steady gaze at `look`, leaning in; slow blinks
  | "pout" // puffed-cheek pout (mood "angry"): arms stiff at her sides with fists, a small stomp, looking away from `look`
  | "pester" // wanting attention: both arms waving overhead, a little bounce, "hey! hey!"; seated: waving both hands
  | "tapFoot" // impatient: arms crossed, one foot tapping fast, eyes on `look`; seated: fingers drumming on her knee
  // Cat habits for Kuro (0.1.62): a sweet, playful, ordinary cat. On her
  // "stand" (sitting cat) and "floorSit" (lying); soft start; loop.
  | "groom" // licks a front paw and washes her face and ear with it, eyes half closed
  | "knead" // making biscuits: front paws pressing in turn, eyes squinting happily, tail curled
  | "pounce" // crouches, wiggles her rear and tail tip, then a short pounce toward `look` (the pointer); every ~2.5 s
  | "bat" // sits up and bats a front paw at `look` a few quick times, ears forward
  | "slowBlink" // the cat's "I love you": eyes close slowly, stay shut a moment, open slowly, toward the viewer
  | "rollOver" // rolls onto her back, paws up, belly showing, a happy wiggle; rolls back over at the end of the loop
  | "loaf" // paws tucked under, a content loaf, eyes half closed, tail wrapped around
  | "catStretch" // a big stretch: front paws reaching forward, rear up, then a little yawn
  | "tailChase" // spins after her own tail once or twice, then sits, a bit dizzy
  | "headBump" // a head bonk and cheek rub toward `look` (a woman's leg or the pointer), eyes closed, tail up
  // Meals together (0.1.62, see MealTable). Women, on "stand" behind a table
  // (her hands at its top's height): soft start, loop until the brain stops
  // them unless a length is given. She holds `Motion.item` (drawn by the meal
  // layer at `Body.hands()`).
  | "eat" // a bite from her plate to her mouth every ~2.4 s with `item` (fork, spoon or chopsticks), happy chewing, eyes closing in delight now and then
  | "sip" // the cup in both hands by her chest (her right by the handle, her left under it, elbows down), a sip every ~3 s (its rim to her lower lip, tipped with her head back a little, down), content sigh
  | "cheers" // raises her cup toward `look` (the partner's cup) and clinks at CHEERS_CLINK s, then a sip; done by 2.2 s
  | "feedBite" // offers a bite on her fork toward `look` (the partner's mouth), "aaah~", holds it there until FEED_AT, then back; done by 2.4 s
  | "takeBite" // leans toward `look`, takes the offered bite at FEED_AT, happy chewing, a hand to her cheek; done by 2.4 s
  // Kuro at a meal, on her "stand" (sitting) at the table's edge.
  | "lap" // laps milk from her saucer: head down to it, little tongue flicks, looks up licking her lips now and then
  | "nibble"; // nibbles a little fish treat held between her front paws, happy squint

/** Meals (0.1.62): the menu's "Eat together" choices, in its order. */
export const MEALS = ["cafe", "meal", "dessert"] as const;
export type Meal = (typeof MEALS)[number];

/**
 * What she holds at a meal (drawn by the meal layer at `Body.hands()`); null
 * nothing. A woman: a cup, mug or teacup, or what she eats with. Kuro:
 * "treat", her little fish treat, held between her front paws while she
 * nibbles (drawn at the midpoint of her paws; off her plate on the floor).
 */
export type HandItem = "cup" | "mug" | "teacup" | "fork" | "spoon" | "chopsticks" | "treat";

/** The table top's height above its feet, as a share of `MealTable.scale` (a high café table: her hands rest on it standing). */
export const MEAL_TABLE_TOP = 0.46;
/** Two women at one table: their centres this share of `scale` apart. */
export const MEAL_GAP = 0.44;
/** The table's width for one woman, share of `scale` (two women: MEAL_GAP more). */
export const MEAL_TABLE_WIDTH = 0.46;
/** Kuro sits on the floor past the table's end, her centre this share of `scale` from the woman's (her saucer and treat on the floor in front of her). */
export const MEAL_CAT_OFFSET = 0.43;

/** Seconds into "cheers" when the cups clink. */
export const CHEERS_CLINK = 0.9;
/** Seconds into "feedBite"/"takeBite" when the bite is taken. */
export const FEED_AT = 1.2;

/**
 * A table set for a meal (0.1.62). It stands on the floor (or a window's top
 * edge) in front of whoever eats at it: one woman alone, two together, or a
 * woman and Kuro. EVERY companion at it draws the whole table, in screen
 * pixels clipped to her own window, after her own body: windows overlap, so
 * wherever two windows show it, the upper one draws the same table again and
 * it stays in front of everyone. Everything about it follows from these
 * numbers and the shared clock, so all windows draw the same picture.
 */
export interface MealTable {
  meal: Meal;
  /** The table's centre, screen pixels. */
  x: number;
  /** The line its feet stand on (the floor or a window's top edge), screen pixels. */
  ground: number;
  /** The table top's width, screen pixels (its height follows from `scale`). */
  width: number;
  /** The diners' height on screen (the taller one's), screen pixels: sizes the table, dishes and cups. */
  scale: number;
  /** Who sits where along the table, left to right: a woman's place setting or Kuro's saucer. */
  places: readonly ("vrm" | "cat")[];
  /** Wall ms the meal starts (the session's start, or a solo meal's): food goes as Date.now() - start grows, the same in every window. */
  start: number;
  /** How long the meal lasts (seconds): the plates are empty and the cups drained by then. */
  seconds: number;
}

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

/**
 * Where two women's palms meet in a game (0.1.63), window CSS pixels: the
 * same spot on screen in both windows (see social.ts `palmsMeet`). `size`
 * is the scale both agree on there (the shorter one's height, window CSS
 * pixels), for whatever a pose puts beside it.
 */
export interface Contact extends Point {
  size: number;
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
  /** What she holds at a meal (0.1.62): drawn by the meal layer, never by the body. Optional, null nothing. */
  item?: HandItem | null;
  /**
   * Pat-a-cake and high fives with another woman (0.1.63): where their palms
   * meet, the same spot on screen for both. Optional, null none (alone, with
   * Kuro, or another gesture): the hands then aim toward `look`.
   */
  contact?: Contact | null;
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
  /**
   * Optional (0.1.62, meals): her hands (a woman) or front paws (the cat) and
   * her mouth (a woman: her lower lip), in window CSS pixels, from the last
   * frame, with each hand's angle (radians, 0 pointing right, the way a held
   * fork or cup leans) and how far her face is turned toward screen right
   * (`turn`, the sine of it; left out: 0), so a cup or a bite meets her lips.
   */
  hands?(): { left: Point; right: Point; leftAngle: number; rightAngle: number; mouth: Point; turn?: number } | null;
  /** The canvas or drawing the body renders into. */
  readonly element: HTMLElement;
  dispose(): void;
}
