// 0.1.61, the brain's side of their life together: what Life asks for is
// carried out (games, chats, visits, reactions), Life hears of everything
// that happens (did, saw, and each one's moments told to the others), a
// partner picked from the menu who can't says so, hugs, pecks and pets
// show their hearts, and a requested nap holds.

import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { Group, screen, gameLine, reactLine, FakeLife, DANCES } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];
const TWO = () => [screen(0, 0, 1920, 1080), screen(1920, 0, 1920, 1080)];

/** Companions out on their floors, each with a Life of the test's own (FakeLife) unless `real`. */
async function group(kinds = ["vrm", "vrm"], opts = {}) {
  const lives = kinds.map(() => (opts.real ? undefined : new FakeLife()));
  const g = new Group({
    screens: opts.screens ?? ONE(),
    windows: opts.windows,
    members: kinds.map((kind, i) => ({ kind, life: lives[i] })),
    settings: { play: false, hop: false, social: true, ...opts.settings },
    seed: opts.seed ?? 5,
  });
  await g.start(opts.places ?? kinds.map((_, i) => ({ screen: 0, across: 0.3 + (0.4 * i) / Math.max(1, kinds.length - 1) })));
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1.5);
  g.lives = lives;
  return g;
}

const session = (w) => w.in.social.session;
const playingTogether = (a, b) => {
  const sa = session(a);
  const sb = session(b);
  return !!sa && !!sb && sa.id === sb.id && sa.phase === "playing" && sb.phase === "playing";
};

/** The user is at the PC (input a moment ago): `idle` about once a second. */
function userAround(g) {
  let next = 0;
  return (t) => {
    if (t >= next) {
      next = t + 1;
      for (const w of g.worlds) w.desktop.emit("idle", 0.4);
    }
  };
}

/** Every line a moment can bring, for either kind. */
function linesOf(moment) {
  const out = new Set();
  for (const kind of ["vrm", "cat"]) for (let i = 0; i < 400; i++) out.add(gameLine(moment, kind, () => i / 400));
  return out;
}

/** The moments `from` told the others, in order. */
const moments = (g, from) => g.relayed.filter((r) => r.from === from && r.message.kind === "moment" && r.to === (from === 0 ? 1 : 0)).map((r) => r.message.event);

// ------------------------------------------------------------------ Life's intents

test("a game Life asks for: she invites, they play it, and both tell their Life once when it starts", async () => {
  const g = await group();
  const { a, b } = g;
  const [la, lb] = g.lives;
  la.queued = { kind: "game", game: "pattyCake", with: 1 };
  await g.until(() => playingTogether(a, b), 20, "playing", userAround(g));
  assert.equal(session(a).game, "pattyCake");
  await g.run(2, userAround(g));
  assert.deepEqual(
    la.dids.map((d) => [d.kind, d.partner, d.game]),
    [["game", 1, "pattyCake"]],
  );
  assert.deepEqual(
    lb.dids.map((d) => [d.kind, d.partner, d.game]),
    [["game", 0, "pattyCake"]],
  );
  g.assertClean();
});

test("a chat Life asks for: a chat session, told to both Lives as a chat", async () => {
  const g = await group(["vrm", "cat"]);
  const { a, b } = g;
  const [la, lb] = g.lives;
  lb.queued = { kind: "chat", with: 0 };
  await g.until(() => playingTogether(a, b), 20, "chatting", userAround(g));
  assert.equal(session(a).game, "chat");
  await g.tick();
  assert.deepEqual(
    la.dids.map((d) => d.kind),
    ["chat"],
  );
  assert.deepEqual(
    lb.dids.map((d) => d.kind),
    ["chat"],
  );
  g.assertClean();
});

