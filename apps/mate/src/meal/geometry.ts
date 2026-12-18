// Where a meal's table stands and where everyone stands at it (0.1.62).
// Pure numbers from a MealTable, so every window works out the same picture.

import { MEAL_CAT_OFFSET, MEAL_GAP, MEAL_TABLE_TOP, MEAL_TABLE_WIDTH, type HandItem, type Meal, type MealTable, type Point } from "../types";

export type Place = MealTable["places"][number];

/** Whether these places make a table: one or two women, and at most one Kuro next to a woman (never two cats). */
export function validPlaces(places: readonly Place[]): boolean {
  const women = places.filter((p) => p === "vrm").length;
  const cats = places.length - women;
  return places.length >= 1 && places.length <= 2 && women >= 1 && cats <= 1;
}

/**
 * Each place's centre, screen pixels, left to right, for a table centred on
 * `center`: one woman at the centre; two women MEAL_GAP apart; Kuro past the
 * table's end on her side, MEAL_CAT_OFFSET from the woman.
 */
export function mealSpots(center: number, places: readonly Place[], scale: number): number[] {
  if (places.length === 1) return [center];
  if (places[0] === "vrm" && places[1] === "vrm") {
    const half = (MEAL_GAP * scale) / 2;
    return [center - half, center + half];
  }
  const off = MEAL_CAT_OFFSET * scale;
  return places[0] === "cat" ? [center - off, center] : [center, center + off];
}

/**
 * The table for these diners. `spots` are their centres, screen pixels, in
 * the same order as `places` (left to right); the table centres on the
 * women. `scale` is the taller woman's height on screen.
 */
export function makeMealTable(
  meal: Meal,
  places: readonly Place[],
  spots: readonly number[],
  ground: number,
  scale: number,
  start: number,
  seconds: number,
): MealTable {
  const women = places.map((p, i) => (p === "vrm" ? spots[i] : NaN)).filter((x) => Number.isFinite(x));
  const x = women.length ? women.reduce((a, b) => a + b, 0) / women.length : spots[0] ?? 0;
  return { meal, x, ground, width: tableWidth(places, scale), scale, places: [...places], start, seconds };
}

/** The table top's width for these places, screen pixels. */
export function tableWidth(places: readonly Place[], scale: number): number {
  const women = places.filter((p) => p === "vrm").length;
  return (MEAL_TABLE_WIDTH + (women >= 2 ? MEAL_GAP : 0)) * scale;
}

/** Where place `i` stands, screen pixels (the same as mealSpots for the table). */
export function placeX(table: MealTable, i: number): number {
  return mealSpots(table.x, table.places, table.scale)[i] ?? table.x;
}

/** The table top's line, screen pixels. */
export function tableTop(table: MealTable): number {
  return table.ground - MEAL_TABLE_TOP * table.scale;
}

