// Drawing a meal (0.1.62): the table, the food and drinks on it, Kuro's
// saucer and treat on the floor, and what a woman holds. 2D canvas, drawn in
// front of the companion's body.
//
// A soft cel-shaded look to sit with the toon-shaded women: flat fills, a
// shade and a highlight, thin outlines a little darker than the fill, pastel
// café colours. Pure paths: no images, no fonts, no gradients (nothing to
// allocate per frame). Everything follows from the table and the wall clock,
// so every window draws the same picture.

import type { HandItem, Meal, MealTable, Point } from "../types";
import {
  CUP_HOLD,
  CUPS,
  DISH,
  FOOD_DONE,
  KURO_SHARE,
  MEAL_BITES,
  RIM,
  SETTING,
  TREAT_WIDTH,
  UTENSIL,
  UTENSIL_BITE,
  cssGrid,
  drinkLeft,
  foodEaten,
  heldDish,
  heldDrink,
  mealAlpha,
  mealBox,
  mealDishes,
  mealPop,
  mealProgress,
  mealSpots,
  placeStrip,
  tableDepth,
  tableTop,
  tableWidth,
  type Dishes,
} from "./geometry";

/** What one diner holds now, drawn by her own window only. */
export interface HeldItem {
  item: HandItem;
  meal: Meal;
  /** Her hand (Body.hands()), in the layer canvas's CSS pixels: the grip or handle. */
  at: Point;
  /** The hand's angle, radians (Body.hands()): 0 points right, the way a held fork or cup leans. */
  angle: number;
  /** Her height on screen, CSS pixels: sizes the item. */
  size: number;
  /** 0 … 1: drink left in a cup; for a fork, spoon or chopsticks 1 with a bite on it, 0 bare. */
  fill: number;
  /** The meal's start (MealTable.start, wall ms), so the bite on her fork or spoon is of the dish served (mealDishes); left out, the meal's usual dish for that utensil. */
  start?: number;
  /**
   * Who holds it, as `size` is her height: Kuro's treat is the same fish in
   * a woman's hand ("vrm") as in Kuro's paws ("cat"). Left out: a treat is in
   * Kuro's paws, anything else in a woman's hand.
   */
  holder?: "vrm" | "cat";
}

export interface MealLayer {
  /**
   * What goes in front of her body (the caller's host holds it): the table's
   * canvas and then the held item's, so her cup is in front of the table. Its
   * opacity fades them as one (a meal cut short).
   */
  readonly element: HTMLElement;
  /**
   * The table's canvas: just the table's box in the window (her share of it),
   * placed on whole device pixels; repainted only when its picture changes
   * (a step of steam, a bite, a drink's level, the pop-in or the fade, the
   * window moving). 0×0 when no table shows in this window.
   */
  readonly canvas: HTMLCanvasElement;
  /** The held item's canvas: a small square at her hand, repainted each frame while she holds something; hidden otherwise. */
  readonly hand: HTMLCanvasElement;
  /** Where the two canvases lie in the window, device pixels (their top-left corners). */
  readonly at: { readonly table: Point; readonly hand: Point };
  /** How many times each canvas has been painted (tests, the dev page). */
  readonly paints: { readonly table: number; readonly hand: number };
  /** The window: its CSS size and the device pixel ratio (the canvases never reach past it). */
  resize(width: number, height: number, dpr: number): void;
  /**
   * One frame. `table` is in screen pixels; `origin` is the screen position
   * (screen pixels) of the window's top-left and `ratio` the screen pixels in
   * one CSS pixel, so every window shows its piece of the same table.
   * `held[i]` is what place i holds now (left off the table: her cup is in
   * her hand). `own` are the items this window's companion holds, in CSS
   * pixels of the window, drawn in front of the table. `now` is wall ms
   * (Date.now()). `place` is this window's place at the table: it draws only
   * its share (placeStrip), so where windows overlap nothing is drawn twice;
   * left out, the whole table (a meal alone, the preview).
   */
  draw(
    table: MealTable | null,
    origin: Point,
    ratio: number,
    now: number,
    held: readonly (HandItem | null)[],
    own: readonly HeldItem[],
    place?: number,
  ): void;
  /** Nothing to show: lets both canvases go (0×0) once, then costs nothing. */
  clear(): void;
  destroy(): void;
}

type Ctx = CanvasRenderingContext2D;
type Dish = Dishes["dish"];
type Drink = Dishes["drink"];
type CupKind = "cup" | "mug" | "teacup";

const TAU = Math.PI * 2;
const PI = Math.PI;
/** Far enough to cover anything drawn: clip rectangles reach this far. */
const BIG = 1e6;

const pos = (v: number): number => (v > 0 ? v : 0);
const clamp01 = (v: number): number => (v > 0 ? (v < 1 ? v : 1) : 0);
const fin = (v: number): boolean => Number.isFinite(v);
/** 0 … 1 through the stretch a … b of a 0 … 1 progress. */
const span = (q: number, a: number, b: number): number => clamp01((q - a) / (b - a));
const isCup = (item: HandItem | null | undefined): item is CupKind => item === "cup" || item === "mug" || item === "teacup";
const isUtensil = (item: HandItem | null | undefined): boolean => item === "fork" || item === "spoon" || item === "chopsticks";
const asCup = (item: HandItem): CupKind => (isCup(item) ? item : "cup");

// --- Colours -----------------------------------------------------------------

const C = {
  shadow: "rgba(90,52,70,0.16)",
  // Tablecloth: cream top, pastel pink drape, a deeper pink ribbon, white lace.
  top: "#fff6ef",
  topShade: "#f9e6e3",
  drape: "#fbd9e1",
  fold: "#f3c2ce",
  trim: "#f2a3b6",
  trimLine: "#d9808f",
  lace: "#fffdf9",
  laceLine: "#d8a2b0",
  eyelet: "#f2c4ce",
  clothLine: "#c98b9c",
  // The pedestal: soft mocha wood.
  wood: "#b7866a",
  woodSide: "#9b6b52",
  woodHi: "#d4a88c",
  woodLine: "#714d3d",
  // China.
  china: "#ffffff",
  chinaShade: "#eef0f7",
  chinaLine: "#a9aabb",
  chinaRim: "#a8d1ea",
  well: "#f5f4f9",
  inner: "#f3eeeb",
  innerShade: "#ddd3d1",
  gold: "#e3bb62",
  rose: "#f59bb2",
  leaf: "#79b866",
  leafLine: "#4f8a45",
  // Glass.
  glass: "rgba(214,236,247,0.42)",
  glassLine: "#8fb2c6",
  glassHi: "rgba(255,255,255,0.85)",
  // Linen and metal.
  napkin: "#cdeade",
  napkinShade: "#b4dccb",
  napkinLine: "#86bca6",
  silver: "#e9ecf3",
  silverShade: "#c9cfdb",
  silverLine: "#868ea2",
  lacquer: "#e77f95",
  lacquerLine: "#a94c62",
  crumb: "#dca052",
  // Kuro's fish cracker: orange-gold.
  fish: "#f3b15a",
  fishShade: "#e39a3f",
  fishLine: "#b06a24",
  steam: "#ffffff",
  steamSoft: "rgba(150,138,170,0.4)",
} as const;

/** The drinks' surface colours: base, highlight, outline. */
const DRINK: Record<Drink, readonly [string, string, string]> = {
  latte: ["#d6a273", "#f3e2cb", "#ad7a4e"],
  tea: ["#cf7c34", "#eaa865", "#a65a20"],
  greenTea: ["#a8c45e", "#cadd8a", "#7f9b3c"],
  cocoa: ["#87492f", "#a96c4a", "#5f301c"],
};

const COCOA_MUG = ["#ffe6a3", "#f3cf7a", "#bf9a4a", "#f49ab0"] as const;
const TEA_MUG = ["#c6e8d8", "#a7d6c0", "#6fa58d", "#ffffff"] as const;
const CHINA_CUP = [C.china, C.chinaShade, C.chinaLine, "#f5b0c1"] as const;
const CHINA_TEACUP = [C.china, C.chinaShade, C.chinaLine, C.gold] as const;

/** The cups: body, shade, outline and a trim colour; a mug's colour follows its drink. */
function cupColours(kind: CupKind, drink: Drink): readonly [string, string, string, string] {
  if (kind === "mug") return drink === "cocoa" ? COCOA_MUG : TEA_MUG;
  return kind === "teacup" ? CHINA_TEACUP : CHINA_CUP;
}

// --- Primitives ----------------------------------------------------------------

/** An ellipse as its own subpath (radii clamped: a negative radius throws). */
function ell(ctx: Ctx, x: number, y: number, rx: number, ry: number): void {
  const a = pos(rx);
  ctx.moveTo(x + a, y);
  ctx.ellipse(x, y, a, pos(ry), 0, 0, TAU);
}

/** An elliptic arc from angle a0 to a1 (radii clamped). */
function arcE(ctx: Ctx, x: number, y: number, rx: number, ry: number, a0: number, a1: number, ccw = false): void {
  ctx.ellipse(x, y, pos(rx), pos(ry), 0, a0, a1, ccw);
}

function paint(ctx: Ctx, fill: string | null, line: string | null, lw: number): void {
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (line) {
    ctx.strokeStyle = line;
    ctx.lineWidth = lw;
    ctx.stroke();
  }
}

function blob(ctx: Ctx, x: number, y: number, rx: number, ry: number, fill: string | null, line: string | null, lw: number): void {
  ctx.beginPath();
  ell(ctx, x, y, rx, ry);
  paint(ctx, fill, line, lw);
}

/** A dome: a flat ellipse below (`down`) and a taller one above (`up`), on the line y. */
function dome(ctx: Ctx, x: number, y: number, rx: number, down: number, up: number): void {
  ctx.moveTo(x - pos(rx), y);
  arcE(ctx, x, y, rx, down, PI, 0, true);
  arcE(ctx, x, y, rx, up, 0, PI, true);
  ctx.closePath();
}

/** A heart centred on (x, y), `sx` half its width and `sy` half its height. */
function heart(ctx: Ctx, x: number, y: number, sx: number, sy: number): void {
  ctx.moveTo(x, y + sy);
  ctx.bezierCurveTo(x - sx * 1.3, y + sy * 0.1, x - sx * 0.8, y - sy * 1.15, x, y - sy * 0.42);
  ctx.bezierCurveTo(x + sx * 0.8, y - sy * 1.15, x + sx * 1.3, y + sy * 0.1, x, y + sy);
  ctx.closePath();
}

/** Takes a round bite out of everything drawn after it (until the restore). */
function bite(ctx: Ctx, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.rect(x - BIG, y - BIG, 2 * BIG, 2 * BIG);
  ell(ctx, x, y, r, r);
  ctx.clip("evenodd");
}

/** Keeps only what is left of x (until the restore). */
function keepLeft(ctx: Ctx, x: number): void {
  ctx.beginPath();
  ctx.rect(x - BIG, -BIG, BIG, 2 * BIG);
  ctx.clip();
}

/** Keeps only what is below y (until the restore). */
function keepBelow(ctx: Ctx, y: number): void {
  ctx.beginPath();
  ctx.rect(-BIG, y, 2 * BIG, BIG);
  ctx.clip();
}

/** A rounded rectangle path. */
function rrect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.min(pos(r), pos(w) / 2, pos(h) / 2);
  ctx.moveTo(x + k, y);
  ctx.lineTo(x + w - k, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + k);
  ctx.lineTo(x + w, y + h - k);
  ctx.quadraticCurveTo(x + w, y + h, x + w - k, y + h);
  ctx.lineTo(x + k, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - k);
  ctx.lineTo(x, y + k);
  ctx.quadraticCurveTo(x, y, x + k, y);
  ctx.closePath();
}

/** A few crumbs scattered on a plate, more as the meal goes on (fixed spots). */
const CRUMBS: readonly (readonly [number, number, number])[] = [
  [-0.55, 0.25, 1], [0.42, 0.4, 0.8], [0.1, 0.55, 0.7], [-0.25, -0.2, 0.9], [0.6, -0.05, 0.75], [-0.7, -0.05, 0.6], [0.25, 0.1, 0.65],
];
function crumbs(ctx: Ctx, x: number, y: number, rx: number, ry: number, n: number, r: number, colour: string): void {
  const count = Math.min(CRUMBS.length, Math.round(n));
  if (!(count > 0)) return;
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const c = CRUMBS[i];
    ell(ctx, x + c[0] * rx, y + c[1] * ry, r * c[2], r * c[2] * 0.75);
  }
  ctx.fillStyle = colour;
  ctx.fill();
}

/** Two slow, light wisps of steam rising from (x, y); `k` sizes them, `a` 0 … 1 how strong. */
function steam(ctx: Ctx, x: number, y: number, k: number, lw: number, now: number, a: number, seed: number): void {
  if (!(a > STEAM_MIN)) return;
  const base = ctx.globalAlpha;
  for (let j = 0; j < 2; j++) {
    const ph = (((now / 3200 + j * 0.5 + seed * 0.37) % 1) + 1) % 1;
    const fade = Math.sin(PI * ph);
    const alpha = a * fade * fade;
    if (alpha < 0.01) continue;
    const sway = Math.sin(now / 1300 + j * 2.1 + seed * 1.7) * 0.005 * k;
    const x0 = x + (j - 0.5) * 0.012 * k + sway;
    const y0 = y - 0.008 * k - ph * 0.045 * k;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.bezierCurveTo(x0 + 0.008 * k, y0 - 0.009 * k, x0 - 0.008 * k + sway, y0 - 0.017 * k, x0 + sway * 0.6, y0 - 0.027 * k);
    ctx.globalAlpha = base * alpha * 0.5;
    ctx.strokeStyle = C.steamSoft;
    ctx.lineWidth = lw * 2.6;
    ctx.stroke();
    ctx.globalAlpha = base * alpha;
    ctx.strokeStyle = C.steam;
    ctx.lineWidth = lw * 1.5;
    ctx.stroke();
  }
  ctx.globalAlpha = base;
}

// --- The table -----------------------------------------------------------------

/** The front half of an ellipse centred (cx, y) at x: where the hem (or the top's front edge) is. */
function frontY(x: number, cx: number, y: number, rx: number, ry: number): number {
  const t = (x - cx) / rx;
  return y + ry * Math.sqrt(pos(1 - t * t));
}

/** The drape: from the top's front edge down to the hem. */
function drapePath(ctx: Ctx, cx: number, top: number, rx: number, ry: number, hy: number, hrx: number, hry: number): void {
  ctx.beginPath();
  ctx.moveTo(cx - rx, top);
  ctx.quadraticCurveTo(cx - rx * 1.015, top + (hy - top) * 0.55, cx - hrx, hy);
  arcE(ctx, cx, hy, hrx, hry, PI, 0, true);
  ctx.quadraticCurveTo(cx + rx * 1.015, top + (hy - top) * 0.55, cx + rx, top);
  arcE(ctx, cx, top, rx, ry, 0, PI, false);
  ctx.closePath();
}

const FOLDS = [-0.72, -0.36, 0.02, 0.4, 0.74] as const;

