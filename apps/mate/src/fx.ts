// Little overlays around a companion: hearts for head pats and loving
// gestures, Zs while napping, a "!" when clicked, a "?" when curious, a note
// while humming, and a speech bubble for the time, alarms and little phrases.
// They are plain elements animated by CSS, so they cost nothing between frames.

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
.fx-bubble { position: absolute; transform: translate(-50%, -100%); padding: .5em .85em; border-radius: 1.1em;
  background: rgb(255 255 255 / .92); color: #1d2030; font: 600 var(--s) "Segoe UI", system-ui, sans-serif;
  white-space: nowrap; box-shadow: 0 6px 18px rgb(0 0 0 / .22); backdrop-filter: blur(8px);
  animation: fx-bubble .35s cubic-bezier(.3,1.5,.5,1); }
.fx-bubble::after { content: ""; position: absolute; left: 50%; bottom: -.45em; width: .9em; height: .9em;
  background: inherit; transform: translateX(-50%) rotate(45deg); border-radius: .15em; }
.fx-bubble small { display: block; font-weight: 500; opacity: .7; font-size: .78em; }
.fx-bubble.fx-cute { background: rgb(255 240 247 / .94); color: #b03a6e; font-weight: 700; padding: .4em .8em; }
@keyframes fx-bubble { from { transform: translate(-50%, -80%) scale(.6); opacity: 0 } }
`;

const HEART = `<svg viewBox="0 0 32 30" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="h" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#ff9ec4"/><stop offset="1" stop-color="#ff4f8e"/></linearGradient></defs>
<path d="M16 29 C10 24 1 18 1 9.5 C1 4.5 5 1 9.5 1 C12.5 1 14.8 2.8 16 5 C17.2 2.8 19.5 1 22.5 1 C27 1 31 4.5 31 9.5 C31 18 22 24 16 29 Z"
fill="url(#h)" stroke="#fff" stroke-width="1.6"/><ellipse cx="9" cy="8" rx="3.2" ry="2.2" fill="#fff" opacity=".7"/></svg>`;

export class Effects {
  readonly element: HTMLDivElement;
  private bubbleEl: HTMLDivElement | null = null;
  private scale = 300;

  constructor() {
    if (!document.getElementById("fx-style")) {
      const style = document.createElement("style");
      style.id = "fx-style";
      style.textContent = STYLE;
      document.head.append(style);
    }
    this.element = document.createElement("div");
    this.element.className = "fx";
  }

  /** Character height in CSS pixels; effects scale with it. */
  setScale(character: number): void {
    this.scale = character;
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

  /** Shows a bubble above a point, or removes it with null; `cute` is the style for her little phrases. */
  bubble(text: string | null, detail: string | null, at: Point, cute = false): void {
    if (text === null) {
      this.bubbleEl?.remove();
      this.bubbleEl = null;
      return;
    }
    if (!this.bubbleEl) {
      this.bubbleEl = document.createElement("div");
      this.bubbleEl.className = "fx-bubble";
      this.element.append(this.bubbleEl);
    }
    this.bubbleEl.classList.toggle("fx-cute", cute);
    this.bubbleEl.style.setProperty("--s", `${Math.max(12, this.scale * 0.045)}px`);
    this.bubbleEl.replaceChildren(document.createTextNode(text));
    if (detail) {
      const small = document.createElement("small");
      small.textContent = detail;
      this.bubbleEl.append(small);
    }
    this.moveBubble(at);
  }

  /** The bubble's size in CSS pixels while one shows (so the window can make room), else null. */
  bubbleSize(): { width: number; height: number } | null {
    if (!this.bubbleEl) return null;
    return { width: this.bubbleEl.offsetWidth, height: this.bubbleEl.offsetHeight };
  }

  moveBubble(at: Point): void {
    if (!this.bubbleEl) return;
    this.bubbleEl.style.left = `${at.x}px`;
    this.bubbleEl.style.top = `${at.y}px`;
  }
}