/** 0 … 1 through the meal at wall time `now` (ms). */
export function mealProgress(table: MealTable, now: number): number {
  if (!(table.seconds > 0)) return 1;
  const t = (now - table.start) / (table.seconds * 1000);
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** What is served at a meal: the dish and drink every window draws, and what she eats and drinks with. */
export interface Dishes {
  dish: "croissant" | "macarons" | "pancakes" | "omurice" | "bento" | "pasta" | "shortcake" | "parfait" | "pudding";
  drink: "latte" | "tea" | "greenTea" | "cocoa";
  /** What she eats with (Act.item while eating). */
  utensil: HandItem;
  /** What she drinks from (Act.item while sipping or for cheers). */
  cup: HandItem;
}

const MENU: Record<Meal, readonly Dishes[]> = {
  cafe: [
    { dish: "croissant", drink: "latte", utensil: "fork", cup: "cup" },
    { dish: "macarons", drink: "tea", utensil: "fork", cup: "teacup" },
    { dish: "pancakes", drink: "cocoa", utensil: "fork", cup: "mug" },
  ],
  meal: [
    { dish: "omurice", drink: "greenTea", utensil: "spoon", cup: "mug" },
    { dish: "bento", drink: "greenTea", utensil: "chopsticks", cup: "mug" },
    { dish: "pasta", drink: "tea", utensil: "fork", cup: "cup" },
  ],
  dessert: [
    { dish: "shortcake", drink: "tea", utensil: "fork", cup: "teacup" },
    { dish: "parfait", drink: "latte", utensil: "spoon", cup: "cup" },
    { dish: "pudding", drink: "tea", utensil: "spoon", cup: "teacup" },
  ],
};

/**
 * What a meal serves, picked from its start time so every window agrees
 * (everyone at one table has the same).
 */
export function mealDishes(meal: Meal, start: number): Dishes {
  const list = MENU[meal] ?? MENU.cafe;
  const n = Math.floor(Math.abs(Number.isFinite(start) ? start : 0) / 1000);
  // A small integer hash, so meals a few seconds apart differ.
  const h = Math.imul(n ^ (n >>> 13), 0x5bd1e995) >>> 0;
  return list[h % list.length];
}

// --- Drawing the meal (0.1.62 art): pure helpers shared by meal/art.ts, so
// the brain can aim a look at a plate or a saucer and tests can check them.

/** Seconds a table takes to pop in after its start. */
export const MEAL_POP_IN = 0.5;
/** Seconds a table takes to fade out before its end. */
export const MEAL_FADE_OUT = 0.6;

/**
 * How opaque the table is at wall time `now` (ms): 0 before its start, after
 * its end and for a table without a length; fading in at the start (a little
 * quicker than the pop) and out over MEAL_FADE_OUT at the end.
 */
export function mealAlpha(table: MealTable, now: number): number {
  const total = table.seconds;
  const t = (now - table.start) / 1000;
  if (!(total > 0) || !(t > 0) || !(t <= total)) return 0;
  return Math.min(1, t / (MEAL_POP_IN * 0.7), (total - t) / MEAL_FADE_OUT);
}

/** The table's size as it pops in (ease-out-back from 0.85 over MEAL_POP_IN), else 1. */
export function mealPop(table: MealTable, now: number): number {
  const t = (now - table.start) / 1000 / MEAL_POP_IN;
  if (!(t < 1)) return 1;
  const v = (t > 0 ? t : 0) - 1;
  const c1 = 1.70158;
  return 0.85 + 0.15 * (1 + (c1 + 1) * v * v * v + c1 * v * v);
}

/** The table top seen a little from above: its ellipse's half-height, screen pixels. */
export function tableDepth(table: MealTable): number {
  return table.scale * 0.05 + table.width * 0.055;
}

/**
 * A place setting's layout, as shares of `MealTable.scale` from the place's
 * centre (`placeX`) and the table top's line (`tableTop`): + is right and
 * toward the viewer (down the screen).
 */
export const SETTING = {
  /** Her plate (or bento box, or parfait glass): in front of her. */
  plateDy: 0.03,
  /** Her cup (on its saucer): to the side `settingSide` gives and a little behind the plate. */
  cupDx: 0.125,
  cupDy: -0.028,
  /** Her fork or spoon (on a napkin), the other side of the plate. Chopsticks lie in front of the box instead. */
  utensilDx: 0.128,
  utensilDy: 0.02,
  chopsticksDy: 0.063,
  /** Kuro's saucer of milk on the floor right under her centre, in front of her paws (where her "lap" pose drinks). */
  saucerDx: 0,
  /** Her treat's little plate on the floor beside her, toward the table (+ would be away from it), clear of her saucer. */
  treatDx: -0.135,
} as const;

/** The side a woman's cup stands on, -1 left or 1 right: the outer side when two share the table, else her right on screen. */
export function settingSide(table: MealTable, i: number): -1 | 1 {
  const women = table.places.filter((p) => p === "vrm").length;
  return women >= 2 && placeX(table, i) < table.x ? -1 : 1;
}

/** The way from the table to Kuro at place `i`: -1 she sits left of it, 1 right. */
export function catSide(table: MealTable, i: number): -1 | 1 {
  return placeX(table, i) < table.x ? -1 : 1;
}

/**
 * Where place `i`'s things stand, screen pixels: a woman's plate, cup and
 * fork (spoon, chopsticks) on the table top; for Kuro, `cup` is her saucer of
 * milk and `plate` her treat's little plate, on the floor (`utensil` = plate).
 */
export function placeSetting(table: MealTable, i: number): { plate: Point; cup: Point; utensil: Point } {
  const u = table.scale;
  const x = placeX(table, i);
  if (table.places[i] === "cat") {
    const s = catSide(table, i);
    const plate = { x: x + s * SETTING.treatDx * u, y: table.ground };
    return { plate, cup: { x: x + s * SETTING.saucerDx * u, y: table.ground }, utensil: { ...plate } };
  }
  const top = tableTop(table);
  const side = settingSide(table, i);
  const chopsticks = mealDishes(table.meal, table.start).utensil === "chopsticks";
  return {
    plate: { x, y: top + SETTING.plateDy * u },
    cup: { x: x + side * SETTING.cupDx * u, y: top + SETTING.cupDy * u },
    utensil: chopsticks
      ? { x, y: top + SETTING.chopsticksDy * u }
      : { x: x - side * SETTING.utensilDx * u, y: top + SETTING.utensilDy * u },
  };
}

/** What a held cup holds: the drink this meal serves in that cup (the menu's first match), else tea. */
export function heldDrink(meal: Meal, cup: HandItem): Dishes["drink"] {
  return (MENU[meal] ?? MENU.cafe).find((d) => d.cup === cup)?.drink ?? "tea";
}

/** What a held fork, spoon or chopsticks carries a bite of: the dish this meal eats with it (the menu's first match), else this meal's first dish. */
export function heldDish(meal: Meal, utensil: HandItem): Dishes["dish"] {
  const list = MENU[meal] ?? MENU.cafe;
  return (list.find((d) => d.utensil === utensil) ?? list[0]).dish;
}

// --- Cups and cutlery (0.1.63): their sizes, which the meal layer draws by
// and a woman's pose reads to bring a cup's rim or a bite to her lips.

/** Dishes, cups and cutlery, a little larger than life (and the same in her hand): shares of her height times this. */
export const DISH = 1.22;
/** A fork or spoon, a share of DISH: the same size lying on the table as in her hand. */
export const UTENSIL = 0.86;

type CupKind = "cup" | "mug" | "teacup";

/** A cup's shape, as shares of her height (times DISH): top and bottom radii, height, handle. */
export interface CupShape {
  rt: number;
  rb: number;
  h: number;
  /** How round its sides bulge (0 straight). */
  belly: number;
  /** The handle ring: its centre from the cup's axis, its height above the base, radii and thickness. */
  hx: number;
  hy: number;
  hrx: number;
  hry: number;
  ht: number;
  /** Its saucer's radius (0 none). */
  saucer: number;
}
export const CUPS: Record<CupKind, CupShape> = {
  cup: { rt: 0.026, rb: 0.018, h: 0.04, belly: 0.25, hx: 0.031, hy: 0.022, hrx: 0.009, hry: 0.011, ht: 0.0048, saucer: 0.048 },
  teacup: { rt: 0.032, rb: 0.016, h: 0.029, belly: 0.75, hx: 0.034, hy: 0.017, hrx: 0.0075, hry: 0.0085, ht: 0.0038, saucer: 0.052 },
  mug: { rt: 0.024, rb: 0.023, h: 0.05, belly: 0, hx: 0.031, hy: 0.025, hrx: 0.0115, hry: 0.0145, ht: 0.0058, saucer: 0 },
};
/** How flat the ellipses of a rim, a base or a saucer look (seen a little from above). */
export const RIM = 0.34;

/**
 * A cup held upright by its handle, as drawn in her hand, from the grip
 * (shares of her height, screen terms: x toward the cup, y down): `lipX`,
 * `lipY` where her lips meet it (a hair, LIP_ON_RIM, above the middle of the
 * rim's far edge, the side toward her face: her lip line rests on it; that
 * edge is `rim` above the rim's middle, as the rim is drawn); `baseX`,
 * `baseY` the middle of its base; `depth` its middle in front of her lips
 * (the rim's radius).
 */
export interface CupHold {
  lipX: number;
  lipY: number;
  rim: number;
  baseX: number;
  baseY: number;
  depth: number;
}
export const LIP_ON_RIM = 0.0025;
const cupHold = (s: CupShape): CupHold => ({
  lipX: s.hx * DISH,
  lipY: (s.hy - s.h - s.rt * RIM) * DISH - LIP_ON_RIM,
  rim: s.rt * RIM * DISH,
  baseX: s.hx * DISH,
  baseY: s.hy * DISH,
  depth: s.rt * DISH,
});
export const CUP_HOLD: Record<CupKind, CupHold> = { cup: cupHold(CUPS.cup), teacup: cupHold(CUPS.teacup), mug: cupHold(CUPS.mug) };

/**
 * Where the bite sits on a fork, spoon or chopsticks in her hand, from the
 * grip along it (shares of her height; y across it, down when it points
 * right): it goes to her lips.
 */
export const UTENSIL_BITE: Readonly<Record<"fork" | "spoon" | "chopsticks", readonly [number, number]>> = {
  fork: [0.086 * DISH * UTENSIL, -0.003 * DISH * UTENSIL],
  spoon: [0.079 * DISH * UTENSIL, -0.002 * DISH * UTENSIL],
  chopsticks: [0.098 * DISH, 0],
};

// --- Shared levels, Kuro's size and each window's share of the table (0.1.62
// review): the table and what a diner holds read the same numbers, so a cup
// lifted off the table holds what it held there.

/** Kuro's height, a share of a woman's (CAT_SHARE in brain.ts and cat/body.ts). */
export const KURO_SHARE = 0.4;
/**
 * Kuro's fish treat's width, a share of a woman's height (a table's scale):
 * the same fish on its plate, in Kuro's paws and in a woman's hand.
 */
export const TREAT_WIDTH = 0.044;

/** Bites in a dish, from full to empty. */
export const MEAL_BITES = 12;
/** The share of a meal by which the food is eaten (the table fades out on empty plates). */
export const FOOD_DONE = 0.92;
/** The share of a meal by which the drinks (and Kuro's milk) are drunk. */
export const DRINK_DONE = 0.96;

const unit = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);