function drawTableBody(ctx: Ctx, cx: number, top: number, ground: number, rx: number, ry: number, u: number, lw: number): void {
  const drop = Math.min(0.165 * u, (ground - top) * 0.42);
  const hy = top + drop;
  const hrx = rx * 1.06;
  const hry = ry * 1.06;

  // The pedestal: a round foot, a bell and a column, under the cloth.
  const frx = Math.min(Math.max(rx * 0.55, 0.095 * u), 0.15 * u);
  const fry = frx * 0.24;
  const thick = 0.012 * u;
  const cw = 0.03 * u;
  const y0 = ground - fry;
  const y1 = y0 - thick;
  blob(ctx, cx, ground - fry * 0.15, frx * 1.3, fry * 1.4, C.shadow, null, lw);
  ctx.beginPath();
  ctx.moveTo(cx - frx, y1);
  ctx.lineTo(cx - frx, y0);
  arcE(ctx, cx, y0, frx, fry, PI, 0, true);
  ctx.lineTo(cx + frx, y1);
  arcE(ctx, cx, y1, frx, fry, 0, PI, false);
  ctx.closePath();
  paint(ctx, C.woodSide, C.woodLine, lw);
  blob(ctx, cx, y1, frx, fry, C.wood, C.woodLine, lw);
  blob(ctx, cx - frx * 0.25, y1 - fry * 0.25, frx * 0.45, fry * 0.4, C.woodHi, null, lw);
  const bell = 0.05 * u;
  ctx.beginPath();
  ctx.moveTo(cx - frx * 0.58, y1);
  ctx.quadraticCurveTo(cx - cw * 0.55, y1 - 0.004 * u, cx - cw * 0.5, y1 - bell);
  ctx.lineTo(cx + cw * 0.5, y1 - bell);
  ctx.quadraticCurveTo(cx + cw * 0.55, y1 - 0.004 * u, cx + frx * 0.58, y1);
  arcE(ctx, cx, y1, frx * 0.58, fry * 0.58, 0, PI, false);
  ctx.closePath();
  paint(ctx, C.wood, C.woodLine, lw);
  const colTop = top + drop * 0.4;
  const colH = y1 - bell - colTop;
  ctx.beginPath();
  ctx.rect(cx - cw / 2, colTop, cw, colH + lw);
  paint(ctx, C.wood, null, lw);
  ctx.beginPath();
  ctx.rect(cx - cw * 0.32, colTop, cw * 0.2, colH);
  paint(ctx, C.woodHi, null, lw);
  ctx.beginPath();
  ctx.rect(cx + cw * 0.18, colTop, cw * 0.32, colH);
  paint(ctx, C.woodSide, null, lw);
  ctx.beginPath();
  ctx.moveTo(cx - cw / 2, colTop);
  ctx.lineTo(cx - cw / 2, y1 - bell);
  ctx.moveTo(cx + cw / 2, colTop);
  ctx.lineTo(cx + cw / 2, y1 - bell);
  paint(ctx, null, C.woodLine, lw);
  // A collar where the column meets the bell.
  blob(ctx, cx, y1 - bell, cw * 0.78, cw * 0.24, C.woodSide, C.woodLine, lw);

  // The lace under the hem: scallops with eyelets, its top hidden by the drape.
  const n = Math.max(8, Math.min(60, Math.round((2 * hrx) / (0.034 * u))));
  const lace = 0.013 * u;
  const scallop = 0.008 * u;
  const step = (2 * hrx) / n;
  ctx.beginPath();
  ctx.moveTo(cx - hrx, hy - 0.012 * u);
  for (let k = 1; k <= n; k++) {
    const x = cx - hrx + k * step;
    ctx.lineTo(x, frontY(x, cx, hy, hrx, hry) - 0.012 * u);
  }
  let px = cx + hrx;
  let py = frontY(px, cx, hy, hrx, hry) + lace;
  ctx.lineTo(px, py);
  for (let k = n - 1; k >= 0; k--) {
    const x = cx - hrx + k * step;
    const y = frontY(x, cx, hy, hrx, hry) + lace;
    ctx.quadraticCurveTo((x + px) / 2, (y + py) / 2 + scallop * 2, x, y);
    px = x;
    py = y;
  }
  ctx.closePath();
  paint(ctx, C.lace, C.laceLine, lw);
  ctx.beginPath();
  for (let k = 0; k < n; k++) {
    const x = cx - hrx + (k + 0.5) * step;
    ell(ctx, x, frontY(x, cx, hy, hrx, hry) + lace * 0.62, 0.0042 * u, 0.0036 * u);
  }
  paint(ctx, C.eyelet, null, lw);

  // The drape, with soft folds, a shaded right side and a ribbon above the hem.
  drapePath(ctx, cx, top, rx, ry, hy, hrx, hry);
  paint(ctx, C.drape, null, lw);
  ctx.save();
  ctx.clip();
  ctx.beginPath();
  for (const f of FOLDS) {
    const xt = cx + f * rx;
    const xh = cx + f * hrx;
    const w = 0.02 * u;
    const yt = frontY(xt, cx, top, rx, ry);
    ctx.moveTo(xt, yt);
    ctx.quadraticCurveTo(xh - w * 0.2, (yt + hy) / 2, xh - w, frontY(xh - w, cx, hy, hrx, hry) + 2 * lw);
    ctx.lineTo(xh + w * 0.35, frontY(xh + w * 0.35, cx, hy, hrx, hry) + 2 * lw);
    ctx.quadraticCurveTo(xh + w * 0.1, (yt + hy) / 2, xt + w * 0.05, yt);
    ctx.closePath();
  }
  ctx.moveTo(cx + rx * 0.62, top);
  ctx.quadraticCurveTo(cx + rx * 0.8, top + drop * 0.6, cx + hrx * 0.74, hy + hry);
  ctx.lineTo(cx + hrx, hy + hry + lw);
  ctx.lineTo(cx + hrx * 1.05, hy);
  ctx.lineTo(cx + rx * 1.05, top);
  ctx.closePath();
  paint(ctx, C.fold, null, lw);
  // The ribbon: a band following the hem, with white dots.
  const r0 = 0.026 * u;
  const r1 = 0.015 * u;
  const m = n * 2;
  ctx.beginPath();
  for (let k = 0; k <= m; k++) {
    const x = cx - hrx + (k * 2 * hrx) / m;
    const y = frontY(x, cx, hy, hrx, hry) - r0;
    if (k === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  for (let k = m; k >= 0; k--) {
    const x = cx - hrx + (k * 2 * hrx) / m;
    ctx.lineTo(x, frontY(x, cx, hy, hrx, hry) - r1);
  }
  ctx.closePath();
  paint(ctx, C.trim, C.trimLine, lw * 0.7);
  ctx.beginPath();
  for (let k = 0; k < n; k++) {
    const x = cx - hrx + (k + 0.5) * step;
    ell(ctx, x, frontY(x, cx, hy, hrx, hry) - (r0 + r1) / 2, 0.0028 * u, 0.0025 * u);
  }
  paint(ctx, "#ffffff", null, lw);
  ctx.restore();
  drapePath(ctx, cx, top, rx, ry, hy, hrx, hry);
  paint(ctx, null, C.clothLine, lw);

  // The top, seen a little from above.
  blob(ctx, cx, top, rx, ry, C.top, C.clothLine, lw);
  ctx.save();
  ctx.beginPath();
  ell(ctx, cx, top, rx * 0.995, ry * 0.99);
  ctx.clip();
  blob(ctx, cx + rx * 0.12, top + ry * 0.38, rx * 1.02, ry * 0.75, C.topShade, null, lw);
  ctx.restore();
}

/** A little glass vase with a pink flower and a bud, standing at (x, y). */
function drawVase(ctx: Ctx, x: number, y: number, k: number, lw: number, now: number): void {
  const sway = Math.sin(now / 1900) * 0.04;
  const ny = y - 0.036 * k;
  // Stems and a leaf, behind the glass's neck.
  const fx = x + Math.sin(sway) * 0.03 * k;
  const fy = y - 0.085 * k;
  const bx = x + 0.016 * k + Math.sin(sway) * 0.02 * k;
  const by = y - 0.068 * k;
  ctx.beginPath();
  ctx.moveTo(x - 0.001 * k, ny);
  ctx.quadraticCurveTo(x - 0.004 * k, y - 0.06 * k, fx, fy);
  ctx.moveTo(x + 0.002 * k, ny);
  ctx.quadraticCurveTo(x + 0.008 * k, y - 0.052 * k, bx, by);
  paint(ctx, null, C.leafLine, lw * 1.3);
  ctx.beginPath();
  ctx.moveTo(x - 0.001 * k, y - 0.052 * k);
  ctx.quadraticCurveTo(x - 0.016 * k, y - 0.062 * k, x - 0.022 * k, y - 0.056 * k);
  ctx.quadraticCurveTo(x - 0.012 * k, y - 0.048 * k, x - 0.001 * k, y - 0.052 * k);
  paint(ctx, C.leaf, C.leafLine, lw * 0.8);
  // The bud.
  blob(ctx, bx, by - 0.004 * k, 0.0045 * k, 0.0065 * k, "#fbc2d1", "#d77894", lw * 0.8);
  // The flower: five petals round a sunny middle.
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const a = -PI / 2 + (i * TAU) / 5 + sway;
    ell(ctx, fx + Math.cos(a) * 0.0085 * k, fy + Math.sin(a) * 0.0078 * k, 0.0072 * k, 0.0068 * k);
  }
  paint(ctx, "#f8a9be", "#d77894", lw * 0.8);
  blob(ctx, fx, fy, 0.0058 * k, 0.0055 * k, "#ffd772", "#d9a63c", lw * 0.7);
  blob(ctx, fx - 0.002 * k, fy - 0.002 * k, 0.002 * k, 0.0018 * k, "#fff3c4", null, lw);
  // The glass: a round body and a neck, water inside.
  const r = 0.016 * k;
  const by0 = y - r;
  const glass = (): void => {
    ctx.beginPath();
    ctx.moveTo(x - 0.005 * k, ny);
    ctx.lineTo(x - 0.005 * k, by0 - r * 0.8);
    ctx.quadraticCurveTo(x - r * 1.1, by0 - r * 0.7, x - r, by0);
    arcE(ctx, x, by0, r, r, PI, 0, true);
    ctx.quadraticCurveTo(x + r * 1.1, by0 - r * 0.7, x + 0.005 * k, by0 - r * 0.8);
    ctx.lineTo(x + 0.005 * k, ny);
    ctx.closePath();
  };
  glass();
  paint(ctx, "rgba(222,241,250,0.8)", null, lw);
  ctx.save();
  ctx.clip();
  blob(ctx, x, by0 + r * 0.55, r * 1.2, r * 0.9, "rgba(166,212,236,0.75)", null, lw);
  ctx.restore();
  glass();
  paint(ctx, null, C.glassLine, lw);
  blob(ctx, x, ny, 0.0065 * k, 0.0022 * k, "rgba(230,245,252,0.9)", C.glassLine, lw * 0.8);
  ctx.beginPath();
  ctx.moveTo(x - r * 0.55, by0 - r * 0.25);
  ctx.quadraticCurveTo(x - r * 0.62, by0 + r * 0.25, x - r * 0.35, by0 + r * 0.55);
  paint(ctx, null, C.glassHi, lw * 1.2);
}

// --- Plates and dishes -----------------------------------------------------------

const PLATE_RX = 0.068;
const PLATE_RY = 0.026;

function drawPlate(ctx: Ctx, x: number, y: number, rx: number, ry: number, lw: number, rim: string = C.chinaRim): void {
  blob(ctx, x + rx * 0.04, y + ry * 0.22, rx * 1.02, ry * 1.02, C.shadow, null, lw);
  blob(ctx, x, y, rx, ry, C.china, C.chinaLine, lw);
  ctx.beginPath();
  arcE(ctx, x, y, rx * 0.88, ry * 0.86, 0, TAU);
  paint(ctx, null, rim, lw * 0.8);
  blob(ctx, x, y + ry * 0.08, rx * 0.66, ry * 0.6, C.well, null, lw);
  ctx.beginPath();
  arcE(ctx, x, y + ry * 0.08, rx * 0.66, ry * 0.6, PI * 1.05, PI * 1.95);
  paint(ctx, null, C.chinaShade, lw);
}

/** The croissant: five plump lobes on a crescent, eaten from the right end. */
const LOBES = [0, 4, 1, 3, 2] as const;
function drawCroissant(ctx: Ctx, x: number, y: number, u: number, lw: number, q: number): void {
  const cy = y - 0.012 * u;
  const eaten = q * 5;
  const gone = Math.floor(eaten + 1e-6);
  const part = eaten - gone;
  crumbs(ctx, x, y, PLATE_RX * u * 0.6, PLATE_RY * u * 0.55, q * 9, 0.0026 * u, C.crumb);
  if (gone >= 5) return;
  ctx.save();
  if (part > 0.05) {
    // The end lobe being eaten: a bite out of its right side.
    const t = (2 - gone) / 2;
    const bx = x + t * 0.043 * u + 0.012 * u;
    const by = cy + t * t * 0.016 * u;
    bite(ctx, bx + (1 - part) * 0.008 * u, by - 0.006 * u, (0.006 + part * 0.006) * u);
    bite(ctx, bx + (1 - part) * 0.008 * u - 0.002 * u, by + 0.006 * u, (0.005 + part * 0.006) * u);
  }
  for (const i of LOBES) {
    if (i > 4 - gone) continue;
    const t = (i - 2) / 2;
    const lx = x + t * 0.043 * u;
    const ly = cy + t * t * 0.016 * u;
    const rx = (0.017 - Math.abs(t) * 0.006) * u;
    const ry = (0.019 - Math.abs(t) * 0.007) * u;
    const rot = t * 0.55;
    ctx.beginPath();
    ctx.moveTo(lx + rx * Math.cos(rot), ly + rx * Math.sin(rot));
    ctx.ellipse(lx, ly, pos(rx), pos(ry), rot, 0, TAU);
    paint(ctx, "#eeb059", "#b8742e", lw);
    ctx.beginPath();
    ctx.ellipse(lx - rx * 0.15, ly - ry * 0.25, pos(rx * 0.55), pos(ry * 0.5), rot, -PI * 0.9, -PI * 0.1);
    paint(ctx, null, "#fbd98e", lw * 1.6);
    ctx.beginPath();
    ctx.moveTo(lx + rx * 0.55, ly + ry * 0.75);
    ctx.quadraticCurveTo(lx + rx * 0.75, ly, lx + rx * 0.4, ly - ry * 0.8);
    paint(ctx, null, "#c98638", lw * 0.8);
  }
  ctx.restore();
}

/** Three macarons (lemon, pink, pistachio), eaten one by one. */
const MACARONS = [
  { dx: 0.005, dy: -0.016, order: 1, colour: ["#fff0a8", "#e9c95c", "#c9a432"] },
  { dx: -0.03, dy: 0.003, order: 2, colour: ["#ffc3d2", "#f19ab0", "#c96b84"] },
  { dx: 0.034, dy: 0.005, order: 0, colour: ["#cdebb9", "#a6d68c", "#73a65a"] },
] as const;
/** Macarons a little larger than the drawing's base size. */
const MACARON = 1.22;
function drawMacarons(ctx: Ctx, x: number, y: number, u: number, lw: number, q: number): void {
  const eaten = q * 3;
  const gone = Math.floor(eaten + 1e-6);
  const part = eaten - gone;
  crumbs(ctx, x, y, PLATE_RX * u * 0.55, PLATE_RY * u * 0.5, q * 6, 0.0022 * u, "#f3b7c6");
  for (const m of MACARONS) {
    if (m.order < gone) continue;
    ctx.save();
    if (m.order === gone && part > 0.05) bite(ctx, x + m.dx * u + 0.02 * u, y + m.dy * u - 0.017 * u, (0.007 + part * 0.011) * u);
    drawMacaron(ctx, x + m.dx * u, y + m.dy * u, u * MACARON, lw, m.colour);
    ctx.restore();
  }
}

function drawMacaron(ctx: Ctx, x: number, y: number, u: number, lw: number, col: readonly [string, string, string]): void {
  const r = 0.016 * u;
  // Bottom shell, cream, top shell.
  ctx.beginPath();
  dome(ctx, x, y - 0.004 * u, r, 0.005 * u, 0.004 * u);
  paint(ctx, col[1], col[2], lw);
  ctx.beginPath();
  dome(ctx, x, y - 0.009 * u, r * 0.92, 0.004 * u, 0.003 * u);
  paint(ctx, "#fff8ee", "#e2cfc4", lw * 0.8);
  ctx.beginPath();
  dome(ctx, x, y - 0.013 * u, r * 1.02, 0.003 * u, 0.011 * u);
  paint(ctx, col[0], col[2], lw);
  // The ruffled foot, a highlight.
  ctx.beginPath();
  arcE(ctx, x, y - 0.013 * u, r * 0.98, 0.003 * u, PI * 0.1, PI * 0.9);
  paint(ctx, null, col[1], lw * 1.4);
  blob(ctx, x - r * 0.4, y - 0.019 * u, r * 0.35, 0.0022 * u, "rgba(255,255,255,0.75)", null, lw);
}

/** Pancakes: a stack of three with butter and syrup, eaten a pancake at a time. */
function drawPancakes(ctx: Ctx, x: number, y: number, u: number, lw: number, q: number): void {
  const eaten = q * 3;
  const gone = Math.floor(eaten + 1e-6);
  const part = eaten - gone;
  const rx = 0.05 * u;
  const ry = 0.017 * u;
  const th = 0.011 * u;
  crumbs(ctx, x, y, PLATE_RX * u * 0.6, PLATE_RY * u * 0.5, q * 6, 0.0026 * u, C.crumb);
  const left = 3 - gone;
  for (let j = 0; j < left; j++) {
    const by = y + 0.002 * u - j * th;
    const topOne = j === left - 1;
    ctx.save();
    if (topOne && part > 0.05) {
      bite(ctx, x + rx * 0.95, by - th - ry * 0.2, (0.008 + part * 0.016) * u);
      bite(ctx, x + rx * 0.75, by - th + ry * 0.55, (0.006 + part * 0.012) * u);
    }
    ctx.beginPath();
    ctx.moveTo(x - rx, by - th);
    ctx.lineTo(x - rx, by);
    arcE(ctx, x, by, rx, ry, PI, 0, true);
    ctx.lineTo(x + rx, by - th);
    arcE(ctx, x, by - th, rx, ry, 0, PI, false);
    ctx.closePath();
    paint(ctx, "#df9c52", "#a8662a", lw);
    blob(ctx, x, by - th, rx, ry, "#f6c77c", "#b97633", lw);
    if (topOne) {
      // Syrup pooled on top with drips, and the butter (on the first pancake).
      const t = by - th;
      ctx.beginPath();
      ctx.moveTo(x - rx * 0.62, t);
      ctx.bezierCurveTo(x - rx * 0.6, t - ry * 0.9, x + rx * 0.55, t - ry * 0.95, x + rx * 0.66, t + ry * 0.1);
      ctx.quadraticCurveTo(x + rx * 0.7, t + ry * 0.75, x + rx * 0.6, t + ry * 0.8);
      ctx.quadraticCurveTo(x + rx * 0.62, by + th * 0.35, x + rx * 0.52, by + th * 0.35);
      ctx.quadraticCurveTo(x + rx * 0.45, t + ry * 0.85, x + rx * 0.2, t + ry * 0.75);
      ctx.quadraticCurveTo(x - rx * 0.1, t + ry * 0.9, x - rx * 0.25, t + ry * 0.7);
      ctx.quadraticCurveTo(x - rx * 0.3, by + th * 0.6, x - rx * 0.4, by + th * 0.55);
      ctx.quadraticCurveTo(x - rx * 0.48, t + ry * 0.6, x - rx * 0.62, t);
      ctx.closePath();
      paint(ctx, "#c4772e", "#8f4e17", lw * 0.8);
      blob(ctx, x - rx * 0.25, t - ry * 0.35, rx * 0.22, ry * 0.18, "rgba(255,226,170,0.8)", null, lw);
      if (gone === 0) {
        ctx.beginPath();
        ctx.moveTo(x - 0.012 * u, t - 0.004 * u);
        ctx.lineTo(x + 0.002 * u, t - 0.009 * u);
        ctx.lineTo(x + 0.015 * u, t - 0.003 * u);
        ctx.lineTo(x + 0.015 * u, t + 0.001 * u);
        ctx.lineTo(x + 0.001 * u, t + 0.006 * u);
        ctx.lineTo(x - 0.012 * u, t);
        ctx.closePath();
        paint(ctx, "#fff0a3", "#d9b54e", lw * 0.8);
        ctx.beginPath();
        ctx.moveTo(x - 0.012 * u, t - 0.004 * u);
        ctx.lineTo(x + 0.002 * u, t - 0.009 * u);
        ctx.lineTo(x + 0.015 * u, t - 0.003 * u);
        ctx.lineTo(x + 0.001 * u, t + 0.002 * u);
        ctx.closePath();
        paint(ctx, "#fffbe0", "#d9b54e", lw * 0.6);
      }
    }
    ctx.restore();
  }
  // Blueberries in front, eaten too.
  const berries = Math.max(0, 3 - Math.floor(q * 4));
  for (let b = 0; b < berries; b++) {
    const bx = x + 0.028 * u + b * 0.009 * u;
    const by = y + 0.015 * u - (b % 2) * 0.003 * u;
    blob(ctx, bx, by, 0.0055 * u, 0.005 * u, "#6a7fc6", "#40508f", lw * 0.8);
    blob(ctx, bx - 0.0015 * u, by - 0.0015 * u, 0.0016 * u, 0.0014 * u, "#c9d3f3", null, lw);
  }
}

/** Omurice: a golden omelette over orange rice, a ketchup heart on top, eaten from the right. */
const OMU_BITES = [-0.03, -0.014, 0.002] as const;
function drawOmurice(ctx: Ctx, x: number, y: number, u: number, lw: number, q: number): void {
  const rx = 0.052 * u;
  const oy = y - 0.002 * u;
  const cut = x + rx * 1.05 - q * rx * 2.1;
  crumbs(ctx, x, y, PLATE_RX * u * 0.6, PLATE_RY * u * 0.5, q * 6, 0.0024 * u, "#f08b4c");
  // Parsley on the side.
  if (q < 1) {
    ctx.beginPath();
    ell(ctx, x - 0.053 * u, y + 0.011 * u, 0.006 * u, 0.0045 * u);
    ell(ctx, x - 0.046 * u, y + 0.014 * u, 0.0055 * u, 0.0042 * u);
    ell(ctx, x - 0.058 * u, y + 0.016 * u, 0.005 * u, 0.004 * u);
    paint(ctx, "#7fc06a", "#4c8a3f", lw * 0.8);
  }
  if (q >= 1) return;
  ctx.save();
  if (q > 0) {
    keepLeft(ctx, cut + 0.012 * u);
    for (const b of OMU_BITES) bite(ctx, cut + 0.012 * u, oy + b * u, 0.011 * u);
  }
  // The rice under the egg, showing where it has been eaten.
  ctx.beginPath();
  dome(ctx, x, oy, rx * 0.97, 0.011 * u, 0.028 * u);
  paint(ctx, "#f08a4b", "#c05e2b", lw);
  ctx.beginPath();
  for (let i = 0; i < 6; i++) ell(ctx, x + (i - 2.5) * 0.016 * u, oy - 0.012 * u + (i % 2) * 0.008 * u, 0.0022 * u, 0.0018 * u);
  paint(ctx, "#ffd1a4", null, lw);
  if (q > 0) {
    keepLeft(ctx, cut + 0.007 * u);
    for (const b of OMU_BITES) bite(ctx, cut + 0.007 * u, oy + b * u, 0.0125 * u);
  }
  ctx.beginPath();
  dome(ctx, x, oy, rx, 0.012 * u, 0.03 * u);
  paint(ctx, "#ffd65e", "#d49a2a", lw);
  ctx.save();
  ctx.beginPath();
  dome(ctx, x, oy, rx, 0.012 * u, 0.03 * u);
  ctx.clip();
  blob(ctx, x + rx * 0.35, oy + 0.006 * u, rx * 0.9, 0.012 * u, "#f6bd43", null, lw);
  blob(ctx, x - rx * 0.3, oy - 0.021 * u, rx * 0.45, 0.006 * u, "#fff0a8", null, lw);
  ctx.restore();
  ctx.beginPath();
  ctx.moveTo(x - rx * 0.62, oy - 0.006 * u);
  ctx.quadraticCurveTo(x - rx * 0.52, oy - 0.017 * u, x - rx * 0.36, oy - 0.02 * u);
  ctx.moveTo(x + rx * 0.55, oy - 0.004 * u);
  ctx.quadraticCurveTo(x + rx * 0.62, oy - 0.014 * u, x + rx * 0.48, oy - 0.021 * u);
  paint(ctx, null, "#e2a83a", lw * 0.8);
  // The ketchup heart.
  ctx.beginPath();
  heart(ctx, x - 0.002 * u, oy - 0.02 * u, 0.0135 * u, 0.0085 * u);
  paint(ctx, "#e2453c", "#a92c25", lw * 0.9);
  blob(ctx, x - 0.008 * u, oy - 0.024 * u, 0.0028 * u, 0.0016 * u, "rgba(255,210,200,0.85)", null, lw);
  ctx.restore();
}

/** A bento box: rice with a plum, rolled egg, broccoli, an octopus sausage and a tomato; the sides go one by one, then the rice. */
function drawBento(ctx: Ctx, x: number, y: number, u: number, lw: number, q: number): void {
  const w = 0.124 * u;
  const d = 0.036 * u;
  const h = 0.015 * u;
  const x0 = x - w / 2;
  // A little further back than a plate: the chopsticks lie in front of it.
  const yTop = y - 0.034 * u;
  blob(ctx, x, yTop + d + h * 0.4, w * 0.56, d * 0.42, C.shadow, null, lw);
  // The box: its front face and its rim, the floor inside.
  ctx.beginPath();
  rrect(ctx, x0, yTop + d * 0.5, w, d * 0.5 + h, 0.008 * u);
  paint(ctx, "#df7690", C.lacquerLine, lw);
  ctx.beginPath();
  rrect(ctx, x0, yTop, w, d, 0.009 * u);
  paint(ctx, "#f2a0b4", C.lacquerLine, lw);
  const ix = x0 + 0.005 * u;
  const iy = yTop + 0.004 * u;
  const iw = w - 0.01 * u;
  const ih = d - 0.008 * u;
  ctx.beginPath();
  rrect(ctx, ix, iy, iw, ih, 0.006 * u);
  paint(ctx, "#fbe9ee", "#c9788c", lw * 0.8);
  ctx.beginPath();
  ctx.moveTo(x, iy);
  ctx.lineTo(x, iy + ih);
  paint(ctx, null, "#c9788c", lw * 1.2);
  // A gleam on the lacquered front.
  ctx.beginPath();
  ctx.moveTo(x0 + 0.01 * u, yTop + d + h * 0.35);
  ctx.lineTo(x0 + w * 0.4, yTop + d + h * 0.35);
  paint(ctx, null, "rgba(255,255,255,0.55)", lw * 1.2);
  ctx.save();
  ctx.beginPath();
  rrect(ctx, ix, iy, iw, ih, 0.006 * u);
  ctx.clip();
  // Rice (left): eaten from the right, after the sides.
  const rq = span(q, 0.45, 1);
  if (rq < 1) {
    ctx.save();
    if (rq > 0) {
      const cut = x - (rq * iw) / 2;
      keepLeft(ctx, cut + 0.006 * u);
      bite(ctx, cut + 0.006 * u, iy + ih * 0.3, 0.008 * u);
      bite(ctx, cut + 0.006 * u, iy + ih * 0.8, 0.008 * u);
    }
    ctx.beginPath();
    rrect(ctx, ix + 0.002 * u, iy + 0.002 * u, iw / 2 - 0.004 * u, ih - 0.002 * u, 0.006 * u);
    paint(ctx, "#fffdf7", "#d8d0c3", lw * 0.8);
    ctx.beginPath();
    for (let i = 0; i < 7; i++) ell(ctx, ix + (0.008 + (i % 4) * 0.012) * u, iy + (0.008 + Math.floor(i / 4) * 0.013 + (i % 2) * 0.003) * u, 0.0016 * u, 0.0011 * u);
    paint(ctx, "#cfc4a8", null, lw);
    blob(ctx, ix + iw / 4, iy + ih / 2, 0.0065 * u, 0.0055 * u, "#d8475e", "#9c2a3d", lw * 0.8);
    blob(ctx, ix + iw / 4 - 0.002 * u, iy + ih / 2 - 0.002 * u, 0.0018 * u, 0.0014 * u, "#f7a9b5", null, lw);
    ctx.restore();
  }
  // The sides (right): a leaf divider, rolled egg, broccoli, the sausage and a tomato.
  const sx = x + iw / 4;
  const sy = iy + ih / 2;
  const sq = span(q, 0, 0.45) * 5;
  if (sq < 5) {
    ctx.beginPath();
    ctx.moveTo(x + 0.002 * u, iy + ih);
    for (let i = 0; i <= 6; i++) ctx.lineTo(x + 0.002 * u + i * 0.0085 * u, iy + (i % 2 ? 0.003 : 0.009) * u);
    ctx.lineTo(x + 0.053 * u, iy + ih);
    ctx.closePath();
    paint(ctx, "#8fd07a", C.leafLine, lw * 0.7);
    for (let s = 0; s < 2; s++) {
      if (sq >= (s === 0 ? 5 : 3)) continue;
      const ex = sx - 0.013 * u + s * 0.011 * u;
      const ey = sy - 0.003 * u;
      ctx.beginPath();
      rrect(ctx, ex - 0.006 * u, ey - 0.008 * u, 0.012 * u, 0.016 * u, 0.004 * u);
      paint(ctx, "#ffd862", "#c99a2e", lw * 0.8);
      ctx.beginPath();
      ctx.moveTo(ex + 0.003 * u, ey);
      arcE(ctx, ex, ey, 0.003 * u, 0.0045 * u, 0, PI * 1.6);
      paint(ctx, null, "#e4ac3a", lw * 0.7);
    }
    if (sq < 4) {
      const bx = sx + 0.016 * u;
      const by = sy - 0.006 * u;
      ctx.beginPath();
      ctx.rect(bx - 0.002 * u, by, 0.004 * u, 0.008 * u);
      paint(ctx, "#b9dc8b", "#5e8f45", lw * 0.6);
      ctx.beginPath();
      ell(ctx, bx - 0.004 * u, by - 0.001 * u, 0.0048 * u, 0.0042 * u);
      ell(ctx, bx + 0.004 * u, by - 0.001 * u, 0.0048 * u, 0.0042 * u);
      ell(ctx, bx, by - 0.005 * u, 0.005 * u, 0.0044 * u);
      paint(ctx, "#6fae4f", "#3f7a33", lw * 0.7);
    }
    if (sq < 2) {
      const ox = sx + 0.004 * u;
      const oy = sy + 0.008 * u;
      ctx.beginPath();
      for (let l = 0; l < 4; l++) ell(ctx, ox - 0.0055 * u + l * 0.0037 * u, oy + 0.004 * u, 0.0021 * u, 0.0034 * u);
      paint(ctx, "#ee6f5e", "#b0402f", lw * 0.6);
      ctx.beginPath();
      dome(ctx, ox, oy + 0.002 * u, 0.0075 * u, 0.002 * u, 0.008 * u);
      paint(ctx, "#f27b68", "#b0402f", lw * 0.7);
      ctx.beginPath();
      ell(ctx, ox - 0.0025 * u, oy - 0.002 * u, 0.0008 * u, 0.0008 * u);
      ell(ctx, ox + 0.0025 * u, oy - 0.002 * u, 0.0008 * u, 0.0008 * u);
      paint(ctx, "#5a2a22", null, lw);
    }
    if (sq < 1) {
      const tx = sx + 0.018 * u;
      const ty = sy + 0.008 * u;
      blob(ctx, tx, ty, 0.0065 * u, 0.006 * u, "#e9463f", "#a8261f", lw * 0.8);
      blob(ctx, tx - 0.002 * u, ty - 0.002 * u, 0.0018 * u, 0.0014 * u, "#ffb3a8", null, lw);
      ctx.beginPath();
      for (let l = 0; l < 4; l++) {
        const a = l * (PI / 2) + 0.4;
        ctx.moveTo(tx, ty - 0.005 * u);
        ctx.lineTo(tx + Math.cos(a) * 0.003 * u, ty - 0.005 * u + Math.sin(a) * 0.0015 * u);
      }
      paint(ctx, null, C.leafLine, lw * 0.8);
    }
  }
  ctx.restore();
  if (q >= 1) {
    ctx.beginPath();
    for (let i = 0; i < 4; i++) ell(ctx, ix + (0.01 + i * 0.013) * u, iy + (0.009 + (i % 2) * 0.01) * u, 0.0018 * u, 0.0012 * u);
    paint(ctx, "#fffdf7", "#d8d0c3", lw * 0.5);
  }
}

/** Spaghetti: a nest with tomato sauce and basil, the heap getting smaller. */
const STRANDS: readonly (readonly [number, number, number, number])[] = [
  [-0.45, -0.05, 0.32, 0.2], [0.35, -0.1, 0.36, 2.4], [-0.1, -0.35, 0.3, 4.1], [0.15, 0.1, 0.42, 1.0],
  [-0.6, 0.15, 0.25, 3.3], [0.6, 0.15, 0.26, 5.2], [0.0, -0.6, 0.22, 0.6], [-0.25, 0.2, 0.3, 2.0],
];
function drawPasta(ctx: Ctx, x: number, y: number, u: number, lw: number, q: number): void {
  const left = 1 - q;
  const k = left > 0 ? 0.3 + 0.7 * Math.sqrt(left) : 0;
  // Sauce smears on the plate, more as it goes.
  if (q > 0.2) {
    ctx.beginPath();
    ell(ctx, x - 0.02 * u, y + 0.008 * u, 0.012 * u * q, 0.004 * u * q);
    ell(ctx, x + 0.026 * u, y + 0.002 * u, 0.009 * u * q, 0.003 * u * q);
    paint(ctx, "rgba(216,75,59,0.55)", null, lw);
  }
  if (k <= 0) {
    // A couple of strands left.
    ctx.beginPath();
    ctx.moveTo(x - 0.02 * u, y + 0.004 * u);
    ctx.bezierCurveTo(x - 0.01 * u, y - 0.006 * u, x + 0.004 * u, y + 0.012 * u, x + 0.016 * u, y + 0.002 * u);
    ctx.moveTo(x + 0.005 * u, y - 0.004 * u);
    ctx.quadraticCurveTo(x + 0.02 * u, y - 0.01 * u, x + 0.03 * u, y);
    paint(ctx, null, "#e9bf5c", lw * 1.3);
    return;
  }
  const rx = 0.046 * u * k;
  const hy = y - 0.002 * u;
  const dn = 0.012 * u * k;
  const up = 0.028 * u * k;
  ctx.beginPath();
  dome(ctx, x, hy, rx, dn, up);
  paint(ctx, "#f7d781", "#c99a3e", lw);
  // Strands: loops over the heap.
  ctx.save();
  ctx.beginPath();
  dome(ctx, x, hy, rx, dn, up);
  ctx.clip();
  ctx.beginPath();
  for (const s of STRANDS) {
    const sx = x + s[0] * rx;
    const sy = hy + s[1] * up;
    ctx.moveTo(sx + s[2] * rx * Math.cos(s[3]), sy + s[2] * rx * 0.45 * Math.sin(s[3]));
    arcE(ctx, sx, sy, s[2] * rx, s[2] * rx * 0.45, s[3], s[3] + PI * 1.3);
  }
  paint(ctx, null, "#e2b14f", lw * 0.9);
  blob(ctx, x - rx * 0.35, hy - up * 0.72, rx * 0.3, up * 0.14, "rgba(255,246,210,0.8)", null, lw);
  ctx.restore();
  // Tomato sauce, basil and cheese on top.
  const ty = hy - up * 0.78;
  const s = u * k;
  ctx.beginPath();
  ctx.moveTo(x - rx * 0.5, ty + 0.002 * s);
  ctx.bezierCurveTo(x - rx * 0.55, ty - 0.01 * s, x + rx * 0.45, ty - 0.012 * s, x + rx * 0.5, ty + 0.001 * s);
  ctx.quadraticCurveTo(x + rx * 0.52, ty + 0.007 * s, x + rx * 0.38, ty + 0.008 * s);
  ctx.quadraticCurveTo(x + rx * 0.32, ty + 0.016 * s, x + rx * 0.22, ty + 0.009 * s);
  ctx.quadraticCurveTo(x - rx * 0.1, ty + 0.012 * s, x - rx * 0.3, ty + 0.008 * s);
  ctx.quadraticCurveTo(x - rx * 0.4, ty + 0.014 * s, x - rx * 0.46, ty + 0.008 * s);
  ctx.closePath();
  paint(ctx, "#d94b3b", "#9e2e22", lw * 0.9);
  blob(ctx, x - rx * 0.18, ty - 0.004 * s, rx * 0.14, 0.002 * s, "rgba(255,190,170,0.85)", null, lw);
  if (left > 0.25) {
    ctx.beginPath();
    ctx.moveTo(x + rx * 0.05, ty - 0.003 * u);
    ctx.quadraticCurveTo(x + rx * 0.18, ty - 0.012 * u, x + rx * 0.38, ty - 0.008 * u);
    ctx.quadraticCurveTo(x + rx * 0.2, ty, x + rx * 0.05, ty - 0.003 * u);
    paint(ctx, "#5fae4c", "#3a7a31", lw * 0.8);
    ctx.beginPath();
    ell(ctx, x - rx * 0.2, ty - 0.002 * u, 0.0016 * u, 0.0012 * u);
    ell(ctx, x - rx * 0.02, ty + 0.002 * u, 0.0015 * u, 0.0011 * u);
    ell(ctx, x - rx * 0.32, ty + 0.003 * u, 0.0014 * u, 0.001 * u);
    paint(ctx, "#fff7dc", null, lw);
  }
}

/** A slice of strawberry shortcake, eaten from its tip, the strawberry saved for last. */
const SHORTCAKE_LAYERS: readonly (readonly [number, number, string])[] = [
  [0, 0.3, "#f9dc9a"],
  [0.3, 0.37, "#fffaf2"],
  [0.37, 0.5, "#fff3f1"],
  [0.5, 0.57, "#fffaf2"],
  [0.57, 0.86, "#f9dc9a"],
  [0.86, 1.0, "#fffdf8"],
];
function drawShortcake(ctx: Ctx, x: number, y: number, u: number, lw: number, q: number): void {
  const H = 0.042 * u;
  const yb = y + 0.006 * u;
  const ax = x - 0.052 * u;
  const bx = x + 0.034 * u;
  const dx = 0.018 * u;
  const dy = 0.017 * u;
  const c = span(q, 0, 0.8);
  crumbs(ctx, x, y, PLATE_RX * u * 0.55, PLATE_RY * u * 0.5, q * 8, 0.0024 * u, "#f3d58e");
  if (c < 1) {
    const x0 = ax + (bx - ax) * c;
    // The back: the frosted outside of the cake.
    ctx.beginPath();
    ctx.moveTo(bx, yb - H);
    ctx.lineTo(bx + dx, yb - H - dy);
    ctx.lineTo(bx + dx, yb - dy);
    ctx.quadraticCurveTo(bx + dx * 0.6, yb - dy * 0.2, bx, yb);
    ctx.closePath();
    paint(ctx, "#fbefe6", "#cfa8a0", lw);
    // The cut face: sponge, cream and strawberries in layers.
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, yb - H, bx - x0, H);
    ctx.clip();
    for (const L of SHORTCAKE_LAYERS) {
      ctx.beginPath();
      ctx.rect(x0 - 1, yb - H * L[1], bx - x0 + 2, H * (L[1] - L[0]) + 0.5);
      paint(ctx, L[2], null, lw);
    }
    ctx.beginPath();
    for (let i = 0; i < 4; i++) ell(ctx, ax + (i + 0.6) * ((bx - ax) / 4), yb - H * 0.43, 0.0085 * u, H * 0.075);
    paint(ctx, "#ef5a6f", "#c23a50", lw * 0.6);
    ctx.beginPath();
    for (let i = 0; i < 4; i++) ell(ctx, ax + (i + 0.6) * ((bx - ax) / 4), yb - H * 0.43, 0.0035 * u, H * 0.03);
    paint(ctx, "#ffc2cb", null, lw);
    ctx.beginPath();
    for (let i = 0; i < 9; i++) ell(ctx, ax + (i + 0.4) * ((bx - ax) / 9), yb - H * (i % 2 ? 0.14 : 0.72), 0.0012 * u, 0.0009 * u);
    paint(ctx, "#e6bd6a", null, lw);
    ctx.restore();
    ctx.beginPath();
    ctx.rect(x0, yb - H, bx - x0, H);
    paint(ctx, null, "#cfa070", lw);
    // The top: cream.
    ctx.beginPath();
    ctx.moveTo(x0, yb - H);
    ctx.lineTo(bx, yb - H);
    ctx.lineTo(bx + dx, yb - H - dy);
    ctx.lineTo(x0 + dx * c, yb - H - dy * c);
    ctx.closePath();
    paint(ctx, "#fffdf8", "#d9b8ae", lw);
    // A cream rosette and the strawberry, at the back.
    if (c < 0.92) {
      const rx = bx + dx * 0.35;
      const ry = yb - H - dy * 0.45;
      ctx.beginPath();
      dome(ctx, rx, ry, 0.0095 * u, 0.003 * u, 0.007 * u);
      paint(ctx, "#ffffff", "#d9c2bb", lw * 0.8);
      ctx.beginPath();
      arcE(ctx, rx, ry - 0.003 * u, 0.006 * u, 0.0025 * u, PI * 0.1, PI * 0.95);
      paint(ctx, null, "#e9d9d3", lw * 0.8);
      drawStrawberry(ctx, rx, ry - 0.007 * u, u, lw, false);
    }
  } else {
    // Saved for last: the strawberry on its own on the plate, then only its leaves.
    drawStrawberry(ctx, x + 0.01 * u, y + 0.002 * u, u, lw, q >= 0.95);
  }
}

