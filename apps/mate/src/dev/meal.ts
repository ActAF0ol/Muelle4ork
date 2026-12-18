// Development page: the meal art (0.1.62) on a sheet, for screenshots. Every
// meal and dish, one woman, two women and a woman with Kuro on either side,
// at the start, halfway and the end; the pop-in and fade-out; and every held
// item full and empty at a few angles. Stand-in silhouettes at the right
// heights (a woman = scale, Kuro KURO_SHARE of it) to judge the size by.
// `view=closeup` draws two scenes large, through a ratio and an origin like a
// real window's. `view=windows` draws a table as two overlapping windows do
// (each its own share), at a fade, see-through and a meal cut short, and
// checks the pieces meet with no seam: `window.windows` holds the numbers.
// `view=bounds` checks the meal layer's canvases hold all that is drawn (the
// table's box, the reach of a held item): `window.bounds`. `view=dom` puts a
// real meal layer (its table and held-item canvases where they lie) beside a
// whole-window canvas drawn the plain way, to compare on screen. `view=bench`
// times the layer's frames and counts its paints: `window.bench`.
import { createMealLayer, drawHeldItem, drawTable, type HeldItem, type MealLayer } from "../meal/art";
import { KURO_SHARE, drinkLeft, makeMealTable, mealBox, mealDishes, placeStrip, treatLeft, type Place } from "../meal/geometry";
import { MEALS, type HandItem, type Meal, type MealTable } from "../types";

const q = new URLSearchParams(location.search);
const view = q.get("view") ?? "sheet";
const canvas = document.getElementById("sheet") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const SECONDS = 60;
const EPOCH = 1_766_000_000_000;

/** A start time whose meal serves `dish` (mealDishes picks from the start's seconds). */
function startFor(meal: Meal, dish: string): number {
  for (let n = 0; n < 5000; n++) {
    const start = EPOCH + n * 1000;
    if (mealDishes(meal, start).dish === dish) return start;
  }
  throw new Error(`no start serves ${dish}`);
}

/** A table for these places, the women `scale` tall, centred on `cx` (CSS px = screen px here). */
function table(meal: Meal, dish: string, places: Place[], cx: number, ground: number, scale: number): MealTable {
  const start = startFor(meal, dish);
  const spots = places.length === 1 ? [cx] : places[0] === "vrm" && places[1] === "vrm" ? [cx - 0.22 * scale, cx + 0.22 * scale] : places[0] === "cat" ? [cx - 0.43 * scale, cx] : [cx, cx + 0.43 * scale];
  return makeMealTable(meal, places, spots, ground, scale, start, SECONDS);
}

/** Wall time at a progress through the meal: 0 just after the pop, 1 just before the fade (the plates empty). */
function at(t: MealTable, p: number): number {
  const ms = t.seconds * 1000;
  return t.start + Math.min(Math.max(p * ms, 700), ms - 700);
}

/** A soft stand-in woman, `h` tall, feet at (x, y); `reach` puts out an arm that far (- left) at table height. */
function woman(x: number, y: number, h: number, g: CanvasRenderingContext2D = ctx, reach = 0): void {
  const ctx = g;
  ctx.save();
  ctx.fillStyle = "#c9b9d6";
  ctx.strokeStyle = "#8d7aa0";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(x, y - h * 0.9, h * 0.075, h * 0.085, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - h * 0.08, y - h * 0.8);
  ctx.lineTo(x + h * 0.08, y - h * 0.8);
  ctx.lineTo(x + h * 0.12, y - h * 0.48);
  ctx.lineTo(x + h * 0.05, y);
  ctx.lineTo(x - h * 0.05, y);
  ctx.lineTo(x - h * 0.12, y - h * 0.48);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // Arms down to the table top (her hands at about 0.46 of her height).
  ctx.beginPath();
  ctx.moveTo(x - h * 0.08, y - h * 0.78);
  ctx.lineTo(x - h * 0.11, y - h * 0.5);
  ctx.moveTo(x + h * 0.08, y - h * 0.78);
  ctx.lineTo(x + h * 0.11, y - h * 0.5);
  if (reach) {
    // Reaching over the table to the other's side, just above its top.
    ctx.moveTo(x + Math.sign(reach) * h * 0.08, y - h * 0.74);
    ctx.lineTo(x + reach, y - h * 0.5);
  }
  ctx.lineWidth = h * 0.025;
  ctx.stroke();
  ctx.restore();
}