test("an intent she can't carry out (her partner gone, or she isn't free) is not told to Life", async () => {
  const g = await group();
  const { a } = g;
  const [la] = g.lives;
  la.queued = { kind: "game", game: "rps", with: 7 };
  await g.run(3, userAround(g));
  a.desktop.emit("command", "nap");
  await g.run(0.5);
  la.queued = { kind: "visit", with: 1 };
  await g.run(3, userAround(g));
  assert.equal(session(a), null);
  assert.equal(a.in.visitWith, -1);
  assert.equal(a.mode, "nap", "the nap she was asked for holds");
  assert.deepEqual(la.dids, []);
  g.assertClean();
});

test("a visit: she walks over, stands beside her turned her way, the other turns and waves; both Lives hear of it; it ends", async () => {
  const g = await group(["vrm", "vrm"], { places: [{ screen: 0, across: 0.1 }, { screen: 0, across: 0.85 }] });
  const { a, b } = g;
  const [la, lb] = g.lives;
  const far = Math.abs(a.pos.x - b.pos.x);
  assert.ok(far > 3 * a.H, "set-up: far apart");
  la.queued = { kind: "visit", with: 1 };
  await g.run(0.5, userAround(g));
  assert.equal(a.in.visitWith, 1, "on her way");
  assert.ok(
    g.relayed.some((r) => r.from === 0 && r.to === 1 && r.message.kind === "visiting"),
    "she tells her",
  );
  assert.deepEqual(
    la.dids.map((d) => [d.kind, d.partner]),
    [["visit", 1]],
  );
  assert.deepEqual(
    lb.dids.map((d) => [d.kind, d.partner]),
    [["visit", 0]],
  );
  await g.until(() => a.in.visitThere, 30, "there", userAround(g));
  const H = Math.max(a.H, b.H);
  assert.ok(Math.abs(a.pos.x - b.pos.x) <= 1.4 * H, `beside her (${Math.abs(a.pos.x - b.pos.x).toFixed(0)} px)`);
  assert.ok(Math.abs(a.pos.x - b.pos.x) >= 0.3 * H, "not on top of her");
  await g.run(1, userAround(g));
  assert.ok(Math.sign(a.motion.facing) === Math.sign(b.pos.x - a.pos.x), "turned to her");
  // A while later (20 to 90 s) the visit is over.
  await g.until(() => a.in.visitWith < 0, 95, "the visit over", userAround(g));
  g.assertClean();
});

test("a visit to one sitting on a window: she hops up beside her and sits too, now and then", async () => {
  const windows = [{ id: 4, x: 700, y: 640, w: 800, h: 440 }];
  const g = await group(["vrm", "vrm"], { windows, settings: { hop: true }, places: [{ screen: 0, across: 0.15 }, { screen: 0, across: 0.5 }] });
  const { a, b } = g;
  const [la] = g.lives;
  await b.carryTo(1100, 640, -0.2);
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  b.brain.suggest?.("sit");
  await g.run(1);
  assert.equal(b.support.kind, "ledge");
  assert.equal(a.support.kind, "floor");
  la.queued = { kind: "visit", with: 1 };
  let sat = false;
  let up = false;
  await g.run(60, (t) => {
    userAround(g)(t);
    if (a.support?.kind === "ledge" && a.support.window === 4) up = true;
    if (up && a.mode === "sit" && a.in.visitWith === 1) sat = true;
    return sat;
  });
  assert.ok(up, "up on her window");
  assert.ok(sat, "sitting with her");
  g.assertClean();
});

test("a visit to one on another monitor: she goes over and hangs out there", async () => {
  const g = await group(["vrm", "vrm"], { screens: TWO(), settings: { travel: 0.5 }, places: [{ screen: 0, across: 0.5 }, { screen: 1, across: 0.5 }] });
  const { a, b } = g;
  const [la] = g.lives;
  la.queued = { kind: "visit", with: 1 };
  await g.until(() => a.in.visitThere, 60, "there", userAround(g));
  assert.ok(a.pos.x >= 1920 && b.pos.x >= 1920, "both on the right monitor");
  assert.ok(moments(g, 0).includes("leave"), "she told them she went");
  assert.ok(moments(g, 0).includes("arrive"), "and that she came over");
  g.assertClean();
});

