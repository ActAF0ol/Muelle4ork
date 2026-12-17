// Little overlays around a companion: hearts for head pats and loving
// gestures, Zs while napping, a "!" when clicked, a "?" when curious, a note
// while humming, and a speech bubble for the time, alarms, little phrases,
// remarks and chats with other companions. They are plain elements animated by
// CSS, so they cost nothing between frames (the bubble is measured once when
// it is laid out; following her head only sets its position).

import type { Point } from "./types";

const STYLE = `
.fx { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.fx-heart, .fx-z, .fx-bang, .fx-wonder, .fx-note { position: absolute; will-change: transform, opacity; }
.fx-heart { width: var(--s); height: var(--s); animation: fx-rise 1.5s cubic-bezier(.2,.7,.3,1) forwards; }
.fx-z { font: 800 var(--s) "Segoe UI", system-ui, sans-serif; color: #fff;
  text-shadow: 0 1px 3px rgb(40 50 90 / .45); animation: fx-drift 2.6s ease-out forwards; }
.fx-bang { font: 900 var(--s) "Segoe UI", system-ui, sans-serif; color: #ffcf3f;
  -webkit-text-stroke: 2px #6a4a00; animation: fx-pop .7s cubic-bezier(.3,1.6,.5,1) forwards; }
.fx-wonder { font: 900 var(--s) "Segoe UI", system-ui, sans-serif; color: #8fd3ff;
  -webkit-text-stroke: 2px #23547a; animation: fx-pop 1.1s cubic-bezier(.3,1.6,.5,1) forwards; }
.fx-note { font: 800 var(--s) "Segoe UI Symbol", "Segoe UI", system-ui, sans-serif; color: #ff8fbf;
  text-shadow: 0 1px 3px rgb(90 30 60 / .35); animation: fx-drift 2.4s ease-out forwards; }
@keyframes fx-rise { 0% { transform: translate(-50%, 0) scale(.3); opacity: 0 }
  15% { transform: translate(-50%, -10%) scale(1.05); opacity: 1 }
  100% { transform: translate(calc(-50% + var(--dx)), -260%) scale(.85); opacity: 0 } }
@keyframes fx-drift { 0% { transform: translate(0, 0) scale(.5); opacity: 0 }
  20% { opacity: .95 } 100% { transform: translate(var(--dx), -180%) scale(1.15); opacity: 0 } }
@keyframes fx-pop { 0% { transform: translate(-50%, 0) scale(.2); opacity: 0 }
  40% { transform: translate(-50%, -30%) scale(1.15); opacity: 1 }
  100% { transform: translate(-50%, -60%) scale(1); opacity: 0 } }
.fx-bubble { position: absolute; left: 0; top: 0; box-sizing: border-box; width: max-content; max-width: 15em;
  transform: translateY(-100%); transform-origin: var(--tail, 50%) 100%; padding: .5em .85em; border-radius: 1.1em;
  background: rgb(255 255 255 / .95); color: #1d2030; font: 600 var(--s)/1.25 "Segoe UI", system-ui, sans-serif;
  text-align: center; text-wrap: pretty; overflow-wrap: break-word;
  box-shadow: 0 6px 18px rgb(0 0 0 / .22);
  animation: fx-bubble .35s cubic-bezier(.3,1.5,.5,1); }
.fx-bubble::after { content: ""; position: absolute; left: var(--tail, 50%); bottom: -.45em; width: .9em; height: .9em;
  background: inherit; transform: translateX(-50%) rotate(45deg); border-radius: .15em; }
.fx-bubble small { display: block; margin-top: .12em; font-weight: 500; opacity: .7; font-size: .78em; }
.fx-bubble.fx-long small { font-size: .86em; opacity: .8; }
.fx-bubble.fx-cute { background: rgb(255 240 247 / .94); color: #b03a6e; font-weight: 700; padding: .4em .8em; }
.fx-bubble.fx-chat { background: rgb(243 237 255 / .95); color: #6342ad; font-weight: 700; padding: .4em .8em;
  box-shadow: 0 5px 16px rgb(70 40 130 / .2); }
@keyframes fx-bubble { from { transform: translateY(-80%) scale(.6); opacity: 0 } }
`;

const HEART = `<svg viewBox="0 0 32 30" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="h" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#ff9ec4"/><stop offset="1" stop-color="#ff4f8e"/></linearGradient></defs>
<path d="M16 29 C10 24 1 18 1 9.5 C1 4.5 5 1 9.5 1 C12.5 1 14.8 2.8 16 5 C17.2 2.8 19.5 1 22.5 1 C27 1 31 4.5 31 9.5 C31 18 22 24 16 29 Z"
fill="url(#h)" stroke="#fff" stroke-width="1.6"/><ellipse cx="9" cy="8" rx="3.2" ry="2.2" fill="#fff" opacity=".7"/></svg>`;

