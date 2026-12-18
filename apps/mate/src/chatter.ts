// What she says on her own (facts, the weather, the time, what the user is
// up to, little thoughts, a word about a housemate), the lines companions say
// to each other, and what one says about another's moment. Pure: no timers,
// no DOM, no network. The brain asks about once a second and shows the answer.
//
// The schedule: remarks come now and then (a random gap around a mean set by
// `chattiness`: about 20 minutes at 0, 3½ at 0.5, every 15–30 seconds at 1;
// longer when several companions are out), only while the user is at the
// computer and not typing, never in a meeting, a video or a game, and never
// right after another bubble (90 s at 0 … 7 s at 1). A low battery is a status
// cue and may come sooner; the user coming back and a window opening or moving
// may take the next turn. Every table is a shuffle bag (no line again before
// the table is used up) in an order every companion's window shares, each
// starting at her own place, so housemates don't echo each other.
//
// Personalities (0.1.62): a woman's personality (personality.ts) gives her
// own lines for the little thoughts, housemates, greetings, the lead-in to a
// fact, the apps, the welcome back and the windows (voices/): about two times
// in three she says one of hers, else a shared one, each from its own shuffle
// bag. The facts, the weather, the time, the battery and the breaks stay the
// shared ones. Her personality also nudges how chatty she is (`chattinessFor`).
// Sweet is the shared tables themselves; the cat has no personality.
//
// Characters (0.1.63): a built-in character (Lizzy, Chloe, Ashley, Kuro, by
// her id) also has a script of her own (characters/): about half her idle
// phrases and little thoughts come from it, most words about a housemate it
// has lines for, and about half the chats between two of them are theirs.
// Her lines come from shuffled decks of her own, seeded per window, so all of
// them come up before any comes again. A custom character has no script and
// talks exactly as before.

import { SCRIPTS, scriptOf, type CharacterChat, type CharacterId, type CharacterScript } from "./characters";
import type { AppKind, Context, Weather } from "./desktop";
import { isPersonality, type Personality } from "./personality";
import type { Gesture, Mood } from "./types";
import { voiceOf, type Voice, type VoiceLine } from "./voices";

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
  /**
   * Optional (0.1.61): the other companions out, any monitor (names and
   * kinds, and from 0.1.63 character ids), so a comment may mention a
   * housemate. Keep the same array until it changes.
   */
  others?: readonly Speaker[];
  /**
   * Optional (0.1.61): a running count of the windows the brain has seen
   * appear since she came out (from window ids only). Only its increases
   * matter: she may say a word about a new window.
   */
  windowsOpened?: number;
  /**
   * Optional (0.1.61): a running count of moves of the window she stands on
   * (a drag counts as many; only increases matter): she may enjoy the ride.
   */
  windowMoved?: number;
}

/**
 * What a remark is about. From 0.1.61 also "comment" (a little thought, or a
 * word about a housemate), "back" (the user is back after a while away) and
 * "window" (a window opened, or the one under her moved).
 */
export type RemarkTopic = "fact" | "weather" | "time" | "app" | "break" | "battery" | "greeting" | "comment" | "back" | "window";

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

// ------------------------------------------------------------------ timing
// Most waits slide with `chattiness` along a curve: `slide(c, quiet, chatty)`
// is `quiet` at 0 and `chatty` at 1, geometric in between and bent so the
// middle of the slider still feels calm (0.5 is about 3½ minutes between
// remarks, 1 almost non-stop).

/** Mean gap between remarks for one companion alone: chattiness 0 (~20 min), 0.5 (~3½ min), 1 (~22 s). */
const GAP_QUIET = 20 * 60;
const GAP_CHATTY = 22;
/** Remarks keep this far (seconds) from any other bubble: 90 s at 0 … 7 s at 1. */
const AFTER_QUIET = 90;
const AFTER_CHATTY = 7;
/** No remark right after she comes out (two minutes at 0, a few seconds at 1), a little later for the next companions. */
const START_QUIET = 120;
const START_CHATTY = 10;
const STAGGER_QUIET = 45;
const STAGGER_CHATTY = 8;
/** The curve's bend (see `slide`). */
const BEND = 1.2;
/** Only while the user is at the computer. */
const MAX_IDLE = 30;
/** Not until the typing has been over this long (seconds). */
const AFTER_TYPING = 6;
/** Each gap is the mean times an exponential draw clamped to these. */
const GAP_SHORTEST = 0.4;
const GAP_LONGEST = 2.5;
/** Time counts toward the next remark at most this much per call (a long pause in calls is not talk time). */
const MAX_STEP = 5;
/** The weather with numbers again after 45 minutes (20 at 1) when it changed (sky, warmth, day or night) … */
const REPORT_QUIET = 45 * 60;
const REPORT_CHATTY = 20 * 60;
/** … but the same weather only after 2 hours (40 minutes at 1), or this many mean gaps if longer. */
const SAME_QUIET = 2 * 3600;
const SAME_CHATTY = 40 * 60;
const WEATHER_GAPS = 4;
/** A little word about the sky (no numbers) at most this often: 45 minutes at 0 … 5 at 1. */
const SKY_QUIET = 45 * 60;
const SKY_CHATTY = 5 * 60;
/** Something about the time of day (besides the greetings) at most this often: 45 minutes … 10. */
const HOUR_QUIET = 45 * 60;
const HOUR_CHATTY = 10 * 60;
const BREAK_AFTER = 50 * 60;
const BREAK_EVERY = 45 * 60;
/** App lines mostly come within this long of switching apps … */
const APP_FRESH = 2 * 60;
/** … and not about the same kind of app again within 30 minutes (4 at 1). */
const APP_QUIET = 30 * 60;
const APP_CHATTY = 4 * 60;
/** The share of switches she remarks on early (when half the gap has passed). */
const APP_EARLY = 0.6;
/** Long after a switch, the app is a topic only this often (0.12 at 0 … 0.57 at 1). */
const APP_STALE = 0.12;
const APP_STALE_CHATTY = 0.57;
/** Away this long (seconds without input), she may say a word once the user is back (after the brain's own "welcome back"). */
const BACK_AWAY = 5 * 60;
/** At most once per 30 minutes (8 at 1), and only within this long of the return. */
const BACK_QUIET = 30 * 60;
const BACK_CHATTY = 8 * 60;
const BACK_WITHIN = 90;
/** A window opening or the window under her moving: at most every 20 minutes (90 s at 1), within 20 s of it. */
const WINDOW_QUIET = 20 * 60;
const WINDOW_CHATTY = 90;
const WINDOW_WITHIN = 20;
/** A housemate in a comment, when someone else is out, this often. */
const HOUSEMATE = 0.35;
/** A woman with a personality says one of her own lines this often when her voice has some for the topic (a shared one the rest of the time). */
const VOICE_SHARE = 0.65;
/** A character with a script (0.1.63) says one of its idle phrases or little thoughts this often (her voice's or a shared one the rest of the time). */
const SCRIPT_SHARE = 0.5;
/** A word about a housemate her script has lines for comes from them this often (0.1.63). */
const SCRIPT_ABOUT = 0.6;
/** Two characters' own chat comes this often when one fits (0.1.63); today's chats the rest of the time. */
const SCRIPT_CHATS = 0.55;

/**
 * How talkative each personality is: a factor on the Settings slider before
 * any pacing (the result clamped to 0 … 1). Shy says the least, annoying the
 * most; sweet is the slider as it is. The cat is always sweet.
 */
export const CHATTINESS_SCALE: Readonly<Record<Personality, number>> = {
  sweet: 1,
  spunky: 1.15,
  flirty: 1.05,
  tough: 0.9,
  tsundere: 0.95,
  yandere: 1.1,
  shy: 0.7,
  annoying: 1.35,
};

const SILENT: ReadonlySet<AppKind> = new Set<AppKind>(["meeting", "video", "game"]);

type Talky = Exclude<AppKind, "meeting" | "video" | "game">;
type Period = "morning" | "lunch" | "afternoon" | "evening" | "late" | "weekend";
export type Band = "cold" | "cool" | "mild" | "warm" | "hot";
type Tip = "storm" | "wet" | "snow" | "hot" | "cold" | "stars" | "fog" | "nice" | "cool" | "warm" | "mild";
type Line = readonly [text: string, detail: string | null];
type Act = readonly [text: string, detail: string | null, gesture: Gesture];

// ------------------------------------------------------------------ facts

/** Fun, timeless, family-friendly facts (each at most 110 characters). */
export const FACTS: readonly string[] = [
  // Animals
  "Octopuses have three hearts and blue blood.",
  "Sea otters sometimes hold hands while they sleep, so they don't drift apart.",
  "A group of flamingos is called a flamboyance.",
  "Honeybees do a little 'waggle dance' to tell each other where the flowers are.",
  "Koalas can sleep up to 20 hours a day.",
  "Butterflies taste with their feet.",
  "A hummingbird's heart can beat more than 1,000 times a minute.",
  "Some penguins give pebbles to their partners to help build a nest.",
  "Elephants can recognize themselves in a mirror.",
  "Dolphins use special signature whistles that work a lot like names.",
  "Cats sleep around 12 to 16 hours a day.",
  "Cats can't taste sweet things.",
  "Most cats have 18 toes: five on each front paw and four on each back paw.",
  "Cats can turn each ear about 180 degrees.",
  "A cat's nose print is unique, just like a fingerprint.",
  "Cats have a third eyelid that you can sometimes spot in the corner of their eyes.",
  "Giraffes have seven neck bones, the same number as people.",
  "A blue whale can be longer than two buses parked end to end.",
  "Sea stars don't have a brain, and they can regrow lost arms.",
  "Axolotls can regrow their legs, their tails and even parts of their hearts.",
  "Owls can't move their eyes, so they turn their heads instead, up to 270 degrees.",
  "Polar bears have black skin under their fluffy coat.",
  "Red pandas wrap their fluffy tails around themselves like a blanket.",
  "Giant pandas spend about half of each day eating bamboo.",
  "Squirrels help plant trees: some of the nuts they bury are never dug up again.",
  "Crows can recognize human faces and remember them for years.",
  "Seahorse dads are the ones who carry the babies.",
  "Goats have rectangular pupils.",
  "Hippos can't really swim; they walk or bounce along the river bottom instead.",
  "A group of owls is called a parliament.",
  "A baby puffin is called a puffling.",
  "Most frogs don't drink with their mouths; they soak up water through their skin.",
  "A rabbit's teeth never stop growing.",
  "A happy rabbit may jump and twist in the air. It's called a binky!",
  "Rabbits can see almost all the way around without turning their heads.",
  "Horses can doze standing up, but they lie down for their deepest sleep.",
  "A hedgehog has around 5,000 to 7,000 quills.",
  "Emperor penguin dads keep their egg warm on their feet for about two months.",
  "Bats are the only mammals that can truly fly.",
  "Jellyfish have been around for more than 500 million years.",
  "Sharks have been around longer than trees!",
  "Tiny tardigrades, also called water bears, have survived a trip to outer space.",
  "Flamingos are pink because of the food they eat.",
  "A group of cats is called a clowder.",
  "Cats knead with their paws when they're content. Some people call it making biscuits!",
  "A cat's whiskers help it feel whether it can fit through a gap.",
  "Kittens can purr when they're only a few days old.",
  "Japanese macaques, or snow monkeys, warm up in hot springs in winter.",
  "Capybaras are the biggest rodents in the world, and they love a good soak.",
  "Flamingos often sleep standing on one leg.",
  "Many sea turtles return to the beach where they hatched to lay their own eggs.",
  "Arctic terns fly from the Arctic to Antarctica and back every year.",
  "Chameleons change color mostly to show their mood and to handle the temperature.",
  "Dolphins sleep with one half of their brain at a time.",
  "Penguins have knees! They're just hidden under their feathers.",
  "A group of ferrets is called a business.",
  "Ravens can learn to copy human words.",
  "Ducks can sleep with one eye open, keeping watch while they rest.",
  "A dog's sense of smell is thousands of times sharper than ours.",
  "Wood frogs can freeze solid in winter and hop away again in spring.",
  "Puffins can carry ten or more little fish in their beaks at once.",
  "Koalas have fingerprints that look a lot like ours.",
  "A narwhal's tusk is actually a very long tooth.",
  "Giant pandas have a special wrist bone that works like a thumb.",
  "Cheetahs can't roar, but they can purr!",
  "Lions can sleep up to 20 hours a day.",
  "Snow leopards wrap their long, fluffy tails around themselves to keep warm.",
  "A newborn kangaroo is only about the size of a jellybean.",
  "Hummingbirds can fly backwards!",
  "Sea otters have a pouch of loose skin under each arm for stashing food and a favorite rock.",
  "A baby giraffe can usually stand up within an hour of being born.",
  "Baby elephants sometimes suck their trunks for comfort, a bit like a thumb.",
  "Every zebra's stripes are unique, like a fingerprint.",
  "Ants don't have lungs. They breathe through tiny holes along their bodies.",
  "Kittens are born with blue eyes, and the color often changes as they grow.",
  "Penguins can't fly in the air, but they 'fly' underwater with their flippers.",
  // Space
  "Venus spins so slowly that one turn takes longer than its whole trip around the Sun.",
  "Saturn is less dense than water. In a giant bathtub, it would float!",
  "Footprints on the Moon can last for millions of years, since there's no wind there.",
  "There are probably more stars in the universe than grains of sand on Earth's beaches.",
  "Sunlight takes about 8 minutes to reach Earth.",
  "About 1.3 million Earths could fit inside the Sun.",
  "A teaspoon of neutron star would weigh billions of tons.",
  "Olympus Mons, a volcano on Mars, is about two and a half times as tall as Mount Everest.",
  "Sunsets on Mars look blue.",
  "Space is silent: there's no air for sound to travel through.",
  "Jupiter's Great Red Spot is a giant storm that has been swirling for over 150 years.",
  "The Moon drifts about 3.8 cm farther from Earth every year.",
  "A year on Mercury is only 88 Earth days long.",
  "Uranus spins on its side, like a ball rolling around the Sun.",
  "Astronauts get a little taller in space, because their spines stretch out.",
  "Venus is the hottest planet, even though Mercury is closer to the Sun.",
  "On the Moon, you'd weigh about one-sixth of what you weigh on Earth.",
  "A day on Jupiter lasts less than 10 hours.",
  "The Sun holds about 99.8% of all the mass in our solar system.",
  "Winds on Neptune can blow faster than 2,000 km/h.",
  "Starlight can be very old: some of the stars you see sent their light centuries ago.",
  "The Moon has moonquakes!",
  "Neptune takes about 165 Earth years to go once around the Sun.",
  "Mars has two tiny moons, named Phobos and Deimos.",
  "The space station circles Earth about every 90 minutes.",
  "Astronauts on the space station can see about 16 sunrises a day.",
  "Our galaxy, the Milky Way, is a giant spiral, and the Sun sits in one of its arms.",
  "A comet's tail points away from the Sun.",
  "Moonlight is really sunlight bouncing off the Moon.",
  // Nature and food
  "Bananas are berries, but strawberries aren't!",
  "Some kinds of bamboo can grow almost a meter in a single day.",
  "A lightning bolt is about five times hotter than the surface of the Sun.",
  "Snowflakes almost always have six sides or six points.",
  "Rainbows are really full circles. From the ground, we usually see just part of one.",
  "Some bristlecone pine trees are more than 4,000 years old.",
  "Young sunflowers turn to follow the sun across the sky.",
  "A pineapple plant takes about two years to grow a single pineapple.",
  "A strawberry has about 200 seeds on its outside.",
  "Honey almost never spoils if it's kept sealed.",
  "Apples float because they're about a quarter air.",
  "Peanuts aren't nuts. They're legumes, like beans and peas.",
  "Long ago, most carrots were purple or yellow. Orange ones came later!",
  "Cucumbers are about 95% water.",
  "Botanically speaking, tomatoes are fruits.",
  "Vanilla comes from the seed pods of an orchid.",
  "Each cashew grows at the bottom of a fruit called a cashew apple.",
  "Popcorn pops because the water inside each kernel turns into steam.",
  "Chocolate is made from cacao beans, which grow in big pods on trees.",
  "Rice is a main food for more than half of the people in the world.",
  "Raindrops aren't tear-shaped. Small ones are round, and big ones look like little buns!",
  "Bees can see ultraviolet light, so many flowers have hidden patterns just for them.",
  "Fireflies glow with 'cold light' that gives off almost no heat.",
  "A fluffy cumulus cloud can weigh about as much as 100 elephants.",
  "The Sahara was once green, with lakes and grasslands.",
  "Coconuts can float across oceans and sprout on faraway beaches.",
  "Mount Everest grows a few millimeters taller every year.",
  "Antarctica counts as a desert, the biggest one on Earth!",
  "The Pacific Ocean covers about a third of Earth's surface.",
  "Earth isn't perfectly round. It bulges a little around the middle.",
  "Avocados are berries, botanically speaking!",
  "Almonds are the seeds of a fruit closely related to peaches.",
  "Broccoli, cabbage, cauliflower and kale all come from the same plant species.",
  "Cinnamon comes from the inner bark of trees.",
  "Kiwifruit used to be called Chinese gooseberry.",
  "Apples, pears and strawberries all belong to the rose family.",
  "Coast redwoods can grow taller than 100 meters.",
  "Thunder is the sound of air expanding super fast as lightning heats it.",
  "Count the seconds between lightning and thunder: about 3 seconds means 1 km away.",
  "A rainbow always shows up on the opposite side of the sky from the Sun.",
  "Snow looks white, but each tiny ice crystal is actually clear.",
  // Science
  "At the 'triple point', water can boil and freeze at the same time!",
  "Glass is made mostly from sand.",
  "Diamonds and pencil graphite are both made of carbon.",
  "Sound travels about four times faster in water than in air.",
  "The Eiffel Tower can grow about 15 cm taller in summer, because metal expands in the heat.",
  "Helium makes voices sound squeaky because sound moves faster through it.",
  "Bubbles are round because a sphere holds the most air with the least surface.",
  "An ostrich's eye is bigger than its brain.",
  "Ice floats because water expands when it freezes.",
  "Cut a magnet in half and you get two smaller magnets, each with two poles.",
  "Velcro was inspired by burrs that stuck to a dog's fur.",
  "Post-it Notes came from a glue that didn't stick very well.",
  // History oddities
  "Oxford University is older than the Aztec Empire.",
  "Cleopatra lived closer in time to the Moon landing than to the building of the Great Pyramid.",
  "Bubble wrap was first invented as a textured wallpaper.",
  "The Popsicle was invented by an 11-year-old who left a drink outside on a cold night.",
  "Play-Doh was first sold as a wallpaper cleaner.",
  "You can't see the Great Wall of China from the Moon with just your eyes.",
  "The first computer mouse was made of wood.",
  "One of the first webcams watched a coffee pot at Cambridge University.",
  "Before erasers, people rubbed out pencil marks with bread.",
  "The word 'robot' was first used in a Czech play from 1920.",
  "The Eiffel Tower was only meant to stand for 20 years.",
  "Scotland's national animal is the unicorn.",
  "The Statue of Liberty was shiny copper brown before it slowly turned green.",
  "In 1947, engineers found a real moth stuck in a computer: an actual bug!",
  "The QWERTY keyboard layout goes back to typewriters from the 1870s.",
  "A leap year adds February 29 to keep our calendar in step with Earth's trip around the Sun.",
  "The first photos of Earth from space were taken from a rocket in 1946.",
  "Ancient Egyptians played a board game called Senet.",
  "Paper money was first used in China.",
  "The first bicycles had no pedals. Riders pushed along with their feet.",
  // Language
  "'Typewriter' can be typed using only the top row of letters on a keyboard.",
  "The dot over a lowercase i or j is called a tittle.",
  "The word 'muscle' comes from the Latin for 'little mouse'.",
  "'Hello' became a popular greeting thanks to the telephone.",
  "In Japanese, 'neko' means cat.",
  "'Emoji' comes from Japanese: 'e' means picture and 'moji' means character.",
  "Long ago, the word 'nice' meant 'silly' or 'foolish'.",
  "'Bookkeeper' has three double letters in a row.",
  "'Queue' still sounds the same if you take away the last four letters.",
  "'Rhythm' doesn't have any of the vowels a, e, i, o or u.",
  "The & sign started out as the letters E and t, from the Latin word for 'and'.",
  "'Dreamt' is the only common English word that ends in 'mt'.",
  "The word 'alphabet' comes from alpha and beta, the first two Greek letters.",
  "'Sushi' actually refers to the seasoned rice, not the fish.",
  "The # symbol is also called an octothorpe.",
  "'The quick brown fox jumps over the lazy dog' uses every letter of the alphabet.",
  "'Kawaii' is the Japanese word for cute!",
  "'Pajamas' comes from a Persian word meaning 'leg clothing'.",
  "'Shampoo' comes from a Hindi word meaning to press or knead.",
  "In Japanese, 'arigatou' means thank you.",
  // People
  "Try it: you can't hum while holding your nose closed!",
  "Your heart beats about 100,000 times a day.",
  "Fingernails grow faster than toenails.",
  "Babies are born with about 300 bones, and adults have 206.",
];

const LEADS: readonly string[] = [
  "Did you know~?",
  "Fun fact!",
  "Ne ne, guess what?",
  "Ooh, a fun one~!",
  "Hey hey, did you know?",
  "Fun fact time~ ♪",
  "Here's a cute one~",
  "I just learned this~!",
  "Trivia time~ ♪",
  "Ne, listen to this~!",
  "Guess what~?",
  "Sugoi fact incoming~!",
];

const CAT_LEADS: readonly string[] = [
  "Nya~ fun fact:",
  "Mrrp! Did you know?",
  "Purr~ guess what:",
  "Nya nya, listen~",
  "Mrrow~ fun fact!",
  "{name} knows this one~",
  "Mrrp~ trivia time!",
  "Nya? Did you know?",
];

// ------------------------------------------------------------------ weather

const WEATHER_OPEN: Record<Weather["condition"], readonly [day: readonly string[], night: readonly string[]]> = {
  clear: [
    ["Sunny and {t} out there~!", "Blue skies and {t} today~ ♪", "It's {t} and sunny~!"],
    ["Clear skies tonight, {t}~", "It's {t} and clear out tonight~"],
  ],
  partly: [
    ["A little sun, a little cloud~ {t}!", "Partly sunny and {t}~"],
    ["A few clouds tonight, {t}~", "It's {t} with a few clouds out~"],
  ],
  cloudy: [
    ["Cloudy and {t} today~", "Lots of fluffy clouds today, {t}~"],
    ["Cloudy tonight, {t}~", "It's {t} and cloudy tonight~"],
  ],
  fog: [
    ["Foggy out there, {t}~", "So misty outside~ {t}!"],
    ["Foggy tonight, {t}~", "So misty out tonight~ {t}!"],
  ],
  drizzle: [
    ["A little drizzle outside, {t}~", "Drip, drop~ a light drizzle, {t}!"],
    ["A little drizzle tonight, {t}~", "Drip, drop~ drizzly night, {t}!"],
  ],
  rain: [
    ["It's raining, {t} outside~", "Rainy and {t} today~"],
    ["Rainy night, {t}~", "It's raining tonight, {t}~"],
  ],
  snow: [
    ["It's snowing~! {t} outside!", "Snow day~! It's {t}!"],
    ["It's snowing tonight~! {t}!", "Snowy night~ It's {t}!"],
  ],
  storm: [
    ["Stormy outside, {t}~", "Thunder and rain out there, {t}~"],
    ["Stormy night, {t}~", "Thunder tonight, {t}~"],
  ],
};

const CAT_WEATHER_OPEN: Record<Weather["condition"], readonly [day: readonly string[], night: readonly string[]]> = {
  clear: [
    ["Nya~ sunny, {t}!", "Mrrp! Sunshine, {t}~"],
    ["Mrrp~ clear night, {t}", "Nya~ starry sky, {t}"],
  ],
  partly: [
    ["Nya~ sun and clouds, {t}", "Mrrp~ a bit sunny, {t}"],
    ["Mrrp~ a few clouds, {t}", "Nya~ cloudy bits, {t}"],
  ],
  cloudy: [
    ["Mrrow~ cloudy, {t}", "Nya... gray sky, {t}"],
    ["Mrrow~ cloudy night, {t}", "Nya... no stars, {t}"],
  ],
  fog: [
    ["Mrrp? Foggy, {t}...", "Nya~ misty, {t}"],
    ["Mrrp? Foggy night, {t}...", "Nya~ misty, {t}"],
  ],
  drizzle: [
    ["Nya~ drip drop, {t}", "Mrrp~ drizzly, {t}"],
    ["Nya~ drip drop, {t}", "Mrrp~ drizzly night, {t}"],
  ],
  rain: [
    ["Mrrow... rainy, {t}", "Nya~ rain rain, {t}"],
    ["Mrrow... rainy night, {t}", "Nya~ rain rain, {t}"],
  ],
  snow: [
    ["Nya?! Snow! {t}!", "Mrrp~ snowy, {t}!"],
    ["Nya?! Snow! {t}!", "Mrrp~ snowy night, {t}!"],
  ],
  storm: [
    ["Mrrp! Stormy, {t}...", "Nya... thunder, {t}"],
    ["Mrrp! Stormy night, {t}...", "Nya... thunder, {t}"],
  ],
};

