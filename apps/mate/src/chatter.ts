// What she says on her own (facts, the weather, the time, what the user is
// up to), and the lines companions say to each other. Pure: no timers, no
// DOM, no network. The brain asks about once a second and shows the answer.
//
// The schedule: remarks come now and then (a random gap around a mean set by
// `chattiness`, longer when several companions are out), only while the user
// is at the computer and not typing, never in a meeting, a video or a game,
// and never right after another bubble. A low battery is a status cue and may
// come sooner. Every table is drawn from a shuffle bag, so no line repeats
// before its table has been used up.

import type { AppKind, Context, Weather } from "./desktop";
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

// ------------------------------------------------------------------ timing

/** No remark in the first two minutes (later still for the second, third … companion). */
const START_QUIET = 120;
const START_STAGGER = 45;
/** Remarks keep this far (seconds) from any other bubble. */
const AFTER_BUBBLE = 90;
/** Only while the user is at the computer. */
const MAX_IDLE = 30;
/** Mean gap between remarks for one companion alone: chattiness 0 … 1. */
const GAP_QUIET = 20 * 60;
const GAP_CHATTY = 3 * 60;
/** Each gap is the mean times an exponential draw clamped to these. */
const GAP_SHORTEST = 0.4;
const GAP_LONGEST = 2.5;
/** Time counts toward the next remark at most this much per call (a long pause in calls is not talk time). */
const MAX_STEP = 5;
/** The weather again after 45 minutes when it changed (sky, warmth, day or night) … */
const WEATHER_EVERY = 45 * 60;
/** … but the same weather only after 2 hours, or this many mean gaps if longer. */
const WEATHER_SAME = 2 * 3600;
const WEATHER_GAPS = 4;
const BREAK_AFTER = 50 * 60;
const BREAK_EVERY = 45 * 60;
/** App lines mostly come within this long of switching apps … */
const APP_FRESH = 2 * 60;
/** … and not about the same kind of app again within this long. */
const APP_AGAIN = 30 * 60;
/** The share of switches she remarks on early (when half the gap has passed). */
const APP_EARLY = 0.6;
/** Long after a switch, the app is a topic only this often. */
const APP_STALE = 0.12;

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
  // Science
  "At the 'triple point', water can boil and freeze at the same time!",
  "Glass is made mostly from sand.",
  "Diamonds and pencil graphite are both made of carbon.",
  "Sound travels about four times faster in water than in air.",
  "The Eiffel Tower can grow about 15 cm taller in summer, because metal expands in the heat.",
  "Helium makes voices sound squeaky because sound moves faster through it.",
  "Bubbles are round because a sphere holds the most air with the least surface.",
  "An ostrich's eye is bigger than its brain.",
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
    ["Nya~ good morning!", "*big stretch*"],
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
    ["Nyaa~ *yawn*", "{name} thinks it's sleepy time~"],
    ["Mrrp... so late~", "Curl up and rest soon, nya?"],
    ["Purr~ *yawn*", "Sleepy time, whenever you're ready~"],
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
  ["Mrrrow~ *big stretch*", "Stretch with {name}?", "stretch"],
  ["Nya~ water break?", "{name} just had some~", "talk"],
  ["*blink blink*", "Rest your eyes too, nya~", "tilt"],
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
  ],
  terminal: [
    ["Terminal time~", "Hacker mode, so cool!"],
    ["So many commands~", "Sugoi~!"],
    ["Ooh, the terminal~", "You look like a pro~"],
  ],
  browser: [
    ["Exploring the web~?", null],
    ["Browsing time~ ♪", "Find anything fun?"],
    ["Off on a web adventure~?", null],
  ],
  writing: [
    ["Writing something~?", "I believe in you!"],
    ["Words are flowing~ ♪", null],
    ["Ooh, writing time~", "Ganbatte!"],
  ],
  spreadsheet: [
    ["Spreadsheet time~", "So many tidy little cells!"],
    ["Number magic~ ♪", null],
    ["Ooh, formulas~", "So smart!"],
  ],
  slides: [
    ["Making slides~?", "They'll look great!"],
    ["Presentation time~", "You'll do great!"],
    ["Slides~!", "Make them sparkle~"],
  ],
  email: [
    ["Email time~", "You've got this!"],
    ["Inbox adventures~ ♪", null],
    ["Writing emails~?", "So grown-up!"],
  ],
  chat: [
    ["Chatting with friends~?", null],
    ["Say hi from me~!", null],
    ["Ooh, chat time~ ♪", null],
  ],
  music: [
    ["Ooh, music~! ♪", null],
    ["Music time~", "La la la~ ♪"],
    ["Good vibes~ ♪", null],
  ],
  design: [
    ["Designing something pretty~?", null],
    ["So creative~!", "I love it~"],
    ["Art time~ ♪", null],
  ],
  files: [
    ["Tidying files~?", "So organized!"],
    ["Looking for something~?", null],
    ["File adventures~ ♪", null],
  ],
  notes: [
    ["Taking notes~?", "So diligent!"],
    ["Jotting ideas down~ ♪", null],
    ["Notes time~", "Good ideas incoming!"],
  ],
};

