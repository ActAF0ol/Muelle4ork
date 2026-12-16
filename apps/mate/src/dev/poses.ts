// Development page: one pose, set from the query string, for screenshots.
import { loadVrm, VrmBody } from "../vrm/body";
import { restingMotion, type Base, type Gesture, type Mood } from "../types";

const q = new URLSearchParams(location.search);
const stage = document.getElementById("stage")!;
const vrm = await loadVrm(q.get("model") ?? "/dev-models/sample.vrm");
const body = new VrmBody(vrm);
stage.append(body.element);
const frame = { width: 420, height: 720, character: 460, anchor: { x: 230, y: 560 } };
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
const lx = q.get("lx");
if (lx) m.look = { x: Number(lx), y: Number(q.get("ly") ?? 200) };
const settle = Number(q.get("t") ?? 3);
let t = 0;
// Run the simulation forward in fixed steps so poses settle deterministically.
for (let i = 0; i < settle * 30; i++) {
  t += 1 / 30;
  m.time = t;
  m.gestureTime = t;
  m.walkPhase = t * 7;
  body.update(1 / 30, m);
}
(window as unknown as { ready: boolean }).ready = true;