/** A stand-in Kuro sitting, KURO_SHARE of `h` tall, at (x, y), her tail toward `tail` (-1 left, 1 right). */
function kuro(x: number, y: number, h: number, g: CanvasRenderingContext2D = ctx, tail = 0): void {
  const ctx = g;
  const c = h * KURO_SHARE;
  ctx.save();
  if (tail) {
    ctx.strokeStyle = "#26262f";
    ctx.lineWidth = c * 0.09;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(x, y - c * 0.12);
    ctx.quadraticCurveTo(x + tail * c * 0.55, y - c * 0.05, x + tail * c * 0.5, y - c * 0.5);
    ctx.stroke();
  }
  ctx.fillStyle = "#26262f";
  ctx.beginPath();
  ctx.ellipse(x, y - c * 0.3, c * 0.3, c * 0.3, 0, 0, Math.PI * 2);
  ctx.ellipse(x, y - c * 0.68, c * 0.3, c * 0.26, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x - c * 0.27, y - c * 0.8);
  ctx.lineTo(x - c * 0.2, y - c);
  ctx.lineTo(x - c * 0.05, y - c * 0.88);
  ctx.moveTo(x + c * 0.27, y - c * 0.8);
  ctx.lineTo(x + c * 0.2, y - c);
  ctx.lineTo(x + c * 0.05, y - c * 0.88);
  ctx.fill();
  ctx.fillStyle = "#f2c14e";
  ctx.beginPath();
  ctx.ellipse(x - c * 0.11, y - c * 0.7, c * 0.05, c * 0.06, 0, 0, Math.PI * 2);
  ctx.ellipse(x + c * 0.11, y - c * 0.7, c * 0.05, c * 0.06, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function floor(x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = "#8792a8";
  ctx.fillRect(x, y, w, h);
}

function label(text: string, x: number, y: number): void {
  ctx.save();
  ctx.font = "12px sans-serif";
  ctx.fillStyle = "#1d2230";
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** One scene: stand-ins, the table, and whatever the diners hold. */
function scene(t: MealTable, now: number, held: (HandItem | null)[] = [], origin = { x: 0, y: 0 }, ratio = 1): void {
  const css = (sx: number, sy: number) => ({ x: (sx - origin.x) / ratio, y: (sy - origin.y) / ratio });
  const h = t.scale / ratio;
  t.places.forEach((p, i) => {
    const x = css(t.places.length === 1 ? t.x : t.places[0] === "vrm" && t.places[1] === "vrm" ? t.x + (i ? 0.22 : -0.22) * t.scale : t.places[0] === "cat" ? (i ? t.x : t.x - 0.43 * t.scale) : i ? t.x + 0.43 * t.scale : t.x, t.ground);
    if (p === "vrm") woman(x.x, x.y, h);
    else kuro(x.x, x.y, h);
  });
  drawTable(ctx, t, origin, ratio, now, held);
  // Held items at rough stand-in hands.
  held.forEach((item, i) => {
    if (!item) return;
    const own = t.places[i];
    const x = css(t.places.length === 1 ? t.x : t.places[0] === "vrm" && t.places[1] === "vrm" ? t.x + (i ? 0.22 : -0.22) * t.scale : t.places[0] === "cat" ? (i ? t.x : t.x - 0.43 * t.scale) : i ? t.x + 0.43 * t.scale : t.x, t.ground);
    const meal = t.meal;
    if (own === "cat") {
      const c = KURO_SHARE * h;
      drawHeldItem(ctx, { item, meal, at: { x: x.x, y: x.y - c * 0.5 }, angle: 0, size: c, fill: treatLeft(t, now), holder: "cat" }, now);
      return;
    }
    const cup = item === "cup" || item === "mug" || item === "teacup";
    const side = i === 0 && t.places.length > 1 && t.places[1] === "vrm" ? 1 : -1;
    const hand = { x: x.x + side * 0.1 * h, y: x.y - (cup ? 0.66 : 0.6) * h };
    const fill = cup ? drinkLeft(t, now) : item === "treat" ? treatLeft(t, now) : 1;
    drawHeldItem(ctx, { item, meal, at: hand, angle: cup ? (side > 0 ? 0 : Math.PI) : side > 0 ? -0.5 : Math.PI + 0.5, size: h, fill, holder: "vrm", start: t.start }, now);
  });
}

const DISHES: Record<Meal, string[]> = {
  cafe: ["croissant", "macarons", "pancakes"],
  meal: ["omurice", "bento", "pasta"],
  dessert: ["shortcake", "parfait", "pudding"],
};
const ITEMS: HandItem[] = ["cup", "mug", "teacup", "fork", "spoon", "chopsticks", "treat"];
/** The held-items row: every item in a woman's hand, and Kuro's treat in her paws and in a woman's hand (the same fish). */
const HELD_ROW: { item: HandItem; holder: "vrm" | "cat"; name: string }[] = [
  ...ITEMS.map((item) => ({ item, holder: item === "treat" ? ("cat" as const) : ("vrm" as const), name: item === "treat" ? "treat (Kuro)" : item })),
  { item: "treat", holder: "vrm", name: "treat (woman)" },
];

function sheet(): void {
  // `zoom` draws the whole sheet larger, to check details.
  const z = Number(q.get("zoom") ?? 1) || 1;
  const S = 250;
  const cellW = 200;
  const rowH = 300;
  const W = 1800;
  const H = rowH * 5 + 470;
  canvas.style.width = `${W * z}px`;
  canvas.style.height = `${H * z}px`;
  canvas.width = W * z * devicePixelRatio;
  canvas.height = H * z * devicePixelRatio;
  ctx.scale(devicePixelRatio * z, devicePixelRatio * z);
  ctx.fillStyle = "#9aa4b8";
  ctx.fillRect(0, 0, W, H);
  // Rows 1–3: every meal and dish at 0, 0.5 and 1.
  MEALS.forEach((meal, row) => {
    const y = row * rowH;
    floor(0, y + rowH - 30, W, 30);
    DISHES[meal].forEach((dish, d) => {
      [0, 0.5, 1].forEach((p, k) => {
        const cx = (d * 3 + k) * cellW + cellW / 2;
        const t = table(meal, dish, ["vrm"], cx, y + rowH - 30, S);
        scene(t, at(t, p));
        label(`${meal} · ${dish} · ${p}`, cx - cellW / 2 + 6, y + 14);
      });
    });
  });
  // Row 4: two women (dessert) and a woman with Kuro on her right (café).
  let y = 3 * rowH;
  floor(0, y + rowH - 30, W, 30);
  [0, 0.5, 1].forEach((p, k) => {
    const cx = k * 330 + 165;
    const t = table("dessert", ["shortcake", "parfait", "pudding"][k], ["vrm", "vrm"], cx, y + rowH - 30, S);
    scene(t, at(t, p), k === 1 ? ["teacup", "fork"] : k === 2 ? ["cup", null] : []);
    label(`two · dessert · ${p}${k === 1 ? " · teacup+fork held" : k === 2 ? " · cup held" : ""}`, cx - 160, y + 14);
  });
  [0, 0.5, 1].forEach((p, k) => {
    const cx = 990 + k * 270 + 80;
    const t = table("cafe", DISHES.cafe[k], ["vrm", "cat"], cx, y + rowH - 30, S);
    scene(t, at(t, p), k === 1 ? ["cup", "treat"] : []);
    label(`woman+Kuro · café · ${p}${k === 1 ? " · cup+treat held" : ""}`, cx - 100, y + 14);
  });
  // Row 5: Kuro on the left (meal), and the pop-in and fade-out.
  y = 4 * rowH;
  floor(0, y + rowH - 30, W, 30);
  [0, 0.5, 1].forEach((p, k) => {
    const cx = k * 270 + 190;
    const t = table("meal", DISHES.meal[k], ["cat", "vrm"], cx, y + rowH - 30, S);
    scene(t, at(t, p), k === 1 ? [null, "chopsticks"] : []);
    label(`Kuro+woman · meal · ${p}${k === 1 ? " · chopsticks held" : ""}`, cx - 170, y + 14);
  });
  [0.08, 0.2, 0.35, -0.3].forEach((s, k) => {
    const cx = 860 + k * 230 + 115;
    const t = table("cafe", "croissant", ["vrm"], cx, y + rowH - 30, S);
    const now = s >= 0 ? t.start + s * 1000 : t.start + t.seconds * 1000 + s * 1000;
    scene(t, now);
    label(s >= 0 ? `pop-in +${s}s` : `fade-out ${s}s`, cx - 100, y + 14);
  });
  // Held items: every item, full and empty, at four angles.
  y = 5 * rowH + 10;
  const size = 400;
  const angles = [0, -0.7, 0.6, Math.PI - 0.4];
  HELD_ROW.forEach(({ item, holder, name }, i) => {
    [1, 0].forEach((fill, f) => {
      const col = i * 2 + f;
      const x0 = col * 110 + 14;
      label(`${name} ${fill ? "full" : "empty"}`, x0, y + 12 + (f ? 12 : 0));
      angles.forEach((a, r) => {
        const hy = y + 50 + r * 105;
        const hx = x0 + (Math.cos(a) < 0 ? 85 : 15);
        const meal: Meal = item === "chopsticks" ? "meal" : item === "spoon" ? "dessert" : item === "mug" ? "cafe" : "dessert";
        const held: HeldItem = { item, meal, at: { x: hx, y: hy }, angle: a, size: holder === "cat" ? size * KURO_SHARE : size, fill, holder };
        ctx.fillStyle = "#e8505b";
        ctx.fillRect(hx - 2, hy - 2, 4, 4);
        drawHeldItem(ctx, held, EPOCH + 1200);
      });
    });
  });
}

function closeup(): void {
  const W = 1200;
  const H = 640;
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  canvas.width = W * devicePixelRatio;
  canvas.height = H * devicePixelRatio;
  ctx.scale(devicePixelRatio, devicePixelRatio);
  ctx.fillStyle = "#9aa4b8";
  ctx.fillRect(0, 0, W, H);
  floor(0, H - 40, W, 40);
  // Screen pixels 1.25 to a CSS pixel and the canvas at (300, 200) on screen, like a real window.
  const ratio = 1.25;
  const origin = { x: 300, y: 200 };
  const S = 560 * ratio;
  const screen = (cx: number, cy: number) => ({ x: cx * ratio + origin.x, y: cy * ratio + origin.y });
  const g = screen(0, H - 40).y;
  const a = table("dessert", q.get("dessert") ?? "shortcake", ["vrm", "vrm"], screen(310, 0).x, g, S);
  scene(a, at(a, Number(q.get("p") ?? 0.25)), [null, (q.get("held") as HandItem) ?? null], origin, ratio);
  const b = table("cafe", q.get("cafe") ?? "croissant", ["vrm", "cat"], screen(800, 0).x, g, S);
  scene(b, at(b, Number(q.get("p") ?? 0.25)), [], origin, ratio);
}

/**
 * Times frames like a woman's window, a 700×900 meal layer at 1.5 device
 * pixels, `now` moving on 1/60 s a frame: how long a frame takes and how many
 * frames repaint the table's canvas and the held item's.
 */
function bench(): void {
  const dpr = 1.5;
  const out: Record<string, string> = {};
  const two = table("dessert", "parfait", ["vrm", "vrm"], 350 * dpr, 850 * dpr, 600 * dpr);
  const one = table("meal", "omurice", ["vrm"], 350 * dpr, 850 * dpr, 600 * dpr);
  const cat = table("cafe", "pancakes", ["vrm", "cat"], 300 * dpr, 850 * dpr, 600 * dpr);
  const pud = table("dessert", "pudding", ["vrm", "vrm"], 350 * dpr, 850 * dpr, 600 * dpr);
  const end = (t: MealTable): number => t.start + t.seconds * 1000;
  const cup: HeldItem = { item: "cup", meal: "cafe", at: { x: 380, y: 560 }, angle: 0.3, size: 600, fill: 0.7, holder: "vrm" };
  const cases: [string, MealTable, number, number | undefined, (HandItem | null)[], HeldItem[]][] = [
    ["one woman, late meal (no steam), her share", one, at(one, 0.76), 0, [null], []],
    ["two women, late meal (the vase sways), her share", two, at(two, 0.76), 0, [null, null], []],
    ["two women, early meal (steam), her share", two, at(two, 0.2), 0, [null, null], []],
    ["two women, early meal, cup in her hand", two, at(two, 0.2), 0, ["cup", null], [cup]],
    ["woman + Kuro, mid-meal, Kuro's share", cat, at(cat, 0.5), 1, [null, null], []],
    ["two women, pudding (wobbles after bites), her share", pud, at(pud, 0.5), 0, [null, null], []],
    ["two women, popping in, her share", two, two.start + 1, 0, [null, null], []],
    ["two women, fading out, her share", two, end(two) - 600, 0, [null, null], []],
  ];
  const origin = { x: 0, y: 0 };
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;left:0;top:0";
  document.body.append(host);
  for (const [name, t, from, share, held, own] of cases) {
    const layer = createMealLayer(host);
    layer.resize(700, 900, dpr);
    const frames = name.includes("popping") ? 30 : name.includes("fading") ? 36 : 600;
    const t0 = performance.now();
    for (let f = 0; f < frames; f++) layer.draw(t, origin, dpr, from + (f * 1000) / 60, held, own, share);
    // Make the GPU finish before stopping the clock.
    if (layer.canvas.width) layer.canvas.getContext("2d")!.getImageData(0, 0, 1, 1);
    const ms = (performance.now() - t0) / frames;
    out[name] =
      `${frames} frames (${(frames / 60).toFixed(1)} s): table canvas ${layer.canvas.width}×${layer.canvas.height} (window 1050×1350) painted ${layer.paints.table}×, ` +
      `held canvas ${layer.hand.width}×${layer.hand.height} painted ${layer.paints.hand}× · ${ms.toFixed(3)} ms a frame`;
    layer.destroy();
  }
  // At the end of a meal both canvases are let go.
  const layer = createMealLayer(host);
  layer.resize(700, 900, dpr);
  layer.draw(two, origin, dpr, at(two, 0.2), ["cup", null], [cup], 0);
  layer.draw(two, origin, dpr, end(two) + 20, [null, null], [], 0);
  out["after the meal"] = `table canvas ${layer.canvas.width}×${layer.canvas.height}, held canvas ${layer.hand.width}×${layer.hand.height}`;
  layer.destroy();
  (window as unknown as { bench: Record<string, string> }).bench = out;
}

type Layout = "vv" | "vc" | "cv";
type Mode = "full" | "pop" | "fade" | "see" | "cut";
const BG = "#2b3a78";

/**
 * One table drawn by two overlapping windows, as on a desktop: woman A (or
 * Kuro, "cv") at the left, B to her right, B's window on top. Each window
 * draws its own share (`strips`; else the whole table, as before), over a
 * stand-in body when `bodies`, B's reaching into A's share. Composited at
 * one device pixel per screen pixel with a monitor left of and above the
 * primary (negative origins). `mode`: mid-meal, popping in, fading out,
 * see-through (the window at 0.6) or a meal cut short (the layer at 0.5).
 * Without bodies, also drawn once as one window to compare: `differing`
 * counts pixels off by more than 2 levels (a band or a gap shows here).
 */
function twoWindows(dpr: number, layout: Layout, mode: Mode, strips: boolean, bodies: boolean) {
  const H = Math.round(560 * dpr);
  const winW = Math.round(H * 0.95);
  const winH = Math.round(H * 1.45);
  const ax = -2133;
  const ay = -777;
  const ground = ay + Math.round(H * 1.32);
  const vv = layout === "vv";
  const places: Place[] = vv ? ["vrm", "vrm"] : layout === "vc" ? ["vrm", "cat"] : ["cat", "vrm"];
  const fa = ax + winW * 0.55;
  const fb = fa + (vv ? 0.44 : 0.43) * H;
  const bx = Math.round(fb - winW * 0.55);
  const by = ay + 3;
  const meal: Meal = vv ? "dessert" : "cafe";
  const t = makeMealTable(meal, places, [fa, fb], ground, H, startFor(meal, vv ? "shortcake" : "croissant"), SECONDS);
  const ms = t.seconds * 1000;
  const now = mode === "fade" ? t.start + ms - 300 : mode === "pop" ? t.start + 150 : t.start + ms * 0.3;
  const see = mode === "see" ? 0.6 : 1;
  const cut = mode === "cut" ? 0.5 : 1;
  const held: (HandItem | null)[] = [null, null];
  const surface = (w: number, h: number) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return { c, g: c.getContext("2d")! };
  };
  const win = (ox: number, oy: number, place: number) => {
    const layer = createMealLayer(document.createElement("div"));
    layer.resize(winW / dpr, winH / dpr, dpr);
    layer.draw(t, { x: ox, y: oy }, dpr, now, held, [], strips ? place : undefined);
    const { c, g } = surface(winW, winH);
    if (bodies) {
      const x = (place ? fb : fa) - ox;
      const y = ground - oy;
      if (places[place] === "cat") kuro(x, y, H, g, place ? -1 : 1);
      else woman(x, y, H, g, place ? -0.34 * H : 0);
    }
    g.globalAlpha = cut;
    lay(g, layer);
    layer.destroy();
    return c;
  };
  const A = win(ax, ay, 0);
  const B = win(bx, by, 1);
  const cw = bx + winW - ax;
  const ch = Math.max(winH, by - ay + winH);
  const comp = surface(cw, ch);
  comp.g.fillStyle = BG;
  comp.g.fillRect(0, 0, cw, ch);
  comp.g.globalAlpha = see;
  comp.g.drawImage(A, 0, 0);
  comp.g.drawImage(B, bx - ax, by - ay);
  // The table's rows, to show and to compare.
  const y0 = Math.max(0, Math.round(ground - ay - 0.95 * H));
  const y1 = Math.min(ch, Math.round(ground - ay + 0.08 * H));
  let differing = -1;
  let maxDiff = -1;
  let at = -1;
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  // Where the shares meet (screen x from the composite's left).
  const edge = Number.isFinite(placeStrip(t, 1).left) ? placeStrip(t, 1).left - ax : -1;
  // The columns either side of it: pixels off by more than 8, of those the table covers there.
  let seamOff = 0;
  let seamOn = 0;
  if (!bodies) {
    // The table drawn once on a canvas the size of both windows, the plain way (drawTable).
    const one = surface(cw, ch);
    one.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawTable(one.g, t, { x: ax, y: ay }, dpr, now, held);
    const ref = surface(cw, ch);
    ref.g.fillStyle = BG;
    ref.g.fillRect(0, 0, cw, ch);
    ref.g.globalAlpha = see * cut;
    ref.g.drawImage(one.c, 0, 0);
    const a = comp.g.getImageData(0, y0, cw, y1 - y0).data;
    const b = ref.g.getImageData(0, y0, cw, y1 - y0).data;
    differing = 0;
    maxDiff = 0;
    const bg = [0x2b, 0x3a, 0x78];
    for (let i = 0; i < a.length; i += 4) {
      const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
      const col = (i / 4) % cw;
      if (col >= edge - 2 && col <= edge + 1) {
        if (b[i] !== bg[0] || b[i + 1] !== bg[1] || b[i + 2] !== bg[2]) seamOn++;
        if (d > 8) seamOff++;
      }
      if (d > 2) {
        differing++;
        const px = (i / 4) % cw;
        const py = Math.floor(i / 4 / cw) + y0;
        box[0] = Math.min(box[0], px);
        box[1] = Math.min(box[1], py);
        box[2] = Math.max(box[2], px);
        box[3] = Math.max(box[3], py);
      }
      if (d > maxDiff) {
        maxDiff = d;
        at = (i / 4) % cw;
      }
    }
  }
  return { canvas: comp.c, y0, y1, differing, maxDiff, maxAt: at, edge, bLeft: bx - ax, aRight: winW, width: cw, box, ground: ground - ay, seam: `${seamOff}/${seamOn}` };
}

/** A meal layer's canvases laid on `g` (its window, device pixels) where they lie: the table's, then the held item's. */
function lay(g: CanvasRenderingContext2D, layer: MealLayer): void {
  if (layer.canvas.width && layer.canvas.height && layer.canvas.style.display !== "none") g.drawImage(layer.canvas, layer.at.table.x, layer.at.table.y);
  if (layer.hand.width && layer.hand.height && layer.hand.style.display !== "none") g.drawImage(layer.hand, layer.at.hand.x, layer.at.hand.y);
}

/** The two-window check: numbers for every DPR, layout and moment in `window.windows`; a few drawn large at `dpr` (default 1.25). */
function windows(): void {
  const report: Record<string, string> = {};
  for (const dpr of [1, 1.25, 1.5, 2]) {
    for (const layout of ["vv", "vc", "cv"] as Layout[]) {
      for (const mode of ["full", "pop", "fade", "see", "cut"] as Mode[]) {
        for (const strips of mode === "fade" || mode === "see" ? [true, false] : [true]) {
          const r = twoWindows(dpr, layout, mode, strips, false);
          report[`dpr ${dpr} ${layout} ${mode}${strips ? "" : " (whole table in both, as before)"}`] =
            `seam columns ${r.seam} px off · ${r.differing} px off (max ${r.maxDiff}${r.maxDiff > 2 ? ` at x ${r.maxAt}, in x ${r.box[0]}…${r.box[2]} y ${r.box[1]}…${r.box[3]} (ground ${r.ground}), shares meet at ${r.edge}, B's window from ${r.bLeft}, A's to ${r.aRight}` : ""})`;
        }
      }
    }
  }
  (window as unknown as { windows: Record<string, string> }).windows = report;
  // Drawn: with stand-in bodies (B's window on top, B reaching into A's share).
  const dpr = Number(q.get("dpr") ?? 1.25) || 1.25;
  const shots: { r: ReturnType<typeof twoWindows>; name: string }[] = [];
  for (const layout of ["vv", "vc"] as Layout[]) {
    for (const mode of ["fade", "see", "cut"] as Mode[]) shots.push({ r: twoWindows(dpr, layout, mode, true, true), name: `${layout} ${mode} · shares` });
  }
  shots.push({ r: twoWindows(dpr, "vv", "fade", false, true), name: "vv fade · whole table in both (before)" });
  shots.push({ r: twoWindows(dpr, "cv", "see", true, true), name: "cv see · shares" });
  const colW = Math.max(...shots.map((s) => s.r.width));
  const rowH = Math.max(...shots.map((s) => s.r.y1 - s.r.y0)) + 24;
  const W = colW * 2 + 16;
  const Hh = rowH * Math.ceil(shots.length / 2);
  canvas.width = W;
  canvas.height = Hh;
  canvas.style.width = `${W / devicePixelRatio}px`;
  canvas.style.height = `${Hh / devicePixelRatio}px`;
  ctx.fillStyle = "#9aa4b8";
  ctx.fillRect(0, 0, W, Hh);
  shots.forEach(({ r, name }, i) => {
    const x = (i % 2) * (colW + 16);
    const y = Math.floor(i / 2) * rowH;
    ctx.drawImage(r.canvas, 0, r.y0, r.width, r.y1 - r.y0, x, y + 22, r.width, r.y1 - r.y0);
    ctx.save();
    ctx.font = `${Math.round(14 * dpr)}px sans-serif`;
    ctx.fillStyle = "#1d2230";
    ctx.fillText(`dpr ${dpr} · ${name}`, x + 4, y + 16);
    // The windows' edges (red A's right, blue B's left), a tick above the picture.
    ctx.fillStyle = "#e33";
    ctx.fillRect(x + r.aRight - 1, y + 18, 2, 4);
    ctx.fillStyle = "#33e";
    ctx.fillRect(x + r.bLeft, y + 18, 2, 4);
    ctx.restore();
  });
}

/** The box of the pixels drawn on `g` (alpha over 0), device pixels; null when none is. */
function drawn(g: CanvasRenderingContext2D, w: number, h: number): { l: number; t: number; r: number; b: number } | null {
  const d = g.getImageData(0, 0, w, h).data;
  let l = w;
  let t = h;
  let r = -1;
  let b = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!d[(y * w + x) * 4 + 3]) continue;
      if (x < l) l = x;
      if (x > r) r = x;
      if (y < t) t = y;
      if (y > b) b = y;
    }
  }
  return r < 0 ? null : { l, t, r: r + 1, b: b + 1 };
}