/** A strawberry standing at (x, y) (its tip); `hull` only its green top, left over. */
const SEEDS = [[-0.4, 0.6], [0.35, 0.55], [0, 1.0], [-0.5, 1.2], [0.5, 1.15]] as const;
function drawStrawberry(ctx: Ctx, x: number, y: number, u: number, lw: number, hull: boolean): void {
  const r = 0.0085 * u;
  if (!hull) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x - r * 1.3, y - r * 0.4, x - r * 1.2, y - r * 1.9, x, y - r * 1.75);
    ctx.bezierCurveTo(x + r * 1.2, y - r * 1.9, x + r * 1.3, y - r * 0.4, x, y);
    ctx.closePath();
    paint(ctx, "#ee4b62", "#b52a40", lw * 0.8);
    ctx.beginPath();
    for (const s of SEEDS) ell(ctx, x + s[0] * r, y - s[1] * r, 0.0009 * u, 0.0012 * u);
    paint(ctx, "#ffe3a1", null, lw);
    blob(ctx, x - r * 0.45, y - r * 1.25, r * 0.22, r * 0.14, "rgba(255,255,255,0.75)", null, lw);
  }
  const ty = hull ? y - r * 0.2 : y - r * 1.72;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    const a = PI + (i + 0.5) * (PI / 4);
    ctx.moveTo(x, ty);
    ctx.quadraticCurveTo(x + Math.cos(a) * r * 0.4, ty + r * 0.3, x + Math.cos(a) * r * 0.85, ty + Math.sin(a) * r * 0.2 + r * 0.25);
  }
  paint(ctx, null, "#4f9a42", lw * 1.3);
  ctx.beginPath();
  ctx.moveTo(x, ty);
  ctx.lineTo(x + r * 0.15, ty - r * 0.45);
  paint(ctx, null, C.leafLine, lw * 1.1);
}

