// The meal art (0.1.62, meal/art.ts and the drawing helpers in
// meal/geometry.ts): drawTable and drawHeldItem never throw, whatever they
// are given; nothing shows before a meal starts or after it ends; what a
// diner holds is left off the table; the same inputs draw the same picture;
// the layout helpers keep every place setting on the table; each window
// draws only its own share of a table (no pixel twice, none missed); a fade
// is one picture, laid on at its opacity; the meal layer's table canvas is
// just the table's box and is repainted only when its picture changes, the
// held item's only while held, both let go when the meal ends; and a cup or
// treat in a hand holds what it held on the table (mealdraw.ts).

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");

/** Bundles a source file and imports it. */
async function load(path) {
  const result = await build({
    entryPoints: [fileURLToPath(new URL(path, import.meta.url))],
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    write: false,
    logLevel: "silent",
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
}

const { drawTable, drawHeldItem, createMealLayer } = await load("../src/meal/art.ts");
const G = await load("../src/meal/geometry.ts");
const { MEALS, FEED_AT } = await load("../src/types.ts");
const { heldItem } = await load("../src/mealdraw.ts");

const DISHES = {
  cafe: ["croissant", "macarons", "pancakes"],
  meal: ["omurice", "bento", "pasta"],
  dessert: ["shortcake", "parfait", "pudding"],
};
const ITEMS = ["cup", "mug", "teacup", "fork", "spoon", "chopsticks", "treat"];
const LAYOUTS = [["vrm"], ["vrm", "vrm"], ["vrm", "cat"], ["cat", "vrm"]];
const EPOCH = 1_766_000_000_000;
const SECONDS = 40;

/** A start whose meal serves `dish`. */
function startFor(meal, dish) {
  for (let n = 0; n < 5000; n++) {
    const start = EPOCH + n * 1000;
    if (G.mealDishes(meal, start).dish === dish) return start;
  }
  throw new Error(`no start serves ${dish}`);
}

function table(meal, dish, places, over = {}) {
  const scale = 300;
  const cx = 800;
  const spots = G.mealSpots(cx, places, scale);
  return { ...G.makeMealTable(meal, places, spots, 900, scale, startFor(meal, dish), SECONDS), ...over };
}

/**
 * A 2D context that records every call and property set, and keeps its
 * state on save and restore like a browser. Like a browser it throws on a
 * negative arc or ellipse radius. Without `canvas` a fade is drawn shape by
 * shape; with one ({ width, height }) drawTable fades on a scratch canvas
 * (OffscreenCanvas below), and getTransform gives `matrix`. `strict` also
 * fails on any argument that is not a finite number where a number is due.
 */
function fakeContext({ record = true, strict = true, canvas, matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } } = {}) {
  const calls = [];
  let state = { globalAlpha: 1, lineWidth: 1, fillStyle: "#000", strokeStyle: "#000", lineJoin: "miter", lineCap: "butt", globalCompositeOperation: "source-over" };
  const stack = [];
  const counts = { save: 0, restore: 0, draws: 0, depth: 0, maxDepth: 0 };
  const radii = { arc: [2], ellipse: [2, 3] };
  const ctx = new Proxy(
    {},
    {
      get(_, name) {
        if (name === "canvas") return canvas;
        if (name === "getTransform") return canvas ? () => ({ ...matrix }) : undefined;
        if (name in state) return state[name];
        if (typeof name !== "string") return undefined;
        return (...args) => {
          if (radii[name]) for (const i of radii[name]) if (args[i] < 0) throw new RangeError(`${name}: negative radius ${args[i]}`);
          if (name === "createLinearGradient" || name === "createRadialGradient" || name === "createPattern") throw new Error(`${name} is not used: nothing allocated per frame`);
          if (strict) for (const a of args) if (typeof a === "number" && !Number.isFinite(a)) throw new TypeError(`${name}: non-finite argument ${a}`);
          if (name === "save") (counts.save++, counts.depth++, (counts.maxDepth = Math.max(counts.maxDepth, counts.depth)), stack.push({ ...state }));
          if (name === "restore") (counts.restore++, counts.depth--, (state = stack.pop() ?? state));
          if (name === "fill" || name === "stroke" || name === "fillRect" || name === "drawImage") counts.draws++;
          if (record) calls.push([name, ...args]);
        };
      },
      set(_, name, value) {
        if (strict && name !== "fillStyle" && name !== "strokeStyle" && typeof value === "number" && !Number.isFinite(value)) throw new TypeError(`${String(name)} = ${value}`);
        state[name] = value;
        if (record) calls.push(["=", name, value]);
        return true;
      },
    },
  );
  return { ctx, calls, counts, get state() { return state; } };
}

/** OffscreenCanvas for drawTable's fade scratch: each one made is kept, with its recording context. */
const scratches = [];
globalThis.OffscreenCanvas = class {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.fake = fakeContext();
    scratches.push(this);
  }
  getContext() {
    return this.fake.ctx;
  }
};

const timesFor = (t) => {
  const ms = t.seconds * 1000;
  return [t.start - 1000, t.start, t.start + 1, t.start + 120, t.start + 300, t.start + 700, t.start + ms * 0.25, t.start + ms * 0.5, t.start + ms * 0.9, t.start + ms - 300, t.start + ms - 1, t.start + ms, t.start + ms + 1, t.start + ms + 5000];
};
const HELD = [[], [null, null], ["cup", "fork"], ["teacup", "spoon"], ["mug", "chopsticks"], ["fork", "treat"], ["treat", "cup"], ["spoon", "mug"], ["chopsticks", null], [null, "treat"]];
const PLACES = [undefined, 0, 1, 2, -1, 0.5, NaN];

test("drawTable never throws for every meal, dish, layout, moment, share and what they hold, and keeps save/restore balanced", () => {
  let drawn = 0;
  for (const meal of MEALS) {
    for (const dish of DISHES[meal]) {
      for (const places of LAYOUTS) {
        const t = table(meal, dish, places);
        assert.equal(G.mealDishes(meal, t.start).dish, dish);
        for (const now of timesFor(t)) {
          for (const held of HELD) {
            for (const place of held.length === 2 ? PLACES : [undefined]) {
              for (const canvas of place === 0 || place === undefined ? [undefined, { width: 900, height: 1200 }] : [undefined]) {
                const { ctx, counts } = fakeContext({ record: false, canvas, matrix: { a: 1.25, b: 0, c: 0, d: 1.25, e: 0, f: 0 } });
                drawTable(ctx, t, { x: 120, y: 40 }, 1.25, now, held, place);
                assert.equal(counts.save, counts.restore, `${meal}/${dish}/${places}: save and restore pair up`);
                assert.equal(counts.depth, 0);
                if (counts.draws) drawn++;
              }
            }
          }
        }
      }
    }
  }
  assert.ok(drawn > 1000, `drew ${drawn} tables`);
});