/** How much of every dish is eaten at wall time `now` (ms): 0 … 1, a whole bite at a time. */
export function foodEaten(table: MealTable, now: number): number {
  return Math.floor(unit(mealProgress(table, now) / FOOD_DONE) * MEAL_BITES + 1e-6) / MEAL_BITES;
}

/** Kuro's treat left at `now`: 1 whole … 0 gone; the same on its plate, in her paws and in a woman's hand. */
export function treatLeft(table: MealTable, now: number): number {
  return 1 - foodEaten(table, now);
}

/** The steps a drink goes down in, full to empty (the meal layer repaints once a step, not every frame). */
export const LEVEL_STEPS = 60;

/** The drink left in every cup (and Kuro's milk) at `now`: 1 full … 0 in LEVEL_STEPS steps; the same on the table and in a hand. */
export function drinkLeft(table: MealTable, now: number): number {
  return Math.round((1 - unit(mealProgress(table, now) / DRINK_DONE)) * LEVEL_STEPS) / LEVEL_STEPS;
}

/** The screen x halfway between place `i - 1` and place `i`, rounded to a whole screen pixel. */
export function stripEdge(table: MealTable, i: number): number {
  return Math.round((placeX(table, i - 1) + placeX(table, i)) / 2);
}

/**
 * The share of the table place `i`'s window draws, screen x: from halfway to
 * the place on its left to halfway to the place on its right, open at the
 * ends (-Infinity, Infinity). The edges are whole screen pixels, so where two
 * windows overlap each draws its own side and they meet on a device pixel:
 * nothing is drawn twice (a fading or see-through table would show a lighter
 * band) and nothing is missed. A place that is not this table's: all of it.
 */
