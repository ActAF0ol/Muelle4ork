// Development page: one pose, set from the query string, for screenshots.
// `model=kuro` draws the 2D cat; anything else is a VRM path.
import { heldItem } from "../mealdraw";
import { drawHeldItem, drawTable } from "../meal/art";
import { tableWidth } from "../meal/geometry";
import { MEAL_GAP, MEAL_TABLE_TOP, restingMotion, type Base, type Body, type Gesture, type HandItem, type Meal, type MealTable, type Motion, type Mood, type Point } from "../types";

const q = new URLSearchParams(location.search);
const stage = document.getElementById("stage")!;
const model = q.get("model") ?? "/dev-models/sample.vrm";
// `zoom` scales her up for close-ups (hands, faces); `ax` and `ay` move the
// anchor (feet, seat or floor) so the part to check stays in view.
const zoom = Number(q.get("zoom") ?? 1);
const frame = {
  width: 420,
  height: 720,
  character: 460 * zoom,
  anchor: { x: Number(q.get("ax") ?? 230), y: Number(q.get("ay") ?? 560) },
};
// The women's gestures by family, so a mistyped name in a query shows up as
// an error in the screenshot log instead of quietly drawing no gesture.
const VRM_GESTURES = [
  "none", "wave", "pat", "reach", "shy", "stretch", "cheer", "talk",
  "heart", "fingerHeart", "peace", "waveBoth", "hug", "sway", "bounce", "kick", "chin", "tilt", "search", "yawn",
  "danceStep", "danceSpin", "danceWave", "danceHop", "danceIdol", "danceRobot",
  "pattyCake", "rps", "highFive", "clap", "listen", "embrace", "cheekKiss", "petCat",
  // Personality gestures (0.1.62).
  "wink", "blowKiss", "hairTwirl", "armsCrossed", "handsOnHips", "flex", "fidget", "stare", "pout", "pester", "tapFoot",
  // Meals (0.1.62).
  "eat", "sip", "cheers", "feedBite", "takeBite",
] satisfies Gesture[];
const asked = q.get("gesture");
if (asked && model !== "kuro" && !(VRM_GESTURES as string[]).includes(asked)) console.error(`unknown gesture "${asked}"`);
let body: Body;
if (model === "kuro") {
  const { CatBody } = await import("../cat/body");
  // Held by the scruff he hangs below the anchor: lift it, as the brain's
  // window (anchor at 1.3 of 2.15 heights) leaves room for.
  if (q.get("base") === "dangle") frame.anchor.y = 260;
  // A fixed seed: blinks and twitches land on the same frames every time.
  body = new CatBody(7);
  guides(q.get("base") ?? "stand", Number(q.get("facing") ?? 0));
} else {
  const { loadVrm, VrmBody } = await import("../vrm/body");
  body = new VrmBody(await loadVrm(model));
  // `blink=0`: no blinking of her own, so a wink or a slow blink is all that
  // shows (blinks come at random times otherwise).
  if (q.get("blink") === "0") (body as unknown as { blinkIn: number }).blinkIn = Infinity;
}
stage.append(body.element);
body.element.style.cssText += ";position:absolute;left:0;top:0";
// Meals (0.1.62): `meal=cafe|meal|dessert` stands her behind the table (the
// meal layer's art), `item=` is what she holds; `partner=<vrm>` puts a
// friend at the table on her right doing `pgesture` with `pitem`, each
// turned to the other and looking at the other's mouth; `dots=1` marks the
// hands, the mouth and each hand's angle.
const mealName = q.get("meal") as Meal | null;
const MEAL_START = Number(q.get("start") ?? 1_700_000_000_000);
const partnerModel = q.get("partner");
const gap = partnerModel ? MEAL_GAP * frame.character : 0;
let partner: Body | null = null;
const pm = restingMotion();
let pframe = frame;
if (partnerModel && model !== "kuro") {
  const { loadVrm, VrmBody } = await import("../vrm/body");
  partner = new VrmBody(await loadVrm(partnerModel));
  if (q.get("blink") === "0") (partner as unknown as { blinkIn: number }).blinkIn = Infinity;
  frame.anchor.x -= gap / 2;
  pframe = { ...frame, anchor: { x: frame.anchor.x + gap, y: frame.anchor.y } };
  partner.element.style.cssText += ";position:absolute;left:0;top:0";
  stage.append(partner.element);
}
// `fast=1` (VRM only) draws the run-up at a sliver of the resolution and only
// the last frame in full: much quicker under a software renderer. The camera
// lands right on the anchor then, so leave it off to check blends (`from`).
const fast = q.get("fast") === "1" && model !== "kuro";
body.layout(frame, fast ? 0.1 : 1);
partner?.layout(pframe, fast ? 0.1 : 1);
const m = restingMotion();
m.base = (q.get("base") ?? "stand") as Base;
m.gesture = (q.get("gesture") ?? "none") as Gesture;
m.mood = (q.get("mood") ?? "neutral") as Mood;
m.facing = Number(q.get("facing") ?? 0);
m.crouch = Number(q.get("crouch") ?? 0);
m.airLift = Number(q.get("lift") ?? 0);
m.swing = Number(q.get("swing") ?? 0);
m.eyesClosed = q.get("closed") === "1";
m.variant = Number(q.get("variant") ?? 0);
m.item = (q.get("item") as HandItem | null) ?? null;
const lx = q.get("lx");
if (lx) m.look = { x: Number(lx), y: Number(q.get("ly") ?? 200) };
if (partner) {
  pm.gesture = (q.get("pgesture") ?? m.gesture) as Gesture;
  pm.item = (q.get("pitem") as HandItem | null) ?? null;
  pm.mood = m.mood;
  // As the brain turns friends at a meal: more to clink, feed or be fed.
  const turn = (g: Gesture) => (g === "cheers" || g === "feedBite" || g === "takeBite" ? 0.55 : 0.22);
  if (!q.has("facing")) m.facing = turn(m.gesture);
  pm.facing = -turn(pm.gesture);
}
const table: MealTable | null = mealName
  ? {
      meal: mealName,
      x: frame.anchor.x + gap / 2,
      ground: frame.anchor.y,
      width: tableWidth(partner ? ["vrm", "vrm"] : ["vrm"], frame.character),
      scale: frame.character,
      places: partner ? ["vrm", "vrm"] : ["vrm"],
      // A fixed start: the same dishes every time, a little way into the meal.
      start: MEAL_START,
      seconds: 600,
    }
  : null;