test("nothing is drawn before the start or after the end, or for a table that never runs", () => {
  for (const places of LAYOUTS) {
    const t = table("dessert", "parfait", places);
    const ms = t.seconds * 1000;
    for (const now of [t.start - 60_000, t.start - 1, t.start, t.start + ms, t.start + ms + 1, t.start + ms + 60_000]) {
      const { ctx, calls } = fakeContext();
      drawTable(ctx, t, { x: 0, y: 0 }, 1, now, []);
      assert.deepEqual(calls, [], `${places} at ${now - t.start} ms`);
    }
    for (const seconds of [0, -5, NaN]) {
      const { ctx, calls } = fakeContext();
      drawTable(ctx, { ...t, seconds }, { x: 0, y: 0 }, 1, t.start + 1000, []);
      assert.deepEqual(calls, [], `seconds ${seconds}`);
    }
    // And something is, during it.
    const { ctx, counts } = fakeContext();
    drawTable(ctx, t, { x: 0, y: 0 }, 1, t.start + ms / 2, []);
    assert.ok(counts.draws > 50);
  }
});

test("odd inputs never throw (and NaN or no size draws nothing)", () => {
  const t = table("cafe", "croissant", ["vrm", "cat"]);
  const now = t.start + 10_000;
  const odd = [
    { scale: NaN }, { scale: 0 }, { scale: -300 }, { scale: Infinity }, { x: NaN }, { ground: NaN }, { start: NaN }, { seconds: Infinity },
    { width: NaN }, { width: 0 }, { width: -10 }, { places: [] }, { places: ["cat"] }, { places: ["cat", "cat"] }, { places: ["vrm", "vrm", "vrm"] },
    { places: ["vrm", "cat", "vrm", "cat", "vrm"] }, { meal: "brunch" }, { places: undefined },
  ];
  for (const over of odd) {
    const bad = { ...t, ...over };
    for (const ratio of [1, 0, -1, NaN, Infinity, 1e-9]) {
      for (const origin of [{ x: 0, y: 0 }, { x: NaN, y: 0 }, { x: 1e7, y: -1e7 }]) {
        for (const held of [[], ["cup"], [undefined, "treat"], null, undefined, ["bogus", 7]]) {
          // Not strict: a browser ignores non-finite arguments; only throwing matters here.
          const { ctx, counts } = fakeContext({ record: false, strict: false });
          drawTable(ctx, bad, origin, ratio, now, held);
          assert.equal(counts.save, counts.restore);
        }
      }
    }
  }
  for (const over of [{ scale: NaN }, { scale: 0 }, { scale: -1 }, { x: NaN }, { ground: NaN }, { places: [] }]) {
    const { ctx, calls } = fakeContext({ strict: false });
    drawTable(ctx, { ...t, ...over }, { x: 0, y: 0 }, 1, now, []);
    assert.deepEqual(calls, [], JSON.stringify(over));
  }
  for (const now2 of [NaN, Infinity]) {
    const { ctx, calls } = fakeContext({ strict: false });
    drawTable(ctx, t, { x: 0, y: 0 }, 1, now2, []);
    assert.deepEqual(calls, []);
  }
  {
    const { ctx, calls } = fakeContext({ strict: false });
    drawTable(ctx, t, { x: NaN, y: 0 }, 1, now, []);
    assert.deepEqual(calls, [], "no origin, nothing drawn");
  }
  // A bad ratio falls back to 1 and still draws, finite all the way.
  for (const ratio of [0, -2, NaN]) {
    const { ctx, counts } = fakeContext({ record: false });
    drawTable(ctx, t, { x: 0, y: 0 }, ratio, now, []);
    assert.ok(counts.draws > 50);
  }
});

test("screen pixels map to CSS pixels as (screen - origin) / ratio", () => {
  const t = table("meal", "pasta", ["vrm"]);
  const { ctx, calls } = fakeContext();
  drawTable(ctx, t, { x: 100, y: 50 }, 2, t.start + 10_000, []);
  const moves = calls.filter((c) => c[0] === "translate" || c[0] === "scale").slice(0, 2);
  assert.deepEqual(moves, [["translate", -50, -25], ["scale", 0.5, 0.5]]);
});

/** The fill colours a drawing used. */
const fills = (calls) => new Set(calls.filter((c) => c[0] === "=" && c[1] === "fillStyle").map((c) => c[2]));
/** Whether an ellipse was drawn centred on (x, y). */
const ellipseAt = (calls, x, y) => calls.some((c) => c[0] === "ellipse" && Math.abs(c[1] - x) < 0.01 && Math.abs(c[2] - y) < 0.01);

test("what a diner holds is left off the table: her cup (not its saucer), her fork, Kuro's treat (not its plate)", () => {
  const now = (t) => t.start + 4000;
  // A latte in a cup: its surface colour shows only while the cup is on the table.
  for (const places of [["vrm"], ["vrm", "cat"], ["cat", "vrm"]]) {
    const t = table("cafe", "croissant", places);
    const i = places.indexOf("vrm");
    const held = [null, null];
    const free = fakeContext();
    drawTable(free.ctx, t, { x: 0, y: 0 }, 1, now(t), held);
    held[i] = "cup";
    const cup = fakeContext();
    drawTable(cup.ctx, t, { x: 0, y: 0 }, 1, now(t), held);
    const latte = "#d6a273";
    assert.ok(fills(free.calls).has(latte), "the latte is on the table");
    assert.ok(!fills(cup.calls).has(latte), "the cup is in her hand");
    // The saucer stays where the cup stood.
    const spot = G.placeSetting(t, i).cup;
    assert.ok(ellipseAt(free.calls, spot.x, spot.y) && ellipseAt(cup.calls, spot.x, spot.y), "the saucer stays");
    // Her fork: the only silver on this table.
    held[i] = "fork";
    const fork = fakeContext();
    drawTable(fork.ctx, t, { x: 0, y: 0 }, 1, now(t), held);
    const silver = "#e9ecf3";
    assert.ok(fills(free.calls).has(silver) && !fills(fork.calls).has(silver), "the fork is in her hand");
    assert.ok(fills(fork.calls).has(latte), "and her cup is still on the table");
  }
  // Chopsticks (bento) and a spoon (pudding) leave too.
  for (const [meal, dish, item, colour] of [["meal", "bento", "chopsticks", "#e77f95"], ["dessert", "pudding", "spoon", "#e9ecf3"]]) {
    const t = table(meal, dish, ["vrm", "vrm"]);
    const both = fakeContext();
    drawTable(both.ctx, t, { x: 0, y: 0 }, 1, now(t), []);
    const one = fakeContext();
    drawTable(one.ctx, t, { x: 0, y: 0 }, 1, now(t), [item, null]);
    const gone = fakeContext();
    drawTable(gone.ctx, t, { x: 0, y: 0 }, 1, now(t), [item, item]);
    const strokes = (calls) => calls.filter((c) => c[0] === "=" && (c[1] === "fillStyle" || c[1] === "strokeStyle") && c[2] === colour).length;
    assert.ok(strokes(both.calls) > strokes(one.calls) && strokes(one.calls) > strokes(gone.calls), `${item}: one per diner leaves`);
    assert.equal(strokes(gone.calls), 0, `${item}: none left on the table`);
  }
  // Kuro's treat: the fish leaves her plate, the plate stays.
  const t = table("dessert", "shortcake", ["vrm", "cat"]);
  const fish = "#f3b15a";
  const plate = "#fde1e8";
  const on = fakeContext();
  drawTable(on.ctx, t, { x: 0, y: 0 }, 1, now(t), [null, null]);
  const off = fakeContext();
  drawTable(off.ctx, t, { x: 0, y: 0 }, 1, now(t), [null, "treat"]);
  assert.ok(fills(on.calls).has(fish) && !fills(off.calls).has(fish), "the treat is in her paws");
  assert.ok(fills(off.calls).has(plate), "its plate stays");
});

