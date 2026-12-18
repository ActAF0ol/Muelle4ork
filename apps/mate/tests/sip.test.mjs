// 0.1.63, a sip that meets her lips: a woman's cup comes up to her lower lip
// (measured on each model, Proportions.lipDrop/lipOut), its rim's near edge
// on it, her head back a little and the cup tipped, her elbows down; a bite
// on her fork or spoon goes to the same spot. The pose aims her hands there
// (vrm/poses.ts); the meal layer draws the held cup or fork at her hand and,
// once it is that close, lays its rim or bite right on her lip (mealdraw.ts
// `toLips`, from art.ts `heldLips`), whatever her size on screen.

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Plain TypeScript (no three.js, no DOM): bundled and imported.
const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");
const bundled = await build({
  stdin: {
    contents: [
      'export { drawHeldItem, heldLips } from "./src/meal/art.ts";',
      'export { CUPS, CUP_HOLD, DISH, RIM, LIP_ON_RIM, UTENSIL_BITE, makeMealTable, mealSpots } from "./src/meal/geometry.ts";',
      'export { heldItem, toLips, LIPS_NEAR, LIPS_FAR } from "./src/mealdraw.ts";',
      'export { targetPose, PoseTarget, DEFAULT_PROPORTIONS, BONE_INDEX, ARM_REACH } from "./src/vrm/poses.ts";',
      'export { restingMotion } from "./src/types.ts";',
    ].join("\n"),
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  write: false,
  logLevel: "silent",
});
const S = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

const EPOCH = 1_766_000_000_000;
const CUP_KINDS = ["cup", "mug", "teacup"];
const UTENSILS = ["fork", "spoon", "chopsticks"];
/** A small, the default and a large woman on screen (CSS pixels tall). */
const SIZES = [120, 460, 900];
/** Upright, tipped either way, and pointing left (drawn mirrored). */
const ANGLES = [0, 0.35, -0.35, -1.1, Math.PI - 0.3, Math.PI + 0.3, Math.PI];

/**
 * A 2D context that keeps the current transform (save/restore, translate,
 * scale, rotate) and records each call with the transform it was made under.
 */
function recorder() {
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const calls = [];
  const state = { globalAlpha: 1, lineWidth: 1, fillStyle: "#000", strokeStyle: "#000", lineJoin: "miter", lineCap: "butt" };
  const mul = (a, b) => [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  const ctx = new Proxy({}, {
    get(_, name) {
      if (name in state) return state[name];
      if (typeof name !== "string" || name === "canvas" || name === "getTransform") return undefined;
      return (...args) => {
        if (name === "setTransform" || name === "transform" || name === "resetTransform") throw new Error(`${name} is not followed here`);
        if (name === "save") stack.push([m, { ...state }]);
        else if (name === "restore") [m] = stack.pop() ?? [m];
        else if (name === "translate") m = mul(m, [1, 0, 0, 1, args[0], args[1]]);
        else if (name === "scale") m = mul(m, [args[0], 0, 0, args[1], 0, 0]);
        else if (name === "rotate") m = mul(m, [Math.cos(args[0]), Math.sin(args[0]), -Math.sin(args[0]), Math.cos(args[0]), 0, 0]);
        calls.push({ name, args, m });
      };
    },
    set(_, name, value) {
      state[name] = value;
      return true;
    },
  });
  return { ctx, calls };
}

const apply = (m, x, y) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
const near = (a, b, eps) => Math.abs(a - b) <= eps;

/** Every point a recorded path goes through (an ellipse by its box's corners), on screen. */
function pathPoints(calls) {
  const out = [];
  for (const { name, args, m } of calls) {
    if (name === "moveTo" || name === "lineTo") out.push(apply(m, args[0], args[1]));
    else if (name === "quadraticCurveTo") out.push(apply(m, args[0], args[1]), apply(m, args[2], args[3]));
    else if (name === "bezierCurveTo") out.push(apply(m, args[0], args[1]), apply(m, args[2], args[3]), apply(m, args[4], args[5]));
    else if (name === "ellipse") for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) out.push(apply(m, args[0] + sx * args[2], args[1] + sy * args[3]));
  }
  return out;
}

test("a held cup's lips spot is on the drawn rim's near edge (toward her face), a hair inside, at every size and angle, mirrored or not", () => {
  assert.ok(S.LIP_ON_RIM > 0 && S.LIP_ON_RIM < 0.005, "a hair");
  for (const item of CUP_KINDS) {
    const s = S.CUPS[item];
    for (const size of SIZES) {
      const kd = size * S.DISH;
      const cx = s.hx * kd;
      const cy = (s.hy - s.h) * kd;
      const rx = s.rt * kd;
      const ry = s.rt * S.RIM * kd;
      for (const angle of ANGLES) {
        const at = { x: 50, y: 70 };
        const r = recorder();
        S.drawHeldItem(r.ctx, { item, meal: "cafe", at, angle, size, fill: 1, holder: "vrm" }, EPOCH);
        // The rim: the ellipse round the top of the cup's body.
        const rim = r.calls.find((c) => c.name === "ellipse" && near(c.args[0], cx, 1e-9) && near(c.args[1], cy, 1e-9) && near(c.args[2], rx, 1e-9) && near(c.args[3], ry, 1e-9));
        assert.ok(rim, `${item} ${size} ${angle}: the rim drawn`);
        for (const turn of [0, 0.3, -0.5, 0.9, -1]) {
          const lips = S.heldLips(item, size, angle, turn, { x: 0, y: 0 });
          // On the rim's far edge (the side toward her face), round toward her face as she turns.
          const flip = Math.cos(angle) < 0;
          const t = flip ? -turn : turn;
          const local = { x: cx - rx * t, y: cy - ry * Math.sqrt(1 - t * t) - S.LIP_ON_RIM * size };
          const want = apply(rim.m, local.x, local.y);
          const eps = 1e-9 * size;
          assert.ok(near(at.x + lips.x, want.x, eps) && near(at.y + lips.y, want.y, eps), `${item} ${size} ${angle} ${turn}: (${lips.x}, ${lips.y}) for (${want.x - at.x}, ${want.y - at.y})`);
          // Without the hair, on the rim's ellipse.
          const e = ((local.x - cx) / rx) ** 2 + ((local.y + S.LIP_ON_RIM * size - cy) / ry) ** 2;
          assert.ok(near(e, 1, 1e-9), `on the rim ${e}`);
        }
      }
    }
  }
});

test("a held fork, spoon or chopsticks: its lips spot is the bite on it, as drawn, at every size and angle", () => {
  for (const item of UTENSILS) {
    for (const size of SIZES) {
      for (const angle of ANGLES) {
        const at = { x: 30, y: 90 };
        const held = (fill) => ({ item, meal: "dessert", at, angle, size, fill, holder: "vrm", start: EPOCH });
        const bare = recorder();
        S.drawHeldItem(bare.ctx, held(0), EPOCH);
        const full = recorder();
        S.drawHeldItem(full.ctx, held(1), EPOCH);
        // The bite: what the full one draws more (before both restore).
        const bite = full.calls.slice(bare.calls.length - 1, full.calls.length - 1);
        const pts = pathPoints(bite);
        assert.ok(pts.length > 2, `${item}: a bite drawn`);
        const box = pts.reduce((b, p) => ({ x0: Math.min(b.x0, p.x), y0: Math.min(b.y0, p.y), x1: Math.max(b.x1, p.x), y1: Math.max(b.y1, p.y) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
        const lips = S.heldLips(item, size, angle, 0, { x: 0, y: 0 });
        const x = at.x + lips.x;
        const y = at.y + lips.y;
        assert.ok(x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1, `${item} ${size} ${angle}: (${x}, ${y}) in the bite ${JSON.stringify(box)}`);
        const mid = Math.hypot(x - (box.x0 + box.x1) / 2, y - (box.y0 + box.y1) / 2);
        assert.ok(mid < 0.006 * size, `${item} ${size} ${angle}: ${mid / size} from the bite's middle`);
      }
    }
  }
  assert.equal(S.heldLips("treat", 400, 0, 0, { x: 0, y: 0 }), null, "Kuro's treat goes to Kuro");
  assert.equal(S.heldLips("cup", 0, 0, 0, { x: 0, y: 0 }), null);
  assert.equal(S.heldLips("cup", NaN, 0, 0, { x: 0, y: 0 }), null);
  const odd = S.heldLips("cup", 400, NaN, NaN, { x: 0, y: 0 });
  assert.ok(Number.isFinite(odd.x) && Number.isFinite(odd.y), "odd angles and turns draw upright, facing ahead");
});

test("toLips: the rim or bite lands on her lip once it is near, eases there, and leaves her hand alone farther off, whatever her size", () => {
  const { LIPS_NEAR, LIPS_FAR } = S;
  assert.ok(LIPS_NEAR > 0 && LIPS_FAR > LIPS_NEAR && LIPS_FAR <= 0.05, "only a nudge");
  const ways = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4 + 0.1);
  for (const item of ["cup", "teacup", "mug", "fork", "spoon"]) {
    for (const angle of [0.1, -0.25, Math.PI - 0.15]) {
      for (const turn of [0, 0.5, -0.8]) {
        const shifts = [];
        for (const size of SIZES) {
          const right = { x: 200, y: 300 };
          const tip = S.heldLips(item, size, angle, turn, { x: 0, y: 0 });
          const hands = (mouth) => ({ left: { x: 0, y: 0 }, right, leftAngle: 0, rightAngle: angle, mouth, turn });
          const row = [];
          for (const w of ways) {
            let last = null;
            for (let i = 0; i <= 240; i++) {
              const d = (i / 200) * LIPS_FAR;
              const mouth = { x: right.x + tip.x + d * size * Math.cos(w), y: right.y + tip.y + d * size * Math.sin(w) };
              const at = S.toLips(item, right, angle, size, hands(mouth));
              const gap = Math.hypot(at.x + tip.x - mouth.x, at.y + tip.y - mouth.y) / size;
              const moved = Math.hypot(at.x - right.x, at.y - right.y) / size;
              if (d <= LIPS_NEAR) assert.ok(gap < 1e-9, `${item} ${size}: on her lip at ${d} (${gap})`);
              if (d >= LIPS_FAR) assert.equal(at, right, `${item} ${size}: her hand alone at ${d}`);
              assert.ok(gap <= d + 1e-12 && moved <= d + 1e-12, "toward her lip, never past it");
              if (d > 0) assert.ok((at.x - right.x) * Math.cos(w) + (at.y - right.y) * Math.sin(w) >= -1e-9, "toward her lip");
              // No jumps: at most a few times the lip's own step.
              if (last) assert.ok(Math.hypot(at.x - last.x, at.y - last.y) / size <= 4 * (LIPS_FAR / 200) + 1e-12, `${item} ${size}: smooth at ${d}`);
              last = at;
              if (i % 40 === 20) row.push((at.x - right.x) / size, (at.y - right.y) / size);
            }
          }
          shifts.push(row);
        }
        // The same in heights at every size.
        for (let k = 1; k < shifts.length; k++) shifts[k].forEach((v, j) => assert.ok(near(v, shifts[0][j], 1e-9), `${item}: the same nudge at every size`));
      }
    }
  }
  const right = { x: 1, y: 2 };
  const base = { left: right, right, leftAngle: 0, rightAngle: 0 };
  assert.equal(S.toLips("cup", right, 0, 400, { ...base, mouth: null }), right, "no lips known: her hand");
  assert.equal(S.toLips("treat", right, 0, 400, { ...base, mouth: { x: 1, y: 2 } }), right, "Kuro's treat: her hand");
});

test("heldItem: a cup's rim to her lips at a sip or a toast, a bite at her lips while she eats, and only then", () => {
  const scale = 400;
  const places = ["vrm", "vrm"];
  const table = S.makeMealTable("cafe", places, S.mealSpots(800, places, scale), 900, scale, EPOCH, 40);
  const now = EPOCH + 5000;
  for (const dpr of [1, 1.5, 2]) {
    for (const size of SIZES) {
      const view = (item, gesture) => ({ table, held: [], item, gesture, gestureTime: 1.4, height: size * dpr, itemFrom: 0 });
      for (const item of [...CUP_KINDS, ...UTENSILS]) {
        const right = { x: 300, y: 400 };
        const angle = -0.2;
        const tip = S.heldLips(item, size, angle, 0.2, { x: 0, y: 0 });
        // Her lip a little off the rim or bite: within the nudge.
        const mouth = { x: right.x + tip.x + 0.006 * size, y: right.y + tip.y - 0.004 * size };
        const hands = { left: { x: 280, y: 410 }, right, leftAngle: 0, rightAngle: angle, mouth, turn: 0.2 };
        const cup = CUP_KINDS.includes(item);
        for (const gesture of ["sip", "cheers", "eat", "feedBite", "none", "talk"]) {
          const held = S.heldItem(view(item, gesture), hands, false, now, dpr);
          const lips = cup ? gesture === "sip" || gesture === "cheers" : gesture === "eat";
          if (!lips) {
            assert.equal(held.at, right, `${item} ${gesture}: in her hand`);
            continue;
          }
          assert.ok(near(held.at.x + tip.x, mouth.x, 1e-9 * size) && near(held.at.y + tip.y, mouth.y, 1e-9 * size), `${item} ${gesture} ${size}@${dpr}: on her lip`);
          assert.equal(held.angle, angle, "tipped as her hand is");
        }
      }
    }
  }
});

/** A woman's sip, the pose for proportions P at `t` seconds into it. */
function pose(gesture, item, facing, t, P = S.DEFAULT_PROPORTIONS) {
  const m = S.restingMotion();
  m.base = "stand";
  m.gesture = gesture;
  m.item = item;
  m.facing = facing;
  m.time = t;
  m.gestureTime = t;
  return S.targetPose(m, { side: 0, height: 0 }, P, new S.PoseTarget());
}

/** Three builds: the default, a face higher and further out (Chloe's), a face lower and flatter with a bigger head. */
const BUILDS = [
  S.DEFAULT_PROPORTIONS,
  { ...S.DEFAULT_PROPORTIONS, lipDrop: -0.0017, lipOut: 0.057 },
  { ...S.DEFAULT_PROPORTIONS, lipDrop: 0.006, lipOut: 0.048, head: 0.17 },
];

test("the sip pose: both hands bring the cup to her own lower lip (each build's), and leave it by her chest between sips", () => {
  for (const item of CUP_KINDS) {
    for (const facing of [0, 0.22, -0.6, 1]) {
      // Up at her lips (4.3 s), tipped (4.6 s), just going down (4.9 s).
      for (const t of [4.3, 4.6, 4.9]) {
        const poses = BUILDS.map((P) => pose("sip", item, facing, t, P));
        for (const side of [0, 1]) {
          const [a, ...others] = poses.map((p) => p.arms[side]);
          assert.equal(a.mode, S.ARM_REACH);
          assert.equal(a.landmark2, "head", `${item} ${side}: to her face`);
          assert.ok(a.blend > 0.99, `${item} ${facing} ${t}: all the way (${a.blend})`);
          // The hands follow her lip, whatever her build: the same spot from it.
          others.forEach((o, i) => {
            const P0 = BUILDS[0];
            const P = BUILDS[i + 1];
            assert.ok(near(o.offset2[0], a.offset2[0], 1e-12), "across");
            assert.ok(near(o.offset2[1] + P.lipDrop, a.offset2[1] + P0.lipDrop, 1e-12), `${item} ${facing} ${t}: her lip's height`);
            assert.ok(near(o.offset2[2] - P.lipOut, a.offset2[2] - P0.lipOut, 1e-12), "her lip's depth");
          });
        }
      }
      // Between sips, the cup by her chest.
      for (const t of [3.3, 3.6, 5.6]) {
        const p = pose("sip", item, facing, t);
        for (const side of [0, 1]) assert.equal(p.arms[side].blend, 0, `${item} ${t}: by her chest`);
      }
    }
  }
});

test("the sip pose: her head back a little and the cup tipped at the sip; her elbows down all along (sip, toast, eat)", () => {
  const head = S.BONE_INDEX.head * 3;
  for (const facing of [0, 0.5, -1]) {
    const up = pose("sip", "cup", facing, 4.3);
    const tipped = pose("sip", "cup", facing, 4.6);
    assert.ok(tipped.rot[head] < up.rot[head] - 0.05, `${facing}: her head back (${tipped.rot[head]} from ${up.rot[head]})`);
    const dir = (p) => {
      const d = p.arms[1].holdDir;
      return Math.atan2(Math.hypot(d[0], d[2]), d[1]);
    };
    assert.ok(dir(up) < 0.3, `${facing}: upright on the way up (${dir(up)})`);
    assert.ok(dir(tipped) > 0.5, `${facing}: tipped to drink (${dir(tipped)})`);
    for (const [gesture, item] of [["sip", "mug"], ["cheers", "teacup"], ["eat", "fork"], ["eat", "spoon"]]) {
      for (let t = 0; t < 6; t += 0.05) {
        const p = pose(gesture, item, facing, t);
        // The hand with the cup or fork (sipping, both: her other one is under the cup; else it rests on the table).
        for (const side of gesture === "sip" ? [0, 1] : [1]) {
          const a = p.arms[side];
          if (a.mode !== S.ARM_REACH) continue;
          assert.ok(a.pole[1] < -0.5, `${gesture} ${facing} ${t.toFixed(2)} ${side}: elbow down (${[...a.pole]})`);
        }
      }
    }
  }
});