test("a reaction Life asks for: reactLine's words in a chat bubble, turned to her, told to Life; nothing to say, nothing told", async () => {
  const g = await group(["vrm", "cat"]);
  const { a } = g;
  const [la] = g.lives;
  const events = ["arrive", "back", "wake", "nap", "dance", "held", "dropped", "patted", "petted", "won", "remark", "leave"];
  let shown = 0;
  for (let i = 0; i < 24; i++) {
    const before = a.fx.lines.length;
    const dids = la.dids.length;
    la.queued = { kind: "react", event: events[i % events.length], about: 1 };
    await g.run(5, userAround(g));
    const lines = a.fx.lines.slice(before).filter((l) => l.style === "chat");
    const told = la.dids.slice(dids).filter((d) => d.kind === "react");
    assert.equal(told.length, lines.length ? 1 : 0, `told Life only when she said something (${events[i % events.length]})`);
    if (lines.length) {
      shown++;
      assert.equal(told[0].partner, 1);
    }
  }
  // When the lines are written (reactLine not a stub), she says some of them.
  let real = 0;
  for (let i = 0; i < 60; i++) if (reactLine(events[i % events.length], { kind: "vrm", name: "Mate0" }, { kind: "cat", name: "Kuro" }, null, () => (i * 0.37) % 1)) real++;
  if (real > 10) assert.ok(shown > 0, `${shown} reactions shown`);
  g.assertClean();
});

// ------------------------------------------------------------------ what Life hears

test("Life hears how things are: free as in her status, the user here (input within two minutes), typing, her height", async () => {
  const g = await group();
  const { a } = g;
  const [la] = g.lives;
  await g.run(3, userAround(g));
  let input = la.last;
  assert.equal(input.self.free, a.desktop.lastStatus.free);
  assert.equal(input.self.index, 0);
  assert.equal(input.userHere, true);
  assert.equal(input.typing, false);
  assert.equal(input.peers.length, 1);
  assert.ok(Math.abs(input.height - a.desktop.lastStatus.height) < 1);
  a.typing({ left: 1500, top: 100, right: 1800, bottom: 300 });
  await g.run(1.2);
  assert.equal(la.last.typing, true);
  a.typing(null);
  // Away: idle for longer and longer.
  let next = 0;
  await g.run(140, (t) => {
    if (t >= next) {
      next = t + 1;
      for (const w of g.worlds) w.desktop.emit("idle", t + 3);
    }
  });
  input = la.last;
  assert.equal(input.userHere, false, "nobody there after two minutes");
  // Once a second, not every frame.
  const n = la.inputs.length;
  await g.run(10);
  assert.ok(la.inputs.length - n >= 9 && la.inputs.length - n <= 11, `${la.inputs.length - n} calls in 10 s`);
  g.assertClean();
});

test("moments are told to the others (arrive, held, dropped, dance, nap, wake, back, patted, remark), once each, with nothing about where", async () => {
  const g = await group(["vrm", "vrm", "cat"]);
  const { a, b, c } = g;
  const [, lb, lc] = g.lives;
  assert.ok(moments(g, 0).includes("arrive"), "she said she's out");
  // Picked up and put down twice within a couple of seconds: told once.
  await a.grab();
  a.up();
  await g.settle();
  await a.grab();
  a.up();
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(5);
  a.desktop.emit("command", `dance:${DANCES[0]}`);
  await g.run(1);
  a.desktop.emit("command", "nap");
  await g.run(5);
  a.desktop.emit("command", "wake");
  await g.run(5);
  a.desktop.emit("command", "tuck");
  await g.until(() => a.mode === "tucked", 20, "tucked");
  a.desktop.emit("command", "return");
  await g.run(5);
  a.desktop.emit("command", "chat");
  await g.run(1);
  const told = moments(g, 0);
  assert.deepEqual(
    told.filter((e) => e === "held" || e === "dropped"),
    ["held", "dropped"],
    `held twice within seconds is told once (${told.join(", ")})`,
  );
  for (const e of ["arrive", "dance", "nap", "wake", "back", "remark"]) assert.ok(told.includes(e), `${e} told (${told.join(", ")})`);
  for (const l of [lb, lc]) {
    const seen = l.saws.filter((s) => s.about === 0).map((s) => s.event);
    for (const e of ["held", "dance", "nap", "wake", "back", "remark"]) assert.ok(seen.includes(e), `${e} seen by the others`);
  }
  for (const r of g.relayed.filter((r) => r.message.kind === "moment")) assert.deepEqual(Object.keys(r.message).sort(), ["event", "id", "kind"], "no positions in a moment");
  // Told to both others.
  assert.ok(g.relayed.some((r) => r.from === 0 && r.to === 2 && r.message.kind === "moment"));
  void b;
  void c;
  g.assertClean();
});