test("the same inputs draw the same picture, and the food goes as the meal goes", () => {
  for (const meal of MEALS) {
    for (const dish of DISHES[meal]) {
      for (const places of LAYOUTS) {
        const t = table(meal, dish, places);
        for (const now of [t.start + 200, t.start + 9000, t.start + 33_000]) {
          const a = fakeContext();
          const b = fakeContext();
          drawTable(a.ctx, t, { x: 10, y: 20 }, 1.5, now, ["cup", null]);
          drawTable(b.ctx, { ...t, places: [...t.places] }, { x: 10, y: 20 }, 1.5, now, ["cup", null]);
          assert.deepEqual(a.calls, b.calls, `${dish} ${places}`);
        }
        // The plate at the start differs from the plate at the end.
        const start = fakeContext();
        const end = fakeContext();
        drawTable(start.ctx, t, { x: 0, y: 0 }, 1, t.start + 1000, []);
        drawTable(end.ctx, t, { x: 0, y: 0 }, 1, t.start + t.seconds * 1000 - 800, []);
        assert.ok(start.counts.draws > end.counts.draws, `${dish}: less on the table at the end (${start.counts.draws} → ${end.counts.draws})`);
      }
    }
  }
});

test("drawHeldItem never throws, draws nothing without a size or a place, and is deterministic", () => {
  const angles = [0, 0.4, -0.7, Math.PI / 2, -Math.PI / 2, Math.PI, Math.PI - 0.3, -2.5, 7, 1e9, NaN, Infinity];
  const fillsTo = [1, 0.75, 0.5, 0.2, 0, -1, 2, NaN];
  for (const item of [...ITEMS, "bogus"]) {
    for (const meal of [...MEALS, "brunch"]) {
      for (const angle of angles) {
        for (const fill of fillsTo) {
          const held = { item, meal, at: { x: 50, y: 60 }, angle, size: 320, fill };
          const a = fakeContext({ strict: false });
          drawHeldItem(a.ctx, held, EPOCH + 1234);
          assert.equal(a.counts.save, a.counts.restore);
          const b = fakeContext({ strict: false });
          drawHeldItem(b.ctx, held, EPOCH + 1234);
          assert.deepEqual(a.calls, b.calls);
        }
      }
    }
  }
  for (const odd of [{ size: 0 }, { size: -3 }, { size: NaN }, { at: { x: NaN, y: 0 } }, { at: { x: 0, y: Infinity } }, { at: null }]) {
    const { ctx, calls } = fakeContext({ strict: false });
    drawHeldItem(ctx, { item: "cup", meal: "cafe", at: { x: 1, y: 1 }, angle: 0, size: 300, fill: 1, ...odd }, EPOCH);
    assert.deepEqual(calls, [], JSON.stringify(odd));
  }
  // Valid input: every argument finite.
  for (const item of ITEMS) {
    for (const angle of [0, 1, -1, 3, -3]) {
      const { ctx, counts } = fakeContext({ record: false });
      drawHeldItem(ctx, { item, meal: "meal", at: { x: 10, y: 10 }, angle, size: 300, fill: 0.8 }, EPOCH);
      assert.ok(counts.draws > 3, item);
    }
  }
});

test("a held fork, spoon or chopsticks carries a bite only when full; a cup's drink goes down; the treat is nibbled away", () => {
  const draw = (item, fill, meal = "meal") => {
    const f = fakeContext();
    drawHeldItem(f.ctx, { item, meal, at: { x: 0, y: 0 }, angle: 0.3, size: 300, fill }, EPOCH);
    return f;
  };
  for (const item of ["fork", "spoon", "chopsticks"]) {
    assert.ok(draw(item, 1).counts.draws > draw(item, 0).counts.draws, `${item}: a bite on it`);
    assert.deepEqual(draw(item, 0.4).calls, draw(item, 0).calls, `${item}: bare at 0.4`);
  }
  // A green tea in a mug at a meal: its colour shows while there is some.
  assert.ok(fills(draw("mug", 1).calls).has("#a8c45e"));
  assert.ok(!fills(draw("mug", 0).calls).has("#a8c45e"));
  // Cocoa in a mug at a café.
  assert.ok(fills(draw("mug", 1, "cafe").calls).has("#87492f"));
  // Kuro's treat: gone at 0, smaller as it goes (fewer things showing).
  assert.equal(draw("treat", 0).counts.draws, 0);
  assert.ok(draw("treat", 1).counts.draws > 0);
  assert.ok(fills(draw("treat", 0.5).calls).has("#f3b15a"));
});

test("geometry: the table pops in and fades out at its ends", () => {
  const t = table("cafe", "croissant", ["vrm"]);
  const ms = t.seconds * 1000;
  assert.equal(G.mealAlpha(t, t.start - 1), 0);
  assert.equal(G.mealAlpha(t, t.start), 0);
  assert.ok(G.mealAlpha(t, t.start + 100) > 0 && G.mealAlpha(t, t.start + 100) < 1);
  assert.equal(G.mealAlpha(t, t.start + G.MEAL_POP_IN * 1000), 1);
  assert.equal(G.mealAlpha(t, t.start + ms / 2), 1);
  assert.ok(Math.abs(G.mealAlpha(t, t.start + ms - G.MEAL_FADE_OUT * 500) - 0.5) < 1e-9);
  assert.equal(G.mealAlpha(t, t.start + ms), 0);
  assert.equal(G.mealAlpha(t, t.start + ms + 1), 0);
  for (const bad of [{ seconds: 0 }, { seconds: -1 }, { seconds: NaN }, { start: NaN }]) assert.equal(G.mealAlpha({ ...t, ...bad }, t.start + 1000), 0);
  assert.equal(G.mealAlpha(t, NaN), 0);
  // Never above 1, never below 0, through the whole meal.
  for (let k = -10; k <= ms + 10; k += 37) {
    const a = G.mealAlpha(t, t.start + k);
    assert.ok(a >= 0 && a <= 1);
  }
  // The pop: 0.85 at the start, a little overshoot, then 1.
  assert.ok(Math.abs(G.mealPop(t, t.start) - 0.85) < 1e-9);
  assert.ok(Math.abs(G.mealPop(t, t.start - 500) - 0.85) < 1e-9);
  assert.equal(G.mealPop(t, t.start + G.MEAL_POP_IN * 1000), 1);
  assert.equal(G.mealPop(t, t.start + ms), 1);
  assert.equal(G.mealPop(t, NaN), 1);
  let top = 0;
  for (let k = 0; k <= 500; k += 5) top = Math.max(top, G.mealPop(t, t.start + k));
  assert.ok(top > 1 && top < 1.05, `overshoot ${top}`);
});

