// Kuro, the 2D black cat: an inline SVG drawn from separate parts (torso,
// head, ears, eyes, mouth, legs, tail) that are moved every frame with
// transforms and attribute changes only. Poses come from ./pose as flat
// number vectors, blended with exponential smoothing so nothing snaps.

import type { Base, Body, Frame, Motion, Point } from "../types";
import {
  BEANS, BEND, BLINK_CYCLE, BOUNCE, BRX, BRY, BX, BY, CAT_HEIGHT, chaseDizzy, CLAWS, CRX, CRY, CX, CY, clamp, EAR_FLAT, EAR_OUT,
  envelope, F_BLUSH, F_CLOSED, F_CROSS, F_EAR_FLAT, F_EAR_OUT, F_FANGS, F_FROWN, F_HAPPY, F_LID,
  F_LID_TILT, F_MOUTH_W, F_OPEN, F_OPEN_M, F_PUFF, F_ROUND, F_WIDE, F_WIDE_M, F_WINK, FACE_RATE, FACE_SIZE, OVER_F, OVER_N,
  faceTarget, FAMILIES, type Family, FF, FN, G, gestures, GESTURES, HX, HY, IDLE_FROM, known, LEAN, LEG_LENGTH,
  LEG_SIZE, LEGS, LINE, PAW, POSE_SIZE, POSES, PURR_STROKE, PX, PY, RAISE, RX, RY, SCRUFF, SIDE_ON, slowBlink, smooth01,
  lapUp, nibbleUp, rollCurve, stretchCurve, SPIN_C, SPIN_S, SQUISH, TAIL_A, TAIL_Z, TAIL_SEGMENTS, TAIL_STEP, TAIL_X, TAIL_Y, tailWave, TILT, TURN, type Ctx,
} from "./pose";

/** Kuro sitting upright, as a share of a woman companion's height: cat-sized
 *  beside them, still easy to see, pat and grab. */
const CAT_SHARE = 0.4;

const NS = "http://www.w3.org/2000/svg";

const C = {
  furTop: "#2c2c38",
  furBottom: "#17171d",
  rim: "#4a4a5e",
  lid: "#23232c",
  paw: "#24242e",
  earInner: "#e88aa0",
  pads: "#e88aa0",
  irisLight: "#ffe9a6",
  iris: "#f2c14e",
  irisDark: "#c98a1c",
  pupil: "#0c0c10",
  closedEye: "#8d8da3",
  nose: "#e88aa0",
  noseLine: "#b85a72",
  mouthLine: "#8a8aa0",
  mouth: "#c4505c",
  tongue: "#f28c98",
  whisker: "#9a9ab0",
  blush: "#ff8ba1",
  collar: "#d9363e",
  collarLine: "#9a1f28",
  bell: "#f2c14e",
  bellLine: "#b88a1c",
  bellSlot: "#8a6410",
};

/** Outline width around the silhouette, in cat units. */
const RIM = 2.2;
const FRONT_WIDTH = 21;
const HIND_WIDTH = 23;
const TAIL_WIDTH = 17;

// How far toward the viewer each part sits in the upright pose (cat units),
// for the turntable turn: turned side on, nearer parts come forward.
const Z_HEAD = 16;
const Z_CHEST = 10;
const Z_HAUNCH = -18;
const Z_LEG = [24, 24, 8, 8];
const Z_TAIL = -40;

/** How fast the blend moves into each base (1/s). */
const BASE_RATE: Record<Base, number> = {
  stand: 8,
  walk: 9,
  sit: 6,
  floorSit: 4.5,
  air: 12,
  dangle: 16,
  peek: 7,
};

let instances = 0;

const FAMILY_INDEX = Object.fromEntries(FAMILIES.map((f, i) => [f, i])) as Record<Family, number>;
const BOW = FAMILY_INDEX.bow;
const DANGLE = FAMILY_INDEX.dangle;
const LOAF = FAMILY_INDEX.floorSit;
const PEEK = FAMILY_INDEX.peek;
const STAND = FAMILY_INDEX.stand;
const SIT = FAMILY_INDEX.sit;
const CHIN = FAMILY_INDEX.chin;
const LIE = FAMILY_INDEX.lie;
const POUNCE = FAMILY_INDEX.pounce;
const LEAP = FAMILY_INDEX.leap;
const ROLL = FAMILY_INDEX.roll;
const BREAD = FAMILY_INDEX.bread;
/** The gesture whose time a gesture family runs on (-1: none), so a family fading out keeps its own clock. */
const FAMILY_CLOCK = FAMILIES.map((f) =>
  f === "chin" ? G.chin : f === "lie" ? G.kick : f === "pounce" ? G.bounce : f === "leap" ? G.pounce : f === "roll" ? G.rollOver : f === "bread" ? G.loaf : -1,
);
/** Families resting on the ground, where the tail must stay above it. Chin,
 *  pounce and the habits rest on whatever she sits on, so they count by the floor share. */
const ON_FLOOR = FAMILIES.map(
  (f) => f !== "sit" && f !== "dangle" && f !== "air" && f !== "chin" && f !== "lie" && f !== "pounce" && f !== "leap" && f !== "roll" && f !== "bread",
);

/** The share of the way an exponential follower moves in `dt` at `rate`. */
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
  parent?: Element,
): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, String(attrs[k]));
  parent?.appendChild(e);
  return e;
}

/** A small seeded random source, so the dev page renders the same frame every time. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A transform written through the SVG DOM: no strings, no parsing. */
class Xf {
  private readonly t: SVGTransform;
  constructor(
    readonly el: SVGGraphicsElement,
    svg: SVGSVGElement,
    private readonly m: DOMMatrix,
  ) {
    this.t = el.transform.baseVal.appendItem(svg.createSVGTransform());
  }

  set(a: number, b: number, c: number, d: number, e: number, f: number): void {
    const m = this.m;
    m.a = a;
    m.b = b;
    m.c = c;
    m.d = d;
    m.e = e;
    m.f = f;
    this.t.setMatrix(m);
  }

  /** translate(x, y) rotate(r) scale(sx, sy) translate(-px, -py). */
  place(x: number, y: number, r: number, sx: number, sy: number, px = 0, py = 0): void {
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    const a = cos * sx;
    const b = sin * sx;
    const c = -sin * sy;
    const d = cos * sy;
    this.set(a, b, c, d, x - (a * px + c * py), y - (b * px + d * py));
  }
}

/** Opacity that touches the DOM only when it visibly changes. */
class Fade {
  private last = -1;
  constructor(private readonly el: SVGElement) {}

  set(v: number): void {
    const q = Math.round(clamp(v, 0, 1) * 40) / 40;
    if (q === this.last) return;
    this.last = q;
    this.el.style.opacity = q >= 1 ? "" : String(q);
    this.el.style.display = q <= 0 ? "none" : "";
  }
}

/** A round-capped stroke drawn twice: a rim-colored outline under the fur. */
class Rope {
  readonly group: SVGGElement;
  private readonly a: DOMPoint[] = [];
  private readonly b: DOMPoint[] = [];
  readonly outline: SVGPolylineElement;
  private readonly fill: SVGPolylineElement;
  private width = -1;

  constructor(parent: Element, points: number, width: number, paint: string) {
    this.group = el("g", {}, parent);
    const zeros = Array.from({ length: points }, () => "0,0").join(" ");
    const common = { points: zeros, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };
    this.outline = el("polyline", { ...common, stroke: C.rim }, this.group);
    this.fill = el("polyline", { ...common, stroke: paint }, this.group);
    for (let i = 0; i < points; i++) {
      this.a.push(this.outline.points.getItem(i));
      this.b.push(this.fill.points.getItem(i));
    }
    this.setWidth(width);
  }

  point(i: number, x: number, y: number): void {
    const a = this.a[i];
    const b = this.b[i];
    a.x = x;
    a.y = y;
    b.x = x;
    b.y = y;
  }

  setWidth(w: number): void {
    if (Math.abs(w - this.width) < 0.1) return;
    this.width = w;
    this.outline.setAttribute("stroke-width", (w + 2 * RIM).toFixed(1));
    this.fill.setAttribute("stroke-width", w.toFixed(1));
  }
}