test("a pat tells the others; the cat being petted tells them too", async () => {
  const g = await group(["vrm", "cat"]);
  const { a, b } = g;
  // Rubbing her head back and forth.
  a.brain.suggest("stand");
  await g.run(1);
  await g.run(3, (t) => {
    const h = a.head();
    a.cursor(h.x + Math.sin(t * Math.PI * 2 * 2.4) * h.r * 0.85, h.y - h.r * 0.5);
  });
  assert.ok(moments(g, 0).includes("patted"), "patted");
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(5);
  a.desktop.emit("command", "play:1:pet");
  await g.until(() => b.motion.gesture === "purr", 20, "purring", userAround(g));
  await g.run(3, userAround(g));
  assert.ok(moments(g, 1).includes("petted"), "Kuro was petted");
  g.assertClean();
});

// ------------------------------------------------------------------ picked from the menu

test("a partner picked from the menu who is dancing says she's busy, and dances on", async () => {
  const g = await group();
  const { a, b } = g;
  b.desktop.emit("command", `dance:${DANCES[1]}`);
  await g.run(0.5);
  assert.equal(b.in.danceName, DANCES[1]);
  const before = b.fx.lines.length;
  a.desktop.emit("command", "play:1");
  await g.run(1.5, userAround(g));
  assert.equal(session(a), null, "no game");
  assert.equal(b.in.danceName, DANCES[1], "still dancing");
  const said = b.fx.lines.slice(before).map((l) => l.text);
  assert.ok(said.some((t) => linesOf("busy").has(t)), `she says so (${said.join(" / ")})`);
  assert.ok(!a.fx.lines.some((l) => l.text === "No one to play with~"), "no 'alone' from the one who asked");
  g.assertClean();
});

test("a partner picked from the menu asleep from a nap she was asked for mumbles she's sleepy and sleeps on; an idle doze wakes for it", async () => {
  const g = await group();
  const { a, b } = g;
  b.desktop.emit("command", "nap");
  await g.run(1);
  const before = b.fx.lines.length;
  a.desktop.emit("command", "play:1");
  await g.run(2, userAround(g));
  assert.equal(b.mode, "nap", "the nap holds");
  assert.equal(session(a), null);
  const said = b.fx.lines.slice(before).map((l) => l.text);
  assert.ok(said.some((t) => linesOf("sleepy").has(t)), `sleepy (${said.join(" / ")})`);
  // A peer's own invite (not picked) to her is declined quietly; she sleeps on.
  const [la] = g.lives;
  la.queued = { kind: "game", game: "pattyCake", with: 1 };
  await g.run(4, userAround(g));
  assert.equal(b.mode, "nap");
  assert.equal(session(a), null);
  g.assertClean();
});

test("a partner picked from the menu sitting on a window on the other monitor comes down and over, and they play", async () => {
  const windows = [{ id: 9, x: 2300, y: 650, w: 900, h: 430 }];
  const g = await group(["vrm", "vrm"], { screens: TWO(), windows, settings: { travel: 0, hop: true }, places: [{ screen: 0, across: 0.4 }, { screen: 1, across: 0.3 }] });
  const { a, b } = g;
  await b.carryTo(2700, 650, -0.2);
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1);
  assert.equal(b.support.kind, "ledge");
  a.desktop.emit("command", "play:1:highFive");
  await g.until(() => playingTogether(a, b), 50, "playing together", userAround(g));
  assert.ok(a.pos.x < 1920 && b.pos.x < 1920, "on her monitor");
  assert.equal(session(a).game, "highFive");
  assert.ok(
    b.fx.lines.some((l) => linesOf("coming").has(l.text)),
    "she says she's coming",
  );
  g.assertClean();
});