test("geometry: every place setting stands on the table top, cups outside, Kuro's saucer under her and her treat toward the table", () => {
  for (const meal of MEALS) {
    for (const dish of DISHES[meal]) {
      for (const places of LAYOUTS) {
        const t = table(meal, dish, places);
        const top = G.tableTop(t);
        const ry = G.tableDepth(t);
        const rx = t.width / 2;
        assert.ok(ry > 0 && ry < rx, "a flat ellipse");
        places.forEach((p, i) => {
          const s = G.placeSetting(t, i);
          const x = G.placeX(t, i);
          if (p === "cat") {
            assert.equal(s.cup.y, t.ground);
            assert.equal(s.cup.x, x + G.catSide(t, i) * G.SETTING.saucerDx * t.scale);
            assert.ok(Math.abs(s.cup.x - x) < 0.01 * t.scale, "the saucer right under her");
            assert.ok(Math.abs(s.plate.x - t.x) < Math.abs(x - t.x), "the treat toward the table");
            assert.deepEqual(s.utensil, s.plate);
            return;
          }
          for (const [name, pt, margin] of [["plate", s.plate, 0.55], ["cup", s.cup, 0.75], ["utensil", s.utensil, 0.8]]) {
            const k = ((pt.x - t.x) / rx) ** 2 + ((pt.y - top) / ry) ** 2;
            assert.ok(k < margin, `${dish} ${places} ${name} on the table (${k.toFixed(2)})`);
          }
          assert.equal(s.plate.x, x);
          assert.ok(s.plate.y > top, "the plate in front");
          const side = G.settingSide(t, i);
          assert.equal(Math.sign(s.cup.x - x), side);
          if (places.filter((q) => q === "vrm").length === 2) assert.equal(side, x < t.x ? -1 : 1, "cups on the outer sides");
          else assert.equal(side, 1);
          if (G.mealDishes(meal, t.start).utensil === "chopsticks") assert.ok(s.utensil.y > s.plate.y && s.utensil.x === x, "chopsticks in front");
          else assert.equal(Math.sign(s.utensil.x - x), -side, "fork or spoon the other side");
        });
        assert.equal(G.catSide(t, places.indexOf("cat")), places[0] === "cat" ? -1 : 1);
      }
    }
  }
  // The depth grows with the scale and the width.
  const one = table("cafe", "croissant", ["vrm"]);
  const two = table("cafe", "croissant", ["vrm", "vrm"]);
  assert.ok(G.tableDepth(two) > G.tableDepth(one));
  assert.ok(Math.abs(G.tableDepth({ ...one, scale: one.scale * 2, width: one.width * 2 }) - 2 * G.tableDepth(one)) < 1e-9);
});

test("geometry: a held cup holds this meal's drink and a held fork carries this meal's food", () => {
  assert.equal(G.heldDrink("cafe", "cup"), "latte");
  assert.equal(G.heldDrink("cafe", "teacup"), "tea");
  assert.equal(G.heldDrink("cafe", "mug"), "cocoa");
  assert.equal(G.heldDrink("meal", "mug"), "greenTea");
  assert.equal(G.heldDrink("meal", "cup"), "tea");
  assert.equal(G.heldDrink("dessert", "teacup"), "tea");
  assert.equal(G.heldDrink("dessert", "cup"), "latte");
  assert.equal(G.heldDrink("dessert", "mug"), "tea", "not served: tea");
  assert.equal(G.heldDish("meal", "chopsticks"), "bento");
  assert.equal(G.heldDish("meal", "spoon"), "omurice");
  assert.equal(G.heldDish("meal", "fork"), "pasta");
  assert.equal(G.heldDish("dessert", "fork"), "shortcake");
  assert.equal(G.heldDish("dessert", "spoon"), "parfait");
  assert.equal(G.heldDish("cafe", "fork"), "croissant");
  assert.equal(G.heldDish("cafe", "chopsticks"), "croissant", "not served: the meal's first dish");
  // Whatever is served, a held cup or utensil matches what the table serves.
  for (const meal of MEALS) {
    for (const dish of DISHES[meal]) {
      const d = G.mealDishes(meal, startFor(meal, dish));
      assert.equal(G.heldDrink(meal, d.cup), d.drink, `${dish}: the cup in her hand holds what the table serves`);
      assert.ok(DISHES[meal].includes(G.heldDish(meal, d.utensil)));
    }
  }
});

// --- Each window's share, fades, shared levels and sizes (0.1.62 review) -------

test("geometry: each window's share of a table: whole screen pixels, side by side, every pixel in exactly one", () => {
  for (const places of LAYOUTS) {
    for (const scale of [137, 300, 701.3, 1120]) {
      for (const cx of [-2133.37, 0, 801.5, 3840.25]) {
        const t = G.makeMealTable("cafe", places, G.mealSpots(cx, places, scale), 900, scale, EPOCH, 40);
        const strips = places.map((_, i) => G.placeStrip(t, i));
        assert.equal(strips[0].left, -Infinity, "open at the left end");
        assert.equal(strips.at(-1).right, Infinity, "open at the right end");
        strips.forEach((s, i) => {
          if (i > 0) {
            assert.ok(Number.isInteger(s.left), `a whole screen pixel (${s.left})`);
            assert.equal(s.left, strips[i - 1].right, "side by side: no gap, no overlap");
          }
          assert.ok(s.left < G.placeX(t, i) && G.placeX(t, i) < s.right, "her own spot is in her share");
        });
        // Every pixel column across the table and its things (x covers [x, x + 1)) is in exactly one share.
        for (let x = Math.floor(t.x - scale); x <= Math.ceil(t.x + scale); x++) {
          assert.equal(strips.filter((s) => s.left <= x && x + 1 <= s.right).length, 1, `${places} pixel ${x}`);
        }
      }
    }
  }
  // Not this table's place (or no place): all of it.
  const t = table("cafe", "croissant", ["vrm", "vrm"]);
  for (const i of [-1, 2, 0.5, NaN, undefined]) assert.deepEqual(G.placeStrip(t, i), { left: -Infinity, right: Infinity });
  assert.deepEqual(G.placeStrip(table("cafe", "croissant", ["vrm"]), 0), { left: -Infinity, right: Infinity });
});

test("drawTable with a place clips to that share before drawing anything, on its whole-pixel edges", () => {
  for (const places of [["vrm", "vrm"], ["vrm", "cat"], ["cat", "vrm"]]) {
    const t = table("dessert", "shortcake", places);
    const now = t.start + 10_000;
    const whole = fakeContext();
    drawTable(whole.ctx, t, { x: 0, y: 0 }, 1, now, []);
    const clips = (calls) => calls.filter((c) => c[0] === "clip").length;
    for (const i of [0, 1]) {
      const share = fakeContext();
      drawTable(share.ctx, t, { x: 0, y: 0 }, 1, now, [], i);
      assert.equal(clips(share.calls), clips(whole.calls) + 1, "one clip more: the share");
      const at = share.calls.findIndex((c) => c[0] === "rect");
      assert.equal(share.calls[at + 1][0], "clip");
      assert.ok(share.calls.slice(0, at).every((c) => !["fill", "stroke", "drawImage", "fillRect"].includes(c[0])), "before anything is drawn");
      const [, x, , w] = share.calls[at];
      const s = G.placeStrip(t, i);
      if (i === 0) {
        assert.ok(x < t.x - 1e5);
        assert.equal(x + w, s.right);
      } else {
        assert.equal(x, s.left);
        assert.ok(x + w > t.x + 1e5);
      }
      assert.ok(share.counts.draws > 30, "and her share is drawn");
    }
  }
});