const CAT_APP_LINES: Record<Talky, readonly Line[]> = {
  code: [
    ["Mrrp? Code!", "So many colors~"],
    ["Nya~ the blinky cursor!", null],
    ["Purr~ code, code~", null],
  ],
  terminal: [
    ["Nya? A dark window~", "Like {name}'s fur!"],
    ["Mrrp~ tap tap tap", null],
    ["Purr~ so many letters", null],
  ],
  browser: [
    ["Nya~ exploring?", null],
    ["Mrrp? Any cat videos?", null],
    ["Purr~ surf surf", null],
  ],
  writing: [
    ["Mrrp~ tap tap tap", null],
    ["Nya~ write write!", null],
    ["Purr~ so many words", null],
  ],
  spreadsheet: [
    ["Mrrp? So many boxes~", null],
    ["Nya~ boxes!", "{name} loves boxes!"],
    ["Purr~ tidy boxes", null],
  ],
  slides: [
    ["Nya~ pretty slides?", null],
    ["Mrrp! Presentation!", null],
    ["Purr~ shiny slides", null],
  ],
  email: [
    ["Mrrp~ letters!", null],
    ["Nya~ mail time?", null],
    ["Purr~ inbox~", null],
  ],
  chat: [
    ["Nya~ say hi from {name}!", null],
    ["Mrrp? Friends?", null],
    ["Purr~ chat chat", null],
  ],
  music: [
    ["Nya~ ♪", null],
    ["Purr~ music! ♪", null],
    ["Mrrp~ tail swish ♪", null],
  ],
  design: [
    ["Nya~ pretty colors!", null],
    ["Mrrp! Art!", null],
    ["Purr~ so creative", null],
  ],
  files: [
    ["Mrrp? Folders~", "Like little boxes!"],
    ["Nya~ tidy tidy", null],
    ["Purr~ files", null],
  ],
  notes: [
    ["Nya~ notes!", null],
    ["Mrrp~ scribble scribble", null],
    ["Purr~ write it down", null],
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

/** Shuffle bags: each table is used up, in a random order, before any line comes again. */
class Bags {
  private readonly bags = new Map<string, { order: number[]; at: number }>();

  constructor(private readonly rand: () => number) {}

  pick<T>(key: string, items: readonly T[]): T {
    let bag = this.bags.get(key);
    if (!bag || bag.at >= bag.order.length) {
      const last = bag ? bag.order[bag.order.length - 1] : -1;
      const order = items.map((_, i) => i);
      for (let i = order.length - 1; i > 0; i--) {
        const j = int(this.rand, i + 1);
        [order[i], order[j]] = [order[j], order[i]];
      }
      // Not the last line of the previous round first.
      if (order.length > 1 && order[0] === last) {
        const j = 1 + int(this.rand, order.length - 1);
        [order[0], order[j]] = [order[j], order[0]];
      }
      bag = { order, at: 0 };
      this.bags.set(key, bag);
    }
    return items[bag.order[bag.at++]];
  }
}

// ------------------------------------------------------------------ chatter

export class Chatter {
  private readonly bags: Bags;
  /** The brain clock at the first call, and at the last. */
  private start: number | null = null;
  private last: number | null = null;
  /** The mean gap in use (seconds), the gap drawn for the next remark, and the talk time counted toward it. */
  private mean = 0;
  private gap = 0;
  private elapsed = 0;
  /** No remark before this (another bubble just showed). */
  private quietUntil = -Infinity;
  private lastTopic: RemarkTopic | null = null;
  private weatherAt = -Infinity;
  /** The weather as last said (sky, warmth, day or night). */
  private weatherSaid = "";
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

  constructor(
    readonly kind: Kind,
    readonly name: string,
    readonly index: number,
    private readonly rand: () => number = Math.random,
  ) {
    this.bags = new Bags(rand);
  }

  /** Asked about once a second: a remark to say now, or null (most of the time). */
  next(input: ChatterInput): Remark | null {
    const now = input.now;
    const step = this.last === null ? 0 : clamp(now - this.last, 0, MAX_STEP);
    this.last = now;
    if (this.start === null) this.start = now;
    this.watch(input);
    this.retune(input);
    if (!this.open(input)) return null;
    this.elapsed += step || 0;
    if (now - this.start < START_QUIET + START_STAGGER * clamp(this.index, 0, 4) || now < this.quietUntil) return null;

    // A low battery is a status cue: it doesn't wait for the schedule.
    const battery = this.batteryDue(input);
    if (battery) return this.said(input, this.batteryRemark(input, battery));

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
    this.retune(input);
    const weather = this.weatherReady(input, true) && this.rand() < 0.35;
    return this.said(input, weather ? this.weatherRemark(input) : this.factRemark());
  }

  /** She said something else (the time, an alarm, a phrase, a game line): remarks keep their distance. */
  spoke(now: number): void {
    this.quietUntil = Math.max(this.quietUntil, now + AFTER_BUBBLE);
  }

  // ---------------------------------------------------------------- schedule

  /** Whether she may talk at all now. */
  private open(input: ChatterInput): boolean {
    const app = input.context?.app ?? null;
    return (
      input.settings.talk && input.canSpeak && !input.typing && input.idle <= MAX_IDLE && !(app !== null && SILENT.has(app))
    );
  }

  /** Follows app switches and the charger, whether she may talk or not. */
  private watch(input: ChatterInput): void {
    const app = input.context?.app ?? null;
    if (app !== this.app) {
      this.app = app;
      this.appSince = input.now;
      this.appAt = null;
      if (this.appToTalkAbout(input) && this.rand() < APP_EARLY) this.appAt = input.now + 20 + this.rand() * 80;
    }
    if (input.context?.battery?.charging) this.batterySaid = 0;
  }

  private meanGap(input: ChatterInput): number {
    const c = Number.isFinite(input.settings.chattiness) ? clamp(input.settings.chattiness, 0, 1) : 0.35;
    const company = Number.isFinite(input.company) ? Math.max(1, Math.round(input.company)) : 1;
    return (GAP_QUIET + (GAP_CHATTY - GAP_QUIET) * c) * company;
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
    this.quietUntil = Math.max(this.quietUntil, input.now + remark.seconds + AFTER_BUBBLE);
    this.elapsed = 0;
    this.gap = this.draw();
    this.lastTopic = remark.topic;
    return remark;
  }

  /** The topic for a remark that is due: facts most, the others when they have something to say. */
  private pick(input: ChatterInput): Remark {
    const topics: RemarkTopic[] = ["fact"];
    const weights: number[] = [1.5];
    const period = this.pendingPeriod(input.wall);
    if (period) {
      const topic: RemarkTopic = period === "morning" || period === "afternoon" || period === "evening" ? "greeting" : "time";
      // The greeting (or lunch, or late-night line) not said yet comes first in its part of the day.
      if (period !== "weekend" && topic !== this.lastTopic) return this.periodRemark(input, period);
      topics.push(topic);
      weights.push(4);
    }
    const app = this.appToTalkAbout(input);
    const fresh = input.now - this.appSince <= APP_FRESH;
    if (app && (fresh || this.rand() < APP_STALE)) {
      topics.push("app");
      weights.push(fresh ? 3 : 1);
    }
    if (this.weatherReady(input, false)) {
      topics.push("weather");
      weights.push(0.6);
    }
    // Not the same topic twice in a row when there is another.
    const last = this.lastTopic === null ? -1 : topics.indexOf(this.lastTopic);
    if (topics.length > 1 && last >= 0) {
      topics.splice(last, 1);
      weights.splice(last, 1);
    }
    switch (topics[weighted(weights, this.rand)]) {
      case "greeting":
      case "time":
        return this.periodRemark(input, period ?? "morning");
      case "app":
        return this.appRemark(input, app ?? "code");
      case "weather":
        return this.weatherRemark(input);
      default:
        return this.factRemark();
    }
  }

  // ---------------------------------------------------------------- topics

  private factRemark(): Remark {
    const cat = this.kind === "cat";
    const lead = fill(this.bags.pick(`lead-${this.kind}`, cat ? CAT_LEADS : LEADS), { name: this.name });
    const fact = this.bags.pick("facts", FACTS);
    const r = this.rand();
    const gesture: Gesture = cat ? (r < 0.75 ? "talk" : "tilt") : r < 0.6 ? "talk" : r < 0.75 ? "tilt" : r < 0.9 ? "chin" : "fingerHeart";
    const mood: Mood = this.rand() < 0.7 ? "happy" : "surprised";
    return this.remark("fact", lead, fact, gesture, mood);
  }

  /** At most every 45 minutes; the same weather as last time only after a good while. */
  private weatherReady(input: ChatterInput, asked: boolean): boolean {
    const w = input.context?.weather;
    if (!usable(w)) return false;
    let wait = WEATHER_EVERY;
    if (!asked && weatherKey(w) === this.weatherSaid) wait = Math.max(WEATHER_SAME, WEATHER_GAPS * this.mean);
    return input.now - this.weatherAt >= wait;
  }

  private weatherRemark(input: ChatterInput): Remark {
    const w = input.context?.weather;
    if (!usable(w)) return this.factRemark();
    const cat = this.kind === "cat";
    const b = band(w);
    const tip = tipFor(w, b);
    const t = degrees(w.temperature, w.unit);
    const open = (cat ? CAT_WEATHER_OPEN : WEATHER_OPEN)[w.condition][w.day ? 0 : 1];
    const text = fill(this.bags.pick(`weather-${this.kind}-${w.condition}-${w.day}`, open), { t });
    const advice = this.bags.pick(`tip-${this.kind}-${tip}`, (cat ? CAT_TIPS : TIPS)[tip]);
    const hl = highLow(w);
    const detail = hl ? `${hl} ${advice}` : advice;
    let gesture: Gesture = "talk";
    let mood: Mood = "happy";
    if (tip === "storm") [gesture, mood] = ["hug", "relaxed"];
    else if (tip === "snow") gesture = cat ? "bounce" : "cheer";
    else if (tip === "stars") [gesture, mood] = ["sway", "relaxed"];
    else if (tip === "wet" || tip === "fog") mood = "relaxed";
    else if (tip === "cold") gesture = cat ? "talk" : "hug";
    this.weatherAt = input.now;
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
    const [text, detail] = this.bags.pick(`period-${this.kind}-${period}`, (cat ? CAT_PERIOD_LINES : PERIOD_LINES)[period]);
    const vars = { name: this.name, day: WEEKDAYS[dayOf(input.wall).getDay()] ?? "the weekend" };
    const [vrmGesture, catGesture, mood] = PERIOD_ACT[period];
    const topic: RemarkTopic = period === "morning" || period === "afternoon" || period === "evening" ? "greeting" : "time";
    return this.remark(topic, fill(text, vars), detail === null ? null : fill(detail, vars), cat ? catGesture : vrmGesture, mood);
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

  /** The app in front, if she may talk about it now (aware, not a quiet kind, not mentioned in the last 30 minutes). */
  private appToTalkAbout(input: ChatterInput): Talky | null {
    if (!input.settings.appAware) return null;
    const app = input.context?.app ?? null;
    if (app === null || SILENT.has(app)) return null;
    const said = this.appSaid.get(app);
    if (said !== undefined && input.now - said < APP_AGAIN) return null;
    return app as Talky;
  }

  private appRemark(input: ChatterInput, app: Talky): Remark {
    this.appSaid.set(app, input.now);
    const cat = this.kind === "cat";
    const [text, detail] = this.bags.pick(`app-${this.kind}-${app}`, (cat ? CAT_APP_LINES : APP_LINES)[app]);
    const vars = { name: this.name };
    const [vrmGesture, catGesture] = APP_ACT[app];
    return this.remark("app", fill(text, vars), detail === null ? null : fill(detail, vars), cat ? catGesture : vrmGesture, "happy");
  }

  private remark(topic: RemarkTopic, text: string, detail: string | null, gesture: Gesture, mood: Mood): Remark {
    return { text, detail, seconds: remarkSeconds(text, detail), gesture, mood, topic };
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
}

/** Who talks to whom: "v" a woman (VRM), "c" the cat; the starter first. */
type Pair = "vv" | "vc" | "cv" | "cc";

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

/** Every chat (exported for the tests). */
export const CHATS: readonly ChatTemplate[] = [
  // Two women.
  { id: "dance-plan", pair: "vv", lines: [
    ["Ne ne, {b}~ wanna dance later?", "talk", "happy"],
    ["Yes yes! The idol one?", "cheer", "happy"],
    ["With the heart hands~!", "heart", "happy"],
    ["It's a promise~ ♪", "fingerHeart", "happy"],
  ] },
  { id: "hair", pair: "vv", lines: [
    ["{b}, your hair looks so pretty today~", "talk", "happy"],
    ["Ehehe~ really? Thank you!", "shy", "happy"],
    ["Meccha kawaii~!", "fingerHeart", "happy"],
    ["You're the cutest, {a}~ ♡", "heart", "happy"],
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
    ["It's so late~ *yawn*", "yawn", "sleepy"],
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
    ["*yawn* Sleepy, {b}?", "yawn", "sleepy"],
    ["Mrrrow... *yawn*", "yawn", "sleepy"],
    ["Me too~ nap buddies!", "hug", "relaxed"],
  ] },
  { id: "cat-love", pair: "vc", lines: [
    ["You're my favorite kitty, {b}~", "heart", "happy"],
    ["Purr~ purr~", "sway", "happy"],
    ["Ehehe, I love you too~", "hug", "happy"],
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
    ["Mrrrow~ *yawn*", "yawn", "sleepy"],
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
    ["*yawn* Mrrp...", "yawn", "sleepy"],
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
    ["Mrrrow~ *shiver*", "hug", "neutral"],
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

/** The last few chats started from this window, so the same one doesn't come right back. */
const recentChats: string[] = [];
const RECENT_CHATS = 6;

/** A short chat (3 to 6 lines) between companion `a` (who starts) and `b`. */
export function chatScript(a: Speaker, b: Speaker, context: Context | null, rand: () => number = Math.random): ScriptLine[] {
  return chatScriptAt(a, b, context, rand, new Date());
}

/** `chatScript` at a given wall-clock time (for the time-of-day chats). */
export function chatScriptAt(a: Speaker, b: Speaker, context: Context | null, rand: () => number, wall: Date): ScriptLine[] {
  const pair = `${a.kind === "cat" ? "c" : "v"}${b.kind === "cat" ? "c" : "v"}` as Pair;
  const sky = context?.weather;
  const weather = usable(sky) ? sky : null;
  const scene: Scene = { weather, band: weather ? band(weather) : null, hour: wall.getHours() };
  const fits = CHATS.filter((c) => c.pair === pair && (!c.when || c.when(scene)));
  const fresh = fits.filter((c) => !recentChats.includes(c.id));
  const pool = fresh.length > 0 ? fresh : fits;
  // Chats about the weather or the time of day are a bit more likely when they apply.
  const chat = pool[weighted(pool.map((c) => (c.when ? 1.6 : 1)), rand)];
  recentChats.push(chat.id);
  if (recentChats.length > RECENT_CHATS) recentChats.shift();
  const vars = {
    a: a.name.trim() || (a.kind === "cat" ? "Kitty" : "friend"),
    b: b.name.trim() || (b.kind === "cat" ? "Kitty" : "friend"),
    t: weather ? degrees(weather.temperature, weather.unit) : "",
  };
  return chat.lines.map(([line, gesture, mood], i) => {
    const text = fill(line, vars);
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
  | "thanks"; // after playing together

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
  },
  cat: {
    invite: ["Mrrp? Play?", "Nya nya?", "Mrrrow~?"],
    accept: ["Nya!", "Mrrp~!", "Nyaa~ ♪"],
    decline: ["Mrrp... later.", "*yawn* Nya...", "Mrrow~ nap first."],
    rps: ["Nya, nya, nya!", "Rock, paw, scissors~!", "Paw, paw, paw!"],
    win: ["Nya~! ♪", "Mrrp! Win!", "Purrrr~ ♪"],
    lose: ["Mrrow...", "Nyaa?!", "Mrrp~ good game."],
    tie: ["Nya? Again!", "Mrrp?", "Nya nya~"],
    pattyCake: ["Pat, pat, nya~!", "Paw, paw~ ♪", "Nya nya nya~ ♪"],
    dance: ["Nya~ ♪", "Mrrp, dance!", "Nyaa~ ♪ ♪"],
    applause: ["Nya nya!", "Purrrr~!", "Mrrp! ♪"],
    highFive: ["Paw five!", "Nya! Paw five~", "Mrrp! *boop*"],
    thanks: ["Purrrr~ ♡", "Nya~ fun!", "Mrrp~ again!"],
  },
};

/** A short line (a few words) for a moment of a game. */
export function gameLine(moment: GameMoment, kind: Kind, rand: () => number = Math.random): string {
  const lines = GAME_LINES[kind === "cat" ? "cat" : "vrm"][moment] ?? GAME_LINES.vrm.thanks;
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
  | "leave"; // she went off to another monitor or was put away

/**
 * One short line `me` says to or about `other` for their moment, using their
 * names; null when she has nothing to say (the brain then stays quiet).
 * Kuro's lines are cat sounds; a woman may answer the cat in words.
 */
export function reactLine(event: LifeEvent, me: Speaker, other: Speaker, context: Context | null, rand: () => number = Math.random): string | null {
  void event;
  void me;
  void other;
  void context;
  void rand;
  return null;
}