/** A parfait in a tall glass: the cherry, wafer and cream go first, then the layers go down. */
const PARFAIT_LAYERS: readonly (readonly [number, number, string])[] = [
  [0, 0.22, "#e9b25c"],
  [0.22, 0.34, "#ec6479"],
  [0.34, 0.54, "#ffe7a8"],
  [0.54, 0.74, "#f7a1b5"],
  [0.74, 0.86, "#ec6479"],
  [0.86, 1.0, "#fff9f2"],
];
function drawParfait(ctx: Ctx, x: number, y: number, u: number, lw: number, q: number): void {
  // A little plate under the glass.
  drawPlate(ctx, x, y + 0.004 * u, PLATE_RX * u * 0.62, PLATE_RY * u * 0.62, lw, "#f6b8c8");
  const footY = y + 0.002 * u;
  const stemTop = footY - 0.022 * u;
  const bowlTop = footY - 0.098 * u;
  const rb = 0.011 * u;
  const rt = 0.026 * u;
  // Foot and stem.
  blob(ctx, x, footY, 0.019 * u, 0.0055 * u, C.glass, C.glassLine, lw);
  ctx.beginPath();
  ctx.rect(x - 0.003 * u, stemTop, 0.006 * u, footY - stemTop);
  paint(ctx, C.glass, C.glassLine, lw * 0.8);
  const bowl = (): void => {
    ctx.beginPath();
    ctx.moveTo(x - rt, bowlTop);
    ctx.bezierCurveTo(x - rt, bowlTop + 0.05 * u, x - rb, stemTop - 0.012 * u, x - rb * 0.4, stemTop);
    ctx.lineTo(x + rb * 0.4, stemTop);
    ctx.bezierCurveTo(x + rb, stemTop - 0.012 * u, x + rt, bowlTop + 0.05 * u, x + rt, bowlTop);
    arcE(ctx, x, bowlTop, rt, rt * 0.3, 0, PI, false);
    ctx.closePath();
  };
  // The layers inside, down to what is left.
  const level = span(q, 0.22, 1);
  const levelY = bowlTop + (stemTop - bowlTop) * level;
  if (level < 1) {
    ctx.save();
    bowl();
    ctx.clip();
    keepBelow(ctx, levelY);
    const hgt = stemTop - bowlTop;
    for (const L of PARFAIT_LAYERS) {
      ctx.beginPath();
      ctx.rect(x - rt - 1, stemTop - hgt * L[1], 2 * rt + 2, hgt * (L[1] - L[0]) + 0.6);
      paint(ctx, L[2], null, lw);
    }
    ctx.beginPath();
    for (let i = 0; i < 6; i++) ell(ctx, x + (i - 2.5) * 0.007 * u, stemTop - hgt * 0.12 + (i % 2) * 0.004 * u, 0.0028 * u, 0.002 * u);
    paint(ctx, "#d9993f", null, lw);
    ctx.beginPath();
    ell(ctx, x - 0.012 * u, stemTop - hgt * 0.64, 0.006 * u, 0.0045 * u);
    ell(ctx, x + 0.01 * u, stemTop - hgt * 0.66, 0.006 * u, 0.0045 * u);
    paint(ctx, "#ef5a6f", "#c23a50", lw * 0.6);
    if (level > 0.02) blob(ctx, x, levelY, rt * 1.2, 0.003 * u, "rgba(255,255,255,0.45)", null, lw);
    ctx.restore();
  }
  // The glass over it (clear where it is full), a gleam.
  bowl();
  paint(ctx, "rgba(225,242,250,0.22)", C.glassLine, lw);
  ctx.beginPath();
  ctx.moveTo(x - rt * 0.72, bowlTop + 0.008 * u);
  ctx.bezierCurveTo(x - rt * 0.72, bowlTop + 0.035 * u, x - rb * 0.8, stemTop - 0.02 * u, x - rb * 0.4, stemTop - 0.008 * u);
  paint(ctx, null, C.glassHi, lw * 1.4);
  // On top: cream swirl, a strawberry, a wafer and a cherry.
  const tq = span(q, 0, 0.22);
  if (tq < 1) {
    const k = 1 - span(tq, 0.45, 1) * 0.7;
    if (tq < 0.75) {
      ctx.beginPath();
      ctx.moveTo(x + 0.004 * u, bowlTop - 0.006 * u);
      ctx.lineTo(x + 0.017 * u, bowlTop - 0.05 * u);
      ctx.lineTo(x + 0.025 * u, bowlTop - 0.047 * u);
      ctx.lineTo(x + 0.013 * u, bowlTop - 0.004 * u);
      ctx.closePath();
      paint(ctx, "#ecc47c", "#b5863a", lw * 0.8);
      ctx.beginPath();
      for (let i = 1; i < 4; i++) {
        const t = i / 4;
        ctx.moveTo(x + 0.004 * u + 0.013 * u * t, bowlTop - 0.006 * u - 0.044 * u * t);
        ctx.lineTo(x + 0.013 * u + 0.012 * u * t, bowlTop - 0.004 * u - 0.043 * u * t);
      }
      paint(ctx, null, "#c99a4c", lw * 0.6);
    }
    ctx.beginPath();
    dome(ctx, x, bowlTop + 0.002 * u, rt * 1.02 * (0.6 + 0.4 * k), 0.004 * u, 0.017 * u * k);
    paint(ctx, "#ffffff", "#d9c6c2", lw);
    ctx.beginPath();
    arcE(ctx, x, bowlTop - 0.005 * u * k, rt * 0.75 * k, 0.004 * u * k, PI * 0.15, PI * 0.9);
    ctx.moveTo(x + rt * 0.45 * k * Math.cos(PI * 0.2), bowlTop - 0.011 * u * k + 0.003 * u * k * Math.sin(PI * 0.2));
    arcE(ctx, x, bowlTop - 0.011 * u * k, rt * 0.45 * k, 0.003 * u * k, PI * 0.2, PI * 0.85);
    paint(ctx, null, "#ece0dc", lw * 0.8);
    if (tq < 0.5) drawStrawberry(ctx, x - 0.016 * u, bowlTop + 0.001 * u, u * 0.9, lw, false);
    if (tq < 0.25) drawCherry(ctx, x - 0.002 * u, bowlTop - 0.019 * u * k, u, lw);
  }
  // The rim's front edge.
  ctx.beginPath();
  arcE(ctx, x, bowlTop, rt, rt * 0.3, 0, PI, false);
  paint(ctx, null, C.glassLine, lw);
}