class Leg {
  readonly rope: Rope;
  readonly paw: Xf;
  readonly toes: Fade;
  readonly pads: Fade;
  readonly fade: Fade;
  readonly line: Fade;
  /** Two claws out (front paws only). */
  readonly claws: Fade | null = null;
  /** Last frame's points in the place group (root, joint, end) and paw radii, for hit tests. */
  readonly at = new Float64Array(8);
  visible = true;

  constructor(parent: Element, svg: SVGSVGElement, m: DOMMatrix, readonly width: number, paint: string, claws = false) {
    this.rope = new Rope(parent, 3, width, paint);
    const g = this.rope.group;
    this.fade = new Fade(g);
    this.line = new Fade(this.rope.outline);
    const paw = el("g", {}, g);
    this.paw = new Xf(paw, svg, m);
    if (claws) {
      // Under the paw's edge, so they come out from the fur at the toes.
      const d = "M-8 -5Q-12.5 -14 -11.5 -23Q-6.5 -15 -2.2 -6.6ZM8 -5Q12.5 -14 11.5 -23Q6.5 -15 2.2 -6.6Z";
      this.claws = new Fade(el("path", { d, fill: "#f4f0e6", stroke: C.rim, "stroke-width": 1.2, "stroke-linejoin": "round" }, paw));
      this.claws.set(0);
    }
    el("ellipse", { rx: 15, ry: 9, fill: C.paw, stroke: C.rim, "stroke-width": RIM }, paw);
    const toes = el("path", { d: "M-6 0.5v5M0 0.5v6M6 0.5v5", stroke: C.rim, "stroke-width": 1.4, "stroke-linecap": "round", fill: "none" }, paw);
    this.toes = new Fade(toes);
    const pads = el("g", { fill: C.pads }, paw);
    el("ellipse", { cx: 0, cy: 2.6, rx: 6, ry: 4.4 }, pads);
    el("circle", { cx: -7.4, cy: -4.2, r: 2.6 }, pads);
    el("circle", { cx: 0, cy: -6.8, r: 2.7 }, pads);
    el("circle", { cx: 7.4, cy: -4.2, r: 2.6 }, pads);
    this.pads = new Fade(pads);
  }
}

class Eye {
  readonly root: Xf;
  readonly open: Xf;
  readonly lid: Xf;
  readonly pupil: SVGEllipseElement;
  readonly shine: SVGCircleElement;
  readonly glint: SVGCircleElement;
  readonly openFade: Fade;
  readonly happy: Fade;
  readonly closed: Fade;
  readonly cross: Fade;

  constructor(parent: Element, svg: SVGSVGElement, m: DOMMatrix, ids: { iris: string; clip: string }, readonly side: -1 | 1) {
    const root = el("g", {}, parent);
    this.root = new Xf(root, svg, m);
    const open = el("g", {}, root);
    this.open = new Xf(open, svg, m);
    this.openFade = new Fade(open);
    el("ellipse", { rx: 15.5, ry: 18, fill: `url(#${ids.iris})` }, open);
    // The outline goes under the lid, which is clipped a little wider than
    // the iris so a lowered lid hides the top of the outline too.
    el("ellipse", { rx: 15.5, ry: 18, fill: "none", stroke: C.pupil, "stroke-width": 2 }, open);
    const inner = el("g", { "clip-path": `url(#${ids.clip})` }, open);
    this.pupil = el("ellipse", { cx: 0, cy: 1, rx: 3.6, ry: 13, fill: C.pupil }, inner);
    this.shine = el("circle", { cx: -5, cy: -7, r: 4.4, fill: "#fff" }, inner);
    this.glint = el("circle", { cx: 5, cy: 9, r: 1.9, fill: "#fff", opacity: 0.9 }, inner);
    const lid = el("g", {}, inner);
    this.lid = new Xf(lid, svg, m);
    el("path", { d: "M-26 -46H26V0Q0 5 -26 0Z", fill: C.lid }, lid);
    el("path", { d: "M-26 0Q0 5 26 0", stroke: C.pupil, "stroke-width": 2.6, fill: "none" }, lid);
    const stroke = { fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };
    this.happy = new Fade(el("path", { ...stroke, d: "M-13 3Q0 -11 13 3", stroke: C.iris, "stroke-width": 4.5 }, root));
    this.closed = new Fade(el("path", { ...stroke, d: "M-13 -1Q0 8 13 -1", stroke: C.closedEye, "stroke-width": 3.6 }, root));
    // > on the left eye, < on the right: both point inward.
    const d = side < 0 ? "M-8 -9L7 0L-8 9" : "M8 -9L-7 0L8 9";
    this.cross = new Fade(el("path", { ...stroke, d, stroke: C.iris, "stroke-width": 4.5 }, root));
  }
}

class Ear {
  readonly xf: Xf;
  readonly shape: SVGPathElement;
  readonly pivot: Point;
  /** The pink inside, hidden when she shows her back. */
  readonly inner: Fade;

  constructor(parent: Element, svg: SVGSVGElement, m: DOMMatrix, fur: string, readonly side: -1 | 1) {
    const g = el("g", {}, parent);
    this.xf = new Xf(g, svg, m);
    const s = side;
    this.shape = el("path", {
      d: `M${-64 * s} -22L${-55 * s} -92L${-8 * s} -54Z`,
      fill: fur,
      stroke: C.rim,
      "stroke-width": RIM,
      "stroke-linejoin": "round",
    }, g);
    const inner = el("g", {}, g);
    el("path", { d: `M${-53 * s} -36L${-49.5 * s} -76L${-22 * s} -51.5Z`, fill: C.earInner, opacity: 0.85, "stroke-linejoin": "round" }, inner);
    this.inner = new Fade(inner);
    this.pivot = { x: -36 * s, y: -38 };
  }
}

// 2D affine helpers on [a, b, c, d, e, f] (x' = a x + c y + e, y' = b x + d y + f).
type Affine = Float64Array;
const affine = (): Affine => Float64Array.of(1, 0, 0, 1, 0, 0);
function invert(m: Affine, out: Affine): void {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-9;
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  out[0] = a;
  out[1] = b;
  out[2] = c;
  out[3] = d;
  out[4] = -(a * m[4] + c * m[5]);
  out[5] = -(b * m[4] + d * m[5]);
}

export class CatBody implements Body {
  readonly kind = "cat" as const;
  readonly element: HTMLDivElement;
  /** The scruff above the ground while sitting upright, as a share of the character height. */
  readonly grip = (SCRUFF / CAT_HEIGHT) * CAT_SHARE;
  /** A cat sits on its haunches: the seat is at its paws. */
  readonly seat = 0;

  private readonly svg: SVGSVGElement;
  private readonly m: DOMMatrix;
  private readonly rand: () => number;
  private frame: Frame = { width: 1, height: 1, character: 1, anchor: { x: 0.5, y: 0.5 } };
  /** CSS pixels per cat unit. */
  private s = 1;

  // Parts.
  private readonly place: Xf;
  private readonly back: SVGGElement;
  private readonly front: SVGGElement;
  private readonly tailFrontSlot: SVGGElement;
  /** Front legs under the head (but over the body), unless a paw goes over the face. */
  private readonly mid: SVGGElement;
  private readonly tail: Rope;
  private readonly legs: Leg[];
  private readonly torso: SVGEllipseElement[];
  private readonly headXf: Xf;
  private readonly headShape: SVGPathElement;
  private readonly stripe: Xf;
  private readonly ears: Ear[];
  private readonly whiskers: Xf[];
  private readonly eyes: Eye[];
  private readonly nose: Xf;
  private readonly mouth: Xf;
  private readonly mouthOpen: Xf;
  private readonly mouthOpenFade: Fade;
  private readonly mouthW: Fade;
  private readonly frown: Fade;
  private readonly fangs: Fade;
  private readonly blush: Fade;
  private readonly blushXf: Xf[];
  private readonly collar: Xf;
  private readonly collarFade: Fade;
  /** Eyes, nose, mouth, whiskers and blush: hidden when she shows her back. */
  private readonly faceFade: Fade;
  private tailInFront = false;
  /** Where each front leg is drawn now: 0 behind the body, 1 under the head, 2 over it. */
  private readonly legSlot = [-1, -1];