export function placeStrip(table: MealTable, i: number): { left: number; right: number } {
  const n = Array.isArray(table.places) ? table.places.length : 0;
  if (!Number.isInteger(i) || i < 0 || i >= n) return { left: -Infinity, right: Infinity };
  const left = i > 0 ? stripEdge(table, i) : -Infinity;
  const right = i < n - 1 ? stripEdge(table, i + 1) : Infinity;
  return { left: Number.isFinite(left) ? left : -Infinity, right: Number.isFinite(right) ? right : Infinity };
}

/**
 * Which place at this table is a diner of `kind` whose feet are at screen x
 * `x`: the nearest place of her kind (Kuro's is the only "cat"); -1 if none is.
 */
export function placeOf(table: MealTable, kind: Place, x: number): number {
  let best = -1;
  let far = Infinity;
  const n = Array.isArray(table.places) ? table.places.length : 0;
  for (let i = 0; i < n; i++) {
    if (table.places[i] !== kind) continue;
    const d = Math.abs(placeX(table, i) - x);
    if (best < 0 || d < far) {
      best = i;
      far = d;
    }
  }
  return best;
}

/**
 * The screen box (screen pixels) a table can cover at most: its top and
 * cloth (a little more for the pop's overshoot), the vase, cups' steam and a
 * tall parfait above, the pedestal's shadow below, Kuro's dishes beside it.
 * The meal layer's table canvas is this box (its window's share of it).
 */
export function mealBox(table: MealTable): { left: number; top: number; right: number; bottom: number } {
  const u = table.scale;
  const width = table.width > 0 && Number.isFinite(table.width) ? table.width : tableWidth(table.places, u);
  const ry = tableDepth({ ...table, width });
  let left = table.x - width * 0.6 - 0.03 * u;
  let right = table.x + width * 0.6 + 0.03 * u;
  const places = Array.isArray(table.places) ? table.places : [];
  const spots = mealSpots(table.x, places, u);
  for (let i = 0; i < places.length && i < 4; i++) {
    if (places[i] !== "cat") continue;
    const x = spots[i] ?? table.x;
    left = Math.min(left, x - 0.32 * u);
    right = Math.max(right, x + 0.32 * u);
  }
  // Measured on the dev page (meal.html?view=bounds): the drawing stays 0.27 u inside this top, 0.03 u inside its bottom.
  return { left, top: tableTop(table) - ry - 0.22 * u, right, bottom: table.ground + 0.07 * u };
}

/**
 * The fewest whole CSS pixels that are whole device pixels at `dpr` (1 at 1×
 * and 2×, 4 at 1.25×, 2 at 1.5×, 4 at 1.75×). The meal canvases are sized and
 * placed in steps of it, so every CSS length is whole in both and a canvas
 * shows pixel for pixel: Chrome resamples a canvas whose CSS size is a
 * fraction (476.5 px at 2× blurs, though it is 953 whole device pixels).
 */
export function cssGrid(dpr: number): number {
  for (let n = 1; n <= 100; n++) if (Math.abs(n * dpr - Math.round(n * dpr)) < 1e-4) return n;
  return 1;
}