/**
 * Does the meal layer's canvas hold all that is drawn? Every meal, dish and
 * layout, through the pop-in (its overshoot), the steam's rise, the meal and
 * the fade, with cups on the table and in hand, drawn with no box at all
 * (shape by shape, one pixel a screen pixel) and compared with mealBox. And
 * every held item at every angle, full and empty, with steam and a bite:
 * how far it reaches from the hand, against the layer's square.
 */
function bounds(): void {
  const out: Record<string, string> = {};
  const W = 1600;
  const Hc = 1000;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = Hc;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  // No getTransform: drawTable fades shape by shape, with no scratch canvas (and no box).
  Object.defineProperty(g, "getTransform", { value: undefined });
  const H = 500;
  let worst = 0;
  for (const meal of MEALS) {
    for (const dish of DISHES[meal]) {
      for (const places of [["vrm"], ["vrm", "vrm"], ["vrm", "cat"], ["cat", "vrm"]] as Place[][]) {
        const t = table(meal, dish, places, 800, 900, H);
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, W, Hc);
        const ms = t.seconds * 1000;
        const times: number[] = [];
        for (let f = 1; f <= 40; f++) times.push(t.start + f * 15);
        for (let f = 0; f <= 32; f++) times.push(t.start + 600 + f * 100);
        for (const p of [0.3, 0.5, 0.7, 0.95]) times.push(t.start + ms * p);
        for (let f = 1; f <= 10; f++) times.push(t.start + ms - f * 50);
        for (const now of times) {
          drawTable(g, t, { x: 0, y: 0 }, 1, now, places.map(() => null));
          drawTable(g, t, { x: 0, y: 0 }, 1, now, places.map((p) => (p === "vrm" ? mealDishes(meal, t.start).cup : "treat")));
        }
        const box = mealBox(t);
        const d = drawn(g, W, Hc);
        const name = `${meal} ${dish} ${places.join("+")}`;
        if (!d) {
          out[name] = "nothing drawn?";
          continue;
        }
        const over = Math.max(box.left - d.l, d.r - box.right, box.top - d.t, d.b - box.bottom, 0);
        const room = Math.min(d.l - box.left, box.right - d.r, d.t - box.top, box.bottom - d.b);
        worst = Math.max(worst, over);
        out[name] = `${over > 0 ? "OVER" : "ok"} · drawn x ${d.l}…${d.r} y ${d.t}…${d.b} · box x ${box.left.toFixed(1)}…${box.right.toFixed(1)} y ${box.top.toFixed(1)}…${box.bottom.toFixed(1)} · ${over > 0 ? `over by ${over.toFixed(1)} px` : `room ${room.toFixed(1)} px`}`;
      }
    }
  }
  out["table: most over"] = `${worst.toFixed(1)} px`;
  // Held items: drawn at (S, S), her height `size`; how far from her hand.
  const S = 420;
  const hc = document.createElement("canvas");
  hc.width = S * 2;
  hc.height = S * 2;
  const hg = hc.getContext("2d", { willReadFrequently: true })!;
  const items: [HandItem, "vrm" | "cat"][] = [["cup", "vrm"], ["mug", "vrm"], ["teacup", "vrm"], ["fork", "vrm"], ["spoon", "vrm"], ["chopsticks", "vrm"], ["treat", "vrm"], ["treat", "cat"]];
  for (const size of [1000, 300]) {
    for (const [item, holder] of items) {
      hg.setTransform(1, 0, 0, 1, 0, 0);
      hg.clearRect(0, 0, S * 2, S * 2);
      for (const meal of MEALS) {
        for (const fill of [0, 0.4, 0.75, 1]) {
          for (let a = 0; a < 32; a++) {
            for (let n = 0; n < 16; n++) {
              const start = startFor(meal, DISHES[meal][n % 3]);
              drawHeldItem(hg, { item, meal, at: { x: S, y: S }, angle: (a * Math.PI) / 16, size, fill, start, holder }, EPOCH + n * 200);
            }
          }
        }
      }
      const d = hg.getImageData(0, 0, S * 2, S * 2).data;
      let far = 0;
      for (let y = 0; y < S * 2; y++) {
        for (let x = 0; x < S * 2; x++) {
          if (!d[(y * S * 2 + x) * 4 + 3]) continue;
          // The pixel's farthest corner from the hand, along x or y (the canvas is a square round it).
          far = Math.max(far, Math.abs(x + 0.5 - S) + 0.5, Math.abs(y + 0.5 - S) + 0.5);
        }
      }
      const reach = heldReachOf(item, holder, size);
      out[`held ${item} (${holder}) at size ${size}`] = `${far > reach ? "OVER" : "ok"} · reaches ${far.toFixed(1)} px (${(far / size).toFixed(4)} of her height) · the layer's square ±${reach.toFixed(1)} px`;
    }
  }
  (window as unknown as { bounds: Record<string, string> }).bounds = out;
}