function drawCherry(ctx: Ctx, x: number, y: number, u: number, lw: number): void {
  ctx.beginPath();
  ctx.moveTo(x + 0.001 * u, y - 0.005 * u);
  ctx.quadraticCurveTo(x + 0.004 * u, y - 0.015 * u, x + 0.01 * u, y - 0.018 * u);
  paint(ctx, null, "#6b8f3a", lw * 1.1);
  blob(ctx, x, y, 0.0061 * u, 0.0057 * u, "#e0283f", "#9c1528", lw * 0.8);
  blob(ctx, x - 0.002 * u, y - 0.002 * u, 0.0018 * u, 0.0014 * u, "#ffb0bb", null, lw);
}

/** Custard pudding: caramel on top, cream and a cherry; it wobbles a little after each bite. */
function drawPudding(ctx: Ctx, x: number, y: number, u: number, lw: number, q: number, wobble: number): void {
  const pq = span(q, 0.2, 1);
  // The caramel pool around its foot.
  blob(ctx, x + 0.004 * u, y + 0.002 * u, 0.038 * u * (1 - pq * 0.3), 0.011 * u, "#c47a35", "#975420", lw * 0.8);
  blob(ctx, x - 0.012 * u, y, 0.008 * u, 0.0022 * u, "rgba(255,214,160,0.7)", null, lw);
  if (pq >= 1) return;
  const left = 1 - pq;
  const H = 0.036 * u * (0.25 + 0.75 * left);
  const rb = 0.029 * u;
  const rt = 0.02 * u + pq * 0.005 * u;
  const by = y - 0.001 * u;
  const ty = by - H;
  const wx = 1 + (fin(wobble) ? wobble : 0);
  ctx.save();
  ctx.translate(x, by);
  ctx.scale(wx, 1 / wx);
  ctx.translate(-x, -by);
  ctx.save();
  if (pq > 0) bite(ctx, x + rt * 0.9, ty - 0.004 * u, 0.012 * u + pq * 0.006 * u);
  ctx.beginPath();
  ctx.moveTo(x - rt, ty);
  ctx.quadraticCurveTo(x - rb * 0.95, by - H * 0.4, x - rb, by);
  arcE(ctx, x, by, rb, 0.008 * u, PI, 0, true);
  ctx.quadraticCurveTo(x + rb * 0.95, by - H * 0.4, x + rt, ty);
  arcE(ctx, x, ty, rt, 0.006 * u, 0, PI, false);
  ctx.closePath();
  paint(ctx, "#ffd774", "#cf9a3a", lw);
  ctx.beginPath();
  ctx.moveTo(x + rt * 0.45, ty + 0.004 * u);
  ctx.quadraticCurveTo(x + rb * 0.55, by - H * 0.4, x + rb * 0.6, by + 0.006 * u);
  ctx.lineTo(x + rb * 0.95, by + 0.002 * u);
  ctx.quadraticCurveTo(x + rb * 0.92, by - H * 0.4, x + rt * 0.98, ty + 0.002 * u);
  ctx.closePath();
  paint(ctx, "#f4bd4f", null, lw);
  ctx.beginPath();
  ctx.moveTo(x - rt * 0.62, ty + 0.006 * u);
  ctx.quadraticCurveTo(x - rb * 0.72, by - H * 0.4, x - rb * 0.74, by - 0.002 * u);
  paint(ctx, null, "rgba(255,248,215,0.9)", lw * 1.6);
  // The top: caramel while there is any, then the custard where it was scooped.
  const caramel = left > 0.55;
  ctx.beginPath();
  ell(ctx, x, ty, rt, 0.006 * u);
  if (caramel) {
    ctx.moveTo(x - rt * 0.7, ty + 0.004 * u);
    ctx.quadraticCurveTo(x - rt * 0.6, ty + 0.014 * u, x - rt * 0.45, ty + 0.005 * u);
    ctx.moveTo(x + rt * 0.2, ty + 0.005 * u);
    ctx.quadraticCurveTo(x + rt * 0.32, ty + 0.017 * u, x + rt * 0.5, ty + 0.004 * u);
  }
  paint(ctx, caramel ? "#a85a24" : "#ffe7a6", caramel ? "#7c3e14" : "#cf9a3a", lw * 0.9);
  if (caramel) blob(ctx, x - rt * 0.35, ty - 0.0015 * u, rt * 0.3, 0.0015 * u, "rgba(255,200,150,0.8)", null, lw);
  ctx.restore();
  // Cream and a cherry, gone first.
  if (q < 0.2) {
    ctx.beginPath();
    dome(ctx, x, ty, 0.011 * u, 0.003 * u, 0.009 * u);
    paint(ctx, "#ffffff", "#d9c6c2", lw * 0.8);
    ctx.beginPath();
    arcE(ctx, x, ty - 0.004 * u, 0.007 * u, 0.0025 * u, PI * 0.15, PI * 0.9);
    paint(ctx, null, "#ece0dc", lw * 0.8);
    if (q < 0.09) drawCherry(ctx, x + 0.001 * u, ty - 0.012 * u, u, lw);
  }
  ctx.restore();
}

function drawDish(ctx: Ctx, dish: Dish, x: number, y: number, u: number, lw: number, q: number, wobble: number): void {
  switch (dish) {
    case "croissant":
      return drawCroissant(ctx, x, y, u, lw, q);
    case "macarons":
      return drawMacarons(ctx, x, y, u, lw, q);
    case "pancakes":
      return drawPancakes(ctx, x, y, u, lw, q);
    case "omurice":
      return drawOmurice(ctx, x, y, u, lw, q);
    case "bento":
      return drawBento(ctx, x, y, u, lw, q);
    case "pasta":
      return drawPasta(ctx, x, y, u, lw, q);
    case "shortcake":
      return drawShortcake(ctx, x, y, u, lw, q);
    case "parfait":
      return drawParfait(ctx, x, y, u, lw, q);
    case "pudding":
      return drawPudding(ctx, x, y, u, lw, q, wobble);
  }
}

// --- Cups ------------------------------------------------------------------------

// (Their shapes, CUPS, are in geometry.ts: a woman's pose reads them too.)

function drawSaucer(ctx: Ctx, kind: CupKind, x: number, y: number, k: number, lw: number): void {
  const s = CUPS[kind].saucer * k;
  if (!(s > 0)) return;
  blob(ctx, x + s * 0.04, y + s * 0.12, s * 1.02, s * RIM * 1.02, C.shadow, null, lw);
  blob(ctx, x, y, s, s * RIM, C.china, C.chinaLine, lw);
  ctx.beginPath();
  arcE(ctx, x, y, s * 0.86, s * RIM * 0.84, 0, TAU);
  paint(ctx, null, kind === "teacup" ? C.gold : C.chinaRim, lw * 0.8);
  blob(ctx, x, y - s * 0.02, s * 0.45, s * RIM * 0.45, C.chinaShade, null, lw);
}

/**
 * A cup standing with its base's centre at (x, y), the handle on `side`
 * (-1 left, 1 right), `level` 0 … 1 of `drink` in it. `k` is her height.
 */
function drawCup(ctx: Ctx, kind: CupKind, drink: Drink, x: number, y: number, k: number, lw: number, level: number, side: number): void {
  const s = CUPS[kind];
  const col = cupColours(kind, drink);
  const rt = s.rt * k;
  const rb = s.rb * k;
  const h = s.h * k;
  const yt = y - h;
  // The handle, behind the body.
  const hx = x + side * s.hx * k;
  const hy = y - s.hy * k;
  ctx.beginPath();
  ell(ctx, hx, hy, s.hrx * k, s.hry * k);
  ell(ctx, hx, hy, (s.hrx - s.ht) * k, (s.hry - s.ht) * k);
  ctx.fillStyle = col[0];
  ctx.fill("evenodd");
  ctx.strokeStyle = col[2];
  ctx.lineWidth = lw;
  ctx.stroke();
  // The body.
  const bulge = s.belly * (rt - rb + 0.004 * k);
  const body = (): void => {
    ctx.beginPath();
    ctx.moveTo(x - rt, yt);
    ctx.bezierCurveTo(x - rt - bulge * 0.3, yt + h * 0.45, x - rb - bulge, y - h * 0.15, x - rb, y);
    arcE(ctx, x, y, rb, rb * RIM, PI, 0, true);
    ctx.bezierCurveTo(x + rb + bulge, y - h * 0.15, x + rt + bulge * 0.3, yt + h * 0.45, x + rt, yt);
    arcE(ctx, x, yt, rt, rt * RIM, 0, PI, false);
    ctx.closePath();
  };
  body();
  paint(ctx, col[0], null, lw);
  ctx.save();
  ctx.clip();
  // Shade on the right, a gleam on the left.
  blob(ctx, x + rt * 0.95, y - h * 0.45, rt * 0.55, h * 0.75, col[1], null, lw);
  ctx.beginPath();
  rrect(ctx, x - rt * 0.68, yt + h * 0.2, rt * 0.16, h * 0.55, rt * 0.08);
  paint(ctx, "rgba(255,255,255,0.8)", null, lw);
  // The trim: a band on a cup, a gold line and roses on a teacup, a heart or a wave on a mug.
  if (kind === "cup") {
    ctx.beginPath();
    arcE(ctx, x, yt + h * 0.2, rt * 0.97, rt * RIM, 0.05, PI - 0.05);
    paint(ctx, null, col[3], 0.006 * k);
  } else if (kind === "teacup") {
    ctx.beginPath();
    arcE(ctx, x, yt + h * 0.14, rt, rt * RIM, 0.05, PI - 0.05);
    paint(ctx, null, col[3], lw * 1.1);
    ctx.beginPath();
    for (let i = -1; i <= 1; i++) ell(ctx, x + i * rt * 0.55, yt + h * 0.5 + Math.abs(i) * h * 0.02, 0.0042 * k, 0.0038 * k);
    paint(ctx, C.rose, "#d9748f", lw * 0.6);
    ctx.beginPath();
    for (let i = -1; i <= 1; i++) ell(ctx, x + i * rt * 0.55 + 0.005 * k, yt + h * 0.62, 0.0028 * k, 0.0016 * k);
    paint(ctx, C.leaf, null, lw);
  } else if (drink === "cocoa") {
    ctx.beginPath();
    heart(ctx, x - rt * 0.05, yt + h * 0.55, 0.008 * k, 0.007 * k);
    paint(ctx, col[3], null, lw);
  } else {
    ctx.beginPath();
    ctx.moveTo(x - rt, yt + h * 0.62);
    for (let i = 1; i <= 6; i++) ctx.quadraticCurveTo(x - rt + (i - 0.5) * (rt / 3), yt + h * (i % 2 ? 0.54 : 0.7), x - rt + i * (rt / 3), yt + h * 0.62);
    paint(ctx, null, col[3], 0.004 * k);
  }
  ctx.restore();
  body();
  paint(ctx, null, col[2], lw);
  if (kind === "teacup") {
    // A little foot ring.
    ctx.beginPath();
    arcE(ctx, x, y + 0.002 * k, rb * 0.95, rb * RIM, 0, PI, false);
    paint(ctx, null, col[2], lw);
  }
  // The opening: the inside wall, the drink at its level.
  const ry = rt * RIM;
  ctx.save();
  ctx.beginPath();
  ell(ctx, x, yt, rt * 0.94, ry * 0.9);
  paint(ctx, C.inner, null, lw);
  ctx.clip();
  blob(ctx, x, yt - ry * 0.7, rt * 1.05, ry * 0.85, C.innerShade, null, lw);
  const L = clamp01(level);
  if (L > 0.01) {
    const d = DRINK[drink];
    const sy = yt + (1 - L) * ry * 1.75;
    const srx = rt * (0.94 - (1 - L) * 0.22);
    const sry = srx * RIM;
    blob(ctx, x, sy, srx, sry, d[0], d[2], lw * 0.6);
    if (drink === "latte" && L > 0.3) {
      ctx.beginPath();
      arcE(ctx, x, sy, srx * 0.82, sry * 0.8, 0, TAU);
      paint(ctx, null, d[1], lw * 1.2);
      ctx.beginPath();
      heart(ctx, x, sy + sry * 0.05, srx * 0.36, sry * 0.55);
      paint(ctx, "#fff9f0", null, lw);
    } else if (drink === "cocoa" && L > 0.45) {
      ctx.beginPath();
      rrect(ctx, x - srx * 0.45, sy - sry * 0.5, srx * 0.36, sry * 0.75, srx * 0.08);
      paint(ctx, "#fff6f8", "#d9bcc3", lw * 0.6);
      ctx.beginPath();
      rrect(ctx, x + srx * 0.05, sy - sry * 0.2, srx * 0.34, sry * 0.7, srx * 0.08);
      paint(ctx, "#ffd3df", "#d9a3b3", lw * 0.6);
    } else {
      blob(ctx, x - srx * 0.35, sy - sry * 0.25, srx * 0.3, sry * 0.22, d[1], null, lw);
    }
  }
  ctx.restore();
  blob(ctx, x, yt, rt, ry, null, col[2], lw);
}

// --- Utensils and the napkin ------------------------------------------------------

