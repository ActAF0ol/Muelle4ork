// Drawing a meal on the page (0.1.62): each frame while the brain has a meal
// on, the table every diner draws alike (screen pixels) and what she holds at
// her hands; nothing otherwise. Used by main.ts and the dev harness.

import type { MealView } from "./brain";
import { createMealLayer, type HeldItem, type MealLayer } from "./meal/art";
import { drinkLeft, placeOf, treatLeft } from "./meal/geometry";
import { FEED_AT, type Body, type MealTable, type Point } from "./types";

/** What the painter needs of the brain. */
export interface MealSource {
  readonly meal: MealView | null;
  /** Her body's box on screen (physical pixels). */
  readonly window: { x: number; y: number; w: number; h: number };
  /** The real window on screen, and where her body sits in it (CSS pixels). */
  readonly frame: { x: number; y: number; w: number; h: number };
  readonly stage: Point;
}

type Hands = NonNullable<ReturnType<NonNullable<Body["hands"]>>>;

const between = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Where her feet are in her body's box, a share of its width (ANCHOR_X in brain.ts). */
const FEET_X = 0.55;

/**
 * What she holds, where: a utensil or a cup by its handle in her right hand
 * (her own right; while she sips with both, her left is under the cup), Kuro's
 * treat between her paws. The drink and the treat are the table's: the same
 * level in a hand as on the table.
 */
export function heldItem(view: MealView, hands: Hands, cat: boolean, now: number, dpr: number): HeldItem | null {
  const item = view.item;
  if (!item) return null;
  const size = view.height / dpr;
  const t = view.gestureTime;
  // Not yet in her hands (Kuro's treat until a woman hands it over).
  if (t < (view.itemFrom ?? 0)) return null;
  const g = view.gesture;
  const meal = view.table.meal;
  if (cat) return { item, meal, at: between(hands.left, hands.right), angle: 0, size, fill: item === "treat" ? treatLeft(view.table, now) : 1, holder: "cat" };
  if (item === "treat") {
    // Held out to Kuro until she takes it: the fish from Kuro's plate, as nibbled as it was there.
    return g === "feedBite" && t >= FEED_AT
      ? null
      : { item, meal, at: hands.right, angle: hands.rightAngle, size, fill: treatLeft(view.table, now), holder: "vrm" };
  }
  if (item === "fork" || item === "spoon" || item === "chopsticks") {
    // A bite on it on the way up (each ~2.4 s while she eats), and while she offers one, until it is taken.
    const bite = g === "eat" ? t % 2.4 < 1.2 : g === "feedBite" ? t < FEED_AT : false;
    return { item, meal, at: hands.right, angle: hands.rightAngle, size, fill: bite ? 1 : 0, start: view.table.start, holder: "vrm" };
  }
  // A cup by its handle in her right hand (with both, her left is under it), the drink going down as the meal goes on.
  return { item, meal, at: hands.right, angle: hands.rightAngle, size, fill: drinkLeft(view.table, now), holder: "vrm" };
}

/**
 * The meal layer of one companion: its canvases go into `host` (the element
 * that holds her body, after it), so they are in front of her and fade with
 * her; they never catch the pointer. The table's canvas is just the table's
 * box in her window, repainted only when its picture changes; what she holds
 * has a small canvas of its own at her hand.
 */
export class MealPainter {
  private readonly layer: MealLayer;
  private on = false;
  private faded = false;
  private w = 0;
  private h = 0;
  private dpr = 0;
  private readonly origin: Point = { x: 0, y: 0 };
  private readonly own: HeldItem[] = [];
  /** Her place at the table being drawn: her window draws only its share of it. */
  private tableOf: MealTable | null = null;
  private place = -1;

  constructor(
    host: HTMLElement,
    private readonly body: Body,
    private readonly brain: MealSource,
  ) {
    this.layer = createMealLayer(host);
  }

  /** One frame: `now` on the brains' wall clock (Date.now() in the app). Cheap without a meal. */
  frame(now: number, dpr: number): void {
    const view = this.brain.meal;
    if (!view) {
      if (this.on) {
        this.layer.clear();
        this.on = false;
      }
      if (this.faded) this.fadeTo(1);
      return;
    }
    this.on = true;
    // A meal cut short fades out as a whole.
    const fade = view.fade ?? 1;
    if (fade < 1 || this.faded) this.fadeTo(fade);
    const box = this.brain.window;
    const w = box.w / dpr;
    const h = box.h / dpr;
    if (w !== this.w || h !== this.h || dpr !== this.dpr) {
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      this.layer.resize(w, h, dpr);
    }
    // The layer sits with her body in the window, moved in by the room a bubble took.
    const frame = this.brain.frame;
    const at = this.brain.stage;
    this.origin.x = frame.x + at.x * dpr;
    this.origin.y = frame.y + at.y * dpr;
    this.own.length = 0;
    const hands = view.item ? this.body.hands?.() : null;
    if (hands) {
      const item = heldItem(view, hands, this.body.kind === "cat", now, dpr);
      if (item) this.own.push(item);
    }
    // Her place at this table: the nearest of her kind to her feet (it stays hers all meal).
    if (view.table !== this.tableOf) {
      this.tableOf = view.table;
      this.place = placeOf(view.table, this.body.kind, box.x + box.w * FEET_X);
    }
    this.layer.draw(view.table, this.origin, dpr, now, view.held, this.own, this.place);
  }

  private fadeTo(fade: number): void {
    this.faded = fade < 1;
    this.layer.element.style.opacity = this.faded ? Math.max(0, fade).toFixed(3) : "";
  }
}
