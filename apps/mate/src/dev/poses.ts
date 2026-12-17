// Development page: one pose, set from the query string, for screenshots.
// `model=kuro` draws the 2D cat; anything else is a VRM path.
import { restingMotion, type Base, type Body, type Gesture, type Mood } from "../types";

const q = new URLSearchParams(location.search);
const stage = document.getElementById("stage")!;
const model = q.get("model") ?? "/dev-models/sample.vrm";
const frame = { width: 420, height: 720, character: 460, anchor: { x: 230, y: 560 } };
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
}
stage.append(body.element);
body.layout(frame, 1);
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
const lx = q.get("lx");
if (lx) m.look = { x: Number(lx), y: Number(q.get("ly") ?? 200) };
const settle = Number(q.get("t") ?? 3);
// `from=<base>` starts in another pose and switches after `after` seconds,
// to check the blend between the two.
const from = q.get("from") as Base | null;
const after = Number(q.get("after") ?? 1);
const target = m.base;
let t = 0;
// Run the simulation forward in fixed steps so poses settle deterministically.
for (let i = 0; i < settle * 30; i++) {
  t += 1 / 30;
  m.base = from && t < after ? from : target;
  m.time = t;
  m.gestureTime = t;
  m.walkPhase = t * 7;
  body.update(1 / 30, m);
}
if (q.get("head") === "1") mark(body.head());
(window as unknown as { ready: boolean; body: Body }).body = body;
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

/** Draws the head circle the brain uses for pats and bubbles. */
function mark(h: { x: number; y: number; r: number }): void {
  const d = document.createElement("div");
  d.style.cssText = `position:absolute;left:${h.x - h.r}px;top:${h.y - h.r}px;width:${2 * h.r}px;height:${2 * h.r}px;border:2px dashed #e33;border-radius:50%;box-sizing:border-box`;
  stage.append(d);
}