test("a game Life asks for with someone on another monitor: she comes over to play", async () => {
  const g = await group(["vrm", "vrm"], { screens: TWO(), settings: { travel: 0.6 }, places: [{ screen: 0, across: 0.5 }, { screen: 1, across: 0.6 }] });
  const { a, b } = g;
  const [, lb] = g.lives;
  lb.queued = { kind: "game", game: "rps", with: 0 };
  await g.until(() => playingTogether(a, b), 50, "playing together", userAround(g));
  assert.equal(a.pos.x >= 1920, b.pos.x >= 1920, "on one monitor");
  assert.equal(session(b).game, "rps");
  g.assertClean();
});

// ------------------------------------------------------------------ hugs, pecks and pets

test("a hug: both in embrace at once, opposite roles, hearts while they hug, about 4 to 6 s", async () => {
  const g = await group();
  const { a, b } = g;
  a.desktop.emit("command", "play:1:hug");
  await g.until(() => a.motion.gesture === "embrace" && b.motion.gesture === "embrace", 20, "hugging", userAround(g));
  const hearts = a.fx.hearts + b.fx.hearts;
  const from = a.in.time;
  await g.until(() => a.motion.gesture !== "embrace", 10, "the hug over", userAround(g));
  const seconds = a.in.time - from;
  assert.ok(seconds >= 3.8 && seconds <= 6.3, `${seconds.toFixed(1)} s`);
  assert.ok(a.fx.hearts + b.fx.hearts >= hearts + 2, "hearts");
  const gap = Math.abs(a.pos.x - b.pos.x) / Math.max(a.H, b.H);
  assert.ok(gap > 0.18 && gap < 0.32, `close (${gap.toFixed(2)} H)`);
  g.assertClean();
});

test("a peck on the cheek: one heart pops for the one kissed at the kiss, and she goes shy after", async () => {
  const g = await group();
  const { a, b } = g;
  a.desktop.emit("command", "play:1:kiss");
  await g.until(() => a.motion.gesture === "cheekKiss" && b.motion.gesture === "cheekKiss", 20, "the kiss", userAround(g));
  const receiver = a.motion.variant === 1 ? a : b;
  const hearts = receiver.fx.hearts;
  const start = a.in.time;
  let popAt = -1;
  let shy = false;
  await g.run(4, () => {
    if (popAt < 0 && receiver.fx.hearts > hearts) popAt = a.in.time - start;
    if (receiver.motion.gesture === "shy") shy = true;
  });
  assert.ok(popAt > 0.5 && popAt < 1.2, `heart at ${popAt.toFixed(2)} s`);
  assert.equal(receiver.fx.hearts - hearts, 1, "one heart");
  assert.ok(shy, "hands to her cheeks after");
  g.assertClean();
});

test("Kuro never hugs or kisses: asked for from either menu, nothing happens (no game, no shrug)", async () => {
  const g = await group(["vrm", "cat"]);
  const { a, b } = g;
  for (const [w, cmd] of [
    [a, "play:1:hug"],
    [b, "play:0:kiss"],
  ]) {
    const lines = w.fx.lines.length;
    w.desktop.emit("command", cmd);
    await g.run(10, (t) => {
      userAround(g)(t);
      for (const x of g.worlds) assert.ok(x.motion.gesture !== "embrace" && x.motion.gesture !== "cheekKiss", `${x.name} ${x.motion.gesture}`);
      assert.equal(session(a), null);
    });
    assert.equal(w.fx.lines.length, lines, "not a word");
  }
  g.assertClean();
});