test("a fading table is laid on as one picture: drawTable through a scratch the size of its share, let go once it shows whole", () => {
  const t = table("dessert", "shortcake", ["vrm", "vrm"]);
  const canvas = { width: 2000, height: 1600 };
  const matrix = { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 };
  const now = t.start + t.seconds * 1000 - 300;
  const alpha = G.mealAlpha(t, now);
  assert.ok(alpha > 0.4 && alpha < 0.6);
  // Let go of any scratch from before: a table showing whole.
  drawTable(fakeContext().ctx, t, { x: 0, y: 0 }, 2, t.start + 10_000, []);
  const made = scratches.length;
  const main = fakeContext({ canvas, matrix });
  drawTable(main.ctx, t, { x: 0, y: 0 }, 2, now, [], 0);
  assert.equal(scratches.length, made + 1, "a scratch");
  const s = scratches.at(-1);
  const images = main.calls.filter((c) => c[0] === "drawImage");
  assert.equal(images.length, 1, "laid on once");
  assert.equal(main.counts.draws, 1, "the table itself is drawn on the scratch");
  const [, img, x, y] = images[0];
  assert.equal(img, s);
  assert.ok(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0);
  assert.ok(main.calls.some((c) => c[0] === "=" && c[1] === "globalAlpha" && Math.abs(c[2] - alpha) < 1e-9), "at the fade's opacity");
  assert.ok(s.fake.counts.draws > 30);
  // Its share's box (device pixels here = screen pixels), not the whole canvas.
  assert.ok(x + s.width <= G.placeStrip(t, 0).right, "no wider than her share");
  assert.ok(s.width * s.height < canvas.width * canvas.height * 0.5, `small: ${s.width}×${s.height}`);
  // The next frame reuses it, the same size; a table showing whole lets it go.
  const size = [s.width, s.height];
  drawTable(fakeContext({ canvas, matrix }).ctx, t, { x: 0, y: 0 }, 2, now + 16, [], 0);
  assert.equal(scratches.length, made + 1);
  assert.deepEqual([s.width, s.height], size);
  drawTable(fakeContext({ canvas, matrix }).ctx, t, { x: 0, y: 0 }, 2, t.start + 10_000, [], 0);
  assert.deepEqual([s.width, s.height], [0, 0], "let go");
  // Off the canvas: nothing to draw, nothing made.
  const off = fakeContext({ canvas, matrix });
  drawTable(off.ctx, t, { x: 1e6, y: 0 }, 2, now, [], 0);
  assert.equal(off.counts.draws, 0);
  assert.equal(scratches.length, made + 1);
});

/**
 * A document for createMealLayer: elements with a style that counts what is
 * written, canvases whose size counts each set and whose 2D context records
 * (fakeContext). `globalThis.document` until `done()`.
 */
function fakeDocument() {
  const made = [];
  globalThis.document = {
    createElement(tag) {
      const el = { tag, children: [], styleSets: 0, append(...c) { el.children.push(...c); }, remove() { el.removed = true; } };
      el.style = new Proxy({}, { set(o, k, v) { o[k] = v; el.styleSets++; return true; } });
      if (tag === "canvas") {
        const fake = fakeContext();
        let w = 300;
        let h = 150;
        el.sizes = 0;
        Object.defineProperties(el, {
          width: { get: () => w, set: (v) => ((w = v), el.sizes++) },
          height: { get: () => h, set: (v) => ((h = v), el.sizes++) },
        });
        el.fake = fake;
        el.getContext = () => fake.ctx;
      }
      made.push(el);
      return el;
    },
  };
  return { made, done: () => delete globalThis.document };
}

/** Everything done to a canvas so far: its context's calls, its size sets, its style writes. */
const touched = (c) => [c.fake.calls.length, c.sizes, c.styleSets];

/** A meal layer in a 800×1000 CSS px window at 1.5 device pixels, with its host. */
function mealLayer() {
  const host = { append(c) { this.child = c; } };
  const layer = createMealLayer(host);
  layer.resize(800, 1000, 1.5);
  return { host, layer };
}
const FRAME = 1000 / 60;

test("the meal layer: the table's canvas is the table's box in her share of it, on whole device pixels; the held item's a small square at her hand, in front", () => {
  const { made, done } = fakeDocument();
  try {
    const { host, layer } = mealLayer();
    const { canvas, hand, element } = layer;
    assert.equal(host.child, element);
    assert.deepEqual(element.children, [canvas, hand], "the table, then what she holds in front of it");
    assert.deepEqual([canvas.width, canvas.height, hand.width, hand.height], [0, 0, 0, 0], "nothing yet");
    assert.equal(element.style.pointerEvents ?? "none", "none");
    const t = table("cafe", "croissant", ["vrm", "cat"]);
    const origin = { x: 100, y: 50 };
    const dpr = 1.5;
    for (const place of [0, 1, undefined]) {
      canvas.fake.calls.length = 0;
      hand.fake.calls.length = 0;
      const own = [{ item: "cup", meal: "cafe", at: { x: 300.3, y: 400.7 }, angle: 0.2, size: 200, fill: 1, holder: "vrm" }];
      layer.draw(t, origin, dpr, t.start + 10_000, [null, null], own, place);
      // The table: its box (mealBox), within her strip and the window (800×1000 CSS px), in whole steps of 2 CSS px (3 device px at 1.5×).
      assert.equal(G.cssGrid(dpr), 2);
      const box = G.mealBox(t);
      const strip = place === undefined ? { left: -Infinity, right: Infinity } : G.placeStrip(t, place);
      const css = (v, o, round) => round((v - o) / dpr / 2) * 2;
      const left = Math.max(0, css(Math.max(box.left, strip.left), origin.x, Math.floor));
      const right = Math.min(800, css(Math.min(box.right, strip.right), origin.x, Math.ceil));
      const top = Math.max(0, css(box.top, origin.y, Math.floor));
      const bottom = Math.min(1000, css(box.bottom, origin.y, Math.ceil));
      const { x, y } = layer.at.table;
      assert.deepEqual([x, y, canvas.width, canvas.height], [left * dpr, top * dpr, (right - left) * dpr, (bottom - top) * dpr]);
      assert.ok(Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(canvas.width) && Number.isInteger(canvas.height), "whole device pixels");
      assert.ok(canvas.width * canvas.height < 1200 * 1500 * 0.4, `small: ${canvas.width}×${canvas.height}`);
      // Whole CSS pixels too: a canvas shows pixel for pixel.
      assert.equal(canvas.style.transform, `translate(${left}px,${top}px)`);
      assert.equal(canvas.style.width, `${right - left}px`);
      assert.equal(canvas.style.height, `${bottom - top}px`);
      assert.equal(canvas.style.display, "");
      // Drawn in the window's device pixels less the box's corner: the same pixels a whole-window canvas had.
      assert.ok(canvas.fake.calls.some((c) => c[0] === "setTransform" && c[1] === dpr && c[4] === dpr && c[5] === -x && c[6] === -y));
      assert.equal(canvas.fake.calls.some((c) => c[0] === "rect" && c[2] === t.ground - 1e6 && c[4] === 2e6), place !== undefined, "clipped to her share");
      // The cup: on its own canvas, round her hand, as far as a cup reaches (and no farther than a third of her height).
      const h = layer.at.hand;
      assert.ok(Number.isInteger(h.x) && Number.isInteger(h.y));
      assert.ok(h.x <= 300.3 * dpr - 0.13 * 200 * dpr && h.x + hand.width >= 300.3 * dpr + 0.13 * 200 * dpr, "it reaches a cup's reach either side");
      assert.ok(hand.width < 0.4 * 200 * dpr && hand.width === hand.height, `a small square: ${hand.width}×${hand.height}`);
      assert.equal(hand.style.transform, `translate(${h.x / dpr}px,${h.y / dpr}px)`);
      assert.ok(Number.isInteger(h.x / dpr / 2) && Number.isInteger(hand.width / dpr / 2), "whole steps of the grid");
      assert.ok(hand.fake.calls.some((c) => c[0] === "fill"), "the cup drawn");
      assert.ok(!canvas.fake.calls.some((c) => c[0] === "=" && c[1] === "globalCompositeOperation"), "not faded mid-meal");
    }
    assert.equal(made.length, 3, "a box and two canvases, nothing more");
    // Off this window (the table far to the right): no table canvas at all.
    layer.draw(t, { x: -1e5, y: 50 }, dpr, t.start + 10_000, [null, null], [], 0);
    assert.deepEqual([canvas.width, canvas.height, canvas.style.display], [0, 0, "none"]);
  } finally {
    done();
  }
});