/** The bubble keeps this far (CSS pixels) inside the window's sides. */
const BUBBLE_MARGIN = 6;
/** How far the tail pokes out below the bubble, in ems (a .9em square turned 45°, its tip slightly rounded). */
const TAIL_DROP = 0.6;
/** The tail stays this far (ems) from the bubble's sides, clear of the rounded corners. */
const TAIL_INSET = 1.4;

export class Effects {
  readonly element: HTMLDivElement;
  private bubbleEl: HTMLDivElement | null = null;
  private scale = 300;
  /** The bubble as last laid out: font size, border box and tail drop, CSS pixels. */
  private bubbleFont = 12;
  private bubbleW = 0;
  private bubbleH = 0;
  private bubbleTail = 0;
  /** The widest the bubble may be (CSS pixels), as last set. */
  private bubbleMax = 0;
  /** The overlay's width (the window's), measured when needed; NaN after a resize. */
  private room = Number.NaN;
  /** The tail's offset from the bubble's left edge as last set, or NaN while it is centered. */
  private tailAt = Number.NaN;
  /** Where the bubble was last put, so standing still writes nothing. */
  private bubbleLeft = Number.NaN;
  private bubbleTop = Number.NaN;

  constructor() {
    if (!document.getElementById("fx-style")) {
      const style = document.createElement("style");
      style.id = "fx-style";
      style.textContent = STYLE;
      document.head.append(style);
    }
    this.element = document.createElement("div");
    this.element.className = "fx";
    // The window changed size: measure it again before placing the bubble (a rare event).
    addEventListener("resize", () => {
      this.room = Number.NaN;
    });
  }

  /** Character height in CSS pixels; effects scale with it. */
  setScale(character: number): void {
    this.scale = character;
    this.room = Number.NaN;
  }

  private add(el: HTMLElement, at: Point, life: number): void {
    el.style.left = `${at.x}px`;
    el.style.top = `${at.y}px`;
    this.element.append(el);
    setTimeout(() => el.remove(), life);
  }

  heart(at: Point): void {
    const el = document.createElement("div");
    el.className = "fx-heart";
    el.innerHTML = HEART;
    el.style.setProperty("--s", `${this.scale * (0.07 + Math.random() * 0.04)}px`);
    el.style.setProperty("--dx", `${(Math.random() - 0.5) * this.scale * 0.25}px`);
    this.add(el, { x: at.x + (Math.random() - 0.5) * this.scale * 0.18, y: at.y }, 1600);
  }

  z(at: Point): void {
    const el = document.createElement("div");
    el.className = "fx-z";
    el.textContent = "z";
    el.style.setProperty("--s", `${this.scale * (0.05 + Math.random() * 0.03)}px`);
    el.style.setProperty("--dx", `${this.scale * (0.08 + Math.random() * 0.06)}px`);
    this.add(el, at, 2700);
  }

  /** A "?" popping up beside her head: something caught her eye. */
  wonder(at: Point): void {
    const el = document.createElement("div");
    el.className = "fx-wonder";
    el.textContent = "?";
    el.style.setProperty("--s", `${this.scale * 0.1}px`);
    this.add(el, at, 1150);
  }

  /** A music note drifting up while she hums. */
  note(at: Point): void {
    const el = document.createElement("div");
    el.className = "fx-note";
    el.textContent = Math.random() < 0.5 ? "♪" : "♫";
    el.style.setProperty("--s", `${this.scale * (0.06 + Math.random() * 0.03)}px`);
    el.style.setProperty("--dx", `${this.scale * (0.06 + Math.random() * 0.08)}px`);
    this.add(el, at, 2500);
  }

  bang(at: Point): void {
    const el = document.createElement("div");
    el.className = "fx-bang";
    el.textContent = "!";
    el.style.setProperty("--s", `${this.scale * 0.11}px`);
    this.add(el, at, 750);
  }