// Alone at her plate she looks at it while she eats.
if (table && !partner && !lx && m.gesture === "eat") m.look = { x: frame.anchor.x, y: frame.anchor.y - MEAL_TABLE_TOP * frame.character };
const settle = Number(q.get("t") ?? 3);
// `from=<base>` starts in another pose and switches after `after` seconds,
// to check the blend between the two.
const from = q.get("from") as Base | null;
const after = Number(q.get("after") ?? 1);
const target = m.base;
let t = 0;
// Run the simulation forward in fixed steps so poses settle deterministically.
const steps = Math.round(settle * 30);
for (let i = 0; i < steps; i++) {
  if (fast && i === steps - 1) body.layout(frame, 1);
  t += 1 / 30;
  m.base = from && t < after ? from : target;
  m.time = t;
  m.gestureTime = t;
  m.walkPhase = t * 7;
  if (partner) {
    if (fast && i === steps - 1) partner.layout(pframe, 1);
    // Each looks at the other's mouth (her head before the first frame).
    const a = body.hands?.()?.mouth ?? body.head();
    const b = partner.hands?.()?.mouth ?? partner.head();
    // Eating, each looks at her plate (as the brain has it); else at the other.
    const plate = (x: number) => ({ x, y: frame.anchor.y - MEAL_TABLE_TOP * frame.character });
    m.look = m.gesture === "eat" ? plate(frame.anchor.x) : { x: b.x, y: b.y };
    pm.look = pm.gesture === "eat" ? plate(pframe.anchor.x) : { x: a.x, y: a.y };
    pm.base = m.base;
    pm.time = t + 0.37;
    pm.gestureTime = t;
    partner.update(1 / 30, pm);
  }
  body.update(1 / 30, m);
}
if (table) drawMeal(table);
if (q.get("head") === "1") mark(body.head());
(window as unknown as { ready: boolean; body: Body; partner: Body | null }).body = body;
(window as unknown as { partner: Body | null }).partner = partner;
(window as unknown as { ready: boolean }).ready = true;