function chopstickPair(ctx: Ctx, k: number, from: number, to: number, w0: number, w1: number): void {
  ctx.beginPath();
  for (let s = -1; s <= 1; s += 2) {
    ctx.moveTo(from * k, s * w0 * k - 0.001 * k);
    ctx.lineTo(to * k, s * w1 * k);
  }
}

/**
 * A fork, spoon or chopsticks along +x from (0, 0) (the grip), in the
 * current transform; `k` is her height. A bite of `dish` on it if `food`.
 */
function drawUtensil(ctx: Ctx, item: HandItem, k: number, lw: number, food: Dish | null): void {
  if (item === "chopsticks") {
    chopstickPair(ctx, k, -0.035, 0.1, 0.0045, 0.0011);
    paint(ctx, null, C.lacquerLine, 0.0058 * k + lw);
    chopstickPair(ctx, k, -0.035, 0.1, 0.0045, 0.0011);
    paint(ctx, null, C.lacquer, pos(0.0058 * k - lw * 0.4));
    chopstickPair(ctx, k, 0.062, 0.1, 0.0024, 0.0011);
    paint(ctx, null, "#f6e3c4", 0.0034 * k);
    if (food) drawMorsel(ctx, food, 0.098 * k, 0, k, lw);
    return;
  }
  // The handle: rounded, a little wider toward its end.
  ctx.beginPath();
  ctx.moveTo(-0.03 * k, -0.0042 * k);
  ctx.quadraticCurveTo(-0.036 * k, 0, -0.03 * k, 0.0042 * k);
  ctx.lineTo(0.05 * k, 0.0018 * k);
  ctx.lineTo(0.06 * k, 0.0018 * k);
  ctx.lineTo(0.06 * k, -0.0018 * k);
  ctx.lineTo(0.05 * k, -0.0018 * k);
  ctx.closePath();
  paint(ctx, C.silver, C.silverLine, lw);
  ctx.beginPath();
  ctx.moveTo(-0.026 * k, -0.0018 * k);
  ctx.lineTo(0.04 * k, -0.0006 * k);
  paint(ctx, null, "#ffffff", lw * 1.2);
  if (item === "spoon") {
    blob(ctx, 0.077 * k, 0, 0.019 * k, 0.012 * k, C.silver, C.silverLine, lw);
    blob(ctx, 0.079 * k, 0.001 * k, 0.014 * k, 0.0085 * k, C.silverShade, null, lw);
    blob(ctx, 0.072 * k, -0.004 * k, 0.006 * k, 0.0025 * k, "#ffffff", null, lw);
    if (food) drawMorsel(ctx, food, 0.079 * k, -0.002 * k, k, lw);
    return;
  }
  // A fork's head and four tines.
  ctx.beginPath();
  ctx.moveTo(0.058 * k, -0.0022 * k);
  ctx.quadraticCurveTo(0.066 * k, -0.0085 * k, 0.074 * k, -0.0085 * k);
  ctx.lineTo(0.074 * k, 0.0085 * k);
  ctx.quadraticCurveTo(0.066 * k, 0.0085 * k, 0.058 * k, 0.0022 * k);
  ctx.closePath();
  paint(ctx, C.silver, C.silverLine, lw);
  const tines = (): void => {
    ctx.beginPath();
    for (let t = 0; t < 4; t++) {
      const ty = (-0.0068 + t * 0.00453) * k;
      ctx.moveTo(0.072 * k, ty);
      ctx.lineTo(0.097 * k, ty);
    }
  };
  tines();
  paint(ctx, null, C.silverLine, 0.0026 * k + lw);
  tines();
  paint(ctx, null, C.silver, pos(0.0026 * k - lw * 0.2));
  if (food) drawMorsel(ctx, food, 0.086 * k, -0.003 * k, k, lw);
}

/** A bite of a dish, about 0.02 of her height across, at (x, y). */
function drawMorsel(ctx: Ctx, dish: Dish, x: number, y: number, k: number, lw: number): void {
  const r = 0.0105 * k;
  switch (dish) {
    case "croissant":
    case "pancakes": {
      const croissant = dish === "croissant";
      ctx.beginPath();
      rrect(ctx, x - r, y - r * 0.9, r * 2, r * 1.6, r * 0.5);
      paint(ctx, croissant ? "#eeb059" : "#f6c77c", "#b8742e", lw);
      ctx.beginPath();
      rrect(ctx, x - r, y - r * 0.9, r * 2, r * 0.6, r * 0.3);
      paint(ctx, croissant ? "#fbd98e" : "#c4772e", null, lw);
      return;
    }
    case "macarons": {
      ctx.beginPath();
      dome(ctx, x, y, r, r * 0.35, r * 0.8);
      paint(ctx, "#ffc3d2", "#c96b84", lw);
      ctx.beginPath();
      ctx.rect(x - r * 0.9, y - r * 0.05, r * 1.8, r * 0.35);
      paint(ctx, "#fff8ee", null, lw);
      return;
    }
    case "omurice": {
      ctx.beginPath();
      dome(ctx, x, y + r * 0.2, r * 1.05, r * 0.45, r * 0.6);
      paint(ctx, "#f08a4b", "#c05e2b", lw);
      ctx.beginPath();
      dome(ctx, x, y - r * 0.15, r * 1.1, r * 0.3, r * 0.75);
      paint(ctx, "#ffd65e", "#d49a2a", lw);
      blob(ctx, x + r * 0.2, y - r * 0.5, r * 0.32, r * 0.2, "#e2453c", null, lw);
      return;
    }
    case "bento": {
      blob(ctx, x, y, r * 0.9, r * 0.75, "#fffdf7", "#cfc4b4", lw);
      ctx.beginPath();
      ell(ctx, x - r * 0.3, y - r * 0.2, r * 0.12, r * 0.08);
      ell(ctx, x + r * 0.25, y + r * 0.15, r * 0.12, r * 0.08);
      paint(ctx, "#cfc4a8", null, lw);
      return;
    }
    case "pasta": {
      blob(ctx, x, y, r * 1.05, r * 0.8, "#f7d781", "#c99a3e", lw);
      ctx.beginPath();
      ctx.moveTo(x + r * 0.7 * Math.cos(0.3), y + r * 0.5 * Math.sin(0.3));
      arcE(ctx, x, y, r * 0.7, r * 0.5, 0.3, PI * 1.7);
      ctx.moveTo(x + r * 0.35, y);
      arcE(ctx, x, y, r * 0.35, r * 0.25, 0, PI * 1.5);
      paint(ctx, null, "#e2b14f", lw * 0.9);
      blob(ctx, x + r * 0.3, y - r * 0.45, r * 0.38, r * 0.25, "#d94b3b", null, lw);
      return;
    }
    case "shortcake": {
      ctx.beginPath();
      ctx.rect(x - r, y - r * 0.9, r * 2, r * 1.7);
      paint(ctx, "#f9dc9a", "#cfa070", lw);
      ctx.beginPath();
      ctx.rect(x - r, y - r * 0.15, r * 2, r * 0.35);
      paint(ctx, "#fffaf2", null, lw);
      blob(ctx, x - r * 0.2, y + r * 0.02, r * 0.35, r * 0.16, "#ef5a6f", null, lw);
      ctx.beginPath();
      ctx.rect(x - r, y - r * 1.15, r * 2, r * 0.3);
      paint(ctx, "#fffdf8", "#d9b8ae", lw * 0.8);
      return;
    }
    case "parfait": {
      ctx.beginPath();
      dome(ctx, x, y, r, r * 0.4, r * 0.9);
      paint(ctx, "#fffaf5", "#d9c6c2", lw);
      blob(ctx, x + r * 0.15, y + r * 0.1, r * 0.55, r * 0.25, "#f07b8c", null, lw);
      blob(ctx, x - r * 0.35, y - r * 0.35, r * 0.3, r * 0.2, "#ef5a6f", "#c23a50", lw * 0.6);
      return;
    }
    case "pudding": {
      ctx.beginPath();
      dome(ctx, x, y, r, r * 0.4, r * 0.8);
      paint(ctx, "#ffd774", "#cf9a3a", lw);
      blob(ctx, x - r * 0.1, y - r * 0.45, r * 0.6, r * 0.22, "#a85a24", null, lw);
      return;
    }
  }
}

/** A folded napkin under a fork or spoon, centred at (x, y). */
function drawNapkin(ctx: Ctx, x: number, y: number, u: number, lw: number): void {
  const w = 0.026 * u;
  const d = 0.013 * u;
  ctx.beginPath();
  ctx.moveTo(x - w, y + d * 0.15);
  ctx.lineTo(x - w * 0.55, y - d);
  ctx.lineTo(x + w, y - d * 0.85);
  ctx.lineTo(x + w * 0.6, y + d);
  ctx.closePath();
  paint(ctx, C.napkin, C.napkinLine, lw);
  ctx.beginPath();
  ctx.moveTo(x - w * 0.2, y - d * 0.92);
  ctx.lineTo(x + w * 0.05, y + d * 0.58);
  ctx.lineTo(x + w * 0.6, y + d);
  ctx.lineTo(x + w * 0.85, y - d * 0.15);
  ctx.closePath();
  paint(ctx, C.napkinShade, null, lw);
  ctx.beginPath();
  ctx.moveTo(x - w * 0.2, y - d * 0.92);
  ctx.lineTo(x + w * 0.05, y + d * 0.58);
  paint(ctx, null, C.napkinLine, lw * 0.7);
}

/** A fork or spoon lying on its napkin at (x, y), seen a little from above. */
function drawUtensilLaid(ctx: Ctx, item: HandItem, x: number, y: number, u: number, lw: number, side: number): void {
  const k = u * UTENSIL;
  // Lying flat: pointing away from her and a little inward, squashed by the view from above.
  const a = -PI / 2 - side * 0.95;
  // Its middle a little past the napkin's, so the handle clears the plate.
  const mid = 0.006 * k;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, 0.5);
  ctx.rotate(a);
  ctx.translate(-mid, 0);
  drawUtensil(ctx, item, k, lw, null);
  ctx.restore();
}

/** A ceramic rest and the chopsticks lying on it, in front of a bento box. */
function drawChopsticksLaid(ctx: Ctx, x: number, y: number, u: number, lw: number): void {
  blob(ctx, x - 0.042 * u, y + 0.002 * u, 0.008 * u, 0.0035 * u, "#bfe0f0", "#6d9db6", lw * 0.8);
  ctx.save();
  ctx.translate(x - 0.0325 * u, y - 0.001 * u);
  ctx.rotate(-0.04);
  drawUtensil(ctx, "chopsticks", u, lw, null);
  ctx.restore();
}

// --- Kuro's place -------------------------------------------------------------------

/** Kuro's white saucer of milk at (x, ground), about her body's width; `c` is her height, `m` 0 … 1 of the milk left. */
function drawSaucerOfMilk(ctx: Ctx, x: number, ground: number, c: number, lw: number, m: number): void {
  const rx = 0.19 * c;
  const ry = rx * 0.3;
  const y = ground - ry * 0.35;
  const lip = 0.0125 * c;
  blob(ctx, x + rx * 0.05, ground + ry * 0.2, rx * 1.12, ry * 1.1, C.shadow, null, lw);
  // A shallow dish: its foot, then its top.
  ctx.beginPath();
  ctx.moveTo(x - rx, y - lip);
  arcE(ctx, x, y - lip, rx, ry, PI, 0, true);
  ctx.lineTo(x + rx * 0.8, y + lip * 0.75);
  arcE(ctx, x, y + lip * 0.75, rx * 0.8, ry * 0.8, 0, PI, false);
  ctx.closePath();
  paint(ctx, C.chinaShade, C.chinaLine, lw);
  blob(ctx, x, y - lip, rx, ry, C.china, C.chinaLine, lw);
  ctx.beginPath();
  arcE(ctx, x, y - lip, rx * 0.88, ry * 0.84, 0, TAU);
  paint(ctx, null, C.chinaRim, lw * 0.8);
  blob(ctx, x, y - lip * 0.9, rx * 0.74, ry * 0.68, "#dcedf7", "#b9d6e8", lw * 0.6);
  const L = clamp01(m);
  if (L > 0.01) {
    const k = 0.25 + 0.75 * L;
    blob(ctx, x, y - lip * 0.9, rx * 0.7 * k, ry * 0.62 * k, "#fffef9", "#d6cfbd", lw * 0.7);
    blob(ctx, x - rx * 0.25 * k, y - lip * 1.25, rx * 0.2 * k, ry * 0.15 * k, "#ffffff", null, lw);
  }
  // A tiny pink paw print on the rim.
  const px = x + rx * 0.72;
  const py = y + ry * 0.12;
  const t = 0.0045 * c;
  ctx.beginPath();
  ell(ctx, px, py, t * 3.1, t * 1.9);
  ell(ctx, px - t * 3.3, py - t * 2.2, t, t * 0.72);
  ell(ctx, px - t * 1.1, py - t * 3.3, t, t * 0.72);
  ell(ctx, px + t * 1.3, py - t * 3.3, t, t * 0.72);
  ell(ctx, px + t * 3.3, py - t * 2.2, t, t * 0.72);
  paint(ctx, "#f4a3b5", null, lw);
}

/**
 * Kuro's fish cracker, `w` wide, centred on (0, 0) and lying along +x (its
 * head), nibbled from the head as `q` goes 0 … 1 (only crumbs at 1).
 */
function drawFish(ctx: Ctx, w: number, lw: number, q: number): void {
  if (q >= 1) return;
  const L = w / 1.6;
  const t = L * 0.42;
  ctx.save();
  if (q > 0) {
    // Nibbled from the head: little bites at the front, getting shorter.
    const cut = L * 0.66 - q * L * 1.5;
    keepLeft(ctx, cut + L * 0.15);
    bite(ctx, cut + L * 0.15, -t * 0.4, L * 0.17);
    bite(ctx, cut + L * 0.12, t * 0.4, L * 0.15);
  }
  // Tail, body, a gill and fin lines, an eye and a gleam.
  ctx.beginPath();
  ctx.moveTo(-L * 0.55, 0);
  ctx.lineTo(-L * 0.95, -t * 0.75);
  ctx.quadraticCurveTo(-L * 0.83, 0, -L * 0.95, t * 0.75);
  ctx.closePath();
  paint(ctx, C.fishShade, C.fishLine, lw * 0.9);
  ctx.beginPath();
  ctx.moveTo(-L * 0.62, 0);
  ctx.bezierCurveTo(-L * 0.35, -t * 1.1, L * 0.45, -t * 1.1, L * 0.65, 0);
  ctx.bezierCurveTo(L * 0.45, t * 1.0, -L * 0.35, t * 1.0, -L * 0.62, 0);
  ctx.closePath();
  paint(ctx, C.fish, C.fishLine, lw * 0.9);
  ctx.beginPath();
  ctx.moveTo(L * 0.2, -t * 0.55);
  ctx.quadraticCurveTo(L * 0.3, 0, L * 0.2, t * 0.55);
  ctx.moveTo(-L * 0.05, -t * 0.45);
  ctx.quadraticCurveTo(L * 0.03, 0, -L * 0.05, t * 0.45);
  ctx.moveTo(-L * 0.25, -t * 0.4);
  ctx.quadraticCurveTo(-L * 0.17, 0, -L * 0.25, t * 0.4);
  paint(ctx, null, C.fishShade, lw * 0.8);
  blob(ctx, -L * 0.05, -t * 0.55, L * 0.32, t * 0.16, "rgba(255,240,205,0.85)", null, lw);
  blob(ctx, L * 0.42, -t * 0.18, t * 0.17, t * 0.17, "#4a2c18", null, lw);
  ctx.restore();
}

/**
 * Kuro's treat on its little plate at (x, ground), `c` her height: the fish
 * nibbled as `q` goes 0 … 1, its head toward `dir`; `onPlate` false while
 * someone holds it.
 */