  /**
   * Shows a bubble above a point (its tail's tip just below it), or removes it
   * with null. `cute` is the style for her little phrases, "chat" the one for
   * what companions say to each other. Long text wraps; the bubble stays
   * inside the window and its tail keeps pointing at the point.
   */
  bubble(text: string | null, detail: string | null, at: Point, cute: boolean | "chat" = false): void {
    if (text === null) {
      this.bubbleEl?.remove();
      this.bubbleEl = null;
      return;
    }
    // Measured before anything changes, so this read finds the layout clean.
    if (Number.isNaN(this.room)) this.room = this.element.clientWidth;
    if (!this.bubbleEl) {
      this.bubbleEl = document.createElement("div");
      this.bubbleEl.className = "fx-bubble";
      this.element.append(this.bubbleEl);
    }
    const el = this.bubbleEl;
    el.classList.toggle("fx-cute", cute === true);
    el.classList.toggle("fx-chat", cute === "chat");
    el.classList.toggle("fx-long", detail !== null && detail.length > 28);
    this.bubbleFont = Math.max(12, this.scale * 0.045);
    el.style.setProperty("--s", `${this.bubbleFont}px`);
    el.replaceChildren(document.createTextNode(text));
    if (detail) {
      const small = document.createElement("small");
      small.textContent = detail;
      el.append(small);
    }
    el.style.removeProperty("--tail");
    this.tailAt = Number.NaN;
    this.bubbleLeft = Number.NaN;
    this.bubbleTop = Number.NaN;
    this.fit(true);
    this.moveBubble(at);
  }

  /** Caps the bubble's width to the window and measures it (one layout read); `always` even if the cap is unchanged. */
  private fit(always: boolean): void {
    const el = this.bubbleEl;
    if (!el) return;
    const s = this.bubbleFont;
    const widest = this.room > 0 ? Math.max(4 * s, Math.min(15 * s, this.room - 2 * BUBBLE_MARGIN)) : 15 * s;
    if (!always && Math.abs(widest - this.bubbleMax) < 0.5) return;
    this.bubbleMax = widest;
    el.style.maxWidth = `${widest}px`;
    this.bubbleW = el.offsetWidth;
    this.bubbleH = el.offsetHeight;
    this.bubbleTail = Math.ceil(TAIL_DROP * s);
  }

  /** The whole bubble's size in CSS pixels, tail included, while one shows (so the window can make room), else null. */
  bubbleSize(): { width: number; height: number } | null {
    if (!this.bubbleEl) return null;
    return { width: this.bubbleW, height: this.bubbleH + this.bubbleTail };
  }

  /**
   * Moves the bubble with her head: positions only, from the sizes measured
   * when it was laid out. The bubble stays inside the window and, if given,
   * inside `within` (window CSS pixels, e.g. her screen's sides), shifting
   * sideways as needed while its tail keeps pointing at `at`.
   */
  moveBubble(at: Point, within?: { left: number; right: number }): void {
    const el = this.bubbleEl;
    if (!el) return;
    if (Number.isNaN(this.room)) {
      // The window was resized while it shows: measure again (once).
      this.room = this.element.clientWidth;
      this.fit(false);
    }
    const w = this.bubbleW;
    const room = this.room;
    let left = at.x - w / 2;
    let lo = room > 0 ? BUBBLE_MARGIN : -Infinity;
    let hi = room > 0 ? room - BUBBLE_MARGIN - w : Infinity;
    if (within) {
      lo = Math.max(lo, within.left);
      hi = Math.min(hi, within.right - w);
    }
    if (lo <= hi) left = Math.min(Math.max(left, lo), hi);
    else if (room > 0) {
      left = w + 2 * BUBBLE_MARGIN <= room ? Math.min(Math.max(left, BUBBLE_MARGIN), room - BUBBLE_MARGIN - w) : (room - w) / 2;
    }
    // The tail points at `at` even when the bubble is shifted, but stays clear of the corners.
    const inset = Math.min(w / 2, TAIL_INSET * this.bubbleFont);
    const tail = Math.min(Math.max(at.x - left, inset), w - inset);
    if (Math.abs(tail - w / 2) < 0.5) {
      if (!Number.isNaN(this.tailAt)) {
        el.style.removeProperty("--tail");
        this.tailAt = Number.NaN;
      }
    } else if (Number.isNaN(this.tailAt) || Math.abs(tail - this.tailAt) >= 0.5) {
      el.style.setProperty("--tail", `${tail.toFixed(1)}px`);
      this.tailAt = tail;
    }
    if (!(Math.abs(left - this.bubbleLeft) < 0.05)) {
      this.bubbleLeft = left;
      el.style.left = `${left}px`;
    }
    if (!(Math.abs(at.y - this.bubbleTop) < 0.05)) {
      this.bubbleTop = at.y;
      el.style.top = `${at.y}px`;
    }
  }
}