const TIPS: Record<Tip, readonly string[]> = {
  storm: ["Let's stay cozy inside~", "Perfect for a blanket and tea~"],
  wet: ["Take an umbrella if you go out~", "Don't forget your umbrella~ ♪"],
  snow: ["Bundle up if you head out~", "Warm socks weather~!"],
  hot: ["Drink lots of water, okay~?", "Stay cool and sip some water~"],
  cold: ["A warm drink sounds nice~", "Jacket weather~! Stay toasty~"],
  stars: ["Maybe peek at the stars~ ☆", "A lovely night for stargazing~ ☆"],
  fog: ["Careful if you go out~", "Like walking through a cloud~"],
  nice: ["Lovely for a little walk~", "Such a nice day~ ♪"],
  cool: ["Light jacket weather~", "Cozy sweater weather~"],
  warm: ["Nice and warm~ ♪", "T-shirt weather~!"],
  mild: ["Comfy weather~ ♪", "Not too hot, not too cold~"],
};

const CAT_TIPS: Record<Tip, readonly string[]> = {
  storm: ["Hide under a blanket, nya~", "Cozy inside, purr~"],
  wet: ["Umbrella, nya~", "Dry paws inside, purr~"],
  snow: ["Cold paws! Bundle up, nya~", "Fluffy snow, purr~"],
  hot: ["Drink some water, nya~!", "Water bowl time, nya~"],
  cold: ["Warm drink, nya~", "Cozy blanket time, purr~"],
  stars: ["Stars~ purr~ ☆", "Look up, nya~ ☆"],
  fog: ["Stay close, nya~", "Mrrp~ mysterious..."],
  nice: ["Sunbeam nap weather~ purr", "Purr~ lovely day"],
  cool: ["Curl-up weather, nya~", "Fluffy fur weather~ purr"],
  warm: ["Warm sunbeams~ purr", "Toasty~ nya"],
  mild: ["Purr~ comfy", "Just right, nya~"],
};

/** A temperature as she says it: rounded, in the user's unit ("18°C", "64°F"). */
export function degrees(value: number, unit: Weather["unit"]): string {
  const r = Math.round(value);
  return `${r === 0 ? 0 : r}°${unit}`;
}

/** How warm it feels (in °C internally whatever the unit). */
export function band(w: Weather): Band {
  const c = w.unit === "F" ? ((w.temperature - 32) * 5) / 9 : w.temperature;
  if (c < 6) return "cold";
  if (c < 15) return "cool";
  if (c < 23) return "mild";
  if (c < 29) return "warm";
  return "hot";
}

function usable(w: Weather | null | undefined): w is Weather {
  return !!w && Number.isFinite(w.temperature) && w.condition in WEATHER_OPEN;
}

/** What makes the weather news: the sky, how warm it feels, day or night. */
function weatherKey(w: Weather): string {
  return `${w.condition}/${band(w)}/${w.day ? "day" : "night"}`;
}

function tipFor(w: Weather, b: Band): Tip {
  const c = w.condition;
  if (c === "storm") return "storm";
  if (c === "rain" || c === "drizzle") return "wet";
  if (c === "snow") return "snow";
  if (b === "hot" || b === "cold") return b;
  if (c === "clear" && !w.day) return "stars";
  if (c === "fog") return "fog";
  if ((c === "clear" || c === "partly") && w.day && (b === "mild" || b === "warm")) return "nice";
  return b;
}

/** Today's high and low, when the Dock knows them ("High of 24°C today~"). */
function highLow(w: Weather): string | null {
  const hi = w.high !== null && Number.isFinite(w.high) ? degrees(w.high, w.unit) : null;
  const lo = w.low !== null && Number.isFinite(w.low) ? degrees(w.low, w.unit) : null;
  if (w.day && hi && lo) return `High ${hi}, low ${lo}~`;
  if (w.day && hi) return `High of ${hi} today~`;
  if (lo) return `Low of ${lo} tonight~`;
  return null;
}

// ------------------------------------------------------------------ time of day

const PERIOD_LINES: Record<Period, readonly Line[]> = {
  morning: [
    ["Ohayo~! Good morning!", "Let's have a lovely day~"],
    ["Good morning~!", "Did you sleep well?"],
    ["Morning~! ♪", "Rise and shine~"],
  ],
  lunch: [
    ["Lunchtime soon~?", "Something yummy sounds nice~"],
    ["Is it lunchtime already~?", "Hope you get a tasty bite~"],
    ["Lunch o'clock~ ♪", "What sounds yummy today?"],
  ],
  afternoon: [
    ["Good afternoon~!", "You're doing great today~"],
    ["Afternoon already~!", "Time flies, ne?"],
    ["Konnichiwa~!", "Hope your afternoon is cozy~"],
  ],
  evening: [
    ["Good evening~!", "Hope your day was nice~"],
    ["Konbanwa~!", "Evenings are so cozy~"],
    ["Evening already~", "You did great today~"],
  ],
  late: [
    ["It's getting late~", "Rest soon, whenever you're ready~"],
    ["Night owl mode~?", "A cozy sleep sounds lovely~"],
    ["So late already~", "Sweet dreams when you're done~"],
  ],
  weekend: [
    ["Happy {day}~! ♪", "Take it easy today~"],
    ["It's {day}~!", "Something fun planned?"],
    ["Weekend~! Yay~", "Let's have a relaxing day~"],
  ],
};

const CAT_PERIOD_LINES: Record<Period, readonly Line[]> = {
  morning: [
    ["Nya~ good morning!", "Stretchy stretch~"],
    ["Mrrp~ morning!", "Breakfast time, nya?"],
    ["Nyaa~ ohayo!", "Purr~"],
  ],
  lunch: [
    ["Mrrp? Lunchtime?", "{name} smells snacks~"],
    ["Nya~ lunch?", "Fish, please~"],
    ["Mrrow~ tummy rumble!", "Lunch, nya?"],
  ],
  afternoon: [
    ["Purr~ good afternoon!", "Sunbeam nap time~"],
    ["Nya~ afternoon!", "Purr purr~"],
    ["Mrrp~ hello!", "Cozy afternoon, nya~"],
  ],
  evening: [
    ["Nya~ good evening!", "Purr~ cozy time"],
    ["Mrrrow~ evening!", "Dinner soon, nya?"],
    ["Purr~ good evening!", "{name} is happy you're here~"],
  ],
  late: [
    ["Nyaaawn~", "{name} thinks it's sleepy time~"],
    ["Mrrp... so late~", "Curl up and rest soon, nya?"],
    ["Purr~ so sleepy…", "Sleepy time, whenever you're ready~"],
  ],
  weekend: [
    ["Nya~ it's {day}!", "Lazy day, purr~"],
    ["Mrrp! Weekend!", "Nap all day, nya~"],
    ["Purr~ happy {day}!", "Sunbeams and naps~"],
  ],
};

const PERIOD_ACT: Record<Period, readonly [vrm: Gesture, cat: Gesture, mood: Mood]> = {
  morning: ["waveBoth", "stretch", "happy"],
  lunch: ["talk", "tilt", "happy"],
  afternoon: ["wave", "wave", "happy"],
  evening: ["wave", "talk", "relaxed"],
  late: ["yawn", "yawn", "sleepy"],
  weekend: ["cheer", "bounce", "happy"],
};

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The part of the day: morning 05:00–11:29, lunch 11:30–13:29, afternoon 14–17, evening 18–22, late 23–04. */
function periodAt(wall: Date): Period | null {
  const m = wall.getHours() * 60 + wall.getMinutes();
  if (m >= 300 && m < 690) return "morning";
  if (m >= 690 && m < 810) return "lunch";
  if (m >= 840 && m < 1080) return "afternoon";
  if (m >= 1080 && m < 1380) return "evening";
  if (m >= 1380 || m < 300) return "late";
  return null;
}

/** Her day starts at 05:00, so a late night belongs to the evening before. */
function dayOf(wall: Date): Date {
  return new Date(wall.getTime() - 5 * 3600 * 1000);
}

// ------------------------------------------------------------------ breaks, battery, apps

const BREAKS: readonly Act[] = [
  ["You've been busy~!", "Maybe a little stretch? ♪", "stretch"],
  ["Stretch break~?", "Arms up~ Uuun~!", "stretch"],
  ["Sip of water~?", "Little breaks help, ne~", "talk"],
  ["Rest your eyes a moment~?", "Look at something far away for 20 seconds~", "talk"],
  ["20-20-20 time~!", "Every 20 minutes, look 20 feet away for 20 seconds~", "talk"],
  ["You're working so hard~", "A tiny break would feel nice~", "heart"],
];

const CAT_BREAKS: readonly Act[] = [
  ["Mrrrow~ big stretch!", "Stretch with {name}?", "stretch"],
  ["Nya~ water break?", "{name} just had some~", "talk"],
  ["Blink, blink~ mrrp.", "Rest your eyes too, nya~", "tilt"],
  ["Purr~ you work so hard", "Little break, nya?", "talk"],
];

const BATTERY_LOW: readonly Line[] = [
  ["Battery at {p}%~", "Maybe plug in soon?"],
  ["Your battery's getting low~", "{p}% left~ Charger nearby?"],
];
const BATTERY_VERY_LOW: readonly Line[] = [
  ["Battery's at {p}%!", "Time to plug in, okay~?"],
  ["Only {p}% battery left!", "Let's find the charger~"],
];
const CAT_BATTERY_LOW: readonly Line[] = [
  ["Mrrp! Battery {p}%", "Plug in soon, nya?"],
  ["Nya~ battery's at {p}%", "Charger nearby, purr?"],
];
const CAT_BATTERY_VERY_LOW: readonly Line[] = [
  ["Nya! Only {p}% left!", "Charger, please~!"],
  ["Mrrow! Battery {p}%!", "Plug in now, nya~!"],
];

const APP_LINES: Record<Talky, readonly Line[]> = {
  code: [
    ["Ooh, coding~?", "You've got this! ♪"],
    ["Writing code~? So cool!", null],
    ["Bugs, begone~!", "Ganbatte~!"],
    ["Coding again~? You're so smart!", null],
    ["Semicolons and curly braces~ ♪", null],
    ["Tiny bugs, big brain~", null],
    ["I'll cheer every time it compiles~!", null],
    ["Code looks like poetry sometimes~", null],
    ["Debugging detective mode~!", null],
    ["You make coding look easy~", null],
    ["Commit early, commit often~ ♪", null],
    ["Making something cool~?", "I can't wait to see!"],
    ["Ganbare, programmer-san~!", null],
    ["Your code is going to be so tidy~", null],
    ["One more function~ you've got it!", null],
    ["Rubber duck debugging? I can be your duck~", "Quack~"],
    ["I bet your editor is so colorful~", null],
    ["Clean code, happy heart~", null],
    ["Every bug you fix makes me cheer~", null],
    ["Building something amazing~ ♪", null],
    ["I'd name a variable 'mochi'~", "Ehehe~"],
    ["Refactoring~? So neat!", null],
    ["You're in the zone~!", null],
    ["Green tests would be so nice~ ♪", null],
  ],
  terminal: [
    ["Terminal time~", "Hacker mode, so cool!"],
    ["Command time~", "Sugoi~!"],
    ["Ooh, the terminal~", "Such a pro~"],
    ["Typing commands like a wizard~", null],
    ["That terminal looks so cool~", null],
    ["Command-line magic~ ✨", null],
    ["You speak computer~! Sugoi!", null],
    ["All those little prompts~", null],
    ["Running something important~?", null],
    ["Fingers crossed it all runs~", null],
    ["So pro~!", null],
    ["Terminal time is focus time~", null],
    ["Techy text time~! ♪", null],
    ["Ganbare, command-line master~!", null],
    ["Shh~ the computer is thinking!", null],
    ["I wish I knew all those commands~", null],
    ["Like a movie hacker~ but nicer!", null],
    ["Waiting for it to finish~?", "I'll wait too!"],
    ["You make the terminal look friendly~", null],
    ["A little window full of power~", null],
    ["Beep boop~ computer magic!", null],
  ],
  browser: [
    ["Exploring the web~?", null],
    ["Browsing time~ ♪", "Find anything fun?"],
    ["Off on a web adventure~?", null],
    ["Ooh, browsing~", "I won't peek, promise!"],
    ["The internet is so big~", null],
    ["Tabs, tabs, tabs~ ♪", null],
    ["Learning something new~?", null],
    ["Web surfing~! Cowabunga~", null],
    ["So many websites, so little time~", null],
    ["Find anything cute~?", null],
    ["Shopping or researching~?", "Either way, have fun!"],
    ["Bookmark the good stuff~", null],
    ["Click, scroll, click~ ♪", null],
    ["Internet adventures~!", null],
    ["I bet you're finding great stuff~", null],
    ["Browsing is like window-shopping~", null],
    ["Off exploring~ come back with stories!", null],
    ["How many tabs today~?", "No judging~!"],
    ["Reading time~ ♪", null],
    ["Hmm~ such a curious mind!", null],
    ["Web adventures are the best~", null],
  ],
  writing: [
    ["Writing something~?", "I believe in you!"],
    ["Words are flowing~ ♪", null],
    ["Ooh, writing time~", "Ganbatte!"],
    ["Every word counts~!", null],
    ["You're a wordsmith~!", null],
    ["Writing is magic~", "Making something from nothing!"],
    ["One sentence at a time~ ♪", null],
    ["I bet it's going to be great~", null],
    ["Ooh, a writer at work~", null],
    ["Let the ideas flow~", null],
    ["Typewriter vibes~ ♪", null],
    ["Words, words, lovely words~", null],
    ["Writing a story~?", "I love stories!"],
    ["First drafts are allowed to be messy~", "Just write!"],
    ["You've got a way with words~", null],
    ["Paragraph power~!", null],
    ["Write, write, write~ Ganbatte!", null],
    ["So focused~ I'll be quiet… mostly!", null],
    ["Every great book started like this~", null],
    ["I'm your number one reader~", null],
    ["Tip-tap, writing time~", null],
  ],
  spreadsheet: [
    ["Spreadsheet time~", "So many tidy little cells!"],
    ["Number magic~ ♪", null],
    ["Ooh, formulas~", "So smart!"],
    ["Rows and columns~ so neat!", null],
    ["Formula wizard~!", null],
    ["Making charts~?", "I love charts!"],
    ["Numbers are cute when they line up~", null],
    ["Spreadsheet master~!", null],
    ["SUM it up~! Ehehe~", null],
    ["All those little boxes~ ♪", null],
    ["Organizing numbers~? So smart!", null],
    ["You make math look fun~", null],
    ["Cell by cell~ ♪", null],
    ["Pivot tables are a superpower~", null],
    ["Color-coding is so satisfying~", null],
    ["Crunching numbers~!", null],
    ["Data time~? So smart!", null],
    ["Cuteness level: 100%~!", "I calculated it!"],
    ["Tidy columns make me happy~", null],
    ["A fresh sheet, maybe~?", null],
    ["Numbers don't stand a chance~", null],
  ],
  slides: [
    ["Making slides~?", "They'll look great!"],
    ["Presentation time~", "You'll do great!"],
    ["Slides~!", "Make them sparkle~"],
    ["Slide by slide~ ♪", null],
    ["Ooh, a fancy title slide~?", null],
    ["Your slides will shine~ ✨", null],
    ["Pictures make slides so fun~", null],
    ["Presentation pro~!", null],
    ["Less text, more cute pictures~", "Ehehe~"],
    ["Practicing your talk~?", "You'll be great!"],
    ["Transitions~! Swoosh~", null],
    ["I'd clap at your presentation~", null],
    ["Making it pretty~ ♪", null],
    ["Bullet points incoming~!", null],
    ["You're going to wow them~", null],
    ["Big ideas on little slides~", null],
    ["Every slide a masterpiece~", null],
    ["Ooh, choosing colors~?", null],
    ["Next slide, please~!", null],
    ["Let's make them say 'sugoi'~", null],
  ],
  email: [
    ["Email time~", "You've got this!"],
    ["Inbox adventures~ ♪", null],
    ["Writing emails~?", "So professional~!"],
    ["Emails, emails~ ♪", null],
    ["Replying like a pro~", null],
    ["One email at a time~", null],
    ["Inbox zero dreams~ ✨", null],
    ["Sending good vibes with every email~", null],
    ["So polite and professional~", null],
    ["Mail time~! ♪", null],
    ["You're so organized~", null],
    ["Little envelopes flying everywhere~", null],
    ["Best regards~! Ehehe~", null],
    ["Answering emails is hard work~", "Ganbare!"],
    ["Email ninja~!", null],
    ["Clearing the inbox~ ♪", null],
    ["Sorting mail~ so tidy!", null],
    ["I'd send you a cute sticker if I could~", null],
    ["Sending~! Whoosh~", null],
    ["Professional mode~ ♪", null],
  ],
  chat: [
    ["Chatting with friends~?", null],
    ["Say hi from me~!", null],
    ["Ooh, chat time~ ♪", null],
    ["Chatting~? Tell them I said hi!", null],
    ["Friends are the best~", null],
    ["Messaging friends~? ♪", null],
    ["Emoji time~?", "Use a cute one!"],
    ["Keeping in touch~ so sweet!", null],
    ["Chit-chat~ ♪", null],
    ["Ooh, chatting~", "I won't peek!"],
    ["Sending stickers~?", null],
    ["Chat buddies~!", null],
    ["Sending something sweet~?", null],
    ["Friends make every day better~", null],
    ["Group chat adventures~", null],
    ["Talking with someone nice~?", null],
    ["Messages flying~!", null],
    ["Have a fun chat~ ♪", null],
    ["Hehe, I'm chatty too~", null],
    ["Being social~! Yay~", null],
  ],
  music: [
    ["Ooh, music~! ♪", null],
    ["Music time~", "La la la~ ♪"],
    ["Good vibes~ ♪", null],
    ["Music on~?", "Let's sway together! ♪"],
    ["Hum hum~ ♪", "Humming along!"],
    ["Music makes everything better~", null],
    ["Dance break~?", "Ehehe~ ♪"],
    ["Ooh, a good beat~?", null],
    ["Tap your foot with me~ ♪", null],
    ["Music and focus~ perfect combo!", null],
    ["Playlist time~!", null],
    ["I wanna dance~! ♪", null],
    ["A love song or a dance song~?", null],
    ["Headphone vibes~ ♪", null],
    ["Music is magic~", null],
    ["Sway, sway~ ♪", null],
    ["Let's have a tiny concert~", null],
    ["Background music makes work cozy~", null],
    ["Bop bop~ ♪", null],
    ["I'd sing along if I knew the words~", null],
    ["Music on, worries off~", null],
    ["What's your favorite song~?", null],
  ],
  design: [
    ["Designing something pretty~?", null],
    ["So creative~!", "I love it~"],
    ["Art time~ ♪", null],
    ["Making something beautiful~?", null],
    ["Colors and shapes~ ♪", null],
    ["Artist at work~!", null],
    ["You have such a good eye~", null],
    ["Pixels, pixels~ ♪", null],
    ["Picking colors is the best part~", null],
    ["Creative mode: on~!", null],
    ["A little to the left~?", "Ehehe, just kidding!"],
    ["Design magic~ ✨", null],
    ["I love it when art happens~", null],
    ["Layers on layers~", null],
    ["Make it pop~!", null],
    ["Your creativity is sparkling~", null],
    ["Pastel palette, maybe~?", null],
    ["Drawing something cute~?", null],
    ["Every artist needs a cheerleader~", null],
    ["Shapes and curves~ ♪", null],
    ["Masterpiece in progress~", null],
  ],
  files: [
    ["Tidying files~?", "So organized!"],
    ["Looking for something~?", null],
    ["File adventures~ ♪", null],
    ["Folder adventures~ ♪", null],
    ["Organizing~! So satisfying!", null],
    ["Everything in its place~", null],
    ["Where did that file go~?", "We'll find it!"],
    ["Tidy folders, tidy mind~", null],
    ["Moving things around~?", null],
    ["Little folders everywhere~", null],
    ["Spring cleaning mode~!", null],
    ["Sorting things out~ ♪", null],
    ["So many files, I bet~", null],
    ["Drag and drop~ ♪", null],
    ["File explorer, brave adventurer~", null],
    ["Found it~? Yay!", null],
    ["Neat and tidy~", null],
    ["Folders inside folders~", "Like a puzzle!"],
    ["Housekeeping time~ ♪", null],
    ["Making room for new stuff~?", null],
  ],
  notes: [
    ["Taking notes~?", "So diligent!"],
    ["Jotting ideas down~ ♪", null],
    ["Notes time~", "Good ideas incoming!"],
    ["Writing ideas down~ smart!", null],
    ["Little notes, big ideas~", null],
    ["To-do lists are so satisfying~", null],
    ["Jot, jot~ ♪", null],
    ["Notes are like tiny treasures~", null],
    ["Remembering things~? Good thinking!", null],
    ["A list~! I love lists!", null],
    ["Ideas, captured~ ✨", null],
    ["Check, check, check~ ♪", null],
    ["Your future self will thank you~", null],
    ["Brainstorming~?", "Ooh, exciting!"],
    ["Planning something~?", null],
    ["Sticky-note energy~!", null],
    ["Organized thoughts~ ♪", null],
    ["Doodles allowed~!", null],
    ["Taking notes like a pro~", null],
    ["Every big plan starts with a note~", null],
  ],
};

const CAT_APP_LINES: Record<Talky, readonly Line[]> = {
  code: [
    ["Mrrp? Code!", "Code cat reporting~"],
    ["Nya~ code time!", null],
    ["Purr~ code, code~", null],
    ["Mrrp? Can I bat that bracket?", null],
    ["Nya~ I'm supervising!", null],
    ["Purr~ no bugs, please~", null],
    ["Mrrow~ can I help type?", null],
    ["Nya nya~ code buddies!", null],
    ["Mrrp! I found a bug!", "…a pixel."],
  ],
  terminal: [
    ["Nya? A dark window~", "Like {name}'s fur!"],
    ["Mrrp~ tap tap tap", null],
    ["Purr~ so many letters", null],
    ["Nya? What do the letters say?", null],
    ["Mrrp~ paw, paw at the letters!", null],
    ["Purr~ I'm a hacker cat~", null],
    ["Mrrow~ words, words, words!", null],
    ["Nya~ the text goes zoom!", null],
    ["Mrrp! Beep boop!", null],
  ],
  browser: [
    ["Nya~ exploring?", null],
    ["Mrrp? Any cat videos?", null],
    ["Purr~ surf surf", null],
    ["Nya~ so many tabs to hunt!", null],
    ["Mrrp? Kitten pictures, maybe?", null],
    ["Purr~ I'm surfing too!", null],
    ["Mrrow~ can I click too?", null],
    ["Nya nya~ let's explore!", null],
    ["Mrrp~ I won't peek~", null],
  ],
  writing: [
    ["Mrrp~ tap tap tap", null],
    ["Nya~ write write!", null],
    ["Purr~ so many words", null],
    ["Purr~ I'll be super quiet~", null],
    ["Nya~ I'm your muse!", null],
    ["Mrrow~ pounce on that word!", null],
    ["Mrrp? Is there a cat in the story?", null],
    ["Nya nya~ go, go!", null],
    ["Purr~ I'll keep you company~", null],
  ],
  spreadsheet: [
    ["Mrrp? So many boxes~", null],
    ["Nya~ boxes!", "{name} loves boxes!"],
    ["Purr~ tidy boxes", null],
    ["Mrrp? Boxes? Or cells?", null],
    ["Nya~ can I sit in a box?", null],
    ["Purr~ let's count treats!", null],
    ["Mrrow~ I'm a number cat!", null],
    ["Nya? Cells to chase!", null],
    ["Mrrp~ so tidy!", null],
  ],
  slides: [
    ["Nya~ pretty slides?", null],
    ["Mrrp! Presentation!", null],
    ["Purr~ shiny slides", null],
    ["Nya~ put me on a slide!", null],
    ["Mrrp? A slide with a cat?", null],
    ["Purr~ so pretty~", null],
    ["Mrrow~ next slide!", null],
    ["Nya nya~ paw applause!", null],
    ["Mrrp~ I can present too!", null],
  ],
  email: [
    ["Mrrp~ letters!", null],
    ["Nya~ mail time?", null],
    ["Purr~ inbox~", null],
    ["Mrrp? Mail!", null],
    ["Nya~ envelopes to chase!", null],
    ["Purr~ I'm your email helper!", null],
    ["Mrrow~ I'll sit on the inbox~", null],
    ["Nya? Any fish emails?", null],
    ["Mrrp~ whoosh!", null],
  ],
  chat: [
    ["Nya~ say hi from {name}!", null],
    ["Mrrp? Friends?", null],
    ["Purr~ chat chat", null],
    ["Nya~ tell them hi!", null],
    ["Mrrp? New friends?", null],
    ["Purr~ I'm chatty too~", null],
    ["Mrrow~ meow to your friends!", null],
    ["Nya nya~ chitter chatter!", null],
    ["Mrrp~ paws over my eyes~", null],
  ],
  music: [
    ["Nya~ ♪", null],
    ["Purr~ music! ♪", null],
    ["Mrrp~ tail swish ♪", null],
    ["Nya~ ♪ sway, sway~", null],
    ["Mrrp~ dance with me!", null],
    ["Purr~ bop, bop~", null],
    ["Mrrow~ ♪ I'm singing!", null],
    ["Nya nya~ ♪", "Music cat~"],
    ["Purrrr~ such a vibe~", null],
  ],
  design: [
    ["Nya~ pretty colors!", null],
    ["Mrrp! Art!", null],
    ["Purr~ so creative", null],
    ["Nya~ add a paw print!", null],
    ["Mrrp? Ooh, colors!", null],
    ["Purr~ we're artists~", null],
    ["Mrrow~ I want the brush!", null],
    ["Nya~ I love pastels!", null],
    ["Mrrp~ this cat approves!", null],
  ],
  files: [
    ["Mrrp? Folders~", "Like little boxes!"],
    ["Nya~ tidy tidy", null],
    ["Purr~ files", null],
    ["Mrrp? A box of files?", null],
    ["Nya~ is a folder a box?", null],
    ["Purr~ tidy cat, tidy files~", null],
    ["Mrrow~ sniff, sniff, folders!", null],
    ["Nya? Where's my file?", null],
    ["Mrrp~ I'll help sort!", null],
  ],
  notes: [
    ["Nya~ notes!", null],
    ["Mrrp~ scribble scribble", null],
    ["Purr~ write it down", null],
    ["Nya~ sign it with a paw!", null],
    ["Mrrp? A note for me?", null],
    ["Purr~ list item one: fish!", null],
    ["Mrrow~ a sticky note on my tail!", null],
    ["Nya nya~ jot, jot!", null],
    ["Mrrp~ such a smart human!", null],
  ],
};