test("a play command for nobody (empty, herself, someone not out, a game the pair doesn't play) is ignored: she stays tucked away, says nothing", async () => {
  const g = await group(["vrm", "cat"]);
  const { a } = g;
  a.desktop.emit("command", "tuck");
  await g.until(() => a.mode === "tucked", 20, "tucked");
  await g.run(1);
  const lines = a.fx.lines.length;
  for (const cmd of ["play:", "play::pattyCake", "play:0", "play:0:rps", "play:9", "play:9:pattyCake", "play:1:rps", "play:1:hug", "play:1:nonsense", "play:1:pattyCake:x", "play:-1"]) {
    a.desktop.emit("command", cmd);
    await g.run(0.5);
    assert.equal(a.mode, "tucked", `${cmd}: still tucked away`);
  }
  assert.equal(a.fx.lines.length, lines, "not a word");
  assert.equal(session(a), null);
  // A real one does bring her out.
  a.desktop.emit("command", "play:1:pet");
  await g.run(0.5);
  assert.notEqual(a.mode, "tucked");
  g.assertClean();
});

test("crossed invites: one the user picked beats one of their own, whichever index asked; two of their own, the lower index's", async () => {
  for (const [picker, games] of [
    [1, ["rps", "highFive"]],
    [0, ["highFive", "rps"]],
  ]) {
    const g = await group();
    const { a, b } = g;
    const other = picker === 0 ? b : a;
    const chooser = picker === 0 ? a : b;
    // In the same frame: one asks on her own (Life), the other was picked from the menu.
    other.brain.inviteTo(other.in.peers[0], "rps", false);
    chooser.desktop.emit("command", `play:${1 - picker}:highFive`);
    await g.until(() => playingTogether(a, b), 20, "playing", userAround(g));
    assert.equal(session(a).game, "highFive", `the picked game wins (picked from ${chooser.name}'s menu)`);
    void games;
    g.assertClean();
  }
  // Neither picked: the lower index's invite.
  const g = await group();
  const { a, b } = g;
  a.brain.inviteTo(a.in.peers[0], "rps", false);
  b.brain.inviteTo(b.in.peers[0], "highFive", false);
  await g.until(() => playingTogether(a, b), 20, "playing", userAround(g));
  assert.equal(session(a).game, "rps");
  g.assertClean();
});

test("a partner picked from the menu busy in a game with someone else says she's busy; the two play on, the one who asked only sighs", async () => {
  const g = await group(["vrm", "vrm", "cat"]);
  const { a, b, c } = g;
  a.desktop.emit("command", "play:1:pattyCake");
  await g.until(() => playingTogether(a, b), 20, "a and b playing", userAround(g));
  const before = b.fx.lines.length;
  const id = session(a).id;
  c.desktop.emit("command", "play:1:pattyCake");
  await g.run(1.5, userAround(g));
  assert.equal(session(b)?.id, id, "b plays on");
  assert.equal(session(c), null);
  const said = b.fx.lines.slice(before).map((l) => l.text);
  assert.ok(said.some((s) => linesOf("busy").has(s)), `b says so (${said.join(" / ")})`);
  assert.ok(!c.fx.lines.some((l) => l.text === "No one to play with~" || l.text === "No one to play with nya~"), "no 'alone' from the one who asked");
  g.assertClean();
});

// ------------------------------------------------------------------ what her chatter hears