test("the meal layer repaints the table only when its picture changes, the held item only while held", () => {
  const { done } = fakeDocument();
  try {
    const { layer } = mealLayer();
    const { canvas, hand } = layer;
    const origin = { x: 100, y: 50 };
    // One woman late in the meal (no steam, no vase): 30 frames, a picture or two (a drink's step).
    const one = table("meal", "omurice", ["vrm"]);
    const late = one.start + one.seconds * 1000 * 0.85;
    for (let f = 0; f < 30; f++) layer.draw(one, origin, 1.5, late + f * FRAME, [null], [], 0);
    assert.ok(layer.paints.table >= 1 && layer.paints.table <= 2, `late, alone: ${layer.paints.table} paints in 30 frames`);
    // A frame with nothing new touches nothing: no clear, no draw, no resize, no style.
    const before = touched(canvas);
    layer.draw(one, origin, 1.5, late + 30 * FRAME, [null], [], 0);
    layer.draw(one, { ...origin }, 1.5, late + 30 * FRAME + 1, [null], [], 0);
    layer.draw({ ...one, places: [...one.places] }, origin, 1.5, late + 30 * FRAME + 2, [null], [], 0);
    assert.deepEqual(touched(canvas), before, "nothing touched");
    // Two women early on (steam at 8 Hz, the vase at 4 Hz): 30 frames, half a second, about four pictures.
    const two = table("dessert", "shortcake", ["vrm", "vrm"]);
    const early = two.start + 2000;
    let n = layer.paints.table;
    for (let f = 0; f < 30; f++) layer.draw(two, origin, 1.5, early + f * FRAME, [null, null], [], 0);
    n = layer.paints.table - n;
    assert.ok(n >= 3 && n <= 6, `steam and the vase: ${n} paints in 30 frames`);
    // Kuro's window early on: the woman's steaming cup is in her own share, so nothing moves in Kuro's but a drink's step.
    for (const places of [["vrm", "cat"], ["cat", "vrm"]]) {
      const kt = table("cafe", "croissant", places);
      const kuro = places.indexOf("cat");
      const cupX = G.placeSetting(kt, 1 - kuro).cup.x;
      const strip = G.placeStrip(kt, kuro);
      assert.ok(cupX + 0.06 * kt.scale < strip.left || cupX - 0.06 * kt.scale > strip.right, "the cup is not in Kuro's share");
      const { layer: own } = mealLayer();
      for (let f = 0; f < 30; f++) own.draw(kt, origin, 1.5, kt.start + 2000 + f * FRAME, [null, null], [], kuro);
      assert.ok(own.paints.table <= 2, `Kuro's share, ${places}: ${own.paints.table} paints in 30 frames`);
      const { layer: hers } = mealLayer();
      for (let f = 0; f < 30; f++) hers.draw(kt, origin, 1.5, kt.start + 2000 + f * FRAME, [null, null], [], 1 - kuro);
      assert.ok(hers.paints.table >= 3, `her share, ${places}: the steam moves (${hers.paints.table} paints)`);
    }
    // Late, the steam gone, the vase still sways at 4 Hz.
    const late2 = two.start + two.seconds * 1000 * 0.85;
    n = layer.paints.table;
    for (let f = 0; f < 30; f++) layer.draw(two, origin, 1.5, late2 + f * FRAME, [null, null], [], 0);
    n = layer.paints.table - n;
    assert.ok(n >= 1 && n <= 4, `the vase: ${n} paints in 30 frames`);
    // What she holds: its canvas painted each frame she holds it, hidden once her hand is empty (and not painted).
    n = layer.paints.hand;
    const cup = { item: "cup", meal: "dessert", at: { x: 300, y: 400 }, angle: 0.2, size: 200, fill: 0.5, holder: "vrm" };
    for (let f = 0; f < 30; f++) {
      const holding = f >= 10 && f < 20;
      layer.draw(two, origin, 1.5, late2 + (30 + f) * FRAME, [holding ? "cup" : null, null], holding ? [{ ...cup, at: { x: 300 + f, y: 400 } }] : [], 0);
      assert.equal(hand.style.display, holding ? "" : "none");
    }
    assert.equal(layer.paints.hand - n, 10, "painted only while held");
    assert.ok(hand.width > 0, "kept for the next sip");
    const still = touched(hand);
    layer.draw(two, origin, 1.5, late2 + 61 * FRAME, [null, null], [], 0);
    assert.deepEqual(touched(hand), still, "an empty hand touches nothing");
  } finally {
    done();
  }
});

