// One companion window: connects to the mate process, loads the character,
// and runs the behavior engine at the chosen frame rate.

import { connect } from "./bridge";
import { Brain } from "./brain";
import { Effects } from "./fx";
import type { CompanionSettings } from "./desktop";
import { MealPainter } from "./mealdraw";
import type { Body, Point } from "./types";

const { desktop, init, loadCharacter } = await connect();

async function makeBody(): Promise<Body> {
  if (init.character.kind === "cat") {
    const { CatBody } = await import("./cat/body");
    return new CatBody();
  }
  const data = await loadCharacter();
  if (!data) throw new Error(`no model for ${init.character.id}`);
  const { loadVrm, VrmBody } = await import("./vrm/body");
  return new VrmBody(await loadVrm(data));
}

const body = await makeBody();
const fx = new Effects();
// See-through fades the character and her shadow together, as one picture;
// hearts and bubbles stay solid. Hit tests are geometric or read the
// model's own pixels, so she can still be clicked at any opacity.
const look = document.createElement("div");
look.append(body.element);
// A meal's table and what she holds (0.1.62), in front of her body and fading
// with her; its canvas never catches the pointer, and hit tests ignore it.
look.style.position = "relative";
seeThrough(init.settings);
look.style.transition = "opacity .2s ease";
document.body.append(look, fx.element);
// Her id finds her personality in the settings (0.1.62); the brain follows changes live.
const brain = new Brain(body, desktop, fx, init.settings, init.index, { name: init.character.name, id: init.character.id });
const meals = new MealPainter(look, body, brain);
let frameRate: number = init.settings.frameRate;
desktop.on("settings", (s) => {
  frameRate = s.frameRate;
  seeThrough(s);
  shadow();
});

function seeThrough(s: CompanionSettings): void {
  look.style.opacity = s.seeThrough && s.opacity < 1 ? String(s.opacity) : "";
}

/** A soft shadow cast on the desktop behind her, up and to the left of the light. */
function shadow(): void {
  const h = brain.height / devicePixelRatio;
  body.element.style.filter = `drop-shadow(${-0.05 * h}px ${0.018 * h}px ${0.022 * h}px rgb(0 0 0 / .28))`;
}

await brain.start(init.place);
shadow();

// ------------------------------------------------------------------ pointer
// The window lets clicks through except over the character's own pixels.
let catching = false;
let lastTest = 0;
let lastPoint: Point = { x: -1e6, y: -1e6 };

function setCatching(on: boolean): void {
  if (on === catching) return;
  catching = on;
  desktop.catchPointer(on);
}

desktop.on("cursor", (p) => {
  lastPoint = p;
  if (brain.hidden) {
    setCatching(false);
    return;
  }
  if (brain.holding) {
    setCatching(true);
    return;
  }
  const w = brain.frame;
  if (p.x < w.x || p.y < w.y || p.x >= w.x + w.w || p.y >= w.y + w.h) {
    setCatching(false);
    return;
  }
  // A pixel read stalls the GPU a little: at most 20 tests a second.
  const now = performance.now();
  if (now - lastTest < 50) return;
  lastTest = now;
  setCatching(brain.hits(p));
});

// Page coordinates count from the real window, which grows while a bubble needs the room.
const toScreen = (e: MouseEvent): Point => ({
  x: brain.frame.x + e.clientX * devicePixelRatio,
  y: brain.frame.y + e.clientY * devicePixelRatio,
});

// While the window has grown for a bubble, her body moves into it by as much,
// so she stays exactly where she was on screen.
let stageX = 0;
let stageY = 0;
function stage(): void {
  const at = brain.stage;
  if (at.x === stageX && at.y === stageY) return;
  stageX = at.x;
  stageY = at.y;
  look.style.transform = stageX || stageY ? `translate(${stageX}px, ${stageY}px)` : "";
}

addEventListener("pointerdown", (e) => {
  // The menu opens on "contextmenu", after the right button comes up, so the
  // release cannot pick its first item.
  if (e.button !== 0) return;
  const p = toScreen(e);
  if (!brain.hits(p)) return;
  try {
    document.body.setPointerCapture(e.pointerId);
  } catch {
    // The pointer may already be gone.
  }
  brain.pointerDown(p, e.button);
});
addEventListener("pointerup", (e) => {
  if (e.button === 0) brain.pointerUp(toScreen(e));
});
addEventListener("contextmenu", (e) => {
  e.preventDefault();
  const p = toScreen(e);
  if (brain.hits(p)) brain.pointerDown(p, 2);
});
// Over the window but not the character, nothing is caught: a stale state
// would block clicks to the app below.
addEventListener("pointerleave", () => {
  if (!brain.holding) setCatching(brain.hits(lastPoint));
});

// ------------------------------------------------------------------ frames
let last = performance.now();
let owed = 0;
function frame(now: number): void {
  owed += (now - last) / 1000;
  last = now;
  // Dozing, only her breathing moves: 15 frames a second are plenty and
  // spare the GPU. Any wake-up (a click, an alarm) brings the full rate back
  // on the next frame.
  const rate = brain.dozing ? Math.min(15, frameRate) : frameRate;
  if (owed >= 0.92 / rate) {
    brain.tick(Math.min(owed, 0.1));
    stage();
    // A meal's table and what she holds (only while a meal is on).
    meals.frame(Date.now(), devicePixelRatio || 1);
    owed = 0;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