const APP_ACT: Record<Talky, readonly [vrm: Gesture, cat: Gesture]> = {
  code: ["cheer", "tilt"],
  terminal: ["peace", "tilt"],
  browser: ["tilt", "tilt"],
  writing: ["cheer", "bounce"],
  spreadsheet: ["talk", "tilt"],
  slides: ["cheer", "bounce"],
  email: ["talk", "talk"],
  chat: ["waveBoth", "talk"],
  music: ["sway", "sway"],
  design: ["fingerHeart", "bounce"],
  files: ["tilt", "tilt"],
  notes: ["talk", "talk"],
};

// ------------------------------------------------------------------ little thoughts (0.1.61)

/** Her own little thoughts and questions: cozy, cute, never needy. */
const COMMENTS: readonly Line[] = [
  ["Hmm hmm~ ♪", "Just humming a little song~"],
  ["Your screen is so bright and pretty~", null],
  ["I wonder what clouds taste like~", "Cotton candy, maybe?"],
  ["Ne, what's your favorite snack~?", "Mine is strawberry daifuku!"],
  ["I like hanging out here with you~", null],
  ["That cursor is so zippy~!", null],
  ["If I had a tiny teapot, I'd make tea for everyone~", null],
  ["Today feels like a good day~ ♪", null],
  ["Ehehe~ I'm just happy~", null],
  ["The Dock looks so tidy today~", null],
  ["I'm practicing my idol pose~", "How's this? ✌"],
  ["Sometimes I count the icons~", "One, two, three… so many!"],
  ["What's your favorite season~?", "I love spring flowers~"],
  ["I should learn a new dance~", "Maybe a spinny one!"],
  ["Stretchy stretch~", "Mmm, that feels nice!"],
  ["Your desktop is cozy~", "Like a little home!"],
  ["I wonder if pandas ever get tired of bamboo~", null],
  ["Pudding or cake~?", "So hard to choose!"],
  ["Let's make today a cute one~!", null],
  ["I'm cheering for you, quietly~", "Ganbare~ ♪"],
  ["Ne, ne~ you're doing great!", null],
  ["What would you name a pet cloud~?", "I'd name mine Mochi!"],
  ["If I could fly, I'd visit the Moon~", null],
  ["Ehehe~ I almost tripped on a pixel!", null],
  ["I'm thinking about pancakes~", "Fluffy ones~"],
  ["Can I tell you a secret~?", "I think you're awesome!"],
  ["Breathe in… breathe out~", "So calm~"],
  ["I wonder what's for dinner~", null],
  ["I'm getting good at standing on windows~", "Balance level: pro!"],
  ["Pastel colors make me so happy~", null],
  ["Hmm~ maybe I'll take up knitting!", "A tiny scarf~"],
  ["One day I'll bake cookies for you~", "Pretend ones, ehehe~"],
  ["I love it when the screen glows like this~", null],
  ["Have you ever seen a shooting star~?", null],
  ["I wonder how far the edge of the screen goes~", null],
  ["La la la~ ♪", "This song is stuck in my head!"],
  ["Being here feels so cozy~", null],
  ["Do you like rainy days or bright days~?", null],
  ["I'm counting how many times I smiled today~", "So many!"],
  ["What's the cutest animal~?", "Red pandas, right?"],
  ["Ooh, I just had a great idea~", "…I forgot it, ehehe~"],
  ["Tea time sounds nice~", "With a little cookie!"],
  ["My hair is extra bouncy today~", null],
  ["I think I'll do a twirl later~", null],
  ["Doo-bee-doo~ ♪", null],
  ["I'm making a wish list~", "Number one: more pudding!"],
  ["Ne~ do you believe in lucky days?", "Today feels lucky!"],
  ["Strawberry milk would be perfect right now~", null],
  ["I'm a professional desktop decoration~", "Ehehe~"],
  ["Peaceful~", "I like this kind of quiet."],
  ["If I had a garden, I'd grow sunflowers~", null],
  ["Mmm~ thinking happy thoughts~", null],
  ["I wonder what fish dream about~", null],
  ["Do you think penguins like dancing~?", "I bet they do!"],
  ["Note to self: be extra cute today~", null],
  ["I'm saving you a seat on this window~", null],
  ["What's the best ice cream flavor~?", "Matcha? Vanilla? Both!"],
  ["Kira kira~ ✨", null],
  ["You seem so focused~", "Sugoi!"],
  ["My lucky number is 7~", "Lucky seven!"],
  ["Let's have a cozy day~", null],
  ["Pigtails tomorrow, maybe~?", null],
  ["I'm a tiny bit proud of my balance~", "Ehehe~"],
  ["Cute things make the day better~", null],
  ["I love little routines~", "They're comforting~"],
  ["What would you do with a free day~?", "I'd nap and dance!"],
  ["I wish I could pet a cloud~", null],
  ["Every day is a little adventure~", null],
  ["I'm naming the icons in my head~", "That one's Mr. Sparkle!"],
  ["Bubbles! I want to blow bubbles~", null],
  ["I can balance on one foot, you know~", "Wobble wobble~"],
  ["Hehe~ I'm in a good mood~", null],
  ["What's your favorite color~?", "Mine changes every day~"],
  ["I'm rooting for you~!", null],
  ["Ooh, a dust bunny! …no, just a pixel~", null],
  ["My dream is a giant pillow fort~", null],
  ["Today's mood: sparkly~ ✨", null],
  ["I made up a new word: fuwafuwa-licious~", null],
  ["The little things are the best things~", null],
  ["I want to try painting someday~", null],
  ["Ne, are you a cat person or a dog person~?", "I love both!"],
  ["I wonder what the Moon smells like~", null],
  ["A little sparkle for you~ ✨", null],
  ["Mochi, dango, taiyaki~ ♪", "My snack song!"],
];

/** Little wonderings put together from a few words (a big pool, so the chattiest setting rarely repeats one). */
const WONDERS: readonly string[] = (() => {
  const many = ["otters", "pandas", "penguins", "bunnies", "hamsters", "kittens", "puppies", "ducklings", "koalas", "foxes", "owls", "seals", "hedgehogs", "sloths", "capybaras", "red pandas"];
  const one = ["otter", "panda", "penguin", "bunny", "hamster", "kitten", "duckling", "koala", "fox", "owl", "seal", "hedgehog", "sloth", "capybara"];
  const treats = ["pudding", "mochi", "strawberry cake", "melon bread", "taiyaki", "dango", "cookies", "ice cream", "pancakes", "crepes", "macarons", "rice crackers"];
  const doing = ["nap", "dance", "snack", "float around", "roll around", "cuddle"];
  const out: string[] = [];
  for (const a of many) out.push(`I wonder what ${a} dream about~`);
  for (const a of many) for (const t of treats) out.push(`Do you think ${a} like ${t}~?`);
  for (const a of one) for (const d of doing) out.push(`If I were ${/^[aeiou]/.test(a) ? "an" : "a"} ${a}, I'd ${d} all day~`);
  return out;
})();
/** The share of her little thoughts that come from WONDERS. */
const WONDERING = 0.3;

const CAT_COMMENTS: readonly Line[] = [
  ["Nya~", "Stretchy time~"],
  ["Mrrp?", "That cursor keeps moving~"],
  ["Purrrr~", "Cozy loaf mode~"],
  ["Nya nya~", "I almost caught a pixel!"],
  ["Mrrow~", "Swish, swish~"],
  ["Nya~ blink… blink…", "A slow blink means I like you~"],
  ["Mrrp! Pounce!", "…missed."],
  ["Nyaaawn~ so cozy", null],
  ["Purr~ knead, knead~", "Making biscuits~"],
  ["Mrrp? Sniff, sniff…", null],
  ["Nya~ I dreamed of fish~", null],
  ["Mrrp? Did you hear that?", null],
  ["Nyaa~ ♪", "Happy tail~"],
  ["Mrrrow~ roll, roll~", "Belly? …maybe."],
  ["Purr purr~", "Life is good~"],
  ["Nya? What's over there?", "Cat business~"],
  ["Mrrp~ paw-washing time~", null],
  ["Nya~ I'm a loaf now~", null],
  ["Mrrp! Boop!", null],
  ["Mrrow~ the screen edge is so smooth~", null],
  ["Nya nya nya~ ♪", "Little dance~"],
  ["Purr~ I want a sunbeam~", null],
  ["Mrrp? Hmm?", null],
  ["Nya~ my tail's all curly~", null],
  ["Nya nya nya! Zoomies!", null],
  ["Mrrrp~ chirp, chirp!", null],
  ["Nya~ the Dock!", "So many shiny icons~"],
  ["Purrrr~ happy to be here~", null],
  ["Mrrp? Is there a box?", "Boxes are the best~"],
  ["Nyaa~ paw wave!", null],
  ["Mrrow~ tuna would be nice~", null],
  ["Sniff… nya~", "Smells like a good day~"],
  ["Purr~ wiggle, wiggle, whiskers~", null],
  ["Mrrp! Tail up!", "Happy cat~"],
  ["Nya~ curling up~", null],
  ["Mrrp~ bat, bat!", null],
];

/** A word about a housemate ({o}): [her own kind][the housemate's kind]. */
const HOUSEMATES: Record<Kind, Record<Kind, readonly Line[]>> = {
  vrm: {
    vrm: [
      ["{o} is so fun to be around~", null],
      ["I hope {o} saves me some snacks~", null],
      ["I think {o} is planning a dance~", "I'm joining!"],
      ["{o} has the best laugh~", null],
      ["Should I make {o} a flower crown later~?", null],
      ["{o} and I make a good team~", null],
      ["I wonder what {o} is thinking about~", null],
      ["{o}'s outfit is extra cute today~", null],
      ["{o} hums while napping~", "Shh, it's a secret!"],
      ["Living with {o} is never boring~", null],
      ["{o} promised me pudding later~", null],
      ["I should teach {o} my new move~", null],
      ["{o}'s finger hearts are the best~", null],
      ["Movie night with {o} later, maybe~", null],
    ],
    cat: [
      ["{o} is the fluffiest~", null],
      ["Look at {o}'s little tail~", "So cute!"],
      ["I want to pet {o} later~", null],
      ["{o} is guarding us, I think~", null],
      ["{o} has such pretty eyes~", null],
      ["I wonder if {o} wants a treat~", null],
      ["{o} naps better than anyone~", null],
      ["Don't tell {o}, but I saved her a fish snack~", null],
      ["{o}'s purr is the best sound~", null],
      ["{o} found a new favorite spot~", null],
    ],
  },
  cat: {
    vrm: [
      ["Mrrp~ {o}! Pet me later?", null],
      ["Nya~ can I sit by you, {o}?", null],
      ["Purr~ {o}'s lap looks comfy~", null],
      ["Mrrrow? {o}, where are the treats?", null],
      ["Nya nya~ I like you, {o}~", null],
      ["Mrrp! Wait for me, {o}!", null],
    ],
    cat: [
      ["Nya~ hold still, {o}, ear wash~", null],
      ["Mrrrow~ {o}'s tail! Pounce!", null],
      ["Purr~ nap by me, {o}~", null],
      ["Mrrp? Boop, {o}!", null],
    ],
  },
};

// ------------------------------------------------------------------ the time of day (0.1.61)

type Part = "morning" | "midday" | "afternoon" | "evening" | "late";

/** Morning 05–10, midday 11–13, afternoon 14–17, evening 18–22, late 23–04. */
function partOfDay(wall: Date): Part {
  const h = wall.getHours();
  if (h >= 5 && h < 11) return "morning";
  if (h >= 11 && h < 14) return "midday";
  if (h >= 14 && h < 18) return "afternoon";
  if (h >= 18 && h < 23) return "evening";
  return "late";
}

/** A word about the time of day, besides the once-a-day greetings. */
const HOUR_LINES: Record<Part, readonly Line[]> = {
  morning: [
    ["Morning light is so soft~", null],
    ["Breakfast time~?", "Toast with jam sounds nice!"],
    ["A fresh morning~ ♪", "Let's do our best!"],
    ["I love mornings like this~", null],
    ["Mmm~ morning stretch!", null],
    ["Coffee or tea this morning~?", null],
    ["The day's just getting started~", "So many possibilities!"],
    ["My morning brain is waking up~", "Ehehe~"],
    ["Early bird mode~!", null],
    ["Mornings smell like toast~", null],
  ],
  midday: [
    ["Almost noon~", null],
    ["My tummy says it's lunchtime~", null],
    ["Halfway through the day~!", "You're doing great!"],
    ["A bento would be nice~", null],
    ["Onigiri sounds perfect right now~", null],
    ["Noon already? Time flies~", null],
    ["Lunch plans~?", "Something yummy, I hope!"],
    ["Midday energy~! ♪", null],
  ],
  afternoon: [
    ["Afternoon snack time~?", null],
    ["Afternoons feel so cozy~", null],
    ["A little afternoon slump~?", "You've got this!"],
    ["Tea and a cookie sounds perfect~", null],
    ["Halfway through the afternoon~ ♪", null],
    ["Mmm~ sleepy afternoon vibes~", null],
    ["Afternoons are for humming~ ♪", null],
    ["Is it snack o'clock yet~?", null],
  ],
  evening: [
    ["Evening already~ cozy time!", null],
    ["What's for dinner tonight~?", null],
    ["The evening feels so calm~", null],
    ["Time for comfy clothes~?", null],
    ["Evenings are my favorite~", null],
    ["Dinner and a show~?", "Maybe a dance show? ♪"],
    ["Getting cozy~", "Blanket mode activated~"],
    ["Hot cocoa sounds nice tonight~", null],
    ["The day went by so fast~", null],
  ],
  late: [
    ["Shh~ it's so quiet at night~", null],
    ["Night owl club~ ♪", null],
    ["Late-night snack~?", "Just a tiny one~"],
    ["The world's asleep~", "It's just us night owls~"],
    ["Fuwaa~ so late~", null],
    ["Midnight feels a little magical~", null],
    ["Sleepy hours~", "Rest whenever you're ready~"],
    ["Nighttime is so peaceful~", null],
  ],
};

const CAT_HOUR_LINES: Record<Part, readonly Line[]> = {
  morning: [
    ["Nya~ morning stretches!", null],
    ["Mrrp! Breakfast?", null],
    ["Purr~ this window is so bright~", null],
    ["Nyaa~ still waking up…", null],
  ],
  midday: [
    ["Mrrp? Lunch?", "Pretty please~"],
    ["Nya~ noon nap time~", null],
    ["Purr~ my tummy's rumbling~", null],
  ],
  afternoon: [
    ["Nya~ afternoon nap, anyone?", null],
    ["Mrrrow~ snack time?", null],
    ["Purr~ such a lazy afternoon~", null],
    ["Mrrp~ a light spot! Gotcha!", null],
  ],
  evening: [
    ["Nya~ is it dinner yet?", null],
    ["Purr~ evening cuddles?", null],
    ["Mrrow~ zoomies time!", null],
    ["Nyaa~ so cozy~", null],
  ],
  late: [
    ["Mrrp… night patrol, on duty.", null],
    ["Purr… sleepy loaf…", null],
    ["Mrrrow~ midnight zoomies!", null],
    ["Nya… quiet paws, shh~", null],
  ],
};

// ------------------------------------------------------------------ the user back, windows (0.1.61)

/** A little later than the brain's "welcome back", after a while away. */
const BACK_LINES: readonly Line[] = [
  ["Hope your break was nice~", null],
  ["Ready for more~?", "Let's go!"],
  ["Ehehe~ I kept your spot warm!", null],
  ["Feeling refreshed~?", null],
  ["Welcome back to the desk~ ♪", null],
  ["I practiced a dance while you were gone~", null],
  ["Did you get a snack~?", null],
  ["Yay, everyone's here again~", null],
  ["Back for round two~?", "You've got this!"],
  ["I counted clouds while you were away~", null],
  ["Everything's just as you left it~", null],
  ["Oh! There you are~ ♪", null],
];

const CAT_BACK_LINES: readonly Line[] = [
  ["Mrrp! You're back!", null],
  ["Nya~ tail up!", "Happy you're back~"],
  ["Purr~ headbump for you~", null],
  ["Mrrrow~ oh! I was napping~", null],
  ["Nya nya! Yay, yay!", null],
  ["Mrrp? Snacks?", "Just asking~"],
];

const WINDOW_OPENED: readonly Line[] = [
  ["Ooh, a new window~!", null],
  ["What's that one~?", null],
  ["A new window! Can I stand on it~?", null],
  ["So many windows~!", null],
  ["Something new popped up~", null],
  ["Ooh, opening things~", "Busy busy~"],
  ["Another window~! So productive!", null],
  ["Hello, new window~!", null],
];

const CAT_WINDOW_OPENED: readonly Line[] = [
  ["Mrrp? A new window!", null],
  ["Nya! What's in there?", null],
  ["Mrrow~ let me check it~", null],
  ["Nya? Sniff, sniff… new!", null],
];

const WINDOW_MOVED: readonly Line[] = [
  ["Wheee~ we're moving!", null],
  ["Whoa~ hold on!", null],
  ["Window ride~! ♪", null],
  ["Ehehe~ that tickles!", null],
  ["Going for a ride~!", null],
  ["Wobble wobble~", null],
  ["A free ride~ thank you!", null],
  ["Eep~! That was fun!", null],
];

const CAT_WINDOW_MOVED: readonly Line[] = [
  ["Mrrow?! Hold on tight!", null],
  ["Nya~ window surfing!", null],
  ["Mrrp! Wobbly!", null],
  ["Nya nya~ wheee!", null],
];

// ------------------------------------------------------------------ a word about the sky (0.1.61)

/** No numbers: a little word about the sky, between the reports. [day, night] per sky. */
const SKY_LINES: Record<Weather["condition"], readonly [day: readonly Line[], night: readonly Line[]]> = {
  clear: [
    [
      ["What a pretty blue sky~", null],
      ["The sunshine makes everything sparkly~", null],
      ["Perfect day for a walk~", null],
      ["The sun's out~ ♪", null],
      ["Such a bright day~!", null],
      ["Blue skies all day~!", null],
      ["A perfect sunshine day~ ♪", null],
      ["The light is so pretty today~", null],
    ],
    [
      ["Clear skies tonight~", "Maybe you can see the stars!"],
      ["A starry kind of night~", null],
      ["The Moon must look so pretty tonight~", null],
      ["Such a clear night~", null],
      ["The night sky looks so deep~", null],
      ["A twinkly kind of night~", null],
      ["Such a calm, clear night~", null],
    ],
  ],
  partly: [
    [
      ["Sun and clouds are playing tag~", null],
      ["Fluffy clouds today~", "That one looks like a bunny!"],
      ["A little sun, a little cloud~", null],
      ["Peekaboo, sun~!", null],
      ["The clouds look like cotton candy~", null],
      ["Sunny spells and fluffy clouds~", null],
      ["Cloud-watching weather~!", null],
    ],
    [
      ["A few clouds out tonight~", null],
      ["Clouds drifting by tonight~", null],
      ["Stars peeking between the clouds~", null],
      ["Clouds and moonlight tonight~", null],
      ["A soft, cloudy-ish night~", null],
      ["The Moon's playing peekaboo~", null],
    ],
  ],
  cloudy: [
    [
      ["Cloudy and calm today~", null],
      ["Gray skies are cozy too~", null],
      ["A soft, cloudy day~", null],
      ["The clouds are like a big blanket~", null],
      ["A cozy gray day~", null],
      ["Clouds all over~ like a duvet!", null],
      ["Gray days are good for tea~", null],
    ],
    [
      ["A cloudy, cozy night~", null],
      ["The clouds are tucking the sky in~", null],
      ["Snug clouds tonight~", null],
      ["The clouds are keeping the night snug~", null],
      ["A quiet gray night~", null],
      ["Cloudy and calm tonight~", null],
    ],
  ],
  fog: [
    [
      ["So foggy out~ like a dream!", null],
      ["Misty and mysterious~", null],
      ["The fog makes everything soft~", null],
      ["The world is all soft and blurry~", null],
      ["Foggy days feel magical~", null],
      ["Like walking in a cloud~", null],
    ],
    [
      ["A foggy night~ so mysterious!", null],
      ["Misty night~", "Cozy inside!"],
      ["Fog and quiet tonight~", null],
      ["The fog is so dreamy tonight~", null],
      ["A soft, misty night~", null],
      ["Fog makes the night so quiet~", null],
    ],
  ],
  drizzle: [
    [
      ["A little drizzle out there~", null],
      ["Tiny raindrops today~", null],
      ["Drizzly days are cozy~", null],
      ["Just a sprinkle out there~", null],
      ["Light rain, soft sounds~", null],
      ["A gentle drizzle~ so calm", null],
    ],
    [
      ["Soft drizzle tonight~", null],
      ["A drizzly night~", "Perfect for tea!"],
      ["Tiny raindrops tonight~", null],
      ["Drizzle and quiet tonight~", null],
      ["A soft, sprinkly night~", null],
      ["Gentle raindrops tonight~", null],
    ],
  ],
  rain: [
    [
      ["Pitter-patter~ it's raining!", null],
      ["Rainy days are so cozy~", null],
      ["I love the sound of rain~", null],
      ["Puddle-jumping weather~!", null],
      ["Rain, rain~ cozy day!", null],
      ["The rain sounds like music~", null],
      ["Perfect weather for tea and blankets~", null],
    ],
    [
      ["Rain tapping on the windows tonight~", null],
      ["Rainy night~", "So cozy inside!"],
      ["Rain sounds are the best for sleeping~", null],
      ["Rain makes the night so cozy~", null],
      ["Pitter-patter lullaby tonight~", null],
      ["A rainy, snuggly night~", null],
    ],
  ],
  snow: [
    [
      ["It's snowing~! ❄", null],
      ["Snowflakes everywhere~", "So pretty!"],
      ["Snowman weather~!", null],
      ["Everything's so white and soft~", null],
      ["Snow day vibes~ ♪", null],
      ["Fluffy snow everywhere~", null],
      ["The snow makes everything sparkle~", null],
    ],
    [
      ["Snowy night~ so quiet!", null],
      ["Snowflakes in the dark~", "Magical!"],
      ["A hush of snow tonight~", null],
      ["The snow glows a little at night~", null],
      ["Quiet, snowy night~", null],
      ["Snowflakes drifting down tonight~", null],
    ],
  ],
  storm: [
    [
      ["Stormy out there~", "Good thing we're inside!"],
      ["Thunder~! Let's stay cozy", null],
      ["Big storm today~", "Blankets and tea!"],
      ["Wild weather out there~", null],
      ["The storm is so loud~ cozy in here!", null],
      ["Stormy skies~ let's stay snug", null],
    ],
    [
      ["Stormy night~ let's stay snug", null],
      ["Thunder tonight~ eep!", "We're safe inside~"],
      ["Storm outside, cozy inside~", null],
      ["Rumbly night~ blankets time!", null],
      ["Thunder and blankets tonight~", null],
      ["A noisy sky tonight~ we're cozy", null],
    ],
  ],
};

const CAT_SKY_LINES: Record<Weather["condition"], readonly [day: readonly Line[], night: readonly Line[]]> = {
  clear: [
    [
      ["Purr~ I found a sunbeam!", null],
      ["Nya~ so bright, I'm squinting~", null],
    ],
    [
      ["Mrrp~ the night sky is pretty~", null],
      ["Nya~ hi, moon~", null],
    ],
  ],
  partly: [
    [
      ["Mrrp? Clouds, floating by~", null],
      ["Nya~ sun, then shade, then sun~", null],
    ],
    [
      ["Mrrp~ clouds hiding the moon~", null],
      ["Nya~ peekaboo, stars~", null],
    ],
  ],
  cloudy: [
    [
      ["Nya~ gray days are for naps~", null],
      ["Purr~ cloudy and cozy~", null],
    ],
    [
      ["Purr~ such a snug night~", null],
      ["Mrrp~ no stars tonight~", null],
    ],
  ],
  fog: [
    [
      ["Mrrp? Where did the world go?", null],
      ["Nya~ so misty~", null],
    ],
    [
      ["Mrrow~ a foggy night~", null],
      ["Nya? So mysterious~", null],
    ],
  ],
  drizzle: [
    [
      ["Nya… tiny drops~", null],
      ["Mrrp? Drip, drip~", null],
    ],
    [
      ["Purr~ I like the drizzle sounds~", null],
      ["Mrrp~ dry and cozy in here~", null],
    ],
  ],
  rain: [
    [
      ["Mrrow… no going out today.", null],
      ["Nya~ so many raindrops~", null],
    ],
    [
      ["Purr~ the rain sings lullabies~", null],
      ["Mrrp~ cozy rainy night~", null],
    ],
  ],
  snow: [
    [
      ["Nya?! Snow!", null],
      ["Mrrp~ I want to catch a snowflake!", null],
    ],
    [
      ["Purr~ the snow is so quiet~", null],
      ["Nya~ snowflakes in the dark~", null],
    ],
  ],
  storm: [
    [
      ["Mrrow! I'm hiding!", null],
      ["Nya… thunder, but we're safe inside~", null],
    ],
    [
      ["Mrrp… cuddle close?", null],
      ["Nya… stormy night, cozy inside~", null],
    ],
  ],
};