test("her chatter hears who else is out (one list, new only when that changes), new windows and moves of her window", async () => {
  const { FakeChatter } = W;
  const chatter = new FakeChatter();
  const windows = [{ id: 3, x: 600, y: 650, w: 900, h: 430 }];
  const g = new Group({
    screens: ONE(),
    windows,
    members: [{ kind: "vrm", chatter }, { kind: "cat", name: "Kuro" }],
    settings: { play: false, hop: false, social: true },
    seed: 5,
  });
  await g.start([{ screen: 0, across: 0.2 }, { screen: 0, across: 0.8 }]);
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(3);
  const { a } = g;
  const first = chatter.last.others;
  assert.deepEqual(first, [{ kind: "cat", name: "Kuro" }]);
  await g.run(5, userAround(g));
  assert.equal(chatter.last.others, first, "the same list while nothing changes");
  const opened = chatter.last.windowsOpened ?? 0;
  for (const w of g.worlds) w.desktop.windows.unshift({ id: 8, x: 150, y: 420, w: 400, h: 300 });
  await g.run(4, userAround(g));
  assert.equal(chatter.last.windowsOpened, opened + 1, "a new window counted once");
  await g.run(4, userAround(g));
  assert.equal(chatter.last.windowsOpened, opened + 1);
  // On her window while the user moves it.
  await a.carryTo(1000, 650, -0.2);
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1);
  assert.equal(a.support.kind, "ledge");
  const moved = chatter.last.windowMoved ?? 0;
  for (let i = 0; i < 5; i++) {
    a.moveWindow(3, 12, 0);
    await g.run(0.2);
  }
  await g.run(1.2);
  assert.ok(chatter.last.windowMoved > moved, "moves of her window counted");
  g.remove(1);
  await g.run(1.2);
  assert.deepEqual(chatter.last.others, [], "Kuro went away");
  g.assertClean();
});

// ------------------------------------------------------------------ bystanders

test("a game's spots keep clear of a third one standing between them (Kuro asks for pets with Chloe right there)", async () => {
  for (const seed of [5, 6, 7]) {
    const g = await group(["vrm", "vrm", "cat"], { seed, places: [{ screen: 0, across: 0.3 }, { screen: 0, across: 0.45 }, { screen: 0, across: 0.6 }] });
    const { a, b, c } = g;
    // b in the middle of the two.
    const mid = (a.pos.x + c.pos.x) / 2;
    assert.ok(Math.abs(b.pos.x - mid) < a.H * 0.5, `set-up: b between them (${b.pos.x.toFixed(0)} / ${mid.toFixed(0)}), seed ${seed}`);
    c.desktop.emit("command", "play:0:pet");
    let overlap = 0;
    let played = false;
    await g.run(20, (t) => {
      userAround(g)(t);
      const s = session(a);
      if (!s || (s.phase !== "starting" && s.phase !== "playing")) return;
      played = true;
      for (const w of [a, c]) if (Math.abs(w.pos.x - b.pos.x) < 0.35 * Math.max(a.H, b.H) && b.support?.kind === "floor") overlap++;
    });
    assert.ok(played, `they played, seed ${seed}`);
    assert.equal(overlap, 0, `frames with a player on top of the third one, seed ${seed}`);
    g.assertClean();
  }
});

test("told where two will play as soon as they set off, a third one standing there steps out before they arrive; called off, the spot is free again", async () => {
  const g = await group(["vrm", "vrm", "vrm"], { places: [{ screen: 0, across: 0.2 }, { screen: 0, across: 0.5 }, { screen: 0, across: 0.8 }] });
  const { a, b, c } = g;
  // The meeting's spots, around b, wherever they end up: b hears of them at once.
  a.brain.inviteTo(a.in.peers.find((p) => p.index === 2), "pattyCake", false);
  await g.until(() => session(a)?.phase === "meeting", 3, "meeting");
  await g.run(0.3);
  const told = g.relayed.filter((r) => r.from === 0 && r.to === 1 && r.message.kind === "playing");
  assert.equal(told.length, 1, "b told at the meeting");
  assert.ok(told[0].message.until > g.clockMs, "for a while");
  // Called off: b hears it's over.
  await a.grab();
  a.up();
  await g.run(0.5);
  const after = g.relayed.filter((r) => r.from === 0 && r.to === 1 && r.message.kind === "playing");
  assert.equal(after.length, 2, "and told when it's off");
  assert.ok(after[1].message.until <= g.clockMs, "over");
  assert.ok(b.in.keepOut.until <= g.clockMs, "her keep-out ended");
  void c;
  await g.settle();
  g.assertClean();
});