test("the meal layer repaints on a drink's step, a bite, a move, what they hold, a resize and every frame of the pop-in and the fade", () => {
  const { done } = fakeDocument();
  try {
    const { layer } = mealLayer();
    const { canvas } = layer;
    const origin = { x: 100, y: 50 };
    const t = table("meal", "omurice", ["vrm", "cat"]);
    const ms = t.seconds * 1000;
    const paintsAt = (now, o = origin, held = [null, null], r = 1.5) => {
      const n = layer.paints.table;
      layer.draw(t, o, r, now, held, [], 0);
      return layer.paints.table - n;
    };
    /** The first whole ms after `from` where f has changed. */
    const stepAfter = (f, from) => {
      let now = from;
      while (f(t, now) === f(t, from)) now++;
      return now;
    };
    const mid = t.start + ms * 0.8;
    paintsAt(mid);
    const drink = stepAfter(G.drinkLeft, mid);
    assert.equal(G.foodEaten(t, drink), G.foodEaten(t, drink - 1), "(only the drink steps here)");
    paintsAt(drink - 1);
    assert.equal(paintsAt(drink - 1), 0, "the same moment");
    assert.equal(paintsAt(drink), 1, "a drink's step");
    assert.equal(paintsAt(drink + 1), 0, "the same drink level");
    const bite = stepAfter(G.foodEaten, drink);
    assert.equal(G.drinkLeft(t, bite), G.drinkLeft(t, bite - 1), "(only a bite here)");
    paintsAt(bite - 1);
    assert.equal(paintsAt(bite), 1, "a bite");
    assert.equal(paintsAt(bite + 1), 0);
    const x = layer.at.table.x;
    assert.equal(paintsAt(bite + 2, { x: 99, y: 50 }), 1, "her window moved");
    assert.ok(layer.at.table.x === x || layer.at.table.x === x + 3, "the box stays put on screen, in whole steps of the grid");
    assert.equal(paintsAt(bite + 3, { x: 99, y: 50 }), 0);
    assert.equal(paintsAt(bite + 4, { x: 99, y: 50 }, ["fork", null]), 1, "she picked up her fork");
    assert.equal(paintsAt(bite + 5, { x: 99, y: 50 }, ["fork", null]), 0);
    layer.resize(800, 1000, 2);
    assert.equal(paintsAt(bite + 6, { x: 99, y: 50 }, ["fork", null], 2), 1, "a new device pixel ratio");
    assert.equal(canvas.style.width, `${canvas.width / 2}px`);
    assert.ok(Number.isInteger(canvas.width / 2));
    layer.resize(800, 1000, 1.5);
    // Every frame of the pop-in and the fade-out, and the fade done where it lies: no scratch, over the canvas.
    for (let f = 1; f < 25; f++) assert.equal(paintsAt(t.start + f * FRAME), 1, `pop-in frame ${f}`);
    for (let f = 35; f > 1; f--) {
      const now = t.start + ms - f * FRAME;
      canvas.fake.calls.length = 0;
      assert.equal(paintsAt(now), 1, `fade frame ${f}`);
      const calls = canvas.fake.calls;
      const dest = calls.findIndex((c) => c[0] === "=" && c[1] === "globalCompositeOperation" && c[2] === "destination-in");
      assert.ok(dest > 0 && calls.findIndex((c) => c[0] === "fill") < dest, "the table, then its opacity taken down");
      assert.ok(calls.slice(dest).some((c) => c[0] === "=" && c[1] === "globalAlpha" && Math.abs(c[2] - G.mealAlpha(t, now)) < 1e-9));
      assert.deepEqual(calls.find((c, i) => i > dest && c[0] === "fillRect"), ["fillRect", 0, 0, canvas.width, canvas.height]);
      assert.ok(!calls.some((c) => c[0] === "drawImage"), "no scratch canvas");
      assert.equal(canvas.fake.state.globalCompositeOperation, "source-over");
      assert.equal(canvas.fake.state.globalAlpha, 1);
    }
  } finally {
    done();
  }
});

test("the meal layer lets both canvases go (0×0) when the meal ends, then costs nothing", () => {
  const { done } = fakeDocument();
  try {
    const { layer } = mealLayer();
    const { canvas, hand, element } = layer;
    const t = table("cafe", "croissant", ["vrm", "vrm"]);
    const origin = { x: 100, y: 50 };
    const own = [{ item: "cup", meal: "cafe", at: { x: 300, y: 400 }, angle: 0, size: 200, fill: 1, holder: "vrm" }];
    // Nothing yet: nothing done.
    layer.clear();
    layer.draw(null, origin, 1.5, t.start + 5000, [], []);
    assert.deepEqual([touched(canvas), touched(hand)], [[0, 2, 2], [0, 2, 2]], "only made (0×0, hidden)");
    layer.draw(t, origin, 1.5, t.start + 10_000, ["cup", null], own, 0);
    assert.ok(canvas.width > 0 && hand.width > 0);
    // After its end, nothing in hand: both let go.
    layer.draw(t, origin, 1.5, t.start + t.seconds * 1000 + 10, [null, null], [], 0);
    assert.deepEqual([canvas.width, canvas.height, hand.width, hand.height], [0, 0, 0, 0]);
    assert.deepEqual([canvas.style.display, hand.style.display], ["none", "none"]);
    const gone = [touched(canvas), touched(hand)];
    layer.draw(t, origin, 1.5, t.start + t.seconds * 1000 + 30, [null, null], [], 0);
    layer.draw(null, origin, 1.5, t.start + t.seconds * 1000 + 50, [], []);
    layer.clear();
    assert.deepEqual([touched(canvas), touched(hand)], gone, "nothing touched once clear");
    // clear() (mealdraw, the brain's meal over) lets them go too.
    layer.draw(t, origin, 1.5, t.start + 10_000, ["cup", null], own, 0);
    layer.draw(t, origin, 1.5, t.start + 10_100, [null, null], [], 0);
    assert.ok(hand.width > 0 && hand.style.display === "none", "hidden, kept for the next sip");
    layer.clear();
    assert.deepEqual([canvas.width, canvas.height, hand.width, hand.height], [0, 0, 0, 0]);
    // And the next meal shows again.
    layer.draw(t, origin, 1.5, t.start + 12_000, [null, null], [], 0);
    assert.ok(canvas.width > 0 && canvas.style.display === "");
    layer.destroy();
    assert.ok(element.removed);
    assert.deepEqual([canvas.width, hand.width], [0, 0]);
  } finally {
    done();
  }
});

test("geometry: mealBox (the meal layer's canvas) holds the table top, every place setting and Kuro's dishes", () => {
  for (const meal of MEALS) {
    for (const places of LAYOUTS) {
      const t = table(meal, DISHES[meal][0], places);
      const b = G.mealBox(t);
      assert.ok(b.left < t.x - t.width / 2 && b.right > t.x + t.width / 2, "the top's width");
      assert.ok(b.top < G.tableTop(t) - G.tableDepth(t) - 0.15 * t.scale && b.bottom > t.ground, "above the top, below the feet");
      for (let i = 0; i < places.length; i++) {
        const s = G.placeSetting(t, i);
        for (const p of [s.plate, s.cup, s.utensil]) assert.ok(p.x > b.left && p.x < b.right && p.y > b.top && p.y < b.bottom, `${meal} ${places} ${i}`);
      }
      assert.ok(b.right - b.left < 1.6 * t.width + 0.8 * t.scale && b.bottom - b.top < 0.9 * t.scale, "and not much more");
    }
  }
});

test("geometry: cssGrid is the fewest whole CSS pixels that are whole device pixels", () => {
  const cases = [[1, 1], [2, 1], [1.25, 4], [1.5, 2], [1.75, 4], [2.25, 4], [2.5, 2], [3, 1], [1.1, 10], [Math.fround(1.1), 10], [Math.fround(1.33), 100]];
  for (const [dpr, g] of cases) {
    assert.equal(G.cssGrid(dpr), g, `${dpr}`);
    assert.ok(Math.abs(g * dpr - Math.round(g * dpr)) < 1e-4);
  }
  for (const odd of [NaN, 0, -1, Infinity, Math.PI]) assert.equal(G.cssGrid(odd), 1, `${odd}`);
});