/** The half side of the held item's square in the meal layer, CSS px (its canvas's size, read back from a layer). */
function heldReachOf(item: HandItem, holder: "vrm" | "cat", size: number): number {
  const layer = createMealLayer(document.createElement("div"));
  layer.resize(4000, 4000, 1);
  layer.draw(null, { x: 0, y: 0 }, 1, EPOCH, [], [{ item, meal: "cafe", at: { x: 2000, y: 2000 }, angle: 0, size, fill: 1, holder }]);
  const reach = 2000 - layer.at.hand.x;
  layer.destroy();
  return reach;
}

/**
 * A real meal layer in the page (its canvases where they lie, by CSS) over a
 * stand-in window, and below it a whole-window canvas drawn the plain way:
 * for a screenshot to compare, pixel for pixel. `window.dom` says where each
 * lies (CSS px). Her share of a two-woman table, a cup in her hand.
 */
function dom(): void {
  const dpr = devicePixelRatio || 1;
  const mode = q.get("mode") ?? "full";
  canvas.style.display = "none";
  const winW = Math.round(420 * dpr);
  const winH = Math.round(600 * dpr);
  const H = Math.round(560 * dpr);
  const ox = -2133 + Number(q.get("shift") ?? 0);
  const oy = -777 + Number(q.get("shift") ?? 0);
  const fa = -2133 + winW * 0.55;
  const t = makeMealTable("dessert", ["vrm", "vrm"], [fa, fa + 0.44 * H], -777 + Math.round(winH * 0.9), H, startFor("dessert", "shortcake"), SECONDS);
  const ms = t.seconds * 1000;
  const now = mode === "fade" ? t.start + ms - 300 : mode === "pop" ? t.start + 150 : t.start + ms * 0.3;
  const held: (HandItem | null)[] = ["cup", null];
  const hx = Number(q.get("hx") ?? 37.3);
  const own: HeldItem[] = [{ item: "cup", meal: "dessert", at: { x: (fa - ox) / dpr + hx, y: (t.ground - oy) / dpr - 0.5 * H / dpr - 21.7 + hx / 3 }, angle: 0.35, size: H / dpr, fill: drinkLeft(t, now), holder: "vrm" }];
  // Each window at whole device pixels: CSS px of a multiple of 4 (1.25 × 4, 1.5 × 4 are whole).
  const gap = Math.ceil(winH / dpr / 4) * 4 + 20;
  const mk = (top: number): HTMLDivElement => {
    const d = document.createElement("div");
    d.style.cssText = `position:absolute;left:0;top:${top}px;width:${winW / dpr}px;height:${winH / dpr}px;background:${BG};overflow:hidden`;
    document.body.append(d);
    return d;
  };
  const a = mk(0);
  const layer = createMealLayer(a);
  layer.resize(winW / dpr, winH / dpr, dpr);
  layer.draw(t, { x: ox, y: oy }, dpr, now, held, own, 0);
  const b = mk(gap);
  const plain = document.createElement("canvas");
  plain.width = winW;
  plain.height = winH;
  plain.style.cssText = `position:absolute;left:0;top:0;width:${winW / dpr}px;height:${winH / dpr}px`;
  b.append(plain);
  const g = plain.getContext("2d")!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawTable(g, t, { x: ox, y: oy }, dpr, now, held, 0);
  drawHeldItem(g, own[0], now);
  (window as unknown as { domLayer: MealLayer }).domLayer = layer;
  (window as unknown as { dom: object }).dom = {
    dpr,
    a: { x: 0, y: 0, width: winW / dpr, height: winH / dpr },
    b: { x: 0, y: gap, width: winW / dpr, height: winH / dpr },
    table: { ...layer.at.table, w: layer.canvas.width, h: layer.canvas.height },
    hand: { ...layer.at.hand, w: layer.hand.width, h: layer.hand.height },
  };
}

if (view === "closeup") closeup();
else if (view === "bench") bench();
else if (view === "windows") windows();
else if (view === "bounds") bounds();
else if (view === "dom") dom();
else sheet();
(window as unknown as { ready: boolean }).ready = true;