function drawTreatPlate(ctx: Ctx, x: number, ground: number, c: number, lw: number, q: number, dir: number, onPlate: boolean): void {
  const rx = 0.115 * c;
  const ry = rx * 0.3;
  const y = ground - ry * 0.4;
  blob(ctx, x + rx * 0.05, ground + ry * 0.2, rx * 1.1, ry * 1.1, C.shadow, null, lw);
  blob(ctx, x, y, rx, ry, "#fde1e8", "#d38a9e", lw);
  blob(ctx, x, y + ry * 0.05, rx * 0.66, ry * 0.6, "#fbd0dc", null, lw);
  crumbs(ctx, x, y, rx * 0.55, ry * 0.5, q * 6, 0.006 * c, "#e3a453");
  if (!onPlate || q >= 1) return;
  ctx.save();
  ctx.translate(x, y - 0.015 * c);
  if (dir < 0) ctx.scale(-1, 1);
  drawFish(ctx, HELD_TREAT * c, lw, q);
  ctx.restore();
}
/** Kuro's treat's width, a share of her height (TREAT_WIDTH is a share of a woman's). */
const HELD_TREAT = TREAT_WIDTH / KURO_SHARE;

// --- Drawing it all ------------------------------------------------------------------

// What moves on the table goes in steps, so a window's table canvas is
// repainted only when its picture changes (and every window, painting at its
// own moment, draws the same step): the steam at 8 Hz, the vase's flower at
// 4 Hz, the drinks in LEVEL_STEPS steps, the food a bite at a time. Only the
// pop-in, the fade-out and the pudding's wobble after a bite move every frame.
/** The steam's step, ms (8 Hz). */
const STEAM_MS = 125;
/** The vase's flower's step, ms (4 Hz). */
const VASE_MS = 250;
/** How long the pudding wobbles after a bite, ms: then it is still (its wobble under 5 %). */
const WOBBLE_MS = 780;
/** Steam fainter than this is not drawn. */
const STEAM_MIN = 0.01;
/** `now` at the start of its step of `ms`. */
const tick = (now: number, ms: number): number => Math.floor(now / ms) * ms;
/** How strong the steam from a cup on the table is at `t` (0 … 0.85), fading out over the first three quarters of the meal. */
function steamAt(table: MealTable, t: number): number {
  const hot = clamp01(1 - mealProgress(table, t) / 0.75);
  return hot * hot * 0.85;
}
/** The pudding's wobble at `now` (`q` eaten): a soft shake for a moment after each bite, else 0. */
function wobbleAt(table: MealTable, now: number, q: number): number {
  if (!(q > 0 && q < 1)) return 0;
  const perBite = (table.seconds * 1000 * FOOD_DONE) / MEAL_BITES;
  if (!(perBite > 0)) return 0;
  const s = (now - table.start) % perBite;
  if (!(s >= 0 && s < WOBBLE_MS)) return 0;
  return Math.exp(-s / 260) * Math.sin(s / 45) * 0.045;
}

/** How opaque the table shows at `now` (mealAlpha), or 0 when it can't be drawn (inputs checked). */
function showing(table: MealTable | null, origin: Point, now: number): number {
  if (!table || !origin) return 0;
  const u = table.scale;
  if (!(u > 0) || !fin(u) || !fin(table.x) || !fin(table.ground) || !fin(origin.x) || !fin(origin.y) || !fin(now)) return 0;
  if (!Array.isArray(table.places) || !table.places.length) return 0;
  return mealAlpha(table, now);
}
const ratioOf = (ratio: number): number => (ratio > 0 && fin(ratio) ? ratio : 1);
const NOTHING: readonly (HandItem | null)[] = [];

/**
 * The table, its dishes and Kuro's saucer, in CSS pixels of `ctx` (see
 * MealLayer.draw). With `place`, only that place's share of it (placeStrip).
 */
export function drawTable(
  ctx: CanvasRenderingContext2D,
  table: MealTable,
  origin: Point,
  ratio: number,
  now: number,
  held: readonly (HandItem | null)[],
  place?: number,
): void {
  const alpha = showing(table, origin, now);
  if (!(alpha > 0)) return;
  const hand = Array.isArray(held) ? held : NOTHING;
  const r = ratioOf(ratio);
  if (alpha >= 1) {
    releaseScratch();
    paintTable(ctx, table, origin, r, now, hand, place);
    return;
  }
  // Fading in or out, the table is drawn whole on a scratch canvas (just
  // its box) and laid on at the fade's opacity, so it fades as one picture:
  // its pedestal never shows through the cloth. Without one, shape by shape.
  // (The meal layer needs none: its canvas holds only the table, so it fades
  // it where it lies; see createMealLayer.)
  const layer = scratchFor(ctx, table, origin, r, place);
  if (layer === EMPTY) return;
  if (!layer) {
    ctx.save();
    ctx.globalAlpha *= alpha;
    paintTable(ctx, table, origin, r, now, hand, place);
    ctx.restore();
    return;
  }
  paintTable(layer.ctx, table, origin, r, now, hand, place);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha *= alpha;
  ctx.drawImage(layer.canvas, layer.x, layer.y);
  ctx.restore();
}

interface Scratch {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  ctx: Ctx;
  /** Where it goes on the canvas drawn on, device pixels. */
  x: number;
  y: number;
}
/** A scratch canvas for drawTable's fades, the size of the table's box; let go once a table shows whole. */
let scratch: Scratch | null = null;
/** No scratch is needed: none of the table falls on the canvas. */
const EMPTY: Scratch = { canvas: null as unknown as HTMLCanvasElement, ctx: null as unknown as Ctx, x: 0, y: 0 };

function releaseScratch(): void {
  if (!scratch) return;
  scratch.canvas.width = 0;
  scratch.canvas.height = 0;
  scratch = null;
}

/**
 * The scratch canvas for a fade, cleared and set to draw the table's box (its
 * strip's, with a place) in CSS pixels of `ctx`; EMPTY when none of it is on
 * the canvas; null without one (no canvas to size it by, or a turned view).
 */
function scratchFor(ctx: Ctx, table: MealTable, origin: Point, r: number, place: number | undefined): Scratch | null {
  const target = (ctx as Partial<Ctx>).canvas;
  if (!target || !(target.width > 0) || !(target.height > 0) || typeof ctx.getTransform !== "function") return null;
  const m = ctx.getTransform();
  if (m.b !== 0 || m.c !== 0 || !(m.a > 0) || !(m.d > 0)) return null;
  // The box in the target's device pixels, whole pixels out, on the canvas.
  const box = mealBox(table);
  if (place !== undefined) {
    const strip = placeStrip(table, place);
    box.left = Math.max(box.left, strip.left);
    box.right = Math.min(box.right, strip.right);
  }
  const dx = (sx: number): number => (m.a * (sx - origin.x)) / r + m.e;
  const dy = (sy: number): number => (m.d * (sy - origin.y)) / r + m.f;
  const x0 = Math.max(0, Math.floor(dx(box.left)));
  const y0 = Math.max(0, Math.floor(dy(box.top)));
  const x1 = Math.min(target.width, Math.ceil(dx(box.right)));
  const y1 = Math.min(target.height, Math.ceil(dy(box.bottom)));
  if (!(x1 > x0) || !(y1 > y0)) return EMPTY;
  const w = x1 - x0;
  const h = y1 - y0;
  if (!scratch) {
    let canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
    if (typeof document !== "undefined") canvas = document.createElement("canvas");
    else if (typeof OffscreenCanvas !== "undefined") canvas = new OffscreenCanvas(w, h);
    const c = canvas ? (canvas.getContext("2d") as Ctx | null) : null;
    if (!canvas || !c) return null;
    scratch = { canvas, ctx: c, x: 0, y: 0 };
  }
  const { canvas, ctx: s } = scratch;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  scratch.x = x0;
  scratch.y = y0;
  s.setTransform(1, 0, 0, 1, 0, 0);
  s.globalAlpha = 1;
  s.globalCompositeOperation = "source-over";
  s.clearRect(0, 0, w, h);
  s.setTransform(m.a, 0, 0, m.d, m.e - x0, m.f - y0);
  return scratch;
}

/**
 * The table at full opacity, in CSS pixels of `ctx` (inputs already
 * checked); with `place`, clipped to that place's strip of the screen.
 */
function paintTable(ctx: Ctx, table: MealTable, origin: Point, r: number, now: number, hand: readonly (HandItem | null)[], place?: number): void {
  const u = table.scale;
  const d = u * DISH;
  const cat = u * KURO_SHARE;
  const places = table.places;
  const q = foodEaten(table, now);
  const drink = drinkLeft(table, now);
  const dishes = mealDishes(table.meal, table.start);
  const cup = asCup(dishes.cup);
  const width = table.width > 0 && fin(table.width) ? table.width : tableWidth(places, u);
  const ry = width === table.width ? tableDepth(table) : tableDepth({ ...table, width });
  const top = tableTop(table);
  const ground = table.ground;
  const pop = mealPop(table, now);
  const spots = mealSpots(table.x, places, u);
  const lw = Math.max(u * 0.0032, r * 0.8);
  let women = 0;
  for (const pl of places) if (pl === "vrm") women++;
  // The pudding wobbles softly after each bite.
  const wob = dishes.dish === "pudding" ? wobbleAt(table, now, q) : 0;

  ctx.save();
  // Screen pixels from here on: CSS = (screen - origin) / ratio.
  ctx.translate(-origin.x / r, -origin.y / r);
  ctx.scale(1 / r, 1 / r);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  // This window's share: from halfway to the place on the left to halfway to the one on the right.
  ctx.save();
  if (place !== undefined) {
    const strip = placeStrip(table, place);
    if (strip.left > -Infinity || strip.right < Infinity) {
      const l = strip.left > -Infinity ? strip.left : table.x - BIG;
      const rt = strip.right < Infinity ? strip.right : table.x + BIG;
      ctx.beginPath();
      ctx.rect(l, ground - BIG, rt - l, 2 * BIG);
      ctx.clip();
    }
  }

  if (women > 0) {
    ctx.save();
    ctx.translate(table.x, ground);
    ctx.scale(pop, pop);
    ctx.translate(-table.x, -ground);
    drawTableBody(ctx, table.x, top, ground, width / 2, ry, u, lw);
    if (women >= 2) drawVase(ctx, table.x, top - ry * 0.35, u, lw, tick(now, VASE_MS));
    // Cups (a little behind) before plates (in front).
    for (let i = 0; i < places.length && i < 4; i++) {
      if (places[i] !== "vrm") continue;
      const x = spots[i] ?? table.x;
      const side = women >= 2 && x < table.x ? -1 : 1;
      const cx = x + side * SETTING.cupDx * u;
      const cy = top + SETTING.cupDy * u;
      drawSaucer(ctx, cup, cx, cy, d, lw);
      if (!isCup(hand[i])) drawCup(ctx, cup, dishes.drink, cx, cy - 0.002 * d, d, lw, drink, side);
    }
    for (let i = 0; i < places.length && i < 4; i++) {
      if (places[i] !== "vrm") continue;
      const x = spots[i] ?? table.x;
      const side = women >= 2 && x < table.x ? -1 : 1;
      const py = top + SETTING.plateDy * u;
      const laid = !isUtensil(hand[i]);
      if (dishes.dish !== "bento" && dishes.dish !== "parfait") drawPlate(ctx, x, py, PLATE_RX * d, PLATE_RY * d, lw);
      if (dishes.utensil !== "chopsticks") {
        const ux = x - side * SETTING.utensilDx * u;
        const uy = top + SETTING.utensilDy * u;
        drawNapkin(ctx, ux, uy, d, lw);
        if (laid) drawUtensilLaid(ctx, dishes.utensil, ux, uy, d, lw, side);
      }
      drawDish(ctx, dishes.dish, x, py, dishes.dish === "parfait" ? d * 0.9 : d, lw, q, wob);
      if (dishes.utensil === "chopsticks" && laid) drawChopsticksLaid(ctx, x, top + SETTING.chopsticksDy * u, d, lw);
    }
    // Steam from the cups still on the table, fading out over the meal.
    const ts = tick(now, STEAM_MS);
    const hot = steamAt(table, ts);
    if (hot > STEAM_MIN) {
      for (let i = 0; i < places.length && i < 4; i++) {
        if (places[i] !== "vrm" || isCup(hand[i])) continue;
        const x = spots[i] ?? table.x;
        const side = women >= 2 && x < table.x ? -1 : 1;
        steam(ctx, x + side * SETTING.cupDx * u, top + SETTING.cupDy * u - 0.002 * d - CUPS[cup].h * d, d, lw, ts, hot, i);
      }
    }
    ctx.restore();
  }

  // Kuro's saucer (under her) and treat (beside her, toward the table), on the floor.
  for (let i = 0; i < places.length && i < 4; i++) {
    if (places[i] !== "cat") continue;
    const x = spots[i] ?? table.x;
    const dir = x < table.x ? -1 : 1;
    ctx.save();
    ctx.translate(x, ground);
    ctx.scale(pop, pop);
    ctx.translate(-x, -ground);
    drawTreatPlate(ctx, x + dir * SETTING.treatDx * u, ground, cat, lw, q, -dir, hand[i] !== "treat");
    drawSaucerOfMilk(ctx, x + dir * SETTING.saucerDx * u, ground, cat, lw, drink);
    ctx.restore();
  }
  ctx.restore();
  ctx.restore();
}

/** The dish whose bite is on her fork or spoon: the one served when the meal's start is known, else the meal's usual one for it. */
function biteOf(meal: Meal, utensil: HandItem, start: number | undefined): ReturnType<typeof heldDish> {
  if (typeof start === "number" && fin(start)) {
    const served = mealDishes(meal, start);
    if (served.utensil === utensil) return served.dish;
  }
  return heldDish(meal, utensil);
}

/** One held item at a hand, in CSS pixels of `ctx`. */
export function drawHeldItem(ctx: CanvasRenderingContext2D, held: HeldItem, now: number): void {
  if (!held || !held.at) return;
  const k = held.size;
  const x = held.at.x;
  const y = held.at.y;
  if (!(k > 0) || !fin(k) || !fin(x) || !fin(y)) return;
  const a = fin(held.angle) ? held.angle : 0;
  const fill = clamp01(held.fill);
  const lw = Math.max(k * 0.0032, 0.8);
  const item = held.item;
  const meal: Meal = held.meal === "cafe" || held.meal === "meal" || held.meal === "dessert" ? held.meal : "cafe";
  // Pointing left, the item is mirrored so a cup stays upright.
  const flip = Math.cos(a) < 0;
  const rot = flip ? PI - a : a;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.translate(x, y);
  if (item === "treat") {
    // Kuro's fish, level between her paws (or in a woman's hand), head the way
    // the hand points; nibbled as it empties. The same fish whoever holds it:
    // sized by Kuro's height.
    const c = held.holder === "vrm" ? k * KURO_SHARE : k;
    if (flip) ctx.scale(-1, 1);
    drawFish(ctx, HELD_TREAT * c, Math.max(c * 0.006, 0.7), 1 - fill);
    ctx.restore();
    return;
  }
  if (flip) ctx.scale(-1, 1);
  ctx.rotate(rot);
  if (isCup(item)) {
    // Held by the handle at the grip: the body along +x, upright at angle 0.
    const s = CUPS[item];
    const kd = k * DISH;
    const bx = s.hx * kd;
    const by = s.hy * kd;
    drawCup(ctx, item, heldDrink(meal, item), bx, by, kd, lw, fill, -1);
    ctx.restore();
    // Steam rises straight up from the rim while it is fairly full and upright.
    const c = Math.cos(rot);
    const hot = clamp01((fill - 0.35) / 0.65) * clamp01((c - 0.75) / 0.25);
    if (hot > 0) {
      const sn = Math.sin(rot);
      const ly = by - s.h * kd;
      const wx = (flip ? -1 : 1) * (c * bx - sn * ly);
      const wy = sn * bx + c * ly;
      ctx.save();
      ctx.lineCap = "round";
      steam(ctx, x + wx, y + wy, kd, lw, now, hot * 0.6, 3);
      ctx.restore();
    }
    return;
  }
  // A fork or spoon the size it lay on the table (chopsticks are longer, as there).
  if (isUtensil(item)) drawUtensil(ctx, item, k * DISH * (item === "chopsticks" ? 1 : UTENSIL), lw, fill > 0.5 ? biteOf(meal, item, held.start) : null);
  ctx.restore();
}