  // Blend state.
  private ready = false;
  private readyFace = false;
  /** How far into the stretch gesture (0 … 1), which blends in its own pose. */
  private stretch = 0;
  private readonly weights = new Float64Array(FAMILIES.length);
  /** What each family adds to the pose this frame, gesture families included. */
  private readonly eff = new Float64Array(FAMILIES.length);
  private readonly scratch = new Float64Array(POSE_SIZE);
  private readonly pose = new Float64Array(POSE_SIZE);
  private readonly gestureW = new Float64Array(GESTURES.length);
  /** gestureW with the idle gestures faded out off a resting base. */
  private readonly gestureEff = new Float64Array(GESTURES.length);
  /**
   * Each gesture's own time: the current one's gestureTime, frozen where it
   * was for one fading out, so a new gesture starting (gestureTime back to 0)
   * doesn't snap a rolled-over, stretching or pouncing cat out of her pose.
   */
  private readonly clock = new Float64Array(GESTURES.length);
  private readonly face = new Float64Array(FACE_SIZE);
  private readonly faceGoal = new Float64Array(FACE_SIZE);
  private readonly ctx: Ctx = { t: 0, phase: 0, lift: 0, turn: 0, sleep: 0, swingVel: 0, gt: 0, ledge: 0 };
  private side = -1;
  private sideGoal = -1;
  private feature = { x: 0, y: 0 };
  private lastSwing = 0;
  private dangleW = 0;
  private lookTurn = 0;
  /** -1 looking up … 1 looking down: the face features shift with it. */
  private lookPitch = 0;
  private pupil = { x: 0, y: 0 };
  private dt = 0;
  // Springs from window moves (cat units, place-group space).
  private drag = { x: 0, y: 0, vx: 0, vy: 0 };
  private blinkIn = 2.4;
  private blinkT = -1;
  private twitchIn = 3;
  private twitchT = -1;
  private twitchSide = 0;
  /** The last stroke of a petting the ear flick counted (-1: not petted). */
  private petStroke = -1;
  // Idle life: slow blinks, tail-tip curls, an ear swiveling to listen.
  private slowIn = 6;
  private slowT = -1;
  private slow = 0;
  private curlIn = 2.5;
  private curlT = -1;
  private curlDir = 1;
  private swivelIn = 4;
  private swivelT = -1;
  private swivelSide = 0;

  // Last frame, for hit tests and head().
  private readonly placeM = affine();
  private readonly placeInv = affine();
  private readonly headM = affine();
  private readonly earM = [affine(), affine()];
  private readonly tailAt = new Float64Array((TAIL_SEGMENTS + 1) * 2);
  private tailWidth = TAIL_WIDTH;
  /** How near the viewer the tail is on average after the turntable turn (cat units). */
  private tailDepth = -50;
  private readonly headPoint = { x: 0, y: 0, r: 10 };
  /** The front paws' centres (FN, FF) in place-group units, and the mouth in head units, from the last frame. */
  private readonly pawAt = new Float64Array(4);
  private readonly mouthAt = { x: 0, y: 38 };
  private readonly handsOut = { left: { x: 0, y: 0 }, right: { x: 0, y: 0 }, leftAngle: 0, rightAngle: 0, mouth: { x: 0, y: 0 } };
  private drawn = false;
  private readonly probe = { x: 0, y: 0 };
  /** The turntable's x scale and depth shift (side included), from the last frame. */
  private spinX = -1;
  private spinZ = 0;