test("geometry: placeOf finds her place by her kind and where she stands", () => {
  const two = table("cafe", "croissant", ["vrm", "vrm"]);
  assert.equal(G.placeOf(two, "vrm", G.placeX(two, 0) + 40), 0);
  assert.equal(G.placeOf(two, "vrm", G.placeX(two, 1) - 40), 1);
  assert.equal(G.placeOf(two, "cat", two.x), -1, "no cat at this table");
  for (const places of [["vrm", "cat"], ["cat", "vrm"]]) {
    const t = table("cafe", "croissant", places);
    const cat = places.indexOf("cat");
    assert.equal(G.placeOf(t, "cat", t.x), cat, "Kuro's is the only cat place, wherever she stands");
    assert.equal(G.placeOf(t, "vrm", G.placeX(t, cat)), 1 - cat);
  }
  assert.equal(G.placeOf(table("cafe", "croissant", ["vrm"]), "vrm", NaN), 0);
});

test("geometry: one drink level and one treat for the table and the hand, a bite at a time; a held cup or treat holds the table's", () => {
  const t = table("cafe", "croissant", ["vrm", "cat"]);
  const ms = t.seconds * 1000;
  assert.equal(G.drinkLeft(t, t.start), 1);
  assert.equal(G.treatLeft(t, t.start), 1);
  assert.equal(G.foodEaten(t, t.start), 0);
  assert.equal(G.drinkLeft(t, t.start + ms * G.DRINK_DONE + 1), 0);
  assert.equal(G.treatLeft(t, t.start + ms * G.FOOD_DONE + 1), 0);
  assert.equal(G.drinkLeft(t, t.start + ms * 2), 0);
  let drink = 1;
  let treat = 1;
  for (let k = 0; k <= 400; k++) {
    const now = t.start + (ms * k) / 400;
    const d = G.drinkLeft(t, now);
    const tr = G.treatLeft(t, now);
    assert.ok(d <= drink && d >= 0 && tr <= treat && tr >= 0, "only goes down");
    assert.ok(Math.abs(tr * G.MEAL_BITES - Math.round(tr * G.MEAL_BITES)) < 1e-9, "whole bites");
    assert.ok(Math.abs(d * G.LEVEL_STEPS - Math.round(d * G.LEVEL_STEPS)) < 1e-9, "a drink's steps");
    assert.ok(Math.abs(G.foodEaten(t, now) - (1 - tr)) < 1e-12);
    drink = d;
    treat = tr;
  }
  for (const now of [NaN, -Infinity, Infinity]) for (const f of [G.drinkLeft, G.treatLeft, G.foodEaten]) assert.ok(Number.isFinite(f(t, now)));
  // mealdraw: a cup by its handle in her right hand (also sipping with both), the drink the table's; the treat the plate's, in paws and in a hand.
  const hands = { left: { x: 0, y: 0 }, right: { x: 30, y: -4 }, leftAngle: 0, rightAngle: 0.2, mouth: { x: 10, y: -40 } };
  const close = { ...hands, left: { x: 28, y: 2 } };
  const view = (item, gesture, gestureTime = 0.3) => ({ table: t, held: [], item, gesture, gestureTime, height: 600, itemFrom: 0 });
  for (const p of [0.05, 0.3, 0.62, 0.9]) {
    const now = t.start + ms * p;
    for (const h of [hands, close]) {
      const cup = heldItem(view("cup", "sip"), h, false, now, 1.5);
      assert.equal(cup.fill, G.drinkLeft(t, now));
      assert.equal(cup.at, h.right, "the handle in her right hand");
      assert.equal(cup.holder, "vrm");
    }
    const paws = heldItem(view("treat", "nibble"), hands, true, now, 1.5);
    assert.equal(paws.fill, G.treatLeft(t, now));
    assert.equal(paws.holder, "cat");
    const hand = heldItem(view("treat", "feedBite", FEED_AT * 0.5), hands, false, now, 1.5);
    assert.equal(hand.fill, G.treatLeft(t, now));
    assert.equal(hand.holder, "vrm");
  }
});

/** The width of the first fish drawn (its tail starts at -0.55 of its length L, its width 1.6 L): screen or CSS pixels as drawn. */
function fishWidth(calls) {
  for (let i = 0; i + 1 < calls.length; i++) {
    const [a, b] = [calls[i], calls[i + 1]];
    if (a[0] === "moveTo" && a[2] === 0 && a[1] < 0 && b[0] === "lineTo" && Math.abs(b[1] / a[1] - 0.95 / 0.55) < 1e-9) return (-a[1] / 0.55) * 1.6;
  }
  return NaN;
}

test("Kuro's treat is the same fish on its plate, in her paws and in a woman's hand", () => {
  const t = table("cafe", "croissant", ["vrm", "cat"]);
  const plate = fakeContext();
  drawTable(plate.ctx, t, { x: 0, y: 0 }, 1, t.start + 2000, []);
  const onPlate = fishWidth(plate.calls);
  assert.ok(Math.abs(onPlate - G.TREAT_WIDTH * t.scale) < 1e-9, `on its plate ${onPlate}`);
  for (const angle of [0, Math.PI]) {
    const at = { x: 5, y: 5 };
    const kuro = fakeContext();
    drawHeldItem(kuro.ctx, { item: "treat", meal: "cafe", at, angle, size: t.scale * G.KURO_SHARE, fill: 1, holder: "cat" }, EPOCH);
    const woman = fakeContext();
    drawHeldItem(woman.ctx, { item: "treat", meal: "cafe", at, angle, size: t.scale, fill: 1, holder: "vrm" }, EPOCH);
    const plain = fakeContext();
    drawHeldItem(plain.ctx, { item: "treat", meal: "cafe", at, angle, size: t.scale * G.KURO_SHARE, fill: 1 }, EPOCH);
    assert.ok(Math.abs(fishWidth(kuro.calls) - onPlate) < 1e-9, "in her paws");
    assert.deepEqual(woman.calls, kuro.calls, "in a woman's hand");
    assert.deepEqual(plain.calls, kuro.calls, "no holder: in Kuro's paws");
  }
});

test("drawing leaves the context as it found it (a held cup's steam too)", () => {
  const initial = { ...fakeContext().state };
  for (const item of ITEMS) {
    const f = fakeContext();
    drawHeldItem(f.ctx, { item, meal: "cafe", at: { x: 40, y: 40 }, angle: 0, size: 400, fill: 1 }, EPOCH + 800);
    assert.deepEqual(f.state, initial, item);
  }
  const steamy = fakeContext();
  drawHeldItem(steamy.ctx, { item: "cup", meal: "cafe", at: { x: 40, y: 40 }, angle: 0, size: 400, fill: 1 }, EPOCH + 800);
  assert.ok(steamy.calls.some((c) => c[0] === "=" && c[1] === "strokeStyle" && c[2] === "#ffffff"), "the steam was drawn");
  const t = table("dessert", "pudding", ["vrm", "vrm"]);
  for (const place of [undefined, 0, 1]) {
    const f = fakeContext({ canvas: { width: 1000, height: 1000 } });
    drawTable(f.ctx, t, { x: 0, y: 0 }, 1, t.start + 200, ["cup", null], place);
    assert.deepEqual(f.state, initial);
  }
});