/**
 * Where on a held item her lips go, from her hand (Body.hands()), CSS
 * pixels, as drawHeldItem draws it at `angle` for a woman `size` tall: a
 * cup's rim where her lower lip meets it (on the side toward her face, which
 * is turned `turn` toward screen right: the sine of it), the bite on a fork,
 * spoon or chopsticks. Null for Kuro's treat or odd input. Written into `out`.
 */
export function heldLips(item: HandItem, size: number, angle: number, turn: number, out: Point): Point | null {
  if (!(size > 0) || !fin(size)) return null;
  const a = fin(angle) ? angle : 0;
  // drawHeldItem's turn: mirrored when it points left, then rotated.
  const flip = Math.cos(a) < 0;
  const rot = flip ? PI - a : a;
  let x: number;
  let y: number;
  if (isCup(item)) {
    const c = CUP_HOLD[item];
    const t = fin(turn) ? Math.max(-1, Math.min(1, turn)) : 0;
    // On the rim's far edge, round toward her face as she turns.
    x = (c.lipX - c.depth * (flip ? -t : t)) * size;
    y = (c.lipY + c.rim * (1 - Math.sqrt(1 - t * t))) * size;
  } else if (item === "fork" || item === "spoon" || item === "chopsticks") {
    x = UTENSIL_BITE[item][0] * size;
    y = UTENSIL_BITE[item][1] * size;
  } else return null;
  const c = Math.cos(rot);
  const sn = Math.sin(rot);
  out.x = (flip ? -1 : 1) * (c * x - sn * y);
  out.y = sn * x + c * y;
  return out;
}

const NO_ITEMS: readonly HeldItem[] = [];

/**
 * How far a held item reaches from her hand at most, a share of her height:
 * at any angle, with its steam or a bite on it (measured on the dev page,
 * meal.html?view=bounds, with room to spare). Kuro's treat by Kuro's height.
 */
const REACH: Record<HandItem, number> = {
  cup: 0.16,
  mug: 0.16,
  teacup: 0.16,
  fork: 0.13,
  spoon: 0.13,
  chopsticks: 0.17,
  treat: 0.08,
};
/** The same number (NaN the same as NaN). */
const same = (a: number, b: number): boolean => a === b || (a !== a && b !== b);
/** CSS pixels more round a held item, for its outlines. */
const REACH_PAD = 3;
/** The most device pixels a meal canvas is on a side (odd inputs). */
const MAX_SIDE = 4096;

/** How far `held` can reach from her hand, CSS pixels; 0 when it draws nothing. */
function heldReach(held: HeldItem): number {
  if (!held || !held.at || !fin(held.at.x) || !fin(held.at.y)) return 0;
  const k = held.size;
  const reach = REACH[held.item];
  if (!(k > 0) || !fin(k) || !(reach > 0)) return 0;
  return reach * k * (held.item === "treat" && held.holder === "vrm" ? KURO_SHARE : 1) + REACH_PAD;
}

function hide(canvas: HTMLCanvasElement): void {
  canvas.style.display = "none";
}

/** A canvas's CSS size and place in the window, whole CSS pixels (only what changed is written). */
function lay(canvas: HTMLCanvasElement, x: number, y: number, w: number, h: number, last: number[]): void {
  const s = canvas.style;
  if (last[0] !== w || last[1] !== h) {
    s.width = `${w}px`;
    s.height = `${h}px`;
  }
  if (last[2] !== x || last[3] !== y) s.transform = `translate(${x}px,${y}px)`;
  if (s.display) s.display = "";
  last[0] = w;
  last[1] = h;
  last[2] = x;
  last[3] = y;
}

/** The canvas sized `w`×`h` device pixels and blank, its transform the identity. */
function blank(canvas: HTMLCanvasElement, ctx: Ctx, w: number, h: number): void {
  // Resizing clears it; otherwise clear it.
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
}

export function createMealLayer(host: HTMLElement): MealLayer {
  const element = document.createElement("div");
  element.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;pointer-events:none";
  const canvas = document.createElement("canvas");
  const hand = document.createElement("canvas");
  for (const c of [canvas, hand]) {
    c.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;transform-origin:0 0";
    hide(c);
    c.width = 0;
    c.height = 0;
    element.append(c);
  }
  host.append(element);
  const tctx = canvas.getContext("2d");
  const hctx = hand.getContext("2d");
  const at = { table: { x: 0, y: 0 }, hand: { x: 0, y: 0 } };
  const paints = { table: 0, hand: 0 };
  // The window: its CSS size (0: not known yet, no limit), the device pixel ratio and its CSS grid (cssGrid).
  let dpr = 1;
  let grid = 1;
  let winW = 0;
  let winH = 0;
  // The table canvas: the inputs its box follows from, the box (device pixels in the window), and what its picture shows.
  let stale = true;
  let tLive = false;
  let painted = false;
  let kX = NaN;
  let kGround = NaN;
  let kWidth = NaN;
  let kScale = NaN;
  let kStart = NaN;
  let kSeconds = NaN;
  let kMeal = "";
  const kPlaces: string[] = [];
  let kPlace: number | undefined;
  let kOx = NaN;
  let kOy = NaN;
  let kR = NaN;
  let women = 0;
  let pudding = false;
  // The places whose cup's steam, and whose plate (a wobbling pudding), fall in this window's box (bit i: place i).
  let cupsIn = 0;
  let platesIn = 0;
  // The box: CSS pixels (whole steps of the grid) and device pixels.
  let cx = 0;
  let cy = 0;
  let cw = 0;
  let ch = 0;
  let bx = 0;
  let by = 0;
  let bw = 0;
  let bh = 0;
  let kAlpha = NaN;
  let kPop = NaN;
  let kQ = NaN;
  let kDrink = NaN;
  let kSteam = NaN;
  let kVase = NaN;
  let kWob = NaN;
  const kHeld: (HandItem | null)[] = [];
  const tLast = [NaN, NaN, NaN, NaN];
  const hLast = [NaN, NaN, NaN, NaN];
  let hLive = false;

  /** The same table as the box was worked out for (fields, not identity: a brain may hand over a fresh object). */
  const sameTable = (t: MealTable): boolean => {
    if (!same(t.x, kX) || !same(t.ground, kGround) || !same(t.width, kWidth) || !same(t.scale, kScale) || !same(t.start, kStart) || !same(t.seconds, kSeconds) || t.meal !== kMeal) return false;
    const p = t.places;
    if (p.length !== kPlaces.length) return false;
    for (let i = 0; i < p.length; i++) if (p[i] !== kPlaces[i]) return false;
    return true;
  };
  const sameHeld = (held: readonly (HandItem | null)[]): boolean => {
    if (held.length !== kHeld.length) return false;
    for (let i = 0; i < held.length; i++) if ((held[i] ?? null) !== kHeld[i]) return false;
    return true;
  };

  /** The table's box in this window: its share (with a place), within the window, in whole steps of the CSS grid. */
  const measure = (t: MealTable, origin: Point, r: number, share: number | undefined): void => {
    kX = t.x;
    kGround = t.ground;
    kWidth = t.width;
    kScale = t.scale;
    kStart = t.start;
    kSeconds = t.seconds;
    kMeal = t.meal;
    kPlaces.length = 0;
    for (const p of t.places) kPlaces.push(p);
    kPlace = share;
    kOx = origin.x;
    kOy = origin.y;
    kR = r;
    stale = false;
    painted = false;
    women = 0;
    for (const p of t.places) if (p === "vrm") women++;
    pudding = mealDishes(t.meal, t.start).dish === "pudding";
    const box = mealBox(t);
    if (share !== undefined) {
      const strip = placeStrip(t, share);
      box.left = Math.max(box.left, strip.left);
      box.right = Math.min(box.right, strip.right);
    }
    // Whole steps of the CSS grid round the box, within the window.
    const g = grid;
    let l = Math.floor((box.left - origin.x) / r / g) * g;
    let rt = Math.ceil((box.right - origin.x) / r / g) * g;
    let tp = Math.floor((box.top - origin.y) / r / g) * g;
    let bt = Math.ceil((box.bottom - origin.y) / r / g) * g;
    if (winW > 0) {
      l = Math.max(0, l);
      rt = Math.min(Math.ceil(winW / g) * g, rt);
    }
    if (winH > 0) {
      tp = Math.max(0, tp);
      bt = Math.min(Math.ceil(winH / g) * g, bt);
    }
    if (!(rt > l) || !(bt > tp)) {
      bw = 0;
      bh = 0;
      return;
    }
    const most = Math.max(g, Math.floor(MAX_SIDE / dpr / g) * g);
    cx = l;
    cy = tp;
    cw = Math.min(rt - l, most);
    ch = Math.min(bt - tp, most);
    bx = Math.round(cx * dpr);
    by = Math.round(cy * dpr);
    bw = Math.round(cw * dpr);
    bh = Math.round(ch * dpr);
    // Which cups' steam and which plates this box shows (the rest move nothing here).
    cupsIn = 0;
    platesIn = 0;
    const u = t.scale;
    const spots = mealSpots(t.x, t.places, u);
    const shows = (x: number, reach: number): boolean => (x + reach - origin.x) / r > cx && (x - reach - origin.x) / r < cx + cw;
    for (let i = 0; i < t.places.length && i < 4; i++) {
      if (t.places[i] !== "vrm") continue;
      const x = spots[i] ?? t.x;
      const side = women >= 2 && x < t.x ? -1 : 1;
      if (shows(x + side * SETTING.cupDx * u, 0.06 * u)) cupsIn |= 1 << i;
      if (shows(x, 0.12 * u)) platesIn |= 1 << i;
    }
  };

  const releaseTable = (): void => {
    stale = true;
    painted = false;
    if (!tLive) return;
    tLive = false;
    canvas.width = 0;
    canvas.height = 0;
    hide(canvas);
    tLast[0] = NaN;
  };
  const releaseHand = (): void => {
    if (!hLive && !hand.width && !hand.height) return;
    hLive = false;
    hand.width = 0;
    hand.height = 0;
    hide(hand);
    hLast[0] = NaN;
  };
  const clear = (): void => {
    releaseTable();
    releaseHand();
  };

  const showTable = (t: MealTable, origin: Point, r: number, now: number, held: readonly (HandItem | null)[], share: number | undefined, alpha: number): void => {
    if (!tctx) return;
    if (stale || share !== kPlace || origin.x !== kOx || origin.y !== kOy || r !== kR || !sameTable(t)) measure(t, origin, r, share);
    if (!(bw > 0)) {
      // None of it in this window.
      if (tLive) {
        tLive = false;
        canvas.width = 0;
        canvas.height = 0;
        hide(canvas);
        tLast[0] = NaN;
      }
      return;
    }
    // What the picture shows, in the steps it moves in.
    const pop = mealPop(t, now);
    const q = foodEaten(t, now);
    const drink = drinkLeft(t, now);
    // Steam rises from the cups on the table (not in a hand) that show here.
    let cups = false;
    for (let i = 0; i < t.places.length && i < 4; i++) if (cupsIn & (1 << i) && !isCup(held[i])) cups = true;
    const steamy = cups && steamAt(t, tick(now, STEAM_MS)) > STEAM_MIN ? tick(now, STEAM_MS) : -1;
    const vase = women >= 2 ? tick(now, VASE_MS) : -1;
    const wob = pudding && platesIn ? wobbleAt(t, now, q) : 0;
    if (painted && alpha === kAlpha && pop === kPop && q === kQ && drink === kDrink && steamy === kSteam && vase === kVase && wob === kWob && sameHeld(held)) return;
    kAlpha = alpha;
    kPop = pop;
    kQ = q;
    kDrink = drink;
    kSteam = steamy;
    kVase = vase;
    kWob = wob;
    kHeld.length = 0;
    for (let i = 0; i < held.length; i++) kHeld.push(held[i] ?? null);
    blank(canvas, tctx, bw, bh);
    lay(canvas, cx, cy, cw, ch, tLast);
    tLive = true;
    at.table.x = bx;
    at.table.y = by;
    // Device pixels of the window, less the box's corner: the same pixels as a whole-window canvas.
    tctx.setTransform(dpr, 0, 0, dpr, -bx, -by);
    paintTable(tctx, t, origin, r, now, held, share);
    if (alpha < 1) {
      // Fading in or out: the canvas holds only the table, so it fades as one
      // picture where it lies (its pedestal never shows through the cloth),
      // with no scratch canvas.
      tctx.save();
      tctx.setTransform(1, 0, 0, 1, 0, 0);
      tctx.globalCompositeOperation = "destination-in";
      tctx.globalAlpha = alpha;
      tctx.fillStyle = "#000";
      tctx.fillRect(0, 0, bw, bh);
      tctx.restore();
    }
    painted = true;
    paints.table++;
  };

  const showHand = (items: readonly HeldItem[], now: number): void => {
    if (!hctx) return;
    // A square round each item's hand, as far as it reaches.
    let l = Infinity;
    let t = Infinity;
    let r = -Infinity;
    let b = -Infinity;
    for (const h of items) {
      const reach = heldReach(h);
      if (!(reach > 0)) continue;
      l = Math.min(l, h.at.x - reach);
      r = Math.max(r, h.at.x + reach);
      t = Math.min(t, h.at.y - reach);
      b = Math.max(b, h.at.y + reach);
    }
    if (!(r > l) || !(b > t)) {
      if (hLive) {
        hLive = false;
        hide(hand);
      }
      return;
    }
    // Whole steps of the CSS grid, a step over for where the hand falls within one: the same size as she moves.
    const g = grid;
    const most = Math.max(g, Math.floor(MAX_SIDE / dpr / g) * g);
    const hx = Math.floor(l / g) * g;
    const hy = Math.floor(t / g) * g;
    const hw = Math.min((Math.ceil((r - l) / g) + 1) * g, most);
    const hh = Math.min((Math.ceil((b - t) / g) + 1) * g, most);
    const x0 = Math.round(hx * dpr);
    const y0 = Math.round(hy * dpr);
    blank(hand, hctx, Math.round(hw * dpr), Math.round(hh * dpr));
    lay(hand, hx, hy, hw, hh, hLast);
    hLive = true;
    at.hand.x = x0;
    at.hand.y = y0;
    hctx.setTransform(dpr, 0, 0, dpr, -x0, -y0);
    for (const item of items) drawHeldItem(hctx, item, now);
    paints.hand++;
  };

  return {
    element,
    canvas,
    hand,
    at,
    paints,
    resize(width, height, ratio) {
      dpr = ratio > 0 && fin(ratio) ? ratio : 1;
      grid = cssGrid(dpr);
      winW = width > 0 && fin(width) ? width : 0;
      winH = height > 0 && fin(height) ? height : 0;
      stale = true;
    },
    draw(table, origin, ratio, now, held, own, share) {
      const alpha = showing(table, origin, now);
      const items = Array.isArray(own) ? own : NO_ITEMS;
      // Nothing to show (no table, or before its start or after its end, and nothing in hand): let go once.
      if (!(alpha > 0) && !items.length) {
        clear();
        return;
      }
      if (table && alpha > 0) showTable(table, origin, ratioOf(ratio), now, Array.isArray(held) ? held : NOTHING, share, alpha);
      else releaseTable();
      if (items.length) showHand(items, now);
      else if (hLive) {
        hLive = false;
        hide(hand);
      }
    },
    clear,
    destroy() {
      clear();
      element.remove();
    },
  };
}