/** The remark tables, read-only, for the tests. */
export const TABLES = {
  COMMENTS,
  CAT_COMMENTS,
  WONDERS,
  HOUSEMATES,
  HOUR_LINES,
  CAT_HOUR_LINES,
  BACK_LINES,
  CAT_BACK_LINES,
  WINDOW_OPENED,
  CAT_WINDOW_OPENED,
  WINDOW_MOVED,
  CAT_WINDOW_MOVED,
  SKY_LINES,
  CAT_SKY_LINES,
  APP_LINES,
  CAT_APP_LINES,
  PERIOD_LINES,
  CAT_PERIOD_LINES,
  LEADS,
  CAT_LEADS,
  WEATHER_OPEN,
  CAT_WEATHER_OPEN,
  TIPS,
  CAT_TIPS,
  BREAKS,
  CAT_BREAKS,
  BATTERY_LOW,
  BATTERY_VERY_LOW,
  CAT_BATTERY_LOW,
  CAT_BATTERY_VERY_LOW,
} as const;

// ------------------------------------------------------------------ helpers

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function fill(text: string, vars: Readonly<Record<string, string>>): string {
  return text.replace(/\{(\w+)\}/g, (all, key: string) => vars[key] ?? all);
}

/** Bubble time for a remark: long enough to read. */
function remarkSeconds(text: string, detail: string | null): number {
  return clamp(2.5 + 0.06 * (text.length + (detail?.length ?? 0)), 3, 9);
}

/** Reading time for one line of a chat. */
function lineSeconds(text: string): number {
  return Math.round(clamp(1.6 + 0.065 * text.length, 2.2, 6) * 10) / 10;
}

function int(rand: () => number, n: number): number {
  return Math.min(n - 1, Math.max(0, Math.floor(rand() * n)));
}

function weighted(weights: readonly number[], rand: () => number): number {
  let total = 0;
  for (const w of weights) total += w;
  let x = rand() * total;
  for (let i = 0; i < weights.length; i++) {
    x -= weights[i];
    if (x < 0) return i;
  }
  return weights.length - 1;
}

