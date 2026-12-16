import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { World, screen, DEFAULT_SETTINGS } = W;
const DT = 1 / 30;

/** Its own random stream, so the script and the brain do not disturb each other. */
function rng(seed) {
  let s = seed * 7919 + 13;
  const next = () => {
    s = (s * 48271) % 2147483647;
    return (s - 1) / 2147483646;
  };
  return {
    next,
    range: (a, b) => a + next() * (b - a),
    int: (a, b) => Math.floor(a + next() * (b - a + 1)),
    pick: (items) => items[Math.floor(next() * items.length)],
    chance: (p) => next() < p,
  };
}

function screens() {
  return [screen(0, 0, 1920, 1080, 1), screen(-2560, -300, 2560, 1440, 1.5), screen(1920, 120, 1600, 900, 1.25)];
}

/**
 * Half an hour of a person using the computer: the pointer wanders, teases,
 * pats, clicks and drags her around; windows move, resize, close, open,
 * minimize; the person leaves for a while; full screen apps, maximized
 * windows, alarms, settings and menu commands come and go.
 */
async function soak(seed, minutes) {
  const r = rng(seed);
  const windows = [];
  let nextId = 1;
  const open = () => {
    const s = r.pick(screens());
    const w = Math.round(r.range(300, 1100));
    const h = Math.round(r.range(200, 700));
    const x = Math.round(r.range(s.bounds.left - 100, s.bounds.right - w + 100));
    const y = Math.round(r.range(s.work.top, s.work.bottom - 120));
    windows.unshift({ id: nextId++, x, y, w, h });
  };
  for (let i = 0; i < 6; i++) open();
  const w = new World({ screens: screens(), windows, seed });
  await w.start(r.chance(0.5) ? null : { screen: r.int(0, 2), across: r.next() });

  const all = screens();
  const stats = { modes: new Set(), clicks: 0, drags: 0, naps: 0, hops: 0, hearts: 0, tries: 0, misses: {} };
  let idle = 0;
  let inputThisSecond = false;
  let secondIn = 1;
  let pressed = false;
  let activity = null;
  let settings = { ...DEFAULT_SETTINGS };
  let fullscreen = false;
  let maximized = false;
  let screensGone = false;

  const move = (x, y, buttons = pressed ? 1 : 0) => {
    w.cursor(x, y, buttons);
    inputThisSecond = true;
  };
  const press = () => {
    const p = w.cursorAt;
    inputThisSecond = true;
    // The window only sees presses on the character's own pixels.
    if (!w.brain.hits(p)) return false;
    w.cursor(p.x, p.y, 1);
    w.brain.pointerDown({ ...p }, 0);
    pressed = true;
    return true;
  };
  const release = (feedOnly = false) => {
    if (!pressed) return;
    pressed = false;
    w.cursor(w.cursorAt.x, w.cursorAt.y, 0);
    if (!feedOnly) w.brain.pointerUp({ ...w.cursorAt });
  };

  const choose = () => {
    const kind = r.pick([
      "still", "still", "wander", "wander", "wander", "tease", "pat", "click", "click", "drag", "drag", "drag",
      "windows", "windows", "windows", "away", "system", "system",
    ]);
    const a = { kind, t: 0, len: 1, step: 0, from: { ...w.cursorAt }, to: null, phase: 0 };
    if (kind === "still") a.len = r.range(1, 25);
    else if (kind === "wander") {
      const s = r.pick(all);
      a.to = { x: r.range(s.bounds.left, s.bounds.right - 1), y: r.range(s.bounds.top, s.bounds.bottom - 1) };
      a.len = r.range(0.3, 3);
    } else if (kind === "tease") a.len = r.range(1, 12);
    else if (kind === "pat") a.len = r.range(0.5, 4);
    else if (kind === "click") {
      a.count = r.int(1, 7);
      a.gap = r.range(0.12, 0.7);
      a.len = a.count * (a.gap + 0.1) + 0.2;
    } else if (kind === "drag") {
      a.len = r.range(0.6, 3);
      a.to = { x: w.pos.x + r.range(-1500, 1500), y: w.pos.y + r.range(-900, 300) };
      a.fling = r.chance(0.5) ? { x: r.range(-5000, 5000), y: r.range(-4000, 1500) } : null;
      a.feedOnly = r.chance(0.15);
    } else if (kind === "away") a.len = r.range(30, 420);
    else if (kind === "windows") a.len = r.range(0.5, 3);
    else a.len = r.range(1, 40);
    return a;
  };

  const windowChange = (a) => {
    if (a.step === 0) {
      a.step = 1;
      a.op = r.pick(["move", "move", "move", "resize", "close", "open", "minimize", "restore", "front", "follow-move"]);
      if (a.op === "follow-move" && w.desktop.following !== null) a.win = w.desktop.windows.find((x) => x.id === w.desktop.following);
      else a.win = r.pick(w.desktop.windows);
      a.d = { x: r.range(-40, 40), y: r.range(-25, 25) };
      if (!a.win) return;
      if (a.op === "close") w.desktop.windows = w.desktop.windows.filter((x) => x !== a.win);
      else if (a.op === "open" && w.desktop.windows.length < 9) open();
      else if (a.op === "minimize") a.win.minimized = true;
      else if (a.op === "restore") for (const x of w.desktop.windows) x.minimized = false;
      else if (a.op === "front") {
        w.desktop.windows = [a.win, ...w.desktop.windows.filter((x) => x !== a.win)];
      } else if (a.op === "resize") {
        const right = a.win.x + a.win.w;
        if (r.chance(0.5)) a.win.w = Math.max(60, Math.round(a.win.w * r.range(0.3, 1.6)));
        else {
          a.win.x = Math.round(a.win.x + a.win.w * r.range(-0.5, 0.7));
          a.win.w = Math.max(60, right - a.win.x);
        }
      }
      w.reportLedge();
      return;
    }
    if ((a.op === "move" || a.op === "follow-move") && a.win && w.desktop.windows.includes(a.win)) {
      a.win.x = Math.round(a.win.x + a.d.x);
      a.win.y = Math.round(Math.min(Math.max(a.win.y + a.d.y, -200), 1300));
      w.reportLedge();
    }
  };

  const system = (a) => {
    if (a.step === 0) {
      a.step = 1;
      a.op = r.pick(["fullscreen", "maximized", "alarm", "settings", "command", "command", "screens", "work"]);
      if (a.op === "fullscreen") {
        fullscreen = true;
        w.desktop.emit("fullscreen", true);
      } else if (a.op === "maximized") {
        maximized = true;
        w.desktop.emit("maximized", true);
      } else if (a.op === "alarm") w.desktop.emit("alarm", { label: r.pick(["Tea", "", "Stand up and stretch for a minute or two please"]) });
      else if (a.op === "settings") {
        settings = {
          ...settings,
          size: r.pick([0.15, 0.25, 0.36, 0.5, 0.6]),
          hop: r.chance(0.8),
          play: r.chance(0.8),
          napMinutes: r.pick([0, 1, 5, 60]),
          tuckWhenMaximized: r.chance(0.7),
          frameRate: r.pick([30, 60]),
        };
        w.desktop.emit("settings", { ...settings });
      } else if (a.op === "command") w.desktop.emit("command", r.pick(["tuck", "return", "nap", "wake", "time"]));
      else if (a.op === "screens") {
        screensGone = true;
        w.desktop.screens = r.chance(0.5) ? [all[0]] : [all[0], all[2]];
      } else if (a.op === "work") {
        const s = w.desktop.screens.map((x) => ({ ...x, work: { ...x.work } }));
        const k = r.int(0, s.length - 1);
        s[k].work.bottom = Math.round(s[k].bounds.bottom - r.range(0, 140));
        w.desktop.screens = s;
      }
      return;
    }
    if (a.t + DT >= a.len) {
      if (a.op === "fullscreen" && fullscreen) {
        fullscreen = false;
        w.desktop.emit("fullscreen", false);
      } else if (a.op === "maximized" && maximized) {
        maximized = false;
        w.desktop.emit("maximized", false);
      } else if (a.op === "screens" && screensGone) {
        screensGone = false;
        w.desktop.screens = screens();
      }
    }
  };

  const total = Math.round((minutes * 60) / DT);
  for (let i = 0; i < total; i++) {
    if (!activity || activity.t >= activity.len) {
      if (pressed) release();
      activity = choose();
    }
    const a = activity;
    const u = Math.min(1, a.t / a.len);
    switch (a.kind) {
      case "wander":
        move(a.from.x + (a.to.x - a.from.x) * u, a.from.y + (a.to.y - a.from.y) * u);
        break;
      case "tease": {
        const c = w.chest();
        move(c.x + Math.sin(a.t * 6) * w.H * 0.9, c.y + Math.cos(a.t * 4) * w.H * 0.2);
        break;
      }
      case "pat": {
        const h = w.head();
        move(h.x + Math.sin(a.t * 15) * h.r * 0.85, h.y - h.r * 0.5);
        break;
      }
      case "click": {
        const k = Math.floor(a.t / (a.gap + 0.1));
        const into = a.t - k * (a.gap + 0.1);
        if (k < a.count) {
          if (into < DT && !pressed) {
            const c = w.chest();
            move(c.x, c.y);
            if (press()) stats.clicks++;
          } else if (into >= 0.08 && pressed) release();
        }
        break;
      }
      case "drag":
        if (a.step === 0) {
          a.step = 1;
          const c = w.chest();
          move(c.x, c.y);
          stats.tries++;
          if (!press()) {
            a.len = 0;
            stats.misses[w.mode] = (stats.misses[w.mode] ?? 0) + 1;
          }
          a.from = { ...w.cursorAt };
        } else if (u < 0.85) {
          const v = u / 0.85;
          move(a.from.x + (a.to.x - a.from.x) * v, a.from.y + (a.to.y - a.from.y) * v);
        } else if (a.fling && u < 1) {
          move(w.cursorAt.x + a.fling.x * DT, w.cursorAt.y + a.fling.y * DT);
        }
        if (a.t + DT >= a.len && pressed) {
          if (w.mode === "held") stats.drags++;
          release(a.feedOnly);
        }
        break;
      case "windows":
        windowChange(a);
        break;
      case "system":
        system(a);
        break;
      default:
        break;
    }
    a.t += DT;

    const before = w.mode;
    // The idle count, once a second, like the mate process reports it.
    secondIn -= DT;
    if (secondIn <= 0) {
      secondIn += 1;
      idle = inputThisSecond ? 0.3 : idle + 1;
      inputThisSecond = false;
      w.desktop.emit("idle", idle);
    }
    await w.tick();
    stats.modes.add(w.mode);
    if (w.mode === "nap" && before !== "nap") stats.naps++;
    if (w.mode === "air" && before === "crouch") stats.hops++;
    if (w.problems.length) break;
  }
  stats.hearts = w.fx.hearts;
  // Wrap up: everything back to normal, then she must end up standing somewhere visible.
  if (pressed) release();
  if (fullscreen) w.desktop.emit("fullscreen", false);
  if (maximized) w.desktop.emit("maximized", false);
  w.desktop.screens = screens();
  for (const x of w.desktop.windows) x.minimized = false;
  w.desktop.emit("idle", 0.2);
  await w.run(10);
  return { w, stats };
}

for (const seed of [1, 2, 3]) {
  test(`30 simulated minutes of use (seed ${seed}): no errors, no NaN, always on screen`, async () => {
    const { w, stats } = await soak(seed, 30);
    w.assertClean();
    assert.ok(!w.brain.hidden);
    assert.ok(w.support !== null || w.mode === "air", `ends ${w.mode}`);
    assert.ok(w.screenOf(w.pos), `ends on a screen at ${w.pos.x}, ${w.pos.y}`);
    for (const m of ["idle", "walk", "air", "held"]) assert.ok(stats.modes.has(m), `never ${m}: ${[...stats.modes]}`);
    assert.ok(stats.drags >= 3 && stats.clicks >= 5, JSON.stringify({ ...stats, modes: [...stats.modes] }));
    // Nothing kept growing.
    assert.ok(w.in.sampleCount <= 64);
    assert.ok(w.in.plan.length <= 6);
  });
}