/** Context for the cat's poses: the window it sits on, the screen edge it peeks from. */
function guides(base: string, facing: number): void {
  const { anchor, character } = frame;
  const box = (css: string) => {
    const d = document.createElement("div");
    d.style.cssText = `position:absolute;${css}`;
    stage.append(d);
  };
  if (base === "sit") {
    box(`left:40px;top:${anchor.y}px;width:340px;height:${frame.height - anchor.y}px;background:#e8ebf2;border-radius:8px 8px 0 0;box-shadow:0 0 0 1px #0002`);
    box(`left:40px;top:${anchor.y}px;width:340px;height:26px;background:#d4d9e4;border-radius:8px 8px 0 0`);
  } else if (base === "peek") {
    // The brain tucks her 0.1 heights inside the edge, facing into the screen.
    const x = anchor.x - Math.sign(facing || 1) * 0.1 * character;
    const off = facing >= 0 ? `left:0;width:${x}px` : `left:${x}px;right:0`;
    // Over the cat: what lies beyond the screen edge is not visible.
    box(`top:0;bottom:0;${off};background:#1d2230e8;z-index:1`);
    box(`left:0;right:0;top:${anchor.y}px;bottom:0;background:#8792a8`);
  } else if (base !== "dangle" && base !== "air") {
    box(`left:0;right:0;top:${anchor.y}px;bottom:0;background:#8792a8`);
  }
}

/** The table in front of them and what each holds, as the meal layer draws them; `dots=1` marks hands and mouths. */
function drawMeal(table: MealTable): void {
  const canvas = document.createElement("canvas");
  const dpr = window.devicePixelRatio || 1;
  canvas.width = frame.width * dpr;
  canvas.height = frame.height * dpr;
  canvas.style.cssText = `position:absolute;left:0;top:0;width:${frame.width}px;height:${frame.height}px`;
  stage.append(canvas);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(dpr, dpr);
  const now = MEAL_START + 40000;
  const diners: [Body, Motion][] = partner ? [[body, m], [partner, pm]] : [[body, m]];
  const held = diners.map(([, mo]) => mo.item ?? null);
  drawTable(ctx, table, { x: 0, y: 0 }, 1, now, held);
  for (const [b, mo] of diners) {
    const hands = b.hands?.();
    if (!hands) continue;
    const view = { table, held, item: mo.item ?? null, gesture: mo.gesture, gestureTime: mo.gestureTime, height: frame.character };
    const item = heldItem(view, hands, false, now, 1);
    if (item) drawHeldItem(ctx, item, now);
    if (q.get("dots") !== "1") continue;
    const dot = (p: Point, colour: string, angle?: number) => {
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fill();
      if (angle === undefined) return;
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + Math.cos(angle) * 30, p.y + Math.sin(angle) * 30);
      ctx.stroke();
    };
    dot(hands.left, "#2a7", hands.leftAngle);
    dot(hands.right, "#e33", hands.rightAngle);
    dot(hands.mouth, "#36f");
  }
}

/** Draws the head circle the brain uses for pats and bubbles. */
function mark(h: { x: number; y: number; r: number }): void {
  const d = document.createElement("div");
  d.style.cssText = `position:absolute;left:${h.x - h.r}px;top:${h.y - h.r}px;width:${2 * h.r}px;height:${2 * h.r}px;border:2px dashed #e33;border-radius:50%;box-sizing:border-box`;
  stage.append(d);
}