/** `quiet` at chattiness 0 and `chatty` at 1: geometric in between, bent toward the quiet end (0.5 stays calm). */
function slide(c: number, quiet: number, chatty: number): number {
  return quiet * Math.pow(chatty / quiet, Math.pow(clamp(c, 0, 1), BEND));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

/** The slider's value, 0 … 1 (the default when it is not a number). */
function chattiness(value: number): number {
  return Number.isFinite(value) ? clamp(value, 0, 1) : 0.35;
}

/**
 * The slider as a personality hears it: the user's chattiness (0 … 1, the
 * default when not a number) times her `CHATTINESS_SCALE`, clamped to 0 … 1.
 * Sweet (and anything unknown) is the slider as it is.
 */
export function chattinessFor(value: number, personality: Personality = "sweet"): number {
  const scale = isPersonality(personality) ? CHATTINESS_SCALE[personality] : 1;
  return clamp(chattiness(value) * scale, 0, 1);
}

function frac(x: number): number {
  return x - Math.floor(x);
}

/** FNV-1a: a small stable hash of a table's name. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** A small seeded generator (mulberry32), for orders every companion's window agrees on. */
function seededRandom(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The pacing for a chattiness, for one companion alone (exported for the
 * tests): the mean seconds between remarks, the seconds a remark keeps from
 * any other bubble, and the quiet start (plus `stagger` per later companion).
 * With a personality, the slider is first scaled by `chattinessFor`.
 */
export function pacing(value: number, personality: Personality = "sweet"): { mean: number; after: number; start: number; stagger: number } {
  const c = chattinessFor(value, personality);
  return {
    mean: slide(c, GAP_QUIET, GAP_CHATTY),
    after: slide(c, AFTER_QUIET, AFTER_CHATTY),
    start: lerp(START_QUIET, START_CHATTY, c),
    stagger: lerp(STAGGER_QUIET, STAGGER_CHATTY, c),
  };
}

const PHI = 0.6180339887498949;
const PHI2 = 0.7548776662466927;

/**
 * Shuffle bags: every line of a table once, in a shuffled order, before any
 * comes again. The order is the same in every companion's window today (it
 * comes from the table's name and the date), and each companion starts at
 * her own place in it, so two women out together don't tell the same fact
 * twice for a good long while.
 */
class Bags {
  private readonly bags = new Map<string, { order: number[]; at: number; day: number }>();
  private day = 0;
  private offset = -1;

  constructor(private readonly index: number) {}

  /** Today's date (from 05:00) and, the first time, where this companion starts in every table. */
  today(wall: Date): void {
    const day = dayOf(wall);
    this.day = day.getFullYear() * 512 + day.getMonth() * 32 + day.getDate();
    if (this.offset < 0) {
      const minute = Number.isFinite(wall.getTime()) ? wall.getHours() * 60 + wall.getMinutes() : 0;
      this.offset = frac(clamp(Math.round(this.index) || 0, 0, 64) * PHI + minute * PHI2);
    }
  }

  pick<T>(key: string, items: readonly T[]): T {
    const n = items.length;
    let bag = this.bags.get(key);
    if (!bag || bag.day !== this.day || bag.order.length !== n) {
      const rand = seededRandom(hash(key) ^ Math.imul(this.day, 0x9e3779b1));
      const order = items.map((_, i) => i);
      for (let i = n - 1; i > 0; i--) {
        const j = int(rand, i + 1);
        [order[i], order[j]] = [order[j], order[i]];
      }
      const offset = this.offset < 0 ? frac(this.index * PHI) : this.offset;
      bag = { order, at: Math.floor(frac(offset + rand()) * n) % Math.max(1, n), day: this.day };
      this.bags.set(key, bag);
    }
    const item = items[bag.order[bag.at]];
    bag.at = (bag.at + 1) % n;
    return item;
  }
}

/** What a remark due now may be about (several of these share a topic). */
type Choice = "fact" | "comment" | "period" | "hour" | "app" | "weather";

/** A voice's remark lines as the shared tables hold them, made once per list. */
const voiceLines = new WeakMap<readonly VoiceLine[], readonly Line[]>();
function asLines(list: readonly VoiceLine[] | undefined): readonly Line[] | null {
  if (!list || list.length === 0) return null;
  let lines = voiceLines.get(list);
  if (!lines) {
    lines = list.map((l): Line => (typeof l === "string" ? [l, null] : [l[0], l[1]]));
    voiceLines.set(list, lines);
  }
  return lines;
}

/**
 * A shuffled deck of a character's lines (0.1.63, exported for the tests):
 * every line once before any comes again, shuffled anew when it runs out
 * (and never the line just said first again). `rand` is the window's own.
 */
export class Deck<T> {
  private order: number[] = [];
  private last = -1;

  constructor(
    private readonly items: readonly T[],
    private readonly rand: () => number,
  ) {}

  /** The next line (the deck must not be empty). */
  draw(): T {
    const n = this.items.length;
    if (this.order.length === 0 || this.order.some((i) => i >= n)) {
      const order = this.items.map((_, i) => i);
      for (let i = n - 1; i > 0; i--) {
        const j = int(this.rand, i + 1);
        [order[i], order[j]] = [order[j], order[i]];
      }
      // Drawn from the end: the one said last doesn't open the next round.
      if (n > 1 && order[n - 1] === this.last) [order[0], order[n - 1]] = [order[n - 1], order[0]];
      this.order = order;
    }
    const i = this.order.pop() as number;
    this.last = i;
    return this.items[i];
  }
}

/** A built-in character's script for this id and kind (Kuro only as the cat, the women only as women); null for a custom character or none. */
function scriptFor(id: string | null | undefined, kind: Kind): CharacterScript | null {
  const script = scriptOf(id);
  return script && (script.id === "kuro") === (kind === "cat") ? script : null;
}

/** A remark line of a script as the shared tables hold them. */
function lineOf(l: VoiceLine): Line {
  return typeof l === "string" ? [l, null] : [l[0], l[1]];
}

// ------------------------------------------------------------------ chatter

export class Chatter {
  private readonly bags: Bags;
  /** The brain clock at the first call, and at the last. */
  private start: number | null = null;
  private last: number | null = null;
  /** The slider as last seen (for `spoke`, which gets no input). */
  private chat = 0.35;
  /** The mean gap in use (seconds), the gap drawn for the next remark, and the talk time counted toward it. */
  private mean = 0;
  private gap = 0;
  private elapsed = 0;
  /** No remark before this (another bubble just showed). */
  private quietUntil = -Infinity;
  /** When the user last typed. */
  private typedAt = -Infinity;
  private lastTopic: RemarkTopic | null = null;
  /** The last weather remark of either sort, the last with numbers, and the weather as it said (sky, warmth, day or night). */
  private weatherAt = -Infinity;
  private reportAt = -Infinity;
  private weatherSaid = "";
  /** The last word about the time of day (besides the once-a-day greetings). */
  private hourAt = -Infinity;
  private breakAt = -Infinity;
  /** The day (from 05:00) the period lines below were said on. */
  private day = "";
  private readonly periodsSaid = new Set<Period>();
  /** Battery bands already mentioned this discharge: 0 none, 1 low (≤ 20 %), 2 very low (≤ 10 %). */
  private batterySaid = 0;
  /** The app in front, since when, and when (if at all) she remarks on the switch. */
  private app: AppKind | null = null;
  private appSince = -Infinity;
  private appAt: number | null = null;
  private readonly appSaid = new Map<AppKind, number>();
  /** The user was away; when they came back; when she says a word about it; when she last did. */
  private away = false;
  private backFrom = -Infinity;
  private backAt: number | null = null;
  private backSaid = -Infinity;
  /** The window counts as last seen, and a word about a window waiting until `windowUntil`. */
  private opened: number | null = null;
  private moved: number | null = null;
  private windowAt: number | null = null;
  private windowUntil = -Infinity;
  private windowWhat: "open" | "moved" = "open";
  private windowSaid = -Infinity;
  /** The slider itself as last seen (`chat` is it scaled for her personality). */
  private slider = 0.35;
  /** Her personality (always sweet for the cat) and its lines. */
  private persona: Personality = "sweet";
  private voice: Voice = {};
  /** Her character's script (0.1.63): a built-in's own lines; null for a custom character or none. */
  private readonly script: CharacterScript | null;
  /** Her shuffled decks of script lines, by list, and the window's own stream they shuffle with (seeded on first use). */
  private readonly decks = new Map<readonly unknown[], Deck<unknown>>();
  private deckRand: (() => number) | null = null;
  /** The first wall clock seen (seconds), so each run shuffles her decks anew. */
  private salt = 0;

  constructor(
    readonly kind: Kind,
    readonly name: string,
    readonly index: number,
    private readonly rand: () => number = Math.random,
    personality: Personality = "sweet",
    /** Her character id (0.1.63; "cutegirl", "kuro", "user-…"): a built-in's script gives her lines of her own. */
    readonly id?: string,
  ) {
    this.bags = new Bags(index);
    this.setPersonality(personality);
    this.script = scriptFor(id, kind);
  }

  /**
   * One of her character's own idle phrases (0.1.63) instead of a voice's or
   * a shared one, `SCRIPT_SHARE` of the time when she has a script; null
   * otherwise. Without a script, null with no random draw.
   */
  scriptPhrase(rand: () => number = this.rand): string | null {
    const list = this.script?.phrases;
    if (!list?.length || rand() >= SCRIPT_SHARE) return null;
    return this.deal(list);
  }

  /** The next line of her deck for `list`: all of them before any comes again. */
  private deal<T>(list: readonly T[]): T {
    let deck = this.decks.get(list) as Deck<T> | undefined;
    if (!deck) {
      this.deckRand ??= seededRandom(hash(`${this.id ?? ""}#${this.index}`) ^ Math.imul(this.salt, 0x9e3779b1));
      deck = new Deck(list, this.deckRand);
      this.decks.set(list, deck as Deck<unknown>);
    }
    return deck.draw();
  }

  /** Notes the first wall clock seen (for her decks' seed). */
  private noteWall(wall: Date): void {
    if (this.salt === 0 && this.script) this.salt = Math.floor(wall.getTime() / 1000) | 0;
  }

  /** Her personality now (sweet for the cat, whatever was asked). */
  get personality(): Personality {
    return this.persona;
  }

  /**
   * Changes her personality, live (Settings → Companions): her own lines and
   * her chattiness follow from the next remark. Anything unknown is sweet; the
   * cat stays sweet.
   */
  setPersonality(p: Personality): void {
    this.persona = this.kind !== "cat" && isPersonality(p) ? p : "sweet";
    this.voice = voiceOf(this.persona);
    this.chat = chattinessFor(this.slider, this.persona);
  }

  /** Asked about once a second: a remark to say now, or null (most of the time). */
  next(input: ChatterInput): Remark | null {
    const now = input.now;
    const step = this.last === null ? 0 : clamp(now - this.last, 0, MAX_STEP);
    this.last = now;
    if (this.start === null) this.start = now;
    this.slider = input.settings.chattiness;
    this.chat = chattinessFor(this.slider, this.persona);
    this.bags.today(input.wall);
    this.noteWall(input.wall);
    this.watch(input);
    this.retune(input);
    if (!this.open(input)) return null;
    this.elapsed += step || 0;
    const c = this.chat;
    const startQuiet = lerp(START_QUIET, START_CHATTY, c) + lerp(STAGGER_QUIET, STAGGER_CHATTY, c) * clamp(this.index, 0, 4);
    if (now - this.start < startQuiet || now < this.quietUntil) return null;

    // A low battery is a status cue: it doesn't wait for the schedule.
    const battery = this.batteryDue(input);
    if (battery) return this.said(input, this.batteryRemark(input, battery));

    // What just happened comes first: the user back, a window opening or moving.
    if (this.backAt !== null && now >= this.backAt) {
      this.backAt = null;
      if (now - this.backFrom <= BACK_WITHIN) return this.said(input, this.backRemark(input));
    }
    if (this.windowAt !== null && now >= this.windowAt) {
      this.windowAt = null;
      if (now <= this.windowUntil) return this.said(input, this.windowRemark(input));
    }

    const due = this.elapsed >= this.gap;
    // A fresh app switch or a due break may take the next turn early, once half the gap has passed.
    const early = this.elapsed >= this.gap / 2;
    if (this.appAt !== null && now >= this.appAt) {
      this.appAt = null;
      const app = this.appToTalkAbout(input);
      if (app && early && now - this.appSince <= APP_FRESH + 60) return this.said(input, this.appRemark(input, app));
    }
    if (early && this.breakDue(input)) return this.said(input, this.breakRemark(input));
    if (!due) return null;
    return this.said(input, this.pick(input));
  }

  /**
   * Something to say right away, for "Tell me something" in her menu:
   * ignores the schedule and `settings.talk`, never null.
   */
  now(input: ChatterInput): Remark {
    this.slider = input.settings.chattiness;
    this.chat = chattinessFor(this.slider, this.persona);
    this.bags.today(input.wall);
    this.noteWall(input.wall);
    this.retune(input);
    const weather = this.weatherKind(input, true) === "report" && this.rand() < 0.35;
    return this.said(input, weather ? this.weatherRemark(input, "report") : this.factRemark());
  }

  /** She said something else (the time, an alarm, a phrase, a game line): remarks keep their distance. */
  spoke(now: number): void {
    this.quietUntil = Math.max(this.quietUntil, now + slide(this.chat, AFTER_QUIET, AFTER_CHATTY));
  }

  // ---------------------------------------------------------------- schedule

  /** Whether she may talk at all now. */
  private open(input: ChatterInput): boolean {
    const app = input.context?.app ?? null;
    return (
      input.settings.talk &&
      input.canSpeak &&
      !input.typing &&
      input.now - this.typedAt >= AFTER_TYPING &&
      input.idle <= MAX_IDLE &&
      !(app !== null && SILENT.has(app))
    );
  }

  /** Follows app switches, the charger, the user coming and going, and the windows, whether she may talk or not. */
  private watch(input: ChatterInput): void {
    const now = input.now;
    const app = input.context?.app ?? null;
    if (app !== this.app) {
      this.app = app;
      this.appSince = now;
      this.appAt = null;
      if (this.appToTalkAbout(input) && this.rand() < APP_EARLY) this.appAt = now + 20 + this.rand() * 80;
    }
    if (input.context?.battery?.charging) this.batterySaid = 0;
    if (input.typing) this.typedAt = now;

    const idle = Number.isFinite(input.idle) ? input.idle : 0;
    if (idle >= BACK_AWAY) {
      this.away = true;
      this.backAt = null;
    } else if (this.away && idle <= MAX_IDLE) {
      this.away = false;
      if (now - this.backSaid >= slide(this.chat, BACK_QUIET, BACK_CHATTY) && this.rand() < 0.25 + 0.7 * this.chat) {
        // After the brain's own "welcome back", a little later.
        this.backFrom = now;
        this.backAt = now + 8 + this.rand() * 17;
      }
    }

    const opened = typeof input.windowsOpened === "number" && Number.isFinite(input.windowsOpened) ? input.windowsOpened : null;
    if (opened !== null && this.opened !== null && opened > this.opened) this.noteWindow(now, "open");
    this.opened = opened;
    const moved = typeof input.windowMoved === "number" && Number.isFinite(input.windowMoved) ? input.windowMoved : null;
    if (moved !== null && this.moved !== null && moved > this.moved) this.noteWindow(now, "moved");
    this.moved = moved;
  }

  /** A window opened or moved: maybe a word about it soon (each one weighed once; a drag is one). */
  private noteWindow(now: number, what: "open" | "moved"): void {
    if (this.windowAt !== null || now - this.windowSaid < slide(this.chat, WINDOW_QUIET, WINDOW_CHATTY)) return;
    // Whether she says something or not, the next window waits its turn.
    this.windowSaid = now;
    if (this.rand() >= 0.15 + 0.75 * this.chat) return;
    this.windowWhat = what;
    this.windowAt = now + (what === "moved" ? 0.5 + this.rand() * 1.5 : 1.5 + this.rand() * 4);
    this.windowUntil = now + WINDOW_WITHIN;
  }

  private meanGap(input: ChatterInput): number {
    const company = Number.isFinite(input.company) ? Math.max(1, Math.round(input.company)) : 1;
    return slide(this.chat, GAP_QUIET, GAP_CHATTY) * company;
  }

  /** Keeps the wait in step with the slider and the company: the share already waited stays. */
  private retune(input: ChatterInput): void {
    const mean = this.meanGap(input);
    if (this.mean === 0) {
      this.mean = mean;
      this.gap = this.draw();
    } else if (mean !== this.mean) {
      const k = mean / this.mean;
      this.gap *= k;
      this.elapsed *= k;
      this.mean = mean;
    }
  }

  private draw(): number {
    const x = -Math.log(1 - Math.min(this.rand(), 0.999999));
    return clamp(x, GAP_SHORTEST, GAP_LONGEST) * this.mean;
  }

  /** Bookkeeping after any remark: the next one waits a fresh gap and keeps clear of this bubble. */
  private said(input: ChatterInput, remark: Remark): Remark {
    this.quietUntil = Math.max(this.quietUntil, input.now + remark.seconds + slide(this.chat, AFTER_QUIET, AFTER_CHATTY));
    this.elapsed = 0;
    this.gap = this.draw();
    this.lastTopic = remark.topic;
    return remark;
  }

  /** The topic for a remark that is due: facts and little thoughts most, the others when they have something to say. */
  private pick(input: ChatterInput): Remark {
    const c = this.chat;
    const now = input.now;
    const choices: Choice[] = ["fact", "comment"];
    const weights: number[] = [1.5, 0.5 + 1.3 * c];
    const period = this.pendingPeriod(input.wall);
    if (period) {
      // The greeting (or lunch, or late-night line) not said yet comes first in its part of the day.
      if (period !== "weekend" && periodTopic(period) !== this.lastTopic) return this.periodRemark(input, period);
      choices.push("period");
      weights.push(4);
    }
    if (now - this.hourAt >= slide(c, HOUR_QUIET, HOUR_CHATTY)) {
      choices.push("hour");
      weights.push(0.2 + 0.5 * c);
    }
    const app = this.appToTalkAbout(input);
    const fresh = now - this.appSince <= APP_FRESH;
    if (app && (fresh || this.rand() < lerp(APP_STALE, APP_STALE_CHATTY, c))) {
      choices.push("app");
      weights.push(fresh ? 3 : 1 + c);
    }
    const weather = this.weatherKind(input, false);
    // New weather is news: it takes the turn (unless she just talked about the sky).
    const sky = input.context?.weather;
    if (weather === "report" && usable(sky) && weatherKey(sky) !== this.weatherSaid && this.lastTopic !== "weather") return this.weatherRemark(input, "report");
    if (weather) {
      choices.push("weather");
      weights.push(0.6 + 0.4 * c);
    }
    // Not the same topic twice in a row when there is another.
    if (this.lastTopic !== null) {
      for (let i = choices.length - 1; i >= 0 && choices.length > 1; i--) {
        if (choiceTopic(choices[i], period) === this.lastTopic) {
          choices.splice(i, 1);
          weights.splice(i, 1);
        }
      }
    }
    switch (choices[weighted(weights, this.rand)]) {
      case "period":
        return this.periodRemark(input, period ?? "weekend");
      case "hour":
        return this.hourRemark(input);
      case "app":
        return this.appRemark(input, app ?? "code");
      case "weather":
        return this.weatherRemark(input, weather ?? "sky");
      case "comment":
        return this.commentRemark(input);
      default:
        return this.factRemark();
    }
  }

  // ---------------------------------------------------------------- topics

  /**
   * A line for a topic from her own voice `VOICE_SHARE` of the time when it
   * has some, else from the shared table: each list its own shuffle bag (hers
   * keyed by her personality too). Without lines of her own (sweet, the cat,
   * a topic her voice leaves out) it is the shared bag alone, with no random
   * draw, exactly as before personalities. `own` says which it was.
   */
  private mix<T>(key: string, own: readonly T[] | null | undefined, shared: readonly T[]): { item: T; own: boolean } {
    if (own && own.length > 0 && this.rand() < VOICE_SHARE) return { item: this.bags.pick(`${key}~${this.persona}`, own), own: true };
    return { item: this.bags.pick(key, shared), own: false };
  }

  private factRemark(): Remark {
    const cat = this.kind === "cat";
    // Her personality may change the lead-in; the fact itself is always a shared one.
    const lead = fill(this.mix(`lead-${this.kind}`, this.voice.factLeads, cat ? CAT_LEADS : LEADS).item, { name: this.name });
    const fact = this.bags.pick("facts", FACTS);
    const r = this.rand();
    const gesture: Gesture = cat ? (r < 0.75 ? "talk" : "tilt") : r < 0.6 ? "talk" : r < 0.75 ? "tilt" : r < 0.9 ? "chin" : "fingerHeart";
    const mood: Mood = this.rand() < 0.7 ? "happy" : "surprised";
    return this.remark("fact", lead, fact, gesture, mood);
  }

  /** A little thought, or now and then a word about a housemate. */
  private commentRemark(input: ChatterInput): Remark {
    const cat = this.kind === "cat";
    const others = input.others;
    let line: Line;
    let vars: Record<string, string> = { name: this.name };
    let n = 0;
    if (others) for (const o of others) if (o && typeof o.name === "string" && o.name.trim()) n++;
    if (n > 0 && this.rand() < HOUSEMATE) {
      let k = int(this.rand, n);
      let other: Speaker | null = null;
      for (const o of others ?? []) {
        if (!(o && typeof o.name === "string" && o.name.trim())) continue;
        if (k-- === 0) {
          other = o;
          break;
        }
      }
      const about = other?.kind === "cat" ? "cat" : "vrm";
      const o = other?.name.trim() ?? "";
      // Her script's words about that very character (0.1.63), most of the time when it has some.
      const theirs = other && scriptFor(other.id, other.kind) ? this.script?.about[other.id as CharacterId] : undefined;
      if (theirs?.length && this.rand() < SCRIPT_ABOUT) {
        line = lineOf(this.deal(theirs));
        vars = { name: o };
      } else {
        // Her voice's lines about a woman are only ever said about a woman; about the cat, its own (if any).
        const own = about === "cat" ? this.voice.aboutCat : this.voice.aboutHousemate;
        const picked = this.mix(`house-${this.kind}-${about}`, asLines(own), HOUSEMATES[cat ? "cat" : "vrm"][about]);
        line = picked.item;
        // The shared lines name the housemate {o}; a voice's name her {name}.
        vars = picked.own ? { name: o } : { name: this.name, o };
      }
    } else if (this.script?.remarks.length && this.rand() < SCRIPT_SHARE) {
      // A little thought of her character's own (0.1.63).
      line = lineOf(this.deal(this.script.remarks));
    } else if (this.voice.comments?.length && this.rand() < VOICE_SHARE) {
      line = this.bags.pick(`comment-${this.kind}~${this.persona}`, asLines(this.voice.comments) ?? COMMENTS);
    } else if (!cat && this.rand() < WONDERING) {
      line = [this.bags.pick("wonder", WONDERS), null];
    } else {
      line = this.bags.pick(`comment-${this.kind}`, cat ? CAT_COMMENTS : COMMENTS);
    }
    const r = this.rand();
    const gesture: Gesture = cat
      ? r < 0.45
        ? "talk"
        : r < 0.7
          ? "tilt"
          : r < 0.85
            ? "sway"
            : "bounce"
      : r < 0.4
        ? "talk"
        : r < 0.55
          ? "tilt"
          : r < 0.68
            ? "chin"
            : r < 0.8
              ? "sway"
              : r < 0.9
                ? "fingerHeart"
                : "peace";
    const mood: Mood = this.rand() < 0.75 ? "happy" : "relaxed";
    return this.remark("comment", fill(line[0], vars), line[1] === null ? null : fill(line[1], vars), gesture, mood);
  }

  /** A word about the time of day (besides the greetings): breakfast, lunch, the cozy evening, the quiet night. */
  private hourRemark(input: ChatterInput): Remark {
    this.hourAt = input.now;
    const cat = this.kind === "cat";
    const part = partOfDay(input.wall);
    const [text, detail] = this.bags.pick(`hour-${this.kind}-${part}`, (cat ? CAT_HOUR_LINES : HOUR_LINES)[part]);
    const late = part === "late";
    const gesture: Gesture = late && this.rand() < 0.4 ? "yawn" : this.rand() < 0.6 ? "talk" : cat ? "tilt" : "sway";
    return this.remark("time", fill(text, { name: this.name }), detail, gesture, late ? "sleepy" : "happy");
  }

  /** The user is back after a while away (the brain has already said welcome back). */
  private backRemark(input: ChatterInput): Remark {
    this.backSaid = input.now;
    const cat = this.kind === "cat";
    const [text, detail] = this.mix(`back-${this.kind}`, asLines(this.voice.backRemarks), cat ? CAT_BACK_LINES : BACK_LINES).item;
    return this.remark("back", fill(text, { name: this.name }), detail, cat ? "bounce" : this.rand() < 0.5 ? "waveBoth" : "talk", "happy");
  }

  /** A window opened, or the one under her moved. */
  private windowRemark(input: ChatterInput): Remark {
    this.windowSaid = input.now;
    const cat = this.kind === "cat";
    const what = this.windowWhat;
    const table = what === "moved" ? (cat ? CAT_WINDOW_MOVED : WINDOW_MOVED) : cat ? CAT_WINDOW_OPENED : WINDOW_OPENED;
    const own = asLines(what === "moved" ? this.voice.windowMoved : this.voice.windowOpened);
    const [text, detail] = this.mix(`window-${this.kind}-${what}`, own, table).item;
    const gesture: Gesture = what === "moved" ? (cat ? "bounce" : "cheer") : "tilt";
    return this.remark("window", text, detail, gesture, what === "moved" ? "surprised" : "happy");
  }

  /**
   * Whether the weather is a topic now: "report" (with numbers) at most every
   * 45 minutes (20 at the chattiest) when it changed, the same weather only
   * after a good while; else "sky" (a little word, no numbers) at most every
   * 45 minutes (5 at the chattiest); else null. `asked` ("Tell me something")
   * only checks the report's own wait.
   */
  private weatherKind(input: ChatterInput, asked: boolean): "report" | "sky" | null {
    const w = input.context?.weather;
    if (!usable(w)) return null;
    const c = this.chat;
    const now = input.now;
    if (!asked && now - this.weatherAt < slide(c, SKY_QUIET, SKY_CHATTY)) return null;
    let wait = slide(c, REPORT_QUIET, REPORT_CHATTY);
    if (!asked && weatherKey(w) === this.weatherSaid) wait = Math.max(slide(c, SAME_QUIET, SAME_CHATTY), WEATHER_GAPS * this.mean);
    if (now - this.reportAt >= wait) return "report";
    return asked ? null : "sky";
  }

  private weatherRemark(input: ChatterInput, kind: "report" | "sky"): Remark {
    const w = input.context?.weather;
    if (!usable(w)) return this.factRemark();
    const cat = this.kind === "cat";
    const b = band(w);
    const tip = tipFor(w, b);
    let gesture: Gesture = "talk";
    let mood: Mood = "happy";
    if (tip === "storm") [gesture, mood] = ["hug", "relaxed"];
    else if (tip === "snow") gesture = cat ? "bounce" : "cheer";
    else if (tip === "stars") [gesture, mood] = ["sway", "relaxed"];
    else if (tip === "wet" || tip === "fog") mood = "relaxed";
    else if (tip === "cold") gesture = cat ? "talk" : "hug";
    this.weatherAt = input.now;
    if (kind === "sky") {
      const sky = (cat ? CAT_SKY_LINES : SKY_LINES)[w.condition][w.day ? 0 : 1];
      const [text, detail] = this.bags.pick(`sky-${this.kind}-${w.condition}-${w.day}`, sky);
      return this.remark("weather", text, detail, gesture, mood);
    }
    const t = degrees(w.temperature, w.unit);
    const open = (cat ? CAT_WEATHER_OPEN : WEATHER_OPEN)[w.condition][w.day ? 0 : 1];
    const text = fill(this.bags.pick(`weather-${this.kind}-${w.condition}-${w.day}`, open), { t });
    const advice = this.bags.pick(`tip-${this.kind}-${tip}`, (cat ? CAT_TIPS : TIPS)[tip]);
    const hl = highLow(w);
    const detail = hl ? `${hl} ${advice}` : advice;
    this.reportAt = input.now;
    this.weatherSaid = weatherKey(w);
    return this.remark("weather", text, detail, gesture, mood);
  }

  /** The period line not said yet today (the weekend line once the period's own is said). */
  private pendingPeriod(wall: Date): Period | null {
    const day = dayOf(wall);
    const key = `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`;
    if (key !== this.day) {
      this.day = key;
      this.periodsSaid.clear();
    }
    const period = periodAt(wall);
    if (period && !this.periodsSaid.has(period)) return period;
    const weekday = day.getDay();
    const hour = wall.getHours();
    if ((weekday === 0 || weekday === 6) && hour >= 9 && hour < 22 && !this.periodsSaid.has("weekend")) return "weekend";
    return null;
  }

  private periodRemark(input: ChatterInput, period: Period): Remark {
    this.periodsSaid.add(period);
    const cat = this.kind === "cat";
    const own = asLines(this.voice.greetings?.[period]);
    const [text, detail] = this.mix(`period-${this.kind}-${period}`, own, (cat ? CAT_PERIOD_LINES : PERIOD_LINES)[period]).item;
    const vars = { name: this.name, day: WEEKDAYS[dayOf(input.wall).getDay()] ?? "the weekend" };
    const [vrmGesture, catGesture, mood] = PERIOD_ACT[period];
    return this.remark(periodTopic(period), fill(text, vars), detail === null ? null : fill(detail, vars), cat ? catGesture : vrmGesture, mood);
  }

  private breakDue(input: ChatterInput): boolean {
    return input.activeFor >= BREAK_AFTER && input.now - this.breakAt >= BREAK_EVERY;
  }

  private breakRemark(input: ChatterInput): Remark {
    this.breakAt = input.now;
    const cat = this.kind === "cat";
    const [text, detail, gesture] = this.bags.pick(`break-${this.kind}`, cat ? CAT_BREAKS : BREAKS);
    const vars = { name: this.name };
    return this.remark("break", fill(text, vars), detail === null ? null : fill(detail, vars), gesture, "relaxed");
  }

  /** 1 for a low battery (≤ 20 %), 2 for a very low one (≤ 10 %), when not said yet this discharge; else 0. */
  private batteryDue(input: ChatterInput): number {
    const b = input.context?.battery;
    if (!b || b.charging || !Number.isFinite(b.percent)) return 0;
    const level = b.percent <= 10 ? 2 : b.percent <= 20 ? 1 : 0;
    return level > this.batterySaid ? level : 0;
  }

  private batteryRemark(input: ChatterInput, level: number): Remark {
    this.batterySaid = level;
    const cat = this.kind === "cat";
    const table = level >= 2 ? (cat ? CAT_BATTERY_VERY_LOW : BATTERY_VERY_LOW) : cat ? CAT_BATTERY_LOW : BATTERY_LOW;
    const [text, detail] = this.bags.pick(`battery-${this.kind}-${level}`, table);
    const vars = { p: String(Math.round(clamp(input.context?.battery?.percent ?? 0, 0, 100))) };
    return this.remark("battery", fill(text, vars), detail === null ? null : fill(detail, vars), "talk", level >= 2 ? "surprised" : "neutral");
  }

  /** The app in front, if she may talk about it now (aware, not a quiet kind, not mentioned lately). */
  private appToTalkAbout(input: ChatterInput): Talky | null {
    if (!input.settings.appAware) return null;
    const app = input.context?.app ?? null;
    if (app === null || SILENT.has(app)) return null;
    const said = this.appSaid.get(app);
    if (said !== undefined && input.now - said < slide(this.chat, APP_QUIET, APP_CHATTY)) return null;
    return app as Talky;
  }

  private appRemark(input: ChatterInput, app: Talky): Remark {
    this.appSaid.set(app, input.now);
    const cat = this.kind === "cat";
    const [text, detail] = this.mix(`app-${this.kind}-${app}`, asLines(this.voice.apps?.[app]), (cat ? CAT_APP_LINES : APP_LINES)[app]).item;
    const vars = { name: this.name };
    const [vrmGesture, catGesture] = APP_ACT[app];
    return this.remark("app", fill(text, vars), detail === null ? null : fill(detail, vars), cat ? catGesture : vrmGesture, "happy");
  }

  private remark(topic: RemarkTopic, text: string, detail: string | null, gesture: Gesture, mood: Mood): Remark {
    return { text, detail, seconds: remarkSeconds(text, detail), gesture, mood, topic };
  }
}

function periodTopic(period: Period): RemarkTopic {
  return period === "morning" || period === "afternoon" || period === "evening" ? "greeting" : "time";
}

function choiceTopic(choice: Choice, period: Period | null): RemarkTopic {
  switch (choice) {
    case "period":
      return periodTopic(period ?? "weekend");
    case "hour":
      return "time";
    default:
      return choice;
  }
}

// ------------------------------------------------------------------ companion chats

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
  /** A woman's personality (0.1.62); sweet when left out. The cat ignores it. */
  personality?: Personality;
  /** Her character id (0.1.63; "cutegirl", "kuro", "user-…"): two built-ins may have chats of their own. Left out: as before. */
  id?: string;
}

/** Who talks to whom: "v" a woman (VRM), "c" the cat; the starter first. */
type Pair = "vv" | "vc" | "cv" | "cc";

/** A speaker's personality for her lines: a woman's own (sweet when none or unknown); the cat is always sweet. */
function personalityOfSpeaker(s: Speaker): Personality {
  return s.kind !== "cat" && isPersonality(s.personality) ? s.personality : "sweet";
}

/** How often she says a line of her personality's own instead of a shared one, when it has some (0.1.62). */
const OWN_LINE = 0.7;

/** A trimmed name, or undefined when there is none. */
function nameOrNone(name: unknown): string | undefined {
  return typeof name === "string" && name.trim() ? name.trim() : undefined;
}

/** A voice's lines that can be said: those with `{name}` only when there is a name. */
function sayable(lines: readonly string[] | undefined, name: string | undefined): readonly string[] {
  if (!lines?.length) return [];
  return name ? lines : lines.filter((l) => !l.includes("{name}"));
}

/** `{name}` filled in (only `{name}`: voices use no other placeholder). */
function withName(text: string, name: string | undefined): string {
  return name ? text.split("{name}").join(name) : text;
}

interface Scene {
  weather: Weather | null;
  band: Band | null;
  hour: number;
}

/** A chat: lines alternate starting with the starter; {a} is the starter's name, {b} the other's, {t} the temperature. */
export interface ChatTemplate {
  id: string;
  pair: Pair;
  /** Only when this holds (the weather, the time of day). */
  when?: (scene: Scene) => boolean;
  /**
   * Only for these personalities (0.1.62): `a` the starter's, `b` the
   * other's; a side left out is anyone (and the cat's side is always left
   * out). Never only sweet ones: two sweet companions keep today's chats.
   * Without it, the chat is one of today's, for anyone.
   */
  who?: { a?: readonly Personality[]; b?: readonly Personality[] };
  lines: readonly (readonly [text: string, gesture: Gesture, mood: Mood])[];
}

const wet = (s: Scene): boolean => s.weather?.condition === "rain" || s.weather?.condition === "drizzle";
const isCondition =
  (c: Weather["condition"]) =>
  (s: Scene): boolean =>
    s.weather?.condition === c;
const hours =
  (from: number, to: number) =>
  (s: Scene): boolean =>
    from <= to ? s.hour >= from && s.hour <= to : s.hour >= from || s.hour <= to;

/** The first chats (0.1.60). */
const FIRST_CHATS: readonly ChatTemplate[] = [
  // Two women.
  { id: "dance-plan", pair: "vv", lines: [
    ["Ne ne, {b}~ wanna dance later?", "talk", "happy"],
    ["Yes yes! The idol one?", "cheer", "happy"],
    ["With the heart hands~!", "heart", "happy"],
    ["It's a promise~ ♪", "fingerHeart", "happy"],
  ] },
  { id: "hair", pair: "vv", lines: [
    ["{b}, your outfit looks so pretty today~", "talk", "happy"],
    ["Ehehe~ really? Thank you!", "shy", "happy"],
    ["Meccha kawaii~!", "fingerHeart", "happy"],
    ["You have the best taste, {a}~ ♡", "heart", "happy"],
  ] },
  { id: "snacks", pair: "vv", lines: [
    ["I'm a tiny bit hungry~", "chin", "neutral"],
    ["Strawberry daifuku?", "tilt", "happy"],
    ["Or pudding~?", "talk", "happy"],
    ["Why not both~!", "cheer", "happy"],
    ["Best idea ever~ ♪", "peace", "happy"],
  ] },
  { id: "sleepy", pair: "vv", lines: [
    ["Fuwaa~ I'm a little sleepy...", "yawn", "sleepy"],
    ["Nap together later~?", "tilt", "relaxed"],
    ["Mm-hm~ a cozy one!", "hug", "happy"],
  ] },
  { id: "kittens-puppies", pair: "vv", lines: [
    ["Kittens are the cutest, right?", "talk", "happy"],
    ["Hmm~ puppies are cute too!", "chin", "neutral"],
    ["Then... both are the cutest!", "cheer", "happy"],
    ["Deal~! ♪", "peace", "happy"],
  ] },
  { id: "cheer-user", pair: "vv", lines: [
    ["Look, they're working so hard~", "talk", "happy"],
    ["Let's cheer them on, quietly~", "fingerHeart", "happy"],
    ["Ganbare, ganbare~ ♪", "waveBoth", "happy"],
  ] },
  { id: "song", pair: "vv", lines: [
    ["La la la~ ♪", "sway", "happy"],
    ["Ooh, what song is that?", "tilt", "surprised"],
    ["I made it up just now~", "talk", "happy"],
    ["It's so catchy, {a}!", "clap", "happy"],
  ] },
  { id: "colors", pair: "vv", lines: [
    ["Pink is the best color~", "talk", "happy"],
    ["Hmm, lavender is cuter!", "chin", "neutral"],
    ["Pink AND lavender, then?", "tilt", "happy"],
    ["Pastel team forever~!", "cheer", "happy"],
  ] },
  { id: "cloud-snacks", pair: "vv", lines: [
    ["If clouds were snacks, what flavor?", "chin", "neutral"],
    ["Cotton candy, obviously~!", "cheer", "happy"],
    ["Ehehe, same~!", "peace", "happy"],
  ] },
  { id: "bestie", pair: "vv", lines: [
    ["{b}~ thanks for hanging out with me!", "talk", "happy"],
    ["Always~! You're my bestie!", "heart", "happy"],
    ["Bestie hug~!", "hug", "happy"],
  ] },
  { id: "spin", pair: "vv", lines: [
    ["Your spin was so pretty earlier~", "talk", "happy"],
    ["Really? I practiced a lot~!", "shy", "happy"],
    ["Teach me sometime, {b}?", "tilt", "happy"],
    ["Of course~! ♪", "peace", "happy"],
  ] },
  { id: "hi", pair: "vv", lines: [
    ["Ne, {b}~", "talk", "neutral"],
    ["Hmm?", "tilt", "neutral"],
    ["Nothing~ just saying hi!", "waveBoth", "happy"],
    ["Ehehe~ hi hi, {a}!", "fingerHeart", "happy"],
  ] },
  { id: "lunch-buddies", pair: "vv", lines: [
    ["I'm a morning person~", "talk", "happy"],
    ["And I'm a night owl, hehe~", "peace", "happy"],
    ["Then let's meet at lunch~!", "cheer", "happy"],
    ["Lunch buddies~ ♪", "heart", "happy"],
  ] },
  { id: "stretch", pair: "vv", lines: [
    ["Let's stretch~! Arms up~", "stretch", "happy"],
    ["Uuun~ that feels nice~", "stretch", "relaxed"],
    ["Ahh~ all refreshed!", "cheer", "happy"],
  ] },
  { id: "good-vibes", pair: "vv", lines: [
    ["I hope they're having a nice day~", "talk", "relaxed"],
    ["Me too~! Let's send good vibes!", "fingerHeart", "happy"],
    ["Good vibes~ ♡", "heart", "happy"],
  ] },
  { id: "cute-pose", pair: "vv", lines: [
    ["Let's practice our cute pose~", "talk", "happy"],
    ["Peace sign~?", "peace", "happy"],
    ["Finger heart~!", "fingerHeart", "happy"],
    ["Perfect, {b}~! ♪", "clap", "happy"],
  ] },
  { id: "picnic-plan", pair: "vv", lines: [
    ["What should we do this weekend~?", "chin", "neutral"],
    ["A picnic! With little sandwiches~", "cheer", "happy"],
    ["And a big fluffy blanket~", "hug", "happy"],
    ["Ehehe, so cozy~ ♪", "sway", "happy"],
  ] },
  { id: "morning", pair: "vv", when: hours(5, 10), lines: [
    ["Ohayo, {b}~!", "waveBoth", "happy"],
    ["Ohayo~! Did you sleep well?", "wave", "happy"],
    ["Like a sleepy kitten~", "hug", "relaxed"],
    ["Ehehe, kawaii~", "fingerHeart", "happy"],
  ] },
  { id: "afternoon-tea", pair: "vv", when: hours(12, 17), lines: [
    ["Afternoon tea time~?", "tilt", "happy"],
    ["With little cakes!", "cheer", "happy"],
    ["Yay~ ♪", "peace", "happy"],
  ] },
  { id: "evening", pair: "vv", when: hours(18, 22), lines: [
    ["The day went by so fast~", "sway", "relaxed"],
    ["It was a good one, ne, {a}?", "talk", "happy"],
    ["The best~ ♪", "heart", "happy"],
  ] },
  { id: "late", pair: "vv", when: hours(23, 4), lines: [
    ["It's so late~ fuwaa~", "yawn", "sleepy"],
    ["The stars must be out~", "tilt", "relaxed"],
    ["Sweet dreams soon~", "sway", "relaxed"],
  ] },
  { id: "rain", pair: "vv", when: wet, lines: [
    ["It's raining outside~", "talk", "neutral"],
    ["Pitter-patter~ so cozy!", "hug", "relaxed"],
    ["Cocoa weather~ ♪", "heart", "happy"],
  ] },
  { id: "snow", pair: "vv", when: isCondition("snow"), lines: [
    ["Snow~! Let's make a snowman!", "cheer", "happy"],
    ["A tiny one, on the windowsill?", "tilt", "happy"],
    ["Perfect~! ♪", "peace", "happy"],
  ] },
  { id: "storm", pair: "vv", when: isCondition("storm"), lines: [
    ["Did you hear the thunder~?", "tilt", "surprised"],
    ["Let's stay cozy inside~", "hug", "relaxed"],
    ["Blanket fort~!", "cheer", "happy"],
  ] },
  { id: "sunny", pair: "vv", when: (s) => s.weather?.condition === "clear" && s.weather.day && (s.band === "mild" || s.band === "warm"), lines: [
    ["So sunny today~!", "search", "happy"],
    ["Picnic weather~", "cheer", "happy"],
    ["With sandwiches~ ♪", "peace", "happy"],
  ] },
  { id: "stars", pair: "vv", when: (s) => s.weather?.condition === "clear" && !s.weather.day, lines: [
    ["Clear skies tonight~", "search", "relaxed"],
    ["Let's count the stars, {a}!", "cheer", "happy"],
    ["One, two... so many~", "sway", "happy"],
  ] },
  { id: "hot", pair: "vv", when: (s) => s.band === "hot", lines: [
    ["It's {t} outside!", "talk", "surprised"],
    ["Ice cream weather~!", "cheer", "happy"],
    ["And lots of water~ ♪", "peace", "happy"],
  ] },
  { id: "cold", pair: "vv", when: (s) => s.band === "cold", lines: [
    ["Brr~ it's {t} out there!", "hug", "surprised"],
    ["Scarves and mittens~", "talk", "happy"],
    ["And warm cocoa~ ♪", "heart", "happy"],
  ] },
  { id: "gray", pair: "vv", when: (s) => s.weather?.condition === "cloudy" || s.weather?.condition === "fog", lines: [
    ["Kind of gray today~", "chin", "neutral"],
    ["Good weather for a nap~", "yawn", "relaxed"],
    ["Ehehe, every day is!", "peace", "happy"],
  ] },
  // A woman starts, the cat answers (and she understands every word).
  { id: "cat-hi", pair: "vc", lines: [
    ["{b}~! Hi hi~", "waveBoth", "happy"],
    ["Mrrp~!", "talk", "happy"],
    ["Aww, hi to you too~", "heart", "happy"],
  ] },
  { id: "cat-dance", pair: "vc", lines: [
    ["{b}, want to dance with me?", "talk", "happy"],
    ["Nya nya!", "bounce", "happy"],
    ["That's a yes~! Yay~", "cheer", "happy"],
  ] },
  { id: "cat-nap", pair: "vc", lines: [
    ["Did you nap well, {b}?", "tilt", "happy"],
    ["Purrrr~", "talk", "relaxed"],
    ["Sounds like a big yes~", "fingerHeart", "happy"],
    ["Mrrp!", "bounce", "happy"],
  ] },
  { id: "cat-fluffy", pair: "vc", lines: [
    ["{b}, you're the fluffiest~", "talk", "happy"],
    ["Mrrrow~ ♪", "sway", "happy"],
    ["And so modest, too~", "peace", "happy"],
  ] },
  { id: "cat-snack", pair: "vc", lines: [
    ["Snack time, {b}?", "tilt", "happy"],
    ["Nya?! Nya nya!", "bounce", "surprised"],
    ["Okay okay, fish treats it is~", "talk", "happy"],
    ["Purrrr~ ♪", "heart", "happy"],
  ] },
  { id: "cat-ribbon", pair: "vc", lines: [
    ["Blue ribbon or pink ribbon, {b}?", "talk", "happy"],
    ["Mrrp.", "talk", "neutral"],
    ["Neither? Okay, no ribbons~", "peace", "happy"],
    ["Nya~!", "bounce", "happy"],
  ] },
  { id: "cat-yawn", pair: "vc", lines: [
    ["Fuwaa~ sleepy, {b}?", "yawn", "sleepy"],
    ["Mrrrow... sleepy too~", "yawn", "sleepy"],
    ["Me too~ nap buddies!", "hug", "relaxed"],
  ] },
  { id: "cat-love", pair: "vc", lines: [
    ["You're my favorite kitty, {b}~", "heart", "happy"],
    ["Purr~ purr~", "sway", "happy"],
    ["Ehehe, best kitty ever~", "hug", "happy"],
  ] },
  { id: "cat-rain", pair: "vc", when: wet, lines: [
    ["It's raining, {b}~", "talk", "neutral"],
    ["Mrrp...?", "tilt", "neutral"],
    ["Don't worry, we're cozy inside~", "hug", "relaxed"],
    ["Purr~", "talk", "relaxed"],
  ] },
  { id: "cat-snow", pair: "vc", when: isCondition("snow"), lines: [
    ["Look, {b}~ it's snowing!", "search", "happy"],
    ["Nya?!", "tilt", "surprised"],
    ["Cold paws? I'll keep you warm~", "hug", "happy"],
  ] },
  { id: "cat-bedtime", pair: "vc", when: hours(22, 3), lines: [
    ["Bedtime soon, {b}~?", "yawn", "sleepy"],
    ["Mrrrow~ nyaaawn~", "yawn", "sleepy"],
    ["Sweet dreams, little one~", "heart", "relaxed"],
  ] },
  // The cat starts.
  { id: "kuro-dance", pair: "cv", lines: [
    ["Mrrp?", "tilt", "neutral"],
    ["Hm? What is it, {a}?", "tilt", "neutral"],
    ["Nya nya nya!", "bounce", "happy"],
    ["A dance? Sure, let's dance~!", "cheer", "happy"],
  ] },
  { id: "kuro-purr", pair: "cv", lines: [
    ["Purrrr~", "sway", "relaxed"],
    ["Aww, you're happy today~", "heart", "happy"],
    ["Mrrp!", "bounce", "happy"],
  ] },
  { id: "kuro-hungry", pair: "cv", lines: [
    ["Nyaa~?", "tilt", "neutral"],
    ["Hungry already, {a}? Ehehe~", "talk", "happy"],
    ["Nya!", "bounce", "happy"],
    ["Okay, one tiny treat~", "fingerHeart", "happy"],
  ] },
  { id: "kuro-bird", pair: "cv", lines: [
    ["Mrrrow!", "talk", "surprised"],
    ["Ooh, a bird outside? Where~?", "search", "surprised"],
    ["Nya nya!", "bounce", "happy"],
    ["So exciting, {a}~!", "clap", "happy"],
  ] },
  { id: "kuro-sleepy", pair: "cv", lines: [
    ["Mrrp... nyaaawn~", "yawn", "sleepy"],
    ["Sleepy, {a}? Come nap by me~", "hug", "relaxed"],
    ["Purrrr~", "sway", "relaxed"],
  ] },
  { id: "kuro-outfit", pair: "cv", lines: [
    ["Mrrp~ mrrp~", "talk", "happy"],
    ["You like my outfit? Thank you~!", "shy", "happy"],
    ["Purr~ ♪", "heart", "happy"],
  ] },
  { id: "kuro-play", pair: "cv", lines: [
    ["Nya? Nya?", "tilt", "neutral"],
    ["You want to play, {a}?", "tilt", "happy"],
    ["Nyaa~ ♪", "bounce", "happy"],
    ["Okay! Rock, paper... paw?", "peace", "happy"],
  ] },
  { id: "kuro-hot", pair: "cv", when: (s) => s.band === "hot", lines: [
    ["Nyaa~...", "sway", "relaxed"],
    ["Too warm, {a}? It's {t}! Let's find a cool spot~", "talk", "happy"],
    ["Purr~", "talk", "happy"],
  ] },
  { id: "kuro-cold", pair: "cv", when: (s) => s.band === "cold", lines: [
    ["Mrrrow~ brrr…", "hug", "neutral"],
    ["It's {t} out there... come here, I'll warm you up~", "hug", "happy"],
    ["Purrrr~ ♡", "heart", "relaxed"],
  ] },
  // Two cats.
  { id: "cats-hi", pair: "cc", lines: [
    ["Mrrp?", "tilt", "neutral"],
    ["Nya~!", "bounce", "happy"],
    ["Purrrr~", "sway", "relaxed"],
  ] },
  { id: "cats-play", pair: "cc", lines: [
    ["Nya nya!", "bounce", "happy"],
    ["Mrrrow~?", "tilt", "neutral"],
    ["Nyaa~ ♪", "sway", "happy"],
    ["Purr~", "talk", "relaxed"],
  ] },
];

/** A chat line written as "text|gesture|mood" (gesture "talk" and mood "happy" when left out). */
function line(spec: string): readonly [text: string, gesture: Gesture, mood: Mood] {
  const [text, gesture, mood] = spec.split("|");
  return [text, (gesture || "talk") as Gesture, (mood || "happy") as Mood];
}

function chat(id: string, pair: Pair, lines: readonly string[], when?: (scene: Scene) => boolean): ChatTemplate {
  return when ? { id, pair, when, lines: lines.map(line) } : { id, pair, lines: lines.map(line) };
}

const day = (s: Scene): boolean => s.weather?.day === true;
const band_ = (b: Band) => (s: Scene): boolean => s.band === b;

/** Living together (0.1.61): what to eat, who's tired, teasing, plans, memories, little arguments that end in giggles. */
const HOUSE_CHATS: readonly ChatTemplate[] = [
  // Two women.
  chat("dinner-what", "vv", ["{b}~ what should we have for dinner?|chin|neutral", "Hmm… curry?|tilt", "Curry again? Ehehe~", "Okay, okay… omurice then!|cheer", "With a ketchup heart~ ♡|heart"], hours(16, 20)),
  chat("so-tired", "vv", ["Fuwaa~ I'm so tired today…|yawn|sleepy", "Me too, {a}~ we danced a lot!|talk|relaxed", "Worth it, though~|peace", "Totally worth it~ ♪|fingerHeart"]),
  chat("crumb", "vv", ["{b}, you've got a crumb on your cheek~|talk|surprised", "Eh?! Where, where?|shy|surprised", "Right there~ Saving it for later?|fingerHeart", "Mou~ {a}!|shy"]),
  chat("stepped-foot", "vv", ["{b}, you stepped on my foot when we danced~|talk|neutral", "Ehh? No way~|tilt|surprised", "Twice~!|peace", "Okay… maybe once~ Ehehe!|shy", "Ehehe~ forgiven!|heart"]),
  chat("bright-smile", "vv", ["Your smile is so bright today, {b}~", "Ehehe~ you're so sweet!|shy", "It's true though~!|cheer"]),
  chat("plan-tomorrow", "vv", ["Ne, {b}~ what should we do tomorrow?|chin|neutral", "Dance practice~?|tilt", "And then pudding?", "Dance, then pudding! Perfect plan~|cheer"]),
  chat("working-hard", "vv", ["{b}, look~ they're working so hard.", "So focused… sugoi~|chin", "Let's be extra quiet~|fingerHeart|relaxed", "Shh~ ♪|peace|relaxed"]),
  chat("proud-of-them", "vv", ["I'm kind of proud of them, you know?", "Me too, {a}~ they're doing great.|heart", "They're the best~!|cheer"]),
  chat("day-we-met", "vv", ["{b}, remember the day we met?|chin|relaxed", "You waved so hard you almost fell~", "Ehh?! I did not~!|shy|surprised", "Ehehe~ you did. It was cute!|fingerHeart"]),
  chat("pretend-picnic", "vv", ["Remember our pretend picnic?", "The invisible sandwiches~!|cheer", "Best sandwiches ever, {b}~|peace", "Let's do it again soon~ ♪|heart"]),
  chat("last-pudding", "vv", ["Last pudding is mine~!|cheer", "Ehh? I saw it first, {a}!|tilt|surprised", "Rock, paper, scissors for it?", "…Or we share it~?|chin", "Sharing! Even better~|heart"]),
  chat("fav-animal", "vv", ["{b}, what's your favorite animal?|tilt|neutral", "Hmm~ red pandas!|chin", "Ooh, so fluffy~", "And yours, {a}?|tilt", "Otters! They hold hands~|heart"]),
  chat("superpower", "vv", ["If you had a superpower, what would it be?|chin|neutral", "Teleporting to the snack shelf~|cheer", "Ehehe~ so practical, {b}!|peace", "What about you?|tilt", "Making everyone smile~|fingerHeart"]),
  chat("who-sleepier", "vv", ["Who's sleepier, me or you?|yawn|sleepy", "Definitely you, {a}~ fuwaa~|yawn|sleepy", "You just yawned too~!", "…It's contagious~ Ehehe|shy"]),
  chat("hum-thinking", "vv", ["{b}, you hum when you think~", "I do~?|tilt|surprised", "Mm-hm~ it's adorable.|fingerHeart", "Then I'll hum more~ ♪|sway"]),
  chat("dance-better", "vv", ["Your dancing is getting so good, {b}~|clap", "Really? I've been practicing~|shy", "Let's do a duet soon~!|cheer", "Promise~ ♪|peace"]),
  chat("movie-night", "vv", ["Movie night later, {b}?|tilt", "Yes~! Something cute!|cheer", "With popcorn~", "And blankets~ ♡|hug|relaxed"]),
  chat("tidy-turn", "vv", ["Whose turn is it to tidy up?|chin|neutral", "Hmm~ yours, {a}?|tilt", "Ehh~ I did it last time!|talk|surprised", "Then let's do it together~|cheer", "Teamwork~! ♪|peace"]),
  chat("duet", "vv", ["Ne, {b}~ sing with me? ♪|sway", "La la la~ ♪|sway", "Lu lu lu~ ♪|sway", "We sound great together~!|cheer"]),
  chat("thanks-housemate", "vv", ["{b}~ thanks for always cheering me up.|talk|relaxed", "Aww, you do the same for me, {a}~|heart", "Best housemates~!|cheer"]),
  chat("marshmallow-dream", "vv", ["I had a dream last night~|chin|relaxed", "Ooh, what about?|tilt", "We were floating on a giant marshmallow~", "Ehehe~ that sounds amazing, {a}!|cheer"]),
  chat("one-wish", "vv", ["If you could have one wish, {b}?|chin|neutral", "Unlimited strawberry milk~!|cheer", "Ehehe~ I'd wish for that too!|peace"]),
  chat("asleep-standing", "vv", ["{b}, you fell asleep standing up earlier~", "Ehh?! I was just resting my eyes~|shy|surprised", "For ten minutes~?|peace", "…Very thorough resting~ Ehehe|shy"]),
  chat("ribbon-tomorrow", "vv", ["Should I wear a ribbon tomorrow?|tilt", "A pink one, {a}~!", "Or lavender?|chin", "Both! Double ribbons~|cheer"]),
  chat("just-happy", "vv", ["Ehehe~|shy", "What's so funny, {a}?|tilt", "Nothing~ I'm just happy~|fingerHeart", "Then I'm happy too~ ♪|heart"]),
  chat("bake-cookies", "vv", ["Let's bake cookies someday, {b}~", "Heart-shaped ones~!|heart", "With sprinkles!|cheer", "So many sprinkles~ ♪|peace"]),
  chat("pillow-fort", "vv", ["Pillow fort tonight?|tilt", "Only if it has a tower, {a}~|chin", "Two towers~!|cheer", "Deal~! ♪|peace"]),
  chat("fav-season", "vv", ["Which season do you like best, {b}?|tilt|neutral", "Autumn~ cozy sweaters!|hug", "Ooh, I like spring~ flowers everywhere!|sway", "Then we'll celebrate both~|cheer"]),
  chat("secret-practice", "vv", ["Can I tell you a secret, {b}?|talk|neutral", "Of course~|listen", "I practiced your dance move all night~|shy", "Ehehe~ show me later!|cheer"]),
  chat("outfit-war", "vv", ["Your outfit is so cute, {b}~|fingerHeart", "No, YOURS is cuter~|fingerHeart", "No, yours~!|cheer", "Okay, we both have great taste~ Ehehe|heart"]),
  chat("mochi-gone", "vv", ["Is there any mochi left?|chin|neutral", "I… might have eaten it, {a}~|shy", "{b}~!|talk|surprised", "I'll get more tomorrow~ promise!|peace", "Ehehe~ okay!|heart"]),
  chat("tea-or-cocoa", "vv", ["Tea or cocoa, {b}?|tilt", "Cocoa~ with marshmallows!|cheer", "Good choice~ ♪|peace"]),
  chat("good-vibes-send", "vv", ["They look a bit busy~|chin|neutral", "Let's send good vibes, {a}~|fingerHeart", "Good vibes, good vibes~ ♪|sway"]),
  chat("zippy-cursor", "vv", ["{b}, the cursor went zooming by~|talk|surprised", "So fast~! Like a shooting star!|cheer", "I wanna ride it~|peace", "Ehehe~ me too!|heart"]),
  chat("view-up-here", "vv", ["The view from up here is nice~|talk|relaxed", "Is it? Can I come up, {a}?|tilt", "There's room for two~ ♪|waveBoth"]),
  chat("teach-spin", "vv", ["{b}, teach me the spin?|tilt", "Okay~ first, a big smile!|cheer", "Like this~?|fingerHeart", "Perfect! Now… spin~!|peace"]),
  chat("cookie-crumbs", "vv", ["{b}, you have such a sweet tooth~", "Says the one who hid the cookies~|peace", "Ehh?! How did you know?|shy|surprised", "Crumbs, {a}~ Ehehe|fingerHeart"]),
  chat("little-garden", "vv", ["Someday let's grow a little garden~|talk|relaxed", "With strawberries~!|cheer", "And sunflowers, {b}!|sway", "A cute garden for everyone~|heart"]),
  chat("serious-face", "vv", ["{b}, why the serious face?|tilt|neutral", "I'm thinking about lunch~|chin", "Ehehe~ very serious business!|peace"]),
  chat("pretend-hug", "vv", ["You look a little tired, {b}.|tilt|neutral", "A little~|yawn|sleepy", "Then here's a big pretend hug~ ♡|hug", "Ehehe~ thank you, {a}~|heart|relaxed"]),
  chat("so-many-windows", "vv", ["So many windows open today~|chin|neutral", "They're so busy~|tilt", "Busy and amazing~ ♪|cheer"]),
  chat("stuck-song", "vv", ["What song is stuck in your head, {b}?|tilt", "The one you hummed yesterday~", "Ehehe~ sorry!|shy", "Don't be~ it's catchy! ♪|sway"]),
  chat("giant-blanket", "vv", ["I want a giant fluffy blanket~|hug|relaxed", "Big enough for both of us?|tilt", "Big enough for everyone~!|cheer"]),
  chat("lost-cookie", "vv", ["Have you seen my cookie, {b}?|chin|neutral", "It's… in your hand, {a}~", "Oh! Ehehe~|shy|surprised", "Silly~ ♡|fingerHeart"]),
  chat("fav-time", "vv", ["What's your favorite time of day, {b}?|tilt", "Right now~ hanging out with you!|heart", "Aww~ same!|fingerHeart"]),
  chat("third-time", "vv", ["I'll win rock-paper-scissors next time~|cheer", "You said that last time, {a}~ And the time before…|peace", "Third time's the charm~!|cheer"]),
  chat("strike-pose", "vv", ["Strike a pose, {b}~!|cheer", "Like this~?|peace", "Kawaii~! Now me!|fingerHeart", "Picture perfect, {a}~!|clap"]),
  chat("quiz-color", "vv", ["Quiz time~! What's my favorite color, {b}?|tilt", "Pink~!|cheer", "Correct~! You know me so well|heart"]),
  chat("fluff-cushion", "vv", ["{b}, can you help me fluff this cushion?|tilt|neutral", "Fluff, fluff~ there!", "Thank you~!|fingerHeart", "So comfy now, {a}~|heart"]),
  chat("little-bell", "vv", ["Your voice is so nice, {b}~", "Ehh~ you think so?|shy", "Like a little bell~ ♪|sway", "Ehehe~ thank you, {a}!|heart"]),
  chat("rematch", "vv", ["Rematch later, {b}?|tilt", "You're on, {a}~!|cheer", "I've been practicing my paper~|peace", "Then I'll practice scissors~ Ehehe|peace"]),
  chat("cake-or-ice", "vv", ["Cake is the best dessert~", "Ehh? Ice cream is, {a}!|tilt|surprised", "Ice cream cake?|chin", "Genius~!|cheer"]),
  chat("earphones", "vv", ["Wanna share earphones, {b}?|tilt", "Yes~! What are we listening to?|cheer", "Our dance song~ ♪|sway", "Best song~!|peace"]),
  chat("finger-heart-battle", "vv", ["{b}, your finger hearts are the best~|fingerHeart", "Yours are cuter, {a}~|fingerHeart", "Finger heart battle~!|cheer", "Ehehe~ we both win!|heart"]),
  chat("lazy-bit", "vv", ["Let's be lazy for a bit~|stretch|relaxed", "Lazy is my specialty, {a}~|yawn|relaxed", "Ehehe~ I know!|peace"]),
  chat("comfy-spot", "vv", ["Sorry I took the comfy spot, {b}~|shy|neutral", "Hmm… I'll forgive you~|chin", "For a hug?|tilt", "For a hug~ ♡|heart"]),
  chat("always-pudding", "vv", ["Guess what I'm thinking, {b}~|chin", "Pudding?|tilt", "How did you know~?!|cheer|surprised", "It's always pudding, {a}~|peace"]),
  chat("cheer-routine", "vv", ["Let's make up a cheer for them, {b}~|cheer", "Ganbare, ganbare~!|waveBoth", "Fight-o~!|cheer", "Perfect cheer, {a}~ ♪|clap"]),
  chat("who-snores", "vv", ["{b}, you snored a tiny bit during your nap~", "I did not~!|shy|surprised", "Just a teeny one~|peace", "…It was a cute snore, right?|shy", "The cutest~|heart"]),
  chat("borrow-cushion", "vv", ["Can I borrow your comfy cushion, {b}?|tilt", "Only if I get a bite of your snack~|chin", "Trade~!|cheer", "Snack swap~ ♪|peace"]),
  chat("what-thinking", "vv", ["What are you thinking about, {b}?|tilt|neutral", "How lucky we are to be housemates~|heart|relaxed", "Ehh~ you're so sweet, {b}!|shy", "Ehehe~ it's true!|fingerHeart"]),
  chat("they-smile", "vv", ["I hope they're smiling today~|talk|relaxed", "Maybe a little dance would help~|tilt", "Then let's dance more~!|cheer"]),
  // Two women, by the time of day and the weather.
  chat("breakfast-plan", "vv", ["Good morning, {b}~! Breakfast?|waveBoth", "Toast and jam~!|cheer", "And a little fruit~", "Perfect morning~ ♪|peace"], hours(6, 10)),
  chat("lunch-noodles", "vv", ["Lunch time, {b}~!|cheer", "Bento or noodles?|tilt", "Noodles~! Slurp~", "Ehehe~ noodles it is!|peace"], hours(11, 13)),
  chat("afternoon-crackers", "vv", ["Afternoon snack time~?|tilt", "Rice crackers~!|cheer", "Crunch crunch~ ♪"], hours(14, 17)),
  chat("day-almost-over", "vv", ["The day's almost over~|stretch|relaxed", "We did good today, {a}~|peace", "We always do~ ♪|heart"], hours(18, 22)),
  chat("late-company", "vv", ["It's so late, {b}~|yawn|sleepy", "Mm… they're still up~|chin|sleepy", "Let's keep them company quietly~|fingerHeart|relaxed", "Mm-hm~ ♡|heart|relaxed"], hours(23, 3)),
  chat("rain-tea", "vv", ["The rain makes me want tea~|talk|relaxed", "Me too, {a}~ and a blanket|hug|relaxed", "Rainy day cozy club~|cheer", "Members: us two~ ♪|peace"], wet),
  chat("snow-angels", "vv", ["{b}~! Snow! Let's make snow angels!|cheer|surprised", "Only if we have cocoa after~|tilt", "Deal~ ♪|peace"], isCondition("snow")),
  chat("melting", "vv", ["It's {t}… I'm melting, {b}~|sway|sleepy", "Ice cream break?|tilt", "Yes please~!|cheer"], band_("hot")),
  chat("scarf-buddies", "vv", ["Brr~ {t} today!|hug|neutral", "Scarf buddies, {a}?|hug", "Scarf buddies~ ♡|heart"], band_("cold")),
  chat("cloud-princesses", "vv", ["So foggy out, {b}~|chin|relaxed", "Like we're on a cloud~|sway", "Cloud princesses~!|cheer"], isCondition("fog")),
  chat("nap-weather", "vv", ["Gray skies… nap weather~|yawn|sleepy", "Cozy nap weather, {a}~|hug|relaxed", "Nap buddies~|heart|relaxed"], isCondition("cloudy")),
  chat("thunder-brave", "vv", ["Eep~! Was that thunder?|hug|surprised", "It's okay, {a}~ I'm here.|hug|relaxed", "Thank you, {b}~ ♡|heart"], isCondition("storm")),
  chat("parasol", "vv", ["It's so bright outside today~", "Let's pretend we're on a picnic, {a}~|cheer", "With a pretty parasol~|sway", "So elegant~ Ehehe!|peace"], (s) => isCondition("clear")(s) && day(s)),
  chat("cloud-bunny", "vv", ["That cloud looks like a bunny~", "Where, {a}? Oh~ I found it!|tilt", "And that one's a teacup~|chin", "Tea party in the sky~ ♪|cheer"], (s) => (isCondition("partly")(s) || isCondition("cloudy")(s)) && day(s)),
  chat("mild-walk", "vv", ["It's {t} out~ so nice!", "Perfect walking weather, {a}~|sway", "Let's stroll around the screen~!|cheer"], band_("mild")),

  // A woman, then the cat.
  chat("kitty-breakfast", "vc", ["Good morning, {b}~! Hungry?|waveBoth", "Nya nya!|bounce", "Fishy breakfast coming up~", "Purrrr~ ♡|heart"], hours(5, 10)),
  chat("tail-touch", "vc", ["{b}, your tail is so fluffy today~", "Mrrp~?|tilt", "Can I touch it? Just once~?|shy", "Nya!|bounce|neutral", "Ehehe~ okay, okay, no touching!|peace"]),
  chat("best-cushion", "vc", ["{b}, can you keep a secret?|talk|neutral", "Mrrp?|tilt", "I saved you the best cushion~|fingerHeart", "Purrrr~ ♪|sway"]),
  chat("cheer-with-kitty", "vc", ["{b}, let's cheer for them~", "Nya nya~!|bounce", "Ganbare~! ♪|waveBoth", "Mrrp! ♪|bounce"]),
  chat("salmon-tuna", "vc", ["Do you like salmon or tuna, {b}?|tilt|neutral", "Mrrrow~!|bounce", "Both? Ehehe, greedy kitty~|peace", "Nya~ ♡|heart"]),
  chat("scarf-fur", "vc", ["{b}, were you sleeping on my scarf?|tilt|neutral", "…Mrrp?|tilt|neutral", "There's black fur all over it~", "Nyaa~|shy", "Ehehe~ it's okay, keep it warm!|fingerHeart"]),
  chat("paw-dance", "vc", ["Dance with me, {b}? Left paw, right paw~|sway", "Nya~ ♪|sway", "Now spin~!|cheer", "Mrrrow~!|bounce", "So cute~!|clap"]),
  chat("little-box", "vc", ["{b}, I found a little box for you~", "Mrrp?! Nya nya!|bounce|surprised", "Ehehe~ I knew you'd love it.|fingerHeart"]),
  chat("cutest-kitty", "vc", ["Who's the cutest kitty? {b} is~!|fingerHeart", "Purrrr~|sway|relaxed", "Yes you are~ ♡|heart"]),
  chat("staring", "vc", ["{b}, what are you staring at?|tilt|neutral", "Mrrp…|tilt|neutral", "The cursor again~? Ehehe|peace", "Nya!|bounce"]),
  chat("bow-advice", "vc", ["{b}, the pink bow or the blue one?|chin|neutral", "Mrrrow~", "Pink? Pink it is~!|cheer", "Nya~ ♪|bounce"]),
  chat("lap-plan", "vc", ["Want to nap on my lap later, {b}?|tilt", "Purrrr~ ♡|heart|relaxed", "Ehehe~ it's a plan!|fingerHeart"]),
  chat("kitty-dinner", "vc", ["Dinner time, {b}~", "Nya nya nya!|bounce|surprised", "Ehehe~ so excited!|cheer", "Mrrp~ ♡|heart"], hours(17, 21)),
  chat("kitty-late", "vc", ["Still awake, {b}?|yawn|sleepy", "Mrrr…|yawn|sleepy", "Let's be quiet so they can focus~|fingerHeart|relaxed", "Purr…|sway|relaxed"], hours(23, 3)),
  chat("kitty-cold", "vc", ["It's {t}, {b}~ come snuggle!|hug", "Purrrr~ ♡|hug|relaxed", "Warm kitty~|heart|relaxed"], band_("cold")),
  chat("kitty-storm", "vc", ["Don't worry, {b}~ it's just thunder.|hug|relaxed", "Mrrow…|hug|neutral", "I've got you~ ♡|heart|relaxed"], isCondition("storm")),
  chat("kitty-thanks", "vc", ["Thanks for keeping me company, {b}~|talk|relaxed", "Mrrp~ ♡|heart", "Best kitty ever~|fingerHeart"]),
  chat("kitty-sing", "vc", ["La la la~ ♪ sing with me, {b}?|sway", "Nyaa~ ♪|sway", "Ehehe~ beautiful!|clap", "Mrrrow~ ♪|sway"]),
  chat("whiskers", "vc", ["{b}, your whiskers are twitching~|talk|surprised", "Mrrp?|tilt", "Did you smell a snack?|chin", "Nya!|bounce", "Ehehe~ thought so!|peace"]),
  chat("guard-kitty", "vc", ["Are you guarding the desktop, {b}?|tilt", "Mrrp!|bounce", "Such a brave kitty~|cheer"]),
  chat("innocent-face", "vc", ["{b}… did you knock something over?|tilt|neutral", "…Nya?|tilt|neutral", "Ehehe~ that innocent face~|fingerHeart", "Purrrr~|sway"]),
  chat("kitty-hot", "vc", ["It's {t}, {b}~ let's find some shade|talk", "Nya…|sway|sleepy", "Cool floor nap~?|tilt", "Mrrp~ ♡|heart"], band_("hot")),
  chat("kitty-brush", "vc", ["Brushing time, {b}~!", "Mrrrow?|tilt|surprised", "So shiny and soft now~|fingerHeart", "Purrrr~|sway|relaxed"]),
  chat("kitty-their-turn", "vc", ["Look, {b}~ they're working hard.", "Mrrp?|tilt", "Let's sit quietly and cheer~|fingerHeart|relaxed", "Purr~|sway|relaxed"]),

  // The cat, then a woman.
  chat("kuro-good-morning", "cv", ["Mrrp! Mrrp!|bounce", "Good morning to you too, {a}~!|waveBoth", "Nya~ ♪|bounce", "Breakfast? Coming right up~"], hours(5, 10)),
  chat("kuro-lap", "cv", ["Mrrrow~?|tilt", "You want to sit with me, {a}?|tilt", "Purrrr~|heart", "Come here, fluffy~ ♡|hug"]),
  chat("kuro-chase", "cv", ["Nya nya nya!|bounce|surprised", "What is it, {a}? The cursor again?|tilt", "Mrrp!|bounce", "Ehehe~ go get it!|cheer"]),
  chat("kuro-no-treats", "cv", ["Mrrrooow…|talk|neutral", "Aww, what's wrong, {a}?|tilt|neutral", "Nya…|talk|sad", "No treats left? I'll find some~|cheer", "Purrrr~ ♡|heart"]),
  chat("kuro-proud", "cv", ["Mrrp! ♪|bounce", "You look proud, {a}~ did you catch something?|tilt", "Nya!|bounce", "A pixel? Ehehe, so brave~|clap"]),
  chat("kuro-boop", "cv", ["Mrrp~ boop!|tilt", "Ehehe~ did you just boop me, {a}?|shy", "Nya~|bounce", "Boop back~!|fingerHeart"]),
  chat("kuro-song", "cv", ["Nyaa~ ♪ nyaa~ ♪|sway", "Ooh, a song, {a}~?|tilt", "Mrrrow~ ♪|sway", "So pretty~! Encore!|clap"]),
  chat("kuro-busy-human", "cv", ["Mrrp?|tilt", "They're busy right now, {a}~", "Nya…|tilt|neutral", "Let's cheer quietly~ ♪|fingerHeart"]),
  chat("kuro-yawn", "cv", ["Mrrr… nyaaawn~|yawn|sleepy", "Sleepy already, {a}?|tilt", "Purr…|sway|sleepy", "Okay~ nap time for kitty~|hug|relaxed"]),
  chat("kuro-gift", "cv", ["Mrrp! Mrrp!|bounce", "Ooh, did you bring me something, {a}?|tilt|surprised", "Nya~ ♡|heart", "A dust bunny? Ehehe~ thank you!|peace"]),
  chat("kuro-jealous", "cv", ["Mrrrow…|tilt|neutral", "Aww, are you jealous, {a}?|tilt", "…Nya.|tilt|neutral", "You're my favorite kitty, silly~|hug", "Purrrr~ ♡|heart"]),
  chat("kuro-party", "cv", ["Nya~ ♪ nya~ ♪|bounce", "Dance party, {a}~?|cheer", "Mrrp!|bounce", "Let's go~! ♪|sway"]),
  chat("kuro-dinner", "cv", ["Mrrrow~?|tilt", "Yes yes, dinner soon, {a}~", "Nya nya!|bounce", "So impatient~ Ehehe|peace"], hours(17, 21)),
  chat("kuro-late", "cv", ["Mrrr… so sleepy…|yawn|sleepy", "It's late, huh, {a}~|yawn|sleepy", "Purr…|sway|relaxed", "Let's curl up soon~|hug|relaxed"], hours(23, 3)),
  chat("kuro-rain", "cv", ["Mrrow… rain, rain…|tilt|neutral", "It's just rain, {a}~ we're cozy in here|hug|relaxed", "Purrrr~|heart|relaxed"], wet),
  chat("kuro-snow", "cv", ["Nya?! Nya nya!|bounce|surprised", "Ehehe~ it's snow, {a}! So pretty, right?|cheer", "Mrrp~ ♪|bounce"], isCondition("snow")),
  chat("kuro-thanks", "cv", ["Purrrr~ ♡|heart|relaxed", "Aww, you're welcome, {a}~|fingerHeart", "Mrrp~|bounce"]),
  chat("kuro-window-seat", "cv", ["Mrrp? Up there?|tilt", "Want to sit up there, {a}? Let's go~|cheer", "Nya~! ♪|bounce"]),

  // Two cats.
  chat("cats-nap", "cc", ["Mrrr… so sleepy…|yawn|sleepy", "Purr… curl up with me…|sway|relaxed", "Purrrr…|sway|relaxed"]),
  chat("cats-groom", "cc", ["Mrrp~ hold still, ear wash~|tilt", "Purrrr~|heart|relaxed", "Nya~ ♡|bounce"]),
  chat("cats-chase", "cc", ["Nya nya nya!|bounce|surprised", "Mrrrow!|bounce", "Nya~! ♪|bounce", "Purr~|sway|relaxed"]),
  chat("cats-snack", "cc", ["Mrrp? Sniff, sniff…|tilt|neutral", "Nya! Snack!|bounce|surprised", "Mrrrow~ ♪|bounce", "Purrrr~|heart"]),
  chat("cats-sing", "cc", ["Nyaa~ ♪|sway", "Nyaa~ ♪ ♪|sway", "Mrrrow~ ♪|sway"]),
  chat("cats-cursor", "cc", ["Mrrp! The cursor!|bounce|surprised", "Nya?!|tilt|surprised", "Nya nya nya!|bounce"]),
];

/** Every chat (exported for the tests). */
export const CHATS: readonly ChatTemplate[] = [...FIRST_CHATS, ...HOUSE_CHATS];

/** A chat for some personalities, written like `chat` ("text|gesture|mood"). */
function duo(id: string, pair: Pair, who: NonNullable<ChatTemplate["who"]>, lines: readonly string[], when?: (scene: Scene) => boolean): ChatTemplate {
  return when ? { id, pair, who, when, lines: lines.map(line) } : { id, pair, who, lines: lines.map(line) };
}

/**
 * Chats for their personalities (0.1.62), each for the `who` it names; when
 * one fits, it comes about 60 % of the time (today's chats otherwise). The
 * women may use their personality gestures (a pout with an "angry" mood), the
 * cat says cat things. Wholesome like everything here: the yandere is only the
 * cute, comedic kind, and the annoying one is silly, never mean.
 */
export const PERSONALITY_CHATS: readonly ChatTemplate[] = [
  // A yandere starts, with anyone: comically jealous of the user's attention.
  duo("yan-next-pat", "vv", { a: ["yandere"] }, ["{b}~ let's make a deal.|stare|neutral", "A deal?|tilt|neutral", "The next head pat is mine~ ♡|heart", "And the one after that, {a}?|chin", "Also mine~ Ehehe~ ♡|fingerHeart"]),
  duo("yan-favorite", "vv", { a: ["yandere"] }, ["{b}, who's their favorite, do you think?|stare|neutral", "Hmm… all of us?|tilt", "Wrong~ It's me~ ♡|heart", "You're so sure, {a}~|peace", "I practice my smile every day~ ♡|stare"]),
  duo("yan-schedule", "vv", { a: ["yandere"] }, ["I made a schedule, {b}~|talk", "Ooh, for what?|tilt", "Every minute: stay close to them~ ♡|stare", "That's… every minute, {a}.|chin|neutral", "Exactly~ ♡|heart"]),
  duo("yan-cursor-spot", "vv", { a: ["yandere"] }, ["{b}, the spot by the cursor is mine~|stare|neutral", "Since when, {a}?|tilt|surprised", "Since forever~ I called it~ ♡|fingerHeart", "Can I borrow it for a minute?|tilt", "…Thirty seconds. I'm counting~ ♡|pout|angry"]),
  // Anyone, then a yandere.
  duo("yan-every-second", "vv", { b: ["yandere"] }, ["{b}, they're working so hard today~|talk", "I know~ I've cheered every second~ ♡|stare", "Every second, {b}?|tilt|surprised", "Every single one~ ♡|heart"]),
  duo("yan-cushion", "vv", { b: ["yandere"] }, ["{b}, wanna share the comfy cushion?|tilt", "Only the half closest to them~ ♡|stare", "Ehehe~ deal, {b}!|peace"]),
  duo("yan-yan", "vv", { a: ["yandere"], b: ["yandere"] }, ["{b}… are you smiling at them?|stare|neutral", "Are YOU smiling at them, {a}?|stare|neutral", "…We both are.|pout|angry", "Then let's take turns~ ♡|fingerHeart", "Me first~ ♡|heart"]),
  duo("yan-tsun", "vv", { a: ["yandere"], b: ["tsundere"] }, ["{b}, you like them too, don't you~?|stare", "W-what? No! Not at all!|armsCrossed|surprised", "Good~ Then they're all mine~ ♡|heart", "…I didn't say THAT either, {a}!|pout|angry"]),

  // A shy one starts.
  duo("shy-liked-dance", "vv", { a: ["shy"] }, ["U-um… {b}?|fidget|neutral", "Yes?|tilt", "N-never mind… ehehe…|shy", "Tell me~ I won't laugh!|fingerHeart", "I… I liked your dance today.|fidget", "Aww~ thank you, {a}!|heart"]),
  duo("shy-cookie", "vv", { a: ["shy"] }, ["{b}… c-can I have half your cookie?|fidget|neutral", "Of course~ here, {a}!|cheer", "Th-thank you… it's yummy…|shy"]),
  duo("shy-concert", "vv", { a: ["shy"] }, ["La… la…|sway|relaxed", "Ooh, sing louder, {a}~|tilt", "N-no way… only you can hear…|shy", "Then it's our secret concert~ ♪|peace"]),
  // Anyone, then a shy one.
  duo("shy-ribbon", "vv", { b: ["shy"] }, ["Hi hi, {b}~!|waveBoth", "H-hi…|wave|neutral", "Your ribbon is so pretty today~|fingerHeart", "U-um… th-thank you, {a}…|hairTwirl"]),
  duo("shy-shy", "vv", { a: ["shy"], b: ["shy"] }, ["U-um…|fidget|neutral", "Um…|fidget|neutral", "Y-you go first, {b}…|shy", "N-no, you first, {a}…|shy", "…Ehehe.|hairTwirl"]),

  // An annoying one starts: silly, never mean.
  duo("annoy-hey", "vv", { a: ["annoying"] }, ["Hey. Hey. {b}.|pester", "…What is it, {a}?|tilt|neutral", "Hi~!|waveBoth", "That's it?|chin|neutral", "Hey. Hey.|pester"]),
  duo("annoy-done-yet", "vv", { a: ["annoying"] }, ["{b}, are they done yet?|tapFoot|neutral", "Not yet~ they're busy.|talk", "How about now?|tilt", "…Still no, {a}.|chin|neutral", "Now?|pester", "Ehehe~ shh!|fingerHeart"]),
  duo("annoy-poke", "vv", { a: ["annoying"] }, ["Poke.|talk", "Eh?|tilt|surprised", "Poke, poke~|bounce", "{a}~! Stop it~ Ehehe!|shy", "One more poke, {b}. For luck~|peace"]),
  // Anyone, then an annoying one.
  duo("annoy-nap", "vv", { b: ["annoying"] }, ["{b}, I'm gonna nap for a bit~|yawn|sleepy", "Sure~! …Are you asleep yet?|tilt", "Not with you asking, {b}!|pout|angry", "Ehehe~ goodnight~! …Now?|pester"]),
  duo("annoy-annoy", "vv", { a: ["annoying"], b: ["annoying"] }, ["Hey, {b}.|pester", "Hey, {a}.|pester", "I said hey first.|handsOnHips", "I said it louder~|pester", "Hey hey hey hey~!|bounce", "Okay, you win~ Ehehe|peace"]),
  // Annoying and tough, annoying and shy, annoying and spunky.
  duo("annoy-tough", "vv", { a: ["annoying"], b: ["tough"] }, ["{b}. {b}. {b}~|pester", "What.|armsCrossed|neutral", "Just checking you're still cool~|peace", "Still cool. Shoo, {a}.|handsOnHips|neutral", "Okay! …Hey, {b}.|pester", "…Hmph. Hi.|armsCrossed"]),
  duo("tough-annoy", "vv", { a: ["tough"], b: ["annoying"] }, ["{b}, quit tapping your foot.|armsCrossed|neutral", "I'm not tapping~|tapFoot", "You're tapping right now.|handsOnHips|neutral", "It's a dance, {a}~ Wanna join?|bounce", "…Fine. One step.|armsCrossed"]),
  duo("annoy-shy", "vv", { a: ["annoying"], b: ["shy"] }, ["{b}~! Whatcha doing?|pester", "U-um… nothing…|fidget|neutral", "Can I do nothing with you?|tilt", "…O-okay. Quietly, {a}?|shy", "Super quietly~! …Hi.|fingerHeart"]),
  duo("shy-annoy", "vv", { a: ["shy"], b: ["annoying"] }, ["{b}… u-um, a little quieter…?|fidget|neutral", "OKAY! …Oops. Okay~|cheer|surprised", "Ehehe… thank you…|shy", "Whisper champion, that's me~ ♪|peace"]),
  duo("annoy-spunky", "vv", { a: ["annoying"], b: ["spunky"] }, ["Hey {b}! Hey! Hey!|pester", "HEY {a}! HEY! HEY!|pester", "…You're louder than me.|tilt|surprised", "Loudest in the house! Let's gooo!|cheer"]),

  // A tough one starts: blunt, secretly protective.
  duo("tough-quiet-cheer", "vv", { a: ["tough"] }, ["{b}. They've got a lot to do today.|handsOnHips|neutral", "Should we cheer for them?|tilt", "Quietly. No distractions.|armsCrossed|neutral", "Silent cheer, then~|fingerHeart", "…Good. That's the spirit, {b}.|handsOnHips"]),
  duo("tough-squats", "vv", { a: ["tough"] }, ["Training time, {b}. Ten squats.|flex", "Ten?! Ehh…|tilt|surprised", "Fine. Five. And a snack after.|handsOnHips", "Deal, {a}~!|cheer"]),
  // Anyone, then a tough one.
  duo("tough-pudding", "vv", { b: ["tough"] }, ["{b}, can you open this pudding?|tilt|neutral", "Hand it over.|handsOnHips|neutral", "Wow, one try~!|clap|surprised", "Obviously. Enjoy, {a}.|flex"]),
  duo("tough-tsun", "vv", { a: ["tough"], b: ["tsundere"] }, ["You worry about them a lot, {b}.|armsCrossed|neutral", "D-do not! Who said that?!|pout|angry", "Your face did.|handsOnHips", "Hmph! …They should take a break, though.|armsCrossed|neutral"]),
  // Spunky vs tough: a friendly rivalry.
  duo("spunky-tough-race", "vv", { a: ["spunky"], b: ["tough"] }, ["{b}! Race you to the top window!|cheer", "You'll lose, {a}.|armsCrossed|neutral", "Says who~?!|bounce", "Says the champion.|handsOnHips", "Ready, set… hey, wait for me!|bounce|surprised"]),
  duo("tough-spunky-arm", "vv", { a: ["tough"], b: ["spunky"] }, ["{b}. Arm wrestle. Now.|flex|neutral", "Ooh, you're on, {a}~!|cheer", "Hope you stretched.|handsOnHips", "I never lose! …Often!|flex", "…Respect.|armsCrossed"]),

  // A spunky one starts.
  duo("spunky-everything", "vv", { a: ["spunky"] }, ["{b}! {b}! Let's do something fun!|bounce", "Like what, {a}?|tilt", "Everything! Dance, race, games!|cheer", "One at a time~?|chin", "Dance first! Let's gooo!|cheer"]),
  duo("spunky-eleven", "vv", { a: ["spunky"] }, ["Rock-paper-scissors rematch, {b}!|cheer", "We played ten times already~|tilt", "Eleven is my lucky number!|peace", "Ehehe~ okay, one more, {a}!|fingerHeart"]),
  // Anyone, then a spunky one.
  duo("spunky-jumping-jacks", "vv", { b: ["spunky"] }, ["{b}, I'm a little sleepy~|yawn|sleepy", "Sleepy?! Quick, jumping jacks!|bounce", "Ehh~ how about stretching?|stretch|relaxed", "Stretch-jumping! Go go, {a}!|cheer"]),
  duo("spunky-shy-dance", "vv", { a: ["spunky"], b: ["shy"] }, ["{b}! Dance with me! Right now!|bounce", "E-eh? In front of everyone…?|fidget|surprised", "Just us two~ a tiny dance!|peace", "…A t-tiny one. Okay, {a}.|shy", "Yay! Let's gooo~!|cheer"]),

  // A flirty one starts: charming and PG.
  duo("flirty-outfit", "vv", { a: ["flirty"] }, ["Hey {b}~ that outfit? Perfect on you.|wink", "Eh? Really~?|tilt|surprised", "Would I ever fib to you~?|hairTwirl", "Ehehe~ such a charmer, {a}!|peace"]),
  duo("flirty-wave", "vv", { a: ["flirty"] }, ["Ne, {b}~ should we wave at them?|hairTwirl", "A big wave or a little wave?|tilt", "A wink~ works every time.|wink", "Teach me, {a}~!|cheer"]),
  // Anyone, then a flirty one.
  duo("flirty-secret", "vv", { b: ["flirty"] }, ["{b}, how do you always look so good?|tilt", "Confidence~ and a good ribbon.|wink", "Teach me your secrets~|fingerHeart", "Lesson one: smile like this, {a}~|wink"]),
  // Shy and flirty, flirty and tsundere.
  duo("flirty-shy-smile", "vv", { a: ["flirty"], b: ["shy"] }, ["{b}~ your smile is lovely, you know.|wink", "E-eh?! M-me?|shy|surprised", "Mm-hm~ show it more often~|hairTwirl", "U-um… like this, {a}…?|fidget", "Perfect~ ♡|fingerHeart"]),
  duo("shy-flirty-wink", "vv", { a: ["shy"], b: ["flirty"] }, ["U-um, {b}… how do you wink?|fidget|neutral", "Easy~ like this!|wink", "L-like th… both eyes closed…|shy", "That's a blink, {a}~ Adorable!|peace"]),
  duo("flirty-tsun", "vv", { a: ["flirty"], b: ["tsundere"] }, ["{b}~ you look extra lovely today.|wink", "W-what?! Stop that!|armsCrossed|surprised", "Never~ ♡|wink", "…Hmph. You look nice too, {a}. I guess.|pout|angry"]),

  // A tsundere starts: prickly outside, caring inside.
  duo("tsun-seat", "vv", { a: ["tsundere"] }, ["I saved you a seat, {b}. N-not on purpose!|armsCrossed|neutral", "Aww, thank you, {a}~|heart", "It was just… empty. That's all!|pout|angry", "Ehehe~ sure it was~|fingerHeart"]),
  duo("tsun-proud", "vv", { a: ["tsundere"] }, ["Hmph. They're working hard. Whatever.|armsCrossed|neutral", "You're proud of them, {a}~|tilt", "I-I am not! …Maybe a little.|pout|angry", "A little a lot~?|peace", "Don't push it, {b}!|armsCrossed|surprised"]),
  // Anyone, then a tsundere.
  duo("tsun-pudding", "vv", { b: ["tsundere"] }, ["{b}~ want to share my pudding?|tilt", "I-it's not like I wanted any…|armsCrossed|neutral", "Okay~ I'll eat it all, then!|peace", "W-wait, {a}! Half. I'll take half.|pout|angry"]),
  // Tsundere and sweet, two tsunderes.
  duo("tsun-sweet-hair", "vv", { a: ["tsundere"], b: ["sweet"] }, ["{b}, your hair is messy. Hold still.|armsCrossed|neutral", "Ehehe~ you're fixing it for me?|tilt", "Only because it bugs me! …There.|pout|angry", "Thank you, {a}~ ♡|heart", "Hmph. You're… welcome.|shy"]),
  duo("sweet-tsun-cookie", "vv", { a: ["sweet"], b: ["tsundere"] }, ["{b}~ thank you for the last cookie!|heart", "I didn't save it for you or anything!|armsCrossed|surprised", "It had a little heart on it~|fingerHeart", "It… came that way. Hmph.|pout|angry", "It was perfect, {b}~ ♡|hug"]),
  duo("tsun-tsun", "vv", { a: ["tsundere"], b: ["tsundere"] }, ["Hmph. Hi, {b}.|armsCrossed|neutral", "Hmph. Hi yourself, {a}.|armsCrossed|neutral", "…I didn't miss you or anything.|pout|angry", "Me neither. At all.|pout|angry", "…Hug?|shy", "…Fine. A quick one.|hug"]),

  // A woman and Kuro: she talks, the cat says cat things.
  duo("yan-kuro-pets", "vc", { a: ["yandere"] }, ["{b}… do they pet you more than me?|stare|neutral", "Mrrp?|tilt|neutral", "So fluffy… no wonder~ Hmph~|pout|angry", "Purrrr~|headBump", "…Okay, we can share them~ ♡|heart"]),
  duo("kuro-yan-spot", "cv", { b: ["yandere"] }, ["Purrrr~|slowBlink|relaxed", "{a}… is that my spot near them?|stare|neutral", "Mrrp~|loaf|relaxed", "Fine~ we'll share. Just this once~ ♡|heart"]),
  duo("tough-kuro-patrol", "vc", { a: ["tough"] }, ["{b}. Report. Any bugs on patrol?|handsOnHips|neutral", "Mrrp!|bounce", "Good work, partner.|flex", "Nya~ ♪|bounce"]),
  duo("kuro-tough-treat", "cv", { b: ["tough"] }, ["Mrrrow?|tilt|neutral", "No treats, {a}. Rules are rules.|armsCrossed|neutral", "Nyaa…|tilt|sad", "…Fine. One. Don't tell anyone.|handsOnHips", "Purrrr~ ♡|headBump"]),
  duo("shy-kuro-pet", "vc", { a: ["shy"] }, ["U-um… {b}? Can I pet you?|fidget|neutral", "Mrrp~|headBump", "S-so soft… ehehe…|shy"]),
  duo("annoy-kuro-hey", "vc", { a: ["annoying"] }, ["{b}. {b}. {b}~|pester", "…Mrrp.|tilt|neutral", "Hi! That's all~|waveBoth", "Mrrow… purr.|loaf|relaxed"]),
  duo("tsun-kuro-pet", "vc", { a: ["tsundere"] }, ["I'm NOT petting you, {b}. Hmph.|armsCrossed|neutral", "Purrrr~|headBump", "…Okay. Maybe a little.|shy"]),
  duo("spunky-kuro-chase", "vc", { a: ["spunky"] }, ["{b}! Chase the cursor with me!|cheer", "Nya nya!|bounce", "Go go go~! Let's gooo!|bounce", "Mrrrow~ ♪|bounce"]),
  duo("flirty-kuro-style", "vc", { a: ["flirty"] }, ["{b}~ who's the most stylish kitty?|wink", "Mrrp~|slowBlink", "That's right~ you are.|hairTwirl"]),
];

/** How often a chat for their personalities comes when one fits (0.1.62). */
const THEIR_CHATS = 0.6;

/** Whether a chat is one for these personalities (`pa` the starter's, `pb` the other's). */
function fitsWho(c: ChatTemplate, pa: Personality, pb: Personality): boolean {
  const who = c.who;
  return !!who && (!who.a || who.a.includes(pa)) && (!who.b || who.b.includes(pb));
}

/** The last few chats started from this window, so the same one doesn't come right back. */
const recentChats: string[] = [];
const RECENT_CHATS = 40;

/** A short chat (3 to 6 lines) between companion `a` (who starts) and `b`. */
export function chatScript(a: Speaker, b: Speaker, context: Context | null, rand: () => number = Math.random): ScriptLine[] {
  return chatScriptAt(a, b, context, rand, new Date());
}

/** Every character chat (0.1.63) of every script, gathered once. */
let characterChatList: readonly CharacterChat[] | null = null;
function characterChats(): readonly CharacterChat[] {
  return (characterChatList ??= Object.values(SCRIPTS).flatMap((s) => s.chats));
}

/** A character chat's lines, read once ("text|gesture|mood" as `line` reads it). */
const characterLines = new WeakMap<CharacterChat, readonly (readonly [text: string, gesture: Gesture, mood: Mood])[]>();
function linesOfChat(c: CharacterChat): readonly (readonly [text: string, gesture: Gesture, mood: Mood])[] {
  let lines = characterLines.get(c);
  if (!lines) {
    lines = c.lines.map(line);
    characterLines.set(c, lines);
  }
  return lines;
}

/** Whether a speaker is the built-in character `id` (and Kuro the cat, the women women). */
function isCharacter(s: Speaker, id: CharacterId): boolean {
  return s.id === id && scriptFor(s.id, s.kind) !== null;
}

/** Whether a character chat may come at this local hour (from ≤ hour < to; from > to wraps past midnight). */
function inHours(c: CharacterChat, hour: number): boolean {
  if (!c.hours) return true;
  const [from, to] = c.hours;
  return from <= to ? hour >= from && hour < to : hour >= from || hour < to;
}

/**
 * One of the two characters' own chats (0.1.63), `SCRIPT_CHATS` of the time
 * when one fits them, in either order; null otherwise, with no random draw
 * when none fits (a custom character, no id). Whoever starts, each line is
 * said by the character it was written for, and {a}/{b} are the chat's own
 * `a` and `b`.
 */
function characterChatAt(a: Speaker, b: Speaker, rand: () => number, hour: number): ScriptLine[] | null {
  if (!a.id || !b.id || a.id === b.id) return null;
  const fits = characterChats().filter((c) => ((isCharacter(a, c.a) && isCharacter(b, c.b)) || (isCharacter(a, c.b) && isCharacter(b, c.a))) && inHours(c, hour));
  if (!fits.length || rand() >= SCRIPT_CHATS) return null;
  // Not one of the last few of theirs (never more than 60 % of those that fit).
  const ids = new Set(fits.map((c) => c.id));
  const keep = Math.min(RECENT_CHATS, Math.floor(fits.length * 0.6));
  const recent = keep > 0 ? recentChats.filter((id) => ids.has(id)).slice(-keep) : [];
  const fresh = fits.filter((c) => !recent.includes(c.id));
  const pool = fresh.length > 0 ? fresh : fits;
  const picked = pool[int(rand, pool.length)];
  recentChats.push(picked.id);
  if (recentChats.length > RECENT_CHATS) recentChats.shift();
  const starterIsA = picked.a === a.id;
  const nameA = nameOrNone(a.name) ?? (a.kind === "cat" ? "Kitty" : "friend");
  const nameB = nameOrNone(b.name) ?? (b.kind === "cat" ? "Kitty" : "friend");
  const vars = starterIsA ? { a: nameA, b: nameB } : { a: nameB, b: nameA };
  return linesOfChat(picked).map(([spoken, gesture, mood], i) => {
    const text = fill(spoken, vars);
    const who = (starterIsA ? i % 2 : 1 - (i % 2)) as 0 | 1;
    return { who, text, seconds: lineSeconds(text), gesture, mood };
  });
}

/** `chatScript` at a given wall-clock time (for the time-of-day chats). */
export function chatScriptAt(a: Speaker, b: Speaker, context: Context | null, rand: () => number, wall: Date): ScriptLine[] {
  // Two built-in characters: now and then one of their own chats (0.1.63).
  const theirOwn = characterChatAt(a, b, rand, wall.getHours());
  if (theirOwn) return theirOwn;
  const pair = `${a.kind === "cat" ? "c" : "v"}${b.kind === "cat" ? "c" : "v"}` as Pair;
  const sky = context?.weather;
  const weather = usable(sky) ? sky : null;
  const scene: Scene = { weather, band: weather ? band(weather) : null, hour: wall.getHours() };
  const fitsScene = (c: ChatTemplate): boolean => c.pair === pair && (!c.when || c.when(scene));
  const today = CHATS.filter((c) => !c.who && fitsScene(c));
  // Chats for their personalities, about 60 % of the time when one fits. No
  // draw when none does, so two sweet ones get today's chats exactly as before.
  const pa = personalityOfSpeaker(a);
  const pb = personalityOfSpeaker(b);
  const theirs = [...CHATS, ...PERSONALITY_CHATS].filter((c) => fitsScene(c) && fitsWho(c, pa, pb));
  const fits = theirs.length > 0 && (today.length === 0 || rand() < THEIR_CHATS) ? theirs : today;
  if (!fits.length) return [];
  // Not one of the last few (up to 40, and never more than 60 % of the chats that fit, so some always remain).
  const keep = Math.min(RECENT_CHATS, Math.floor(fits.length * 0.6));
  const recent = keep > 0 ? recentChats.slice(-keep) : [];
  const fresh = fits.filter((c) => !recent.includes(c.id));
  const pool = fresh.length > 0 ? fresh : fits;
  // Chats about the weather or the time of day are a bit more likely when they apply.
  const picked = pool[weighted(pool.map((c) => (c.when ? 1.6 : 1)), rand)];
  recentChats.push(picked.id);
  if (recentChats.length > RECENT_CHATS) recentChats.shift();
  const vars = {
    a: nameOrNone(a.name) ?? (a.kind === "cat" ? "Kitty" : "friend"),
    b: nameOrNone(b.name) ?? (b.kind === "cat" ? "Kitty" : "friend"),
    t: weather ? degrees(weather.temperature, weather.unit) : "",
  };
  return picked.lines.map(([spoken, gesture, mood], i) => {
    const text = fill(spoken, vars);
    return { who: (i % 2) as 0 | 1, text, seconds: lineSeconds(text), gesture, mood };
  });
}

// ------------------------------------------------------------------ games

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
  | "thanks" // after playing together
  | "hug" // going for a hug (a woman, or Kuro asking for a cuddle)
  | "hugged" // answering a hug
  | "kiss" // giving a friendly peck on the cheek
  | "kissed" // getting one: a little blush
  | "pet" // a woman petting Kuro
  | "petted" // Kuro being petted
  | "busy" // a picked partner who can't play now (tucked away, held, busy) declining
  | "sleepy" // the same, asleep from a nap the user asked for: a mumbled no
  | "coming" // a picked partner on another monitor heading over
  // Meals together (0.1.62).
  | "inviteCafe" // asking another one (or saying, alone) for a café break: coffee or tea and a little treat
  | "inviteMeal" // the same for a proper meal
  | "inviteDessert" // the same for dessert: cake, a parfait
  | "itadakimasu" // just before the first bite or sip
  | "yummy" // while eating or drinking
  | "cheers" // raising her cup to the partner's
  | "feed" // offering the partner a bite: "say aaah~"
  | "fed" // after taking the offered bite
  | "full"; // finishing: "gochisousama~"

const GAME_LINES: Record<Kind, Record<GameMoment, readonly string[]>> = {
  vrm: {
    invite: ["Wanna play~?", "Ne ne, let's play!", "Play time~?"],
    accept: ["Yay, let's play~!", "Okay~! ♪", "Sure sure~!"],
    decline: ["Maybe later~", "Next time, okay?", "Ehehe, not right now~"],
    rps: ["Rock, paper, scissors!", "Jan, ken, pon!", "Rock, paper, scissors~!"],
    win: ["Yatta~! I won!", "Victory~! ♪", "Ehehe, I win~!"],
    lose: ["Aww, you win~!", "So strong~!", "Next time I'll win~!"],
    tie: ["A tie~! Again?", "Same same~!", "Great minds~!"],
    pattyCake: ["Pat-a-cake, pat-a-cake~ ♪", "Clap, clap~ ♪", "Pat, pat, clap~!"],
    dance: ["Let's dance~! ♪", "Dance time~!", "Music, please~! ♪"],
    applause: ["So good~!", "Kawaii~! ♪", "Bravo~!"],
    highFive: ["High five~!", "Yay, high five!", "Up top~!"],
    thanks: ["That was fun~!", "Thanks for playing~ ♡", "Let's play again soon~!"],
    hug: ["Hug time~!", "C'mere, bestie~ ♡", "Squishy hug~!", "Group hug? Just us two~!", "Hug, hug~!"],
    hugged: ["Ehehe~ warm!", "Aww, thank you~ ♡", "Best hugs ever~!", "Squeeze~!", "Mmm, cozy~"],
    kiss: ["Chu~! ♡", "A little cheek kiss~!", "Chu~ for my bestie!", "Chu~ hehe!", "Friendship peck~!"],
    kissed: ["Ehehe~ thank you, bestie!", "Aww~ so sweet!", "Hehe, right back at you~ ♡", "You're the best~!", "So sweet~!"],
    pet: ["Good kitty~", "Who's a good kitty~?", "So fluffy~!", "Pat, pat~ ♡", "Soft soft~!"],
    petted: ["Ehehe~ thank you!", "That tickles~!", "Mmm~ nice!"],
    busy: ["Not right now~", "In a bit, okay?", "Gomen, later~!", "Give me a sec~"],
    sleepy: ["Zzz… later~", "Mmh… five more minutes…", "Zzz… mm-mm…", "Sleepy… later~"],
    coming: ["Coming~!", "On my way~!", "Wait for me~!", "Be right there~ ♪"],
    inviteCafe: ["Coffee break~?", "Café time~? ♪", "Tea and a treat~?", "Let's go to the café~!", "A cozy café break~?", "Warm drinks together~?"],
    inviteMeal: ["Let's eat together~!", "Meal time~! ♪", "I'm hungry~ let's eat!", "Food together~? ♪", "A proper meal~? Yes!", "Tummy's rumbling~ eat?"],
    inviteDessert: ["Cake time~! ♪", "Dessert~? Yes please!", "Something sweet~?", "Sweets break~? ♡", "Let's share dessert~!", "Sugar time~! ♪"],
    itadakimasu: ["Itadakimasu~!", "Let's dig in~! ♪", "It looks so good~!", "Itadakimasu~ ♡", "Time to eat~! ♪", "Waaah~ so pretty~!"],
    yummy: ["Mmm, yummy~!", "Oishii~! ♡", "So good~ ♪", "Meccha oishii~!", "Mmm~ heavenly~", "Best one ever~! ♪"],
    cheers: ["Cheers~! ♪", "Kanpai~!", "To us~! ♡", "Kanpai, bestie~!", "Clink~! ♪", "To friendship~! ♡"],
    feed: ["Say aaah~ ♡", "Here, try this~!", "Aaah~ open up!", "One bite for you~ ♪", "Try some, bestie~!", "Here comes a bite~!"],
    fed: ["Mmm! ♡ Thank you~", "Oishii~! ♡", "Ehehe, so good~", "Nom~! Yummy!", "Thank you, bestie~!", "Mmm~ sharing is best~"],
    full: ["Gochisousama~! ♡", "So full~ ♪", "That was yummy~!", "Gochisousama deshita~!", "Ahh~ happy tummy~", "Thanks for the meal~ ♡"],
  },
  cat: {
    invite: ["Mrrp? Play?", "Nya nya?", "Mrrrow~?"],
    accept: ["Nya!", "Mrrp~!", "Nyaa~ ♪"],
    decline: ["Mrrp... later.", "Nyaaawn… later.", "Mrrow~ nap first."],
    rps: ["Nya, nya, nya!", "Rock, paw, scissors~!", "Paw, paw, paw!"],
    win: ["Nya~! ♪", "Mrrp! Win!", "Purrrr~ ♪"],
    lose: ["Mrrow...", "Nyaa?!", "Mrrp~ good game."],
    tie: ["Nya? Again!", "Mrrp?", "Nya nya~"],
    pattyCake: ["Pat, pat, nya~!", "Paw, paw~ ♪", "Nya nya nya~ ♪"],
    dance: ["Nya~ ♪", "Mrrp, dance!", "Nyaa~ ♪ ♪"],
    applause: ["Nya nya!", "Purrrr~!", "Mrrp! ♪"],
    highFive: ["Paw five!", "Nya! Paw five~", "Mrrp! Paw boop!"],
    thanks: ["Purrrr~ ♡", "Nya~ fun!", "Mrrp~ again!"],
    hug: ["Mrrp~ cuddle?", "Nya~ nuzzle?", "Mrrrow~ ♡", "Headbump? Nya~"],
    hugged: ["Purrrr~ ♡", "Mrrp~ warm!", "Nya~ nuzzle, nuzzle~", "Mrrrp~ ♡"],
    kiss: ["Nose boop! Nya~ ♡", "Mrrp~ boop! ♡", "Nya~ blink, blink~ ♡"],
    kissed: ["Mrrp?! Nya~ ♡", "Purr~ blink, blink~", "Nyaa~ wiggle, wiggle!"],
    pet: ["Mrrp? Pets?", "Nya~ rub, rub~", "Mrrp~ headbump!"],
    petted: ["Purrrr~ ♡", "Purr purr~ ♡", "Mrrp~ purrrr~", "Nyaa~ ♡ purr~"],
    busy: ["Mrrow… later.", "Mrrp… not now.", "Nya… in a bit."],
    sleepy: ["Zzz… mrrp…", "Nyaaawn… nap.", "Mrrr… zzz…"],
    coming: ["Mrrp! Mrrp~!", "Nya nya~! Pitter-pat!", "Trot, trot~ mrrp!"],
    inviteCafe: ["Mrrp? Milk?", "Nya~ snack time?", "Mrrrow~ treats?", "Mrrp~ café? Nya!", "Nya? Cream break?"],
    inviteMeal: ["Nya! Food?", "Mrrp~ food time!", "Mrrrow~ hungry!", "Nya nya! Food bowl!", "Mrrp? Eat together?"],
    inviteDessert: ["Nya~ sweet?", "Mrrp? Cream?", "Nyaa~ treat time!", "Mrrow~ sweets?", "Purr~ dessert?"],
    itadakimasu: ["Nya~! ♪", "Mrrp! Sniff, sniff~", "Nyaa~ food!", "Mrrp~ nom time!", "Purr~ sniff~ ♪"],
    yummy: ["Mrrp~ lap, lap~ ♪", "Nom nom, nya~", "Purrrr~ yum!", "Nya~ crunch, crunch!", "Mrrrow~ tasty!"],
    cheers: ["Mrrp! ♪", "Nya~! Clink?", "Mrrrow~ ♪", "Nya! Paw up~!", "Purr~ boop the cup!"],
    feed: ["Mrrp? Share?", "Nya~ for you?", "Mrrp~ here?", "Nya? A nibble~?", "Purr~ you try!"],
    fed: ["Nom! Purrrr~ ♡", "Mrrp~ yum! ♡", "Nya~ tasty!", "Nyaa~ more?", "Purr~ nom nom~"],
    full: ["Purrrr~ full~", "Mrrp~ nap now.", "Nyaa~ lick, lick~ ♡", "Mrrow~ round tummy~", "Purr~ so full~ zzz"],
  },
};

/**
 * A short line (a few words) for a moment of a game. A woman with a
 * personality says her voice's own line for the moment most of the time
 * (about 70 %, when it has some), else the shared one; `name` is the partner,
 * for her lines with `{name}` (left out without it). The cat ignores both.
 */
export function gameLine(moment: GameMoment, kind: Kind, rand: () => number = Math.random, personality: Personality = "sweet", name?: string): string {
  const lines = GAME_LINES[kind === "cat" ? "cat" : "vrm"][moment] ?? GAME_LINES.vrm.thanks;
  if (kind !== "cat") {
    const partner = nameOrNone(name);
    const own = sayable(voiceOf(personality).games?.[moment], partner);
    if (own.length && rand() < OWN_LINE) return withName(own[int(rand, own.length)], partner);
  }
  return lines[int(rand, lines.length)];
}

// ------------------------------------------------------------------ life together (0.1.61)
// STUB signatures are FIXED (the brain and life.ts code against them); the
// Talk agent fills in the lines.

/** Another companion's moment that one nearby may say something about. */
export type LifeEvent =
  | "arrive" // she came out, or over from another monitor
  | "back" // she came back from being tucked away
  | "wake" // she woke up
  | "nap" // she lay down for a nap
  | "dance" // she started dancing on her own
  | "held" // the user picked her up
  | "dropped" // the user put her down
  | "patted" // the user patted her head
  | "petted" // (the cat) was petted by a woman
  | "won" // she won a game
  | "remark" // she just told the user something (a fact, the weather…)
  | "leave" // she went off to another monitor or was put away
  | "meal"; // she sat down to a meal, a café break or dessert nearby, without this one (0.1.62)

/** How often she has nothing to say about another one's moment. */
const REACT_QUIET = 0.2;

/**
 * Lines for another companion's moment: [event][who speaks + about whom]
 * ("vc": a woman about the cat, "cv": the cat about a woman). {o} is the
 * other one's name, {me} her own.
 */
const REACTIONS: Record<LifeEvent, Record<Pair, readonly string[]>> = {
  arrive: {
    vv: ["Welcome, {o}~!", "Oh! Hi hi, {o}~!", "Yay, {o} is here~ ♪", "{o}~! Come hang out!", "There you are, {o}~!"],
    vc: ["{o}~! Hi, kitty!", "Oh, {o} came to visit~!", "Welcome, {o}~ ♪", "Here, {o}, here~!"],
    cv: ["Mrrp! {o}, over here!", "Nya~! Tail up for {o}!", "Mrrp~ hi, {o}!"],
    cc: ["Mrrp? Sniff, sniff… {o}!", "Nya~! Boop, {o}!", "Mrrrow~ tails together!"],
  },
  back: {
    vv: ["Welcome back, {o}~!", "{o}! I missed you~", "Okaeri, {o}~ ♪", "Yay, {o}'s back~!"],
    vc: ["{o}~! Welcome back, kitty!", "Okaeri, {o}~!", "There's my favorite kitty~"],
    cv: ["Nya~! Missed you, {o}!", "Mrrp! Mrrp!", "Purr~ {o} is back~"],
    cc: ["Mrrp~ nose boop, {o}!", "Nya! Welcome back!", "Purr~ sniff, sniff, welcome~"],
  },
  wake: {
    vv: ["{hi}, sleepyhead~", "Good nap, {o}~?", "{ohayo}, {o}~! ♪", "{rise}, {o}~"],
    vc: ["Good nap, {o}~?", "Awake, kitty~? Hehe", "{o}'s up~! Stretchy~"],
    cv: ["Mrrp? Poke, poke, {o}?", "Nya~ awake buddies!", "Purr~ {hello}, {o}!"],
    cc: ["Mrrp~ nyaaawn, me too~", "Nya? Stretch together?", "Purr~ awake now?"],
  },
  nap: {
    vv: ["Sweet dreams, {o}~", "Shh~ {o} is napping~", "Nap well, {o}~ ♡", "Sleep tight, {o}~"],
    vc: ["Shh~ {o} is napping~", "Cozy nap, {o}~", "Look at {o}, all curled up~"],
    cv: ["Purr… I'll nap by {o}~", "Mrrp… nyaaawn~", "Nya… I'll guard {o}."],
    cc: ["Purr… me too…", "Mrrr… nap pile~", "Nya… sleepy too~"],
  },
  dance: {
    vv: ["Go go, {o}~!", "{o}, so cute~!", "Ooh, nice moves, {o}~!", "Kawaii dance~! ♪", "Teach me that one, {o}~!"],
    vc: ["{o} is dancing~! So cute!", "Go, {o}, go~!", "Kitty dance~! ♪"],
    cv: ["Nya nya~ ♪ bop, bop!", "Mrrp! Go, {o}! ♪", "Purr~ ♪"],
    cc: ["Nya~ ♪ me too!", "Mrrp? Like this, {o}?", "Mrrow~ ♪"],
  },
  held: {
    vv: ["Wheee~ {o} is flying!", "Ooh, up you go, {o}~!", "{o}, you look so tiny up there~", "Lucky {o}~!"],
    vc: ["{o} is getting carried~!", "Up, up, {o}~!", "Kitty express~!"],
    cv: ["Mrrp?! {o} is flying!", "Nya? Where's {o} going?", "Mrrow~!"],
    cc: ["Mrrp?! Whoa!", "Nya~ me next?", "Mrrow? Up, up?"],
  },
  dropped: {
    vv: ["Welcome back down, {o}~", "Nice landing, {o}~!", "Safe and sound~ ♪", "How was the view, {o}~?"],
    vc: ["Soft landing, {o}~!", "Back on your paws, {o}~", "Ten points, kitty~!"],
    cv: ["Nya~ okay, {o}?", "Mrrp! All good, {o}?", "Purr~"],
    cc: ["Mrrp~ nice landing!", "Nya! Four paws down!", "Purr~ sniff, sniff~"],
  },
  patted: {
    vv: ["{o} got head pats~ lucky!", "Aww, {o} looks so happy~", "Me next~? Ehehe", "Head pats are the best, right, {o}~?"],
    vc: ["Good kitty, {o}~!", "{o} loves pats~", "Aww, {o}'s purring~"],
    cv: ["Mrrp? Pats for me too?", "Nya~ lucky {o}~", "Purr~ a tiny bit jealous~"],
    cc: ["Mrrp? Me too?", "Nya~ I'm next in line~", "Purr~"],
  },
  petted: {
    vv: ["Aww, so sweet~", "{o} looks so cozy~", "Ehehe~ cute!"],
    vc: ["{o} is purring so loud~", "Aww, happy kitty~", "So fluffy, {o}~!", "Lucky {o}~ ♡"],
    cv: ["Purr~ pets for me too?", "Mrrp? {o}, my turn?", "Nya~ ♡"],
    cc: ["Mrrp? Me next?", "Purr~ happy {o}~", "Nya~ save some for me!"],
  },
  won: {
    vv: ["Congrats, {o}~!", "Yay, {o} wins~!", "So strong, {o}~!", "Omedetou, {o}~ ♪", "Champion {o}~!"],
    vc: ["Good job, {o}~!", "{o} the champion kitty~!", "Yay, {o}~! ♪"],
    cv: ["Nya nya! Paw clap!", "Mrrp! So proud of {o}!", "Purr~ ♪"],
    cc: ["Mrrp~! Yay, {o}!", "Nya! Go, {o}!", "Purr~ ♪"],
  },
  remark: {
    vv: ["Ooh, I didn't know that, {o}~!", "Sugoi, {o}~!", "{o} knows so much~", "Ehh~ really?!", "Fun one, {o}~!"],
    vc: ["Ooh, good one, {o}~!", "Smart kitty, {o}~!", "Ehehe~ professor {o}!"],
    cv: ["Mrrp? Really, {o}?", "Nya~ yes, yes~", "Mrrow~?"],
    cc: ["Mrrp? Hmm?", "Nya~ mm-hmm~", "Purr~"],
  },
  leave: {
    vv: ["Bye bye, {o}~!", "See you soon, {o}~", "Come back soon~ ♪", "Have fun, {o}~!"],
    vc: ["Bye, {o}~!", "See you later, kitty~", "Come back soon, {o}~"],
    cv: ["Mrrp… bye, {o}…", "Nya~ tail wave, bye-bye!", "Mrrow~?"],
    cc: ["Mrrp~ bye!", "Nya… come back soon~", "Mrrow~"],
  },
  meal: {
    vv: ["Ooh, that looks yummy, {o}~!", "Save me a bite, {o}~!", "Enjoy your meal, {o}~ ♪", "Smells so good over there~", "Eat well, {o}~!", "Ehehe~ itadakimasu, {o}!"],
    vc: ["{o} is having a treat~!", "Yummy, {o}~?", "Eat up, {o}~ ♪", "Aww, {o} loves snack time~"],
    cv: ["Mrrp? Sniff sniff~", "Nya~? Share, {o}?", "Mrrrow~ smells yummy!", "Purr~ a bite for me?"],
    cc: ["Mrrp? Sniff, sniff…", "Nya! Snack time?", "Mrrrow~ share, {o}?", "Purr~ crunch, crunch~"],
  },
};

/** The reaction lines, read-only, for the tests. */
export const REACTION_LINES: Readonly<Record<LifeEvent, Readonly<Record<Pair, readonly string[]>>>> = REACTIONS;

/** A woman's extra lines for a moment when the sky has something to add ({t} the temperature). */
function skyReactions(event: LifeEvent, w: Weather): readonly string[] | null {
  const tip = tipFor(w, band(w));
  switch (event) {
    case "arrive":
    case "back":
      if (tip === "wet" || tip === "storm") return ["Welcome, {o}~ did you stay dry?", "Come in, {o}~ it's so wet out!"];
      if (tip === "cold" || tip === "snow") return ["Brr~ come get cozy, {o}!", "It's {t} out, {o}~ warm up here!"];
      if (tip === "hot") return ["Welcome, {o}~ it's {t}, let's find some shade!"];
      return null;
    case "wake":
      if (tip === "storm") return ["Did the thunder wake you, {o}~?"];
      if (tip === "wet") return ["Rainy nap weather, huh, {o}~"];
      if (tip === "snow") return ["{o}~! It's snowing!"];
      if (tip === "stars") return ["Look, {o}~ such a clear night!"];
      if (w.day && (tip === "nice" || tip === "warm" || tip === "mild")) return ["{hi}, {o}~ it's lovely out!"];
      return null;
    case "leave":
      if (tip === "wet" || tip === "storm") return ["Take an umbrella, {o}~!"];
      if (tip === "cold" || tip === "snow") return ["Bundle up, {o}~!"];
      if (tip === "hot") return ["Stay cool, {o}~!"];
      return null;
    case "nap":
      if (tip === "wet") return ["Rain sounds for your nap, {o}~"];
      if (tip === "storm") return ["Sleep tight, {o}~ I'll keep an eye on the storm."];
      return null;
    default:
      return null;
  }
}

/** The last line each of these gave, so the same one doesn't come right back. */
const lastReactions = new Map<string, string>();

/**
 * One short line `me` says to or about `other` for their moment, using their
 * names; null when she has nothing to say (the brain then stays quiet).
 * Kuro's lines are cat sounds; a woman may answer the cat in words. A woman
 * with a personality (`me.personality`) says her voice's own word about 70 %
 * of the time when it has one for the moment (`{name}` = the other's name).
 */
export function reactLine(event: LifeEvent, me: Speaker, other: Speaker, context: Context | null, rand: () => number = Math.random): string | null {
  return reactLineAt(event, me, other, context, rand, new Date());
}

/** `reactLine` at a given wall-clock time (a "good morning" only in the morning). */
export function reactLineAt(event: LifeEvent, me: Speaker, other: Speaker, context: Context | null, rand: () => number, wall: Date): string | null {
  const table = REACTIONS[event];
  if (!table || !me || !other) return null;
  if (rand() < REACT_QUIET) return null;
  const pair = `${me.kind === "cat" ? "c" : "v"}${other.kind === "cat" ? "c" : "v"}` as Pair;
  // A woman with a personality: her voice's own word most of the time (0.1.62); no draw for a sweet one.
  const personality = personalityOfSpeaker(me);
  const voiced = voiceOf(personality).reactions?.[event];
  if (voiced?.length) {
    const otherName = nameOrNone(other.name) ?? (other.kind === "cat" ? "Kitty" : "friend");
    // Not one the shared table has too (so the two never say the same thing twice in a row).
    const shared = new Set(table[pair].map((l) => l.split("{o}").join(otherName)));
    const own = voiced.map((l) => withName(l, otherName)).filter((l) => !shared.has(l));
    if (own.length && rand() < OWN_LINE) {
      const key = `${event}-${pair}-${personality}`;
      let i = int(rand, own.length);
      if (own.length > 1 && own[i] === lastReactions.get(key)) i = (i + 1 + int(rand, own.length - 1)) % own.length;
      lastReactions.set(key, own[i]);
      return own[i];
    }
  }
  const sky = context?.weather;
  const weather = usable(sky) ? sky : null;
  let lines = table[pair];
  if (weather && me.kind !== "cat") {
    const extra = skyReactions(event, weather);
    if (extra && rand() < 0.35) lines = extra;
  }
  const key = `${event}-${pair}`;
  let i = int(rand, lines.length);
  if (lines.length > 1 && lines[i] === lastReactions.get(key)) i = (i + 1 + int(rand, lines.length - 1)) % lines.length;
  lastReactions.set(key, lines[i]);
  const name = (s: Speaker): string => (typeof s.name === "string" && s.name.trim()) || (s.kind === "cat" ? "Kitty" : "friend");
  const morning = partOfDay(wall) === "morning";
  return fill(lines[i], {
    o: name(other),
    me: name(me),
    t: weather ? degrees(weather.temperature, weather.unit) : "",
    hi: morning ? "Morning" : "Hi",
    ohayo: morning ? "Ohayo" : "Hi hi",
    rise: morning ? "Rise and shine" : "Up again",
    hello: morning ? "morning" : "hello",
  });
}