  constructor(seed = Math.floor(Math.random() * 1e9)) {
    this.rand = random(seed);
    const n = ++instances;
    const id = (name: string) => `kuro${n}-${name}`;
    this.element = document.createElement("div");
    // The brain hit-tests the drawing itself; the browser need not hit-test SVG shapes.
    this.element.style.cssText = "position:absolute;left:0;top:0;overflow:hidden;pointer-events:none";
    const svg = el("svg", { xmlns: NS }, this.element);
    svg.style.display = "block";
    svg.style.overflow = "hidden";
    this.svg = svg;
    this.m = svg.createSVGMatrix();
    const m = this.m;

    const defs = el("defs", {}, svg);
    // One gradient for everything in the place group, so torso, legs and tail
    // join without seams.
    const fur = el("linearGradient", { id: id("fur"), gradientUnits: "userSpaceOnUse", x1: 0, y1: -120, x2: 0, y2: 0 }, defs);
    el("stop", { offset: 0, "stop-color": C.furTop }, fur);
    el("stop", { offset: 1, "stop-color": C.furBottom }, fur);
    const furHead = el("linearGradient", { id: id("head"), x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    el("stop", { offset: 0, "stop-color": C.furTop }, furHead);
    el("stop", { offset: 1, "stop-color": C.furBottom }, furHead);
    const iris = el("radialGradient", { id: id("iris"), cx: 0.5, cy: 0.62, r: 0.6 }, defs);
    el("stop", { offset: 0, "stop-color": C.irisLight }, iris);
    el("stop", { offset: 0.6, "stop-color": C.iris }, iris);
    el("stop", { offset: 1, "stop-color": C.irisDark }, iris);
    const clip = el("clipPath", { id: id("eye") }, defs);
    el("ellipse", { rx: 16.6, ry: 19.1 }, clip);
    const furPaint = `url(#${id("fur")})`;
    const headPaint = `url(#${id("head")})`;

    const place = el("g", {}, svg);
    this.place = new Xf(place, svg, m);
    this.back = el("g", {}, place);
    this.tail = new Rope(this.back, TAIL_SEGMENTS + 1, TAIL_WIDTH, furPaint);
    const legHF = new Leg(this.back, svg, m, HIND_WIDTH, furPaint);
    const legHN = new Leg(this.back, svg, m, HIND_WIDTH, furPaint);

    // The torso: two ellipses whose outlines are drawn under both fills, so
    // only the union's silhouette shows.
    const torsoG = el("g", {}, place);
    const outline = { fill: C.rim, stroke: C.rim, "stroke-width": 2 * RIM };
    const chestO = el("ellipse", outline, torsoG);
    const haunchO = el("ellipse", outline, torsoG);
    const chestF = el("ellipse", { fill: furPaint }, torsoG);
    const haunchF = el("ellipse", { fill: furPaint }, torsoG);
    this.torso = [chestO, haunchO, chestF, haunchF];
    this.tailFrontSlot = el("g", {}, place);
    this.mid = el("g", {}, place);

    // Head.
    const headG = el("g", {}, place);
    this.headXf = new Xf(headG, svg, m);
    this.ears = [new Ear(headG, svg, m, headPaint, -1), new Ear(headG, svg, m, headPaint, 1)];
    this.headShape = el("path", {
      d: "M-72 3C-74 -45 -38 -65 0 -65C38 -65 74 -45 72 3C72 45 40 65 0 65C-40 65 -72 45 -72 3Z",
      fill: headPaint,
      stroke: C.rim,
      "stroke-width": 2.4,
    }, headG);
    const stripe = el("path", { d: "M-46 -45C-26 -57 26 -57 46 -45", stroke: C.rim, "stroke-width": 5, fill: "none", "stroke-linecap": "round", opacity: 0.7 }, headG);
    this.stripe = new Xf(stripe, svg, m);
    const faceG = el("g", {}, headG);
    this.faceFade = new Fade(faceG);
    this.whiskers = [-1, 1].map((s) => {
      const w = el("path", {
        d: `M${-64 * s} 13l${-15 * s} -4M${-64 * s} 21l${-16 * s} 2`,
        stroke: C.whisker,
        "stroke-width": 1.6,
        "stroke-linecap": "round",
        fill: "none",
      }, faceG);
      return new Xf(w, svg, m);
    });
    const blush = el("g", { fill: C.blush, opacity: 0.5 }, faceG);
    this.blush = new Fade(blush);
    this.blushXf = [-1, 1].map((s) => new Xf(el("ellipse", { cx: 46 * s, cy: 31, rx: 10, ry: 5 }, blush), svg, m));
    const ids = { iris: id("iris"), clip: id("eye") };
    this.eyes = [new Eye(faceG, svg, m, ids, -1), new Eye(faceG, svg, m, ids, 1)];
    const nose = el("path", { d: "M-5 24L5 24L0 30Z", fill: C.nose, stroke: C.noseLine, "stroke-width": 1, "stroke-linejoin": "round" }, faceG);
    this.nose = new Xf(nose, svg, m);
    const mouth = el("g", {}, faceG);
    this.mouth = new Xf(mouth, svg, m);
    const line = { stroke: C.mouthLine, "stroke-width": 1.8, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" };
    const open = el("g", {}, mouth);
    this.mouthOpen = new Xf(open, svg, m);
    this.mouthOpenFade = new Fade(open);
    el("path", { d: "M-10 35Q-5 40 0 35.5Q5 40 10 35Q10 50 0 52Q-10 50 -10 35Z", fill: C.mouth, stroke: C.mouthLine, "stroke-width": 1.4, "stroke-linejoin": "round" }, open);
    el("ellipse", { cx: 0, cy: 46.5, rx: 5, ry: 3.4, fill: C.tongue }, open);
    this.fangs = new Fade(el("path", { d: "M-7.5 36.4L-5.6 41.5L-3.6 36.9ZM7.5 36.4L5.6 41.5L3.6 36.9Z", fill: "#fff" }, open));
    el("path", { ...line, d: "M0 29.5V35.5", "stroke-width": 1.6 }, mouth);
    this.mouthW = new Fade(el("path", { ...line, d: "M-10 35Q-5 41 0 35Q5 41 10 35" }, mouth));
    this.frown = new Fade(el("path", { ...line, d: "M-8 41Q0 35.5 8 41" }, mouth));

    // Front legs start under the head (see render for when they move over
    // it, so paws can cover the face). The collar goes over their shoulders
    // and under paws raised in front of it.
    const collar = el("g", {}, place);
    this.collar = new Xf(collar, svg, m);
    this.collarFade = new Fade(collar);
    this.front = el("g", {}, place);
    const legFF = new Leg(this.mid, svg, m, FRONT_WIDTH, furPaint);
    const legFN = new Leg(this.mid, svg, m, FRONT_WIDTH, furPaint, true);
    this.legs = [legFN, legFF, legHN, legHF];
    el("path", { d: "M-40 -7C-20 5 20 5 40 -7L38 3C20 13 -20 13 -38 3Z", fill: C.collar, stroke: C.collarLine, "stroke-width": 1.6, "stroke-linejoin": "round" }, collar);
    el("circle", { cx: 0, cy: 12, r: 8, fill: C.bell, stroke: C.bellLine, "stroke-width": 1.6 }, collar);
    el("path", { d: "M-4 14h8M0 14v4", stroke: C.bellSlot, "stroke-width": 1.4, fill: "none", "stroke-linecap": "round" }, collar);
  }

  layout(frame: Frame, _pixelRatio: number): void {
    this.frame = frame;
    this.s = (CAT_SHARE * frame.character) / CAT_HEIGHT;
    const w = Math.max(1, frame.width);
    const h = Math.max(1, frame.height);
    this.element.style.width = `${w}px`;
    this.element.style.height = `${h}px`;
    this.svg.setAttribute("width", String(w));
    this.svg.setAttribute("height", String(h));
    this.svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  }

  carry(dx: number, dy: number): void {
    // The window moved; in its frame the tail tip and ears lag behind.
    const s = this.s || 1;
    const a = -Math.atan2(this.placeM[1], this.placeM[0]);
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const x = (dx * cos - dy * sin) / s;
    const y = (dx * sin + dy * cos) / s;
    this.drag.x = clamp(this.drag.x - x * 0.6, -30, 30);
    this.drag.y = clamp(this.drag.y - y * 0.6, -30, 30);
  }

  update(dt: number, motion: Motion): void {
    const step = Math.min(Math.max(dt, 0), 0.1);
    this.dt = step;
    this.blend(step, motion);
    this.springs(step, motion);
    this.expressions(step, motion);
    this.render(motion);
  }

  // ------------------------------------------------------------- blending

  private blend(dt: number, m: Motion): void {
    const c = this.ctx;
    c.t = m.time;
    c.phase = m.walkPhase;
    c.turn = Math.min(1, Math.abs(m.facing));
    if (Math.abs(m.facing) > 0.12) this.sideGoal = Math.sign(m.facing);
    const sv = dt > 0 ? (m.swing - this.lastSwing) / dt : 0;
    this.lastSwing = m.swing;
    if (!this.ready) {
      this.side = this.sideGoal;
      c.lift = m.airLift;
      c.sleep = m.eyesClosed ? 1 : 0;
      this.weights.fill(0);
      this.weights[FAMILY_INDEX[m.base]] = 1;
      this.dangleW = m.base === "dangle" ? 1 : 0;
      this.feature.y = m.base === "dangle" ? -SCRUFF : 0;
    }
    this.side += (this.sideGoal - this.side) * ease(9, dt);
    c.lift += (m.airLift - c.lift) * ease(8, dt);
    c.sleep += ((m.eyesClosed ? 1 : 0) - c.sleep) * ease(m.eyesClosed ? 1.6 : 6, dt);
    c.swingVel += (clamp(sv, -12, 12) - c.swingVel) * ease(10, dt);

    // Family weights follow the base (the gesture families stay at 0 here).
    const kb = ease(BASE_RATE[m.base], dt);
    const w = this.weights;
    for (let i = 0; i < FAMILIES.length; i++) {
      const goal = FAMILIES[i] === m.base ? 1 : 0;
      w[i] += (goal - w[i]) * kb;
    }
    this.dangleW = w[DANGLE];

    // Gestures ease in and out: the idle ones softly, and only on a resting base.
    const rest = clamp(w[STAND] + w[SIT] + w[LOAF], 0, 1);
    const ledge = rest > 0.001 ? w[SIT] / rest : 0;
    const loaf = rest > 0.001 ? w[LOAF] / rest : 0;
    c.ledge = ledge;
    c.gt = m.gestureTime;
    const g = this.gestureW;
    const ge = this.gestureEff;
    for (let i = 0; i < GESTURES.length; i++) {
      const goal = GESTURES[i] === m.gesture ? 1 : 0;
      const idle = i >= IDLE_FROM;
      const rate = idle ? (goal ? 4 : 5) : goal ? 9 : 7;
      g[i] = this.ready ? g[i] + (goal - g[i]) * ease(rate, dt) : goal;
      ge[i] = idle ? g[i] * rest : g[i];
      if (goal) this.clock[i] = m.gestureTime;
    }
    const clock = this.clock;

    // The stretch, chin, bounce and kick on a ledge are poses of their own;
    // so are the cat habits' pounce, rolling over, loaf and big stretch.
    let stretch = m.gesture === "stretch" ? envelope(m.gestureTime, 0.45, 0.6, 2.3) : 0;
    let bow = ge[G.catStretch] * stretchCurve(clock[G.catStretch]);
    let chin = ge[G.chin];
    let pounce = ge[G.bounce];
    let lie = ge[G.kick] * ledge;
    let leap = ge[G.pounce];
    let roll = ge[G.rollOver] * rollCurve(clock[G.rollOver]);
    let bread = ge[G.loaf];
    let special = stretch + bow + chin + pounce + lie + leap + roll + bread;
    if (special > 1) {
      stretch /= special;
      bow /= special;
      chin /= special;
      pounce /= special;
      lie /= special;
      leap /= special;
      roll /= special;
      bread /= special;
      special = 1;
    }
    const e = this.eff;
    for (let i = 0; i < FAMILIES.length; i++) e[i] = w[i] * (1 - special);
    e[BOW] = stretch + bow;
    e[CHIN] = chin;
    e[LIE] = lie;
    e[POUNCE] = pounce;
    e[LEAP] = leap;
    e[ROLL] = roll;
    e[BREAD] = bread;
    const p = this.pose;
    p.fill(0);
    let total = 0;
    for (let i = 0; i < FAMILIES.length; i++) {
      const wi = e[i];
      if (wi < 0.002) continue;
      c.gt = FAMILY_CLOCK[i] >= 0 ? clock[FAMILY_CLOCK[i]] : m.gestureTime;
      POSES[FAMILIES[i] as Family](this.scratch, c);
      for (let j = 0; j < POSE_SIZE; j++) p[j] += this.scratch[j] * wi;
      total += wi;
    }
    c.gt = m.gestureTime;
    // Normalize what was skipped.
    if (total > 0 && Math.abs(total - 1) > 1e-6) for (let j = 0; j < POSE_SIZE; j++) p[j] /= total;
    this.stretch = stretch;

    // Gestures layer on top.
    let lx = NaN;
    let ly = NaN;
    if (
      m.look &&
      (g[G.reach] > 0.001 || ge[G.tilt] > 0.001 || ge[G.search] > 0.001 || ge[G.highFive] > 0.001 || ge[G.listen] > 0.001 || ge[G.purr] > 0.001 ||
        ge[G.bat] > 0.001 || ge[G.headBump] > 0.001)
    ) {
      // The pointer in authored units (un-mirrored).
      const q = this.toPlace(m.look.x, m.look.y);
      const side = Math.abs(this.side) < 0.3 ? 0.3 * Math.sign(this.side || 1) : this.side;
      lx = q.x / side;
      ly = q.y;
    }
    gestures(p, ge, m.time, m.gestureTime, lx, ly, loaf, ledge, m.variant, clock);
    // Now and then the tail tip curls one way and back.
    if (this.curlT >= 0) tailWave(p, 0, 0, this.curlDir * 0.9 * Math.sin((this.curlT / 1.2) * Math.PI) * (1 - this.dangleW));

    // The anchored feature: the scruff while held, the ground otherwise.
    const fy = m.base === "dangle" ? -SCRUFF : 0;
    if (!this.ready) this.feature.y = fy;
    else this.feature.y += (fy - this.feature.y) * ease(m.base === "dangle" ? 30 : 16, dt);
    this.ready = true;
  }

  private springs(dt: number, m: Motion): void {
    // Tail and ears spring back after the window carried them.
    const d = this.drag;
    const w = 11;
    d.vx += (-w * w * d.x - 2 * 0.55 * w * d.vx) * dt;
    d.vy += (-w * w * d.y - 2 * 0.55 * w * d.vy) * dt;
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    // Blinks and ear twitches.
    this.blinkIn -= dt;
    if (this.blinkT < 0 && this.blinkIn <= 0) {
      this.blinkT = 0;
      this.blinkIn = 2 + this.rand() * 4.5;
    }
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      if (this.blinkT > 0.18) {
        this.blinkT = -1;
        // Sometimes a quick double blink.
        if (this.rand() < 0.2) this.blinkIn = 0.12;
      }
    }
    this.twitchIn -= dt;
    if (this.twitchT < 0 && this.twitchIn <= 0 && !m.eyesClosed) {
      this.twitchT = 0;
      this.twitchSide = this.rand() < 0.5 ? 0 : 1;
      this.twitchIn = 3 + this.rand() * 7;
    }
    // Petted: an ear flicks as her hand leaves it, every other stroke, one ear then the other.
    const pet = this.gestureEff[G.purr];
    if (pet > 0.5 && m.gesture === "purr") {
      const k = Math.floor((m.gestureTime - 0.8 * PURR_STROKE) / PURR_STROKE);
      if (k >= 0 && k !== this.petStroke) {
        this.petStroke = k;
        if (k % 2 === 1 && this.twitchT < 0) {
          this.twitchT = 0;
          this.twitchSide = (k >> 1) % 2;
        }
      }
    } else this.petStroke = -1;
    if (this.twitchT >= 0) {
      this.twitchT += dt;
      if (this.twitchT > 0.35) this.twitchT = -1;
    }
    // Idle life. A slow blink only when calm and awake, on a resting base.
    const g = m.gesture;
    const calm = !m.eyesClosed && (m.mood === "neutral" || m.mood === "relaxed" || m.mood === "happy") &&
      (g === "none" || g === "heart" || g === "chin" || !known(g)) && (m.base === "stand" || m.base === "sit" || m.base === "floorSit");
    this.slowIn -= dt;
    if (this.slowT < 0 && this.slowIn <= 0) {
      this.slowIn = 8 + this.rand() * 12;
      if (calm) this.slowT = 0;
    }
    if (this.slowT >= 0) {
      this.slowT += dt;
      if (this.slowT > 1.8) this.slowT = -1;
    }
    // Content gestures add their own, on a beat (each on its own clock, so one fading out closes its eyes smoothly).
    this.slow = Math.max(
      slowBlink(this.slowT),
      this.beatBlink(G.heart, 1, 4.2),
      this.beatBlink(G.chin, 1.6, 5.2),
      this.beatBlink(G.listen, 1.4, 4.6),
      // Her "I love you", and now and then in a content loaf.
      this.beatBlink(G.slowBlink, 0.6, BLINK_CYCLE),
      this.beatBlink(G.loaf, 2.5, 6.5),
    );
    this.curlIn -= dt;
    if (this.curlT < 0 && this.curlIn <= 0) {
      this.curlT = 0;
      this.curlDir = this.rand() < 0.5 ? -1 : 1;
      this.curlIn = 3.5 + this.rand() * 6;
    }
    if (this.curlT >= 0) {
      this.curlT += dt;
      if (this.curlT > 1.2) this.curlT = -1;
    }
    this.swivelIn -= dt;
    if (this.swivelT < 0 && this.swivelIn <= 0 && !m.eyesClosed) {
      this.swivelT = 0;
      this.swivelSide = this.rand() < 0.5 ? 0 : 1;
      this.swivelIn = 5 + this.rand() * 9;
    }
    if (this.swivelT >= 0) {
      this.swivelT += dt;
      if (this.swivelT > 1.7) this.swivelT = -1;
    }
  }

  private expressions(dt: number, m: Motion): void {
    const goal = this.faceGoal;
    faceTarget(goal, m.mood, m.gesture, m.gestureTime, m.eyesClosed, this.stretch);
    const f = this.face;
    for (let i = 0; i < FACE_SIZE; i++) {
      if (!this.readyFace) {
        f[i] = goal[i];
        continue;
      }
      // Fur puffs up fast and settles slowly.
      const rate = i === F_PUFF && goal[i] < f[i] ? 2.5 : FACE_RATE[i];
      f[i] += (goal[i] - f[i]) * (1 - Math.exp(-rate * dt));
    }
    this.readyFace = true;
    // The head turns toward what she looks at (more when curious), and the
    // face tips up or down with it.
    let turn = 0;
    let pitch = 0;
    if (m.look) {
      const h = this.headPoint;
      const ge = this.gestureEff;
      const curious = Math.max(ge[G.tilt], ge[G.search], 0.5 * ge[G.listen], 0.6 * ge[G.bat]);
      // A slow blink is for the viewer: she faces them.
      const front = 1 - 0.85 * ge[G.slowBlink];
      turn = clamp((m.look.x - h.x) / (this.s * 260), -1, 1) * (0.3 + 0.4 * curious) * front;
      pitch = clamp((m.look.y - h.y) / (this.s * 240), -1, 1) * front;
    }
    // At a meal her face tips down to the saucer or the treat.
    const ge = this.gestureEff;
    const dish = ge[G.lap] * (1 - lapUp(this.clock[G.lap])) + 0.8 * ge[G.nibble] * (1 - nibbleUp(this.clock[G.nibble]));
    pitch += (1 - pitch) * 0.9 * dish;
    this.lookTurn += (turn - this.lookTurn) * ease(6, dt);
    this.lookPitch += (pitch - this.lookPitch) * ease(5, dt);
  }


  // ------------------------------------------------------------- drawing

  /** A gesture's slow blink, from `from` s into it and every `every` s after, on its own clock, by its weight. */
  private beatBlink(g: number, from: number, every: number): number {
    const gt = this.clock[g];
    return gt > from ? slowBlink((gt - from) % every) * this.gestureEff[g] : 0;
  }

  /** Window CSS pixels to the place group's coordinates (last frame). */
  private toPlace(x: number, y: number): { x: number; y: number } {
    const i = this.placeInv;
    this.probe.x = i[0] * x + i[2] * y + i[4];
    this.probe.y = i[1] * x + i[3] * y + i[5];
    return this.probe;
  }

  private render(m: Motion): void {
    const p = this.pose;
    const f = this.face;
    const side = this.side;
    const s = this.s;
    const fr = this.frame;

    // Place: anchor, scale, swing around the scruff while held, crouch
    // squash and lean around the feet, bounce and purr.
    // Positive swing moves the feet right: counter-clockwise on screen.
    const theta = -m.swing * this.dangleW;
    const crouch = m.crouch * (1 - this.dangleW);
    const sx = 1 + 0.12 * crouch;
    const sy = 1 - 0.2 * crouch;
    const lean = p[LEAN] * side;
    const purr = Math.max(this.gestureW[G.pat], this.gestureEff[G.hug], this.gestureEff[G.knead], 0.7 * this.gestureEff[G.headBump]);
    const jx = purr * 0.6 * (Math.sin(m.time * 91.7) + Math.sin(m.time * 57.3));
    const jy = p[BOUNCE] + purr * 0.4 * Math.sin(m.time * 73.1);
    // q = Sq · R(lean) · (p + j): [ma mc; mb md] + (me, mf)
    const cl = Math.cos(lean);
    const sl = Math.sin(lean);
    let ma = sx * cl;
    let mb = sy * sl;
    let mc = -sx * sl;
    let md = sy * cl;
    let me = ma * jx + mc * jy;
    let mf = mb * jx + md * jy;
    // Then around the scruff S = (0, -SCRUFF): R(theta)(q - S) + S - F.
    const ct = Math.cos(theta);
    const st = Math.sin(theta);
    const S = -SCRUFF;
    const ra = ct * ma - st * mb;
    const rb = st * ma + ct * mb;
    const rc = ct * mc - st * md;
    const rd = st * mc + ct * md;
    const re = ct * me - st * (mf - S);
    const rf = st * me + ct * (mf - S) + S - this.feature.y;
    ma = ra * s;
    mb = rb * s;
    mc = rc * s;
    md = rd * s;
    me = re * s + fr.anchor.x - this.feature.x * s;
    mf = rf * s + fr.anchor.y;
    const P = this.placeM;
    P[0] = ma;
    P[1] = mb;
    P[2] = mc;
    P[3] = md;
    P[4] = me;
    P[5] = mf;
    invert(P, this.placeInv);
    this.place.set(ma, mb, mc, md, me, mf);

    // The turntable turn (the spin, or turned toward a partner): x narrows
    // by its cosine and nearer parts come forward by their depth times its
    // sine; past side on she shows her back.
    const spinC = p[SPIN_C];
    const xs = side * spinC;
    const zs = side * p[SPIN_S];
    this.spinX = xs;
    this.spinZ = zs;
    const backView = spinC < -0.1;

    // Torso.
    const puff = f[F_PUFF];
    const fluff = 1 + 0.04 * puff;
    const torso = this.torso;
    const chestX = xs * p[CX] + zs * Z_CHEST;
    const haunchX = xs * p[BX] + zs * Z_HAUNCH;
    ellipse(torso[0], chestX, p[CY], p[CRX] * fluff, p[CRY] * fluff);
    ellipse(torso[2], chestX, p[CY], p[CRX] * fluff, p[CRY] * fluff);
    ellipse(torso[1], haunchX, p[BY], p[BRX] * fluff, p[BRY] * fluff);
    ellipse(torso[3], haunchX, p[BY], p[BRX] * fluff, p[BRY] * fluff);

    // Layering: front legs tuck under the chin, and come over the head when
    // a paw goes up to the face or holds the screen edge; side on, the far
    // front leg goes behind the body. In a loaf the tail wraps around the front.
    const e = this.eff;
    let sideOn = 0;
    for (let i = 0; i < FAMILIES.length; i++) if (SIDE_ON[FAMILIES[i] as Family]) sideOn += e[i];
    const g = this.gestureEff;
    const both = g[G.shy] > 0.3 || g[G.cheer] > 0.3 || g[G.heart] > 0.3 || g[G.waveBoth] > 0.3 || e[CHIN] > 0.5;
    const near = both || g[G.wave] > 0.3 || g[G.reach] > 0.3 || g[G.fingerHeart] > 0.3 || g[G.peace] > 0.3 ||
      this.weights[PEEK] > 0.5 || p[OVER_N] > 0.4;
    // Turned side on, the far front paw goes behind her (front toward +x,
    // that is the +x one); showing her back, both do.
    const turned = !backView && Math.abs(p[SPIN_S]) > 0.6;
    const ffSlot = backView || (turned && p[SPIN_S] < 0) ? 0 : both || p[OVER_F] > 0.4 ? 2 : sideOn > 0.5 ? 0 : 1;
    const fnSlot = backView || (turned && p[SPIN_S] > 0) ? 0 : near ? 2 : 1;
    if (ffSlot !== this.legSlot[0] || fnSlot !== this.legSlot[1]) {
      this.legSlot[0] = ffSlot;
      this.legSlot[1] = fnSlot;
      // Re-append both, far leg first, so it stays behind when they share a layer.
      this.layerOf(ffSlot).appendChild(this.legs[FF].rope.group);
      this.layerOf(fnSlot).appendChild(this.legs[FN].rope.group);
    }

    // Legs: two-bone IK from shoulder (or hip) to paw.
    for (let i = 0; i < 4; i++) this.drawLeg(i, xs, zs * Z_LEG[i]);

    // Tail.
    this.drawTail(xs, zs, puff);
    // In a loaf, or hugging herself, the tail wraps round the front; turned
    // round, it comes in front when it is on the near side of her.
    const tailFront =
      (e[LOAF] + (e[CHIN] + e[BREAD]) * (1 - this.ctx.ledge) + g[G.hug] + g[G.listen] + g[G.knead] > 0.5 && e[BOW] < 0.5 && e[ROLL] < 0.3) ||
      this.tailDepth > 20;
    if (tailFront !== this.tailInFront) {
      this.tailInFront = tailFront;
      if (tailFront) this.tailFrontSlot.appendChild(this.tail.group);
      else this.back.insertBefore(this.tail.group, this.back.firstChild);
    }

    // Head.
    const hx = xs * p[HX] + zs * Z_HEAD + jx * 0.6;
    const hy = p[HY];
    // Held by the scruff, the head stays nearly upright while the body swings.
    const tilt = side * p[TILT] + m.swing * 0.65 * this.dangleW;
    const squish = p[SQUISH];
    const hc = Math.cos(tilt);
    const hs = Math.sin(tilt);
    const H = this.headM;
    H[0] = hc;
    H[1] = hs;
    H[2] = -hs * squish;
    H[3] = hc * squish;
    H[4] = hx;
    H[5] = hy;
    this.headXf.set(H[0], H[1], H[2], H[3], H[4], H[5]);
    // The head point for pats, bubbles and Zs, in window pixels.
    const hp = this.headPoint;
    hp.x = ma * hx + mc * hy + me;
    hp.y = mb * hx + md * hy + mf;
    hp.r = 68 * s;

    const turn = clamp(side * p[TURN] + this.lookTurn, -1, 1);
    this.drawFace(turn, m, p[EAR_OUT] + f[F_EAR_OUT], p[EAR_FLAT] * f[F_EAR_FLAT]);
    const front = smooth01((spinC + 0.16) / 0.2);
    this.faceFade.set(front);
    this.ears[0].inner.set(front);
    this.ears[1].inner.set(front);
    this.collarFade.set(smooth01((spinC + 0.45) / 0.35));

    // Collar under the chin, turning with the head.
    const cs = 1 - 0.28 * Math.abs(turn);
    const cx = turn * 10;
    const cy = 66;
    this.collar.set(hc * cs, hs * cs, -hs, hc, hx + hc * cx - hs * cy * squish, hy + hs * cx + hc * cy * squish);
    this.drawn = true;
  }

  private layerOf(slot: number): SVGGElement {
    return slot === 0 ? this.back : slot === 1 ? this.mid : this.front;
  }

  /** Draws a leg, its x scaled by `xs` and shifted by `dx` (the turntable). */
  private drawLeg(i: number, xs: number, dx: number): void {
    const p = this.pose;
    const leg = this.legs[i];
    const b = LEGS + i * LEG_SIZE;
    const size = p[b + PAW];
    leg.fade.set(size * 4);
    leg.visible = size > 0.05;
    if (!leg.visible) {
      // Tucked away (a loaf): where it would be, for hands().
      if (i < 2) {
        this.pawAt[2 * i] = xs * p[b + PX] + dx;
        this.pawAt[2 * i + 1] = p[b + PY];
      }
      return;
    }
    const rx = p[b + RX];
    const ry = p[b + RY];
    const px = p[b + PX];
    const py = p[b + PY];
    const l1 = LEG_LENGTH[i][0];
    const l2 = LEG_LENGTH[i][1];
    let ux = px - rx;
    let uy = py - ry;
    const dist = Math.hypot(ux, uy) || 1e-6;
    ux /= dist;
    uy /= dist;
    let jx: number;
    let jy: number;
    if (dist < l1 + l2) {
      const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
      const h = Math.sqrt(Math.max(0, l1 * l1 - a * a)) * clamp(p[b + BEND], -1, 1);
      jx = rx + ux * a - uy * h;
      jy = ry + uy * a + ux * h;
    } else {
      const a = (dist * l1) / (l1 + l2);
      jx = rx + ux * a;
      jy = ry + uy * a;
    }
    // The leg ends inside the paw so its cap never shows below it.
    let ex = px - jx;
    let ey = py - jy;
    const el2 = Math.hypot(ex, ey) || 1e-6;
    const back = Math.min(4, el2 * 0.5);
    ex = px - (ex / el2) * back;
    ey = py - (ey / el2) * back;
    // Held up, the paws lag when the pointer drags her around.
    const lag = this.dangleW * (i >= 2 ? 0.3 : 0.15);
    const lagX = this.drag.x * lag;
    const lagY = this.drag.y * lag * 0.5;
    const at = leg.at;
    at[0] = xs * rx + dx;
    at[1] = ry;
    at[2] = xs * jx + dx + lagX * 0.5;
    at[3] = jy + lagY * 0.5;
    at[4] = xs * ex + dx + lagX;
    at[5] = ey + lagY;
    leg.rope.point(0, at[0], at[1]);
    leg.rope.point(1, at[2], at[3]);
    leg.rope.point(2, at[4], at[5]);
    leg.line.set(p[b + LINE]);
    const raise = p[b + RAISE];
    const k = size;
    const psx = (1 - 0.08 * raise) * k;
    const psy = (1 + 0.32 * raise) * k;
    at[6] = 15 * psx;
    at[7] = 9 * psy;
    leg.paw.place(xs * px + dx + lagX, py + lagY, 0, psx, psy);
    if (i < 2) {
      this.pawAt[2 * i] = xs * px + dx + lagX;
      this.pawAt[2 * i + 1] = py + lagY;
    }
    const beans = clamp(p[b + BEANS], 0, 1);
    leg.pads.set(beans * 1.4 - 0.2);
    leg.toes.set(1 - beans * 1.5);
    leg.claws?.set(p[CLAWS] * 1.5 - 0.2);
  }

  /** Draws the tail, its x scaled by `xs`, its depth shifting it by `zs` (the turntable). */
  private drawTail(xs: number, zs: number, puff: number): void {
    const p = this.pose;
    const at = this.tailAt;
    // On the ground the tail lies along it rather than through it, even
    // halfway through a blend that swings it down.
    const e = this.eff;
    let floor = (e[CHIN] + e[POUNCE] + e[LEAP] + e[ROLL] + e[BREAD]) * (1 - this.ctx.ledge);
    for (let i = 0; i < FAMILIES.length; i++) if (ON_FLOOR[i]) floor += e[i];
    floor = clamp(floor, 0, 1);
    const limit = -this.tailWidth / 2 - 1;
    const x0 = p[TAIL_X];
    const spinC = p[SPIN_C];
    const spinS = p[SPIN_S];
    let x = x0;
    let y = p[TAIL_Y];
    let depth = 0;
    at[0] = xs * x + zs * Z_TAIL;
    at[1] = y;
    this.tail.point(0, at[0], at[1]);
    for (let i = 0; i < TAIL_SEGMENTS; i++) {
      const a = p[TAIL_A + i];
      x += TAIL_STEP * Math.sin(a);
      y -= TAIL_STEP * Math.cos(a);
      // The tail bends with the window's carry: more toward the tip.
      const u = (i + 1) / TAIL_SEGMENTS;
      const lag = u * u;
      const z = Z_TAIL - p[TAIL_Z] * Math.abs(x - x0);
      depth += z * spinC - x * spinS;
      const fx = xs * x + zs * z + this.drag.x * lag;
      let fy = y + this.drag.y * lag;
      if (fy > limit) fy -= (fy - limit) * floor;
      at[2 * i + 2] = fx;
      at[2 * i + 3] = fy;
      this.tail.point(i + 1, fx, fy);
    }
    this.tailDepth = depth / TAIL_SEGMENTS;
    this.tailWidth = TAIL_WIDTH * (1 + 0.55 * puff);
    this.tail.setWidth(this.tailWidth);
  }

  private drawFace(turn: number, m: Motion, earOut: number, earFlat: number): void {
    const f = this.face;
    // Ears: turned out, flattened, foreshortened with the turn, a twitch now
    // and then, and a lag when the window carries them.
    let twitch = 0;
    if (this.twitchT >= 0) {
      const u = this.twitchT / 0.35;
      twitch = Math.sin(u * Math.PI * 2) * (1 - u) * 0.45;
    }
    // An ear swivels out to listen, holds, and comes back.
    let swivel = 0;
    if (this.swivelT >= 0) {
      const u = this.swivelT / 1.7;
      swivel = 0.42 * smooth01(u / 0.2) * (1 - smooth01((u - 0.65) / 0.35));
    }
    const lookEar = this.lookTurn * 0.25;
    const drag = clamp(this.drag.x * 0.008, -0.3, 0.3);
    for (let i = 0; i < 2; i++) {
      const ear = this.ears[i];
      const s = ear.side;
      const fore = 1 - 0.35 * Math.max(0, s * turn);
      const rot = s * earOut + (this.twitchSide === i ? s * twitch : 0) + (this.swivelSide === i ? s * swivel : 0) + lookEar + drag;
      ear.xf.place(ear.pivot.x + turn * 9, ear.pivot.y, rot, fore, earFlat, ear.pivot.x, ear.pivot.y);
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const E = this.earM[i];
      E[0] = cos * fore;
      E[1] = sin * fore;
      E[2] = -sin * earFlat;
      E[3] = cos * earFlat;
      E[4] = ear.pivot.x + turn * 9 - (E[0] * ear.pivot.x + E[2] * ear.pivot.y);
      E[5] = ear.pivot.y - (E[1] * ear.pivot.x + E[3] * ear.pivot.y);
    }
    this.stripe.place(turn * 8, 0, 0, 1 - 0.1 * Math.abs(turn), 1);
    const talk = this.gestureW[4];
    const whisk = 0.06 * Math.sin(m.time * 1.3) + talk * 0.08 * Math.sin(m.gestureTime * 15) + f[F_OPEN_M] * 0.12;
    // Looking up or down, the features nearer the front shift more.
    const pitch = this.lookPitch * 5;
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const fore = 1 - 0.4 * Math.max(0, s * turn);
      this.whiskers[i].place(-64 * s + turn * 12, 17 + pitch * 0.7, -s * whisk, fore, 1, -64 * s, 17);
      this.blushXf[i].place(46 * s + turn * 10, 31 + pitch * 0.7, 0, 1 - 0.3 * Math.max(0, s * turn), 1, 46 * s, 31);
    }
    this.blush.set(f[F_BLUSH]);

    // Eyes.
    let blink = 0;
    if (this.blinkT >= 0) blink = Math.sin(Math.min(1, this.blinkT / 0.18) * Math.PI);
    const open = clamp(f[F_OPEN], 0, 1);
    const wide = 1 + f[F_WIDE];
    const round = clamp(f[F_ROUND], 0, 1);
    const prx = 3.6 + (8.5 - 3.6) * round;
    const pry = 13 + (9 - 13) * round;
    this.lookPupil(m, prx, pry);
    // A slow blink lowers the lids all the way, then the closed curve shows.
    const slow = this.slow;
    const slowShut = smooth01((slow - 0.82) / 0.18) * open;
    // The wink closes the eye away from the near front paw (the one raised).
    const wink = clamp(f[F_WINK], 0, 1);
    const winkEye = this.side >= 0 ? 0 : 1;
    for (let i = 0; i < 2; i++) {
      const eye = this.eyes[i];
      const s = eye.side;
      const wk = i === winkEye ? wink : 0;
      const ex = s * 26 * (1 - 0.12 * Math.abs(turn)) + turn * 14;
      const esx = (1 - 0.24 * Math.max(0, s * turn)) * wide;
      eye.root.place(ex, 8 + pitch * 0.8, 0, esx, wide);
      eye.open.place(0, 0, 0, 1, (0.1 + 0.9 * open * (1 - wk)) * (1 - 0.9 * blink));
      eye.openFade.set(open * 3 * (1 - wk));
      ellipse(eye.pupil, this.pupil.x * esx, 1 + this.pupil.y, prx, pry);
      eye.shine.cx.baseVal.value = -5 + this.pupil.x * 0.35;
      eye.shine.cy.baseVal.value = -7 + this.pupil.y * 0.35;
      eye.glint.cx.baseVal.value = 5 + this.pupil.x * 0.3;
      eye.glint.cy.baseVal.value = 9 + this.pupil.y * 0.3;
      const lid = Math.max(clamp(f[F_LID], 0, 1), slow);
      eye.lid.place(0, -21.5 + 41 * lid, -s * f[F_LID_TILT], 1, 1);
      eye.happy.set(f[F_HAPPY] + wk);
      eye.closed.set((f[F_CLOSED] + blink * open * 1.2 - 0.1 + slowShut) * (1 - wk));
      eye.cross.set(f[F_CROSS] * (1 - wk));
    }
    // Nose and mouth sit nearer the front of the face: they shift more.
    this.nose.place(turn * 18, pitch, 0, 1, 1);
    this.mouth.place(turn * 18, pitch, 0, 1 - 0.15 * Math.abs(turn), 1);
    const openM = clamp(f[F_OPEN_M], 0, 1.5);
    this.mouthAt.x = turn * 18;
    this.mouthAt.y = 37 + pitch + 7 * openM;
    this.mouthOpen.place(0, 35, 0, f[F_WIDE_M], Math.max(0.05, openM), 0, 35);
    this.mouthOpenFade.set(openM * 8 - 0.2);
    this.mouthW.set(f[F_MOUTH_W]);
    this.frown.set(f[F_FROWN]);
    this.fangs.set(f[F_FANGS]);
  }

  private lookPupil(m: Motion, prx: number, pry: number): void {
    let gx: number;
    let gy: number;
    if (m.look) {
      // The pointer in head coordinates.
      const q = this.toPlace(m.look.x, m.look.y);
      const H = this.headM;
      const det = H[0] * H[3] - H[1] * H[2] || 1;
      const dx = q.x - H[4];
      const dy = q.y - H[5];
      const lx = (H[3] * dx - H[2] * dy) / det;
      const ly = (-H[1] * dx + H[0] * dy) / det - 8;
      const d = Math.hypot(lx, ly) || 1;
      const reach = Math.min(1, d / 90);
      gx = (lx / d) * reach;
      gy = (ly / d) * reach;
    } else {
      // Idle eyes drift a little.
      const t = m.time;
      gx = 0.35 * Math.sin(t * 0.37) + 0.2 * Math.sin(t * 0.91);
      gy = 0.15 * Math.sin(t * 0.29) + 0.1;
    }
    // Dizzy after chasing her tail: the pupils go round and round.
    const dizzy = m.gesture === "tailChase" ? chaseDizzy(m.gestureTime) * this.gestureEff[G.tailChase] : 0;
    if (dizzy > 0.001) {
      gx += (0.8 * Math.cos(m.time * 8) - gx) * dizzy;
      gy += (0.8 * Math.sin(m.time * 8) - gy) * dizzy;
    }
    const maxX = Math.max(0, 15.5 - prx - 2.5);
    const maxY = Math.max(0, 18 - pry - 2.5);
    const k = ease(12, this.dt);
    this.pupil.x += (gx * maxX - this.pupil.x) * k;
    this.pupil.y += (gy * maxY - this.pupil.y) * k;
  }

  hit(point: Point): boolean {
    const q = this.toPlace(point.x, point.y);
    const x = q.x;
    const y = q.y;
    const p = this.pose;
    const xs = this.spinX;
    const zs = this.spinZ;
    const fluff = 1 + 0.04 * this.face[F_PUFF];
    const r = RIM;
    if (inEllipse(x, y, xs * p[CX] + zs * Z_CHEST, p[CY], p[CRX] * fluff + r, p[CRY] * fluff + r)) return true;
    if (inEllipse(x, y, xs * p[BX] + zs * Z_HAUNCH, p[BY], p[BRX] * fluff + r, p[BRY] * fluff + r)) return true;
    for (const leg of this.legs) {
      if (!leg.visible) continue;
      const a = leg.at;
      const w = leg.width / 2 + r;
      if (nearSegment(x, y, a[0], a[1], a[2], a[3], w) || nearSegment(x, y, a[2], a[3], a[4], a[5], w)) return true;
      if (inEllipse(x, y, a[4], a[5], a[6] + r, a[7] + r)) return true;
    }
    const t = this.tailAt;
    const tw = this.tailWidth / 2 + r;
    for (let i = 0; i < TAIL_SEGMENTS; i++) {
      if (nearSegment(x, y, t[2 * i], t[2 * i + 1], t[2 * i + 2], t[2 * i + 3], tw)) return true;
    }
    // The head and ears, precisely, on their own shapes.
    const H = this.headM;
    const det = H[0] * H[3] - H[1] * H[2] || 1;
    const dx = x - H[4];
    const dy = y - H[5];
    const hx = (H[3] * dx - H[2] * dy) / det;
    const hy = (-H[1] * dx + H[0] * dy) / det;
    const probe = this.probe;
    probe.x = hx;
    probe.y = hy;
    if (this.headShape.isPointInFill(probe) || this.headShape.isPointInStroke(probe)) return true;
    for (let i = 0; i < 2; i++) {
      const E = this.earM[i];
      const d = E[0] * E[3] - E[1] * E[2] || 1;
      const ex = hx - E[4];
      const ey = hy - E[5];
      probe.x = (E[3] * ex - E[2] * ey) / d;
      probe.y = (-E[1] * ex + E[0] * ey) / d;
      if (this.ears[i].shape.isPointInFill(probe)) return true;
    }
    return false;
  }

  head(): { x: number; y: number; r: number } {
    return this.headPoint;
  }

  /**
   * Her front paws (left and right on screen) and her mouth, in window CSS
   * pixels, from the last frame (0.1.62, meals: the treat goes between her
   * paws); null before the first one. The object is reused frame to frame.
   */
  hands(): { left: Point; right: Point; leftAngle: number; rightAngle: number; mouth: Point } | null {
    if (!this.drawn) return null;
    const P = this.placeM;
    const a = this.pawAt;
    const out = this.handsOut;
    const nx = P[0] * a[0] + P[2] * a[1] + P[4];
    const ny = P[1] * a[0] + P[3] * a[1] + P[5];
    const fx = P[0] * a[2] + P[2] * a[3] + P[4];
    const fy = P[1] * a[2] + P[3] * a[3] + P[5];
    const nearLeft = nx <= fx;
    out.left.x = nearLeft ? nx : fx;
    out.left.y = nearLeft ? ny : fy;
    out.right.x = nearLeft ? fx : nx;
    out.right.y = nearLeft ? fy : ny;
    // The mouth: head units to the place group, then to the window.
    const H = this.headM;
    const m = this.mouthAt;
    const qx = H[0] * m.x + H[2] * m.y + H[4];
    const qy = H[1] * m.x + H[3] * m.y + H[5];
    out.mouth.x = P[0] * qx + P[2] * qy + P[4];
    out.mouth.y = P[1] * qx + P[3] * qy + P[5];
    return out;
  }

  dispose(): void {
    this.element.remove();
    this.element.replaceChildren();
  }
}

function ellipse(e: SVGEllipseElement, cx: number, cy: number, rx: number, ry: number): void {
  e.cx.baseVal.value = cx;
  e.cy.baseVal.value = cy;
  e.rx.baseVal.value = Math.max(0, rx);
  e.ry.baseVal.value = Math.max(0, ry);
}

function inEllipse(x: number, y: number, cx: number, cy: number, rx: number, ry: number): boolean {
  if (rx <= 0 || ry <= 0) return false;
  const u = (x - cx) / rx;
  const v = (y - cy) / ry;
  return u * u + v * v <= 1;
}

function nearSegment(x: number, y: number, ax: number, ay: number, bx: number, by: number, r: number): boolean {
  const vx = bx - ax;
  const vy = by - ay;
  const len = vx * vx + vy * vy;
  const t = len > 0 ? clamp(((x - ax) * vx + (y - ay) * vy) / len, 0, 1) : 0;
  const dx = x - (ax + vx * t);
  const dy = y - (ay + vy * t);
  return dx * dx + dy * dy <= r * r;
}
