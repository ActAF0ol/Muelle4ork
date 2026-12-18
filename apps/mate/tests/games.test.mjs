import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { Group, screen, social, gameLine, DANCES } = W;
const ONE = () => [screen(0, 0, 1920, 1080)];
const FRAME = 1 / 30 + 1e-6;

/** Two (or more) companions standing on one monitor's floor, the pointer out of the way. */
async function group(kinds = ["vrm", "vrm"], opts = {}) {
  const g = new Group({
    screens: opts.screens ?? ONE(),
    windows: opts.windows,
    members: kinds.map((kind) => ({ kind })),
    settings: { play: false, hop: false, ...opts.settings },
    seed: opts.seed ?? 7,
  });
  await g.start(opts.places ?? kinds.map((_, i) => ({ screen: 0, across: 0.3 + (0.4 * i) / Math.max(1, kinds.length - 1) })));
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1.5);
  return g;
}

/** Every line a moment can bring, for either kind. */
function linesOf(moment) {
  const out = new Set();
  for (const kind of ["vrm", "cat"]) for (let i = 0; i < 400; i++) out.add(gameLine(moment, kind, () => i / 400));
  return out;
}

/** A repeatable random stream for the pure functions. */
function seeded(seed) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const session = (w) => w.in.social.session;
const screenLook = (w) => {
  const l = w.motion.look;
  return l && { x: w.box.x + l.x * w.in.scale, y: w.box.y + l.y * w.in.scale };
};

test("pat-a-cake: asked and accepted, side by side facing each other, in step, then a high five and thanks", async () => {
  const g = await group();
  const { a, b } = g;
  assert.ok(a.desktop.lastStatus.free && b.desktop.lastStatus.free, "both free before");
  assert.ok(a.brain.play("pattyCake"), "she asks");
  await g.tick();
  assert.deepEqual(g.protocol, ["invite", "accept"]);
  assert.ok(linesOf("invite").has(a.fx.lines.at(-1).text), "she says so");
  await g.until(() => a.motion.gesture === "pattyCake" && b.motion.gesture === "pattyCake", 20, "both playing");
  assert.deepEqual(g.protocol, ["invite", "accept", "ready", "go"]);
  assert.equal(a.support.kind, "floor");
  assert.equal(a.pos.y, b.pos.y, "on the same floor");
  const H = Math.max(a.H, b.H);
  const gap = Math.abs(a.pos.x - b.pos.x);
  // Near enough for their palms to meet (0.1.63), not so near they bump.
  assert.ok(gap >= 0.38 * H && gap <= 0.46 * H, `${gap.toFixed(0)} apart for H ${H}`);
  assert.ok(a.pos.x < b.pos.x, "each keeps her side");
  await g.run(0.6);
  // Turned well toward each other (0.1.63: more, so palms meet), still not in profile.
  assert.ok(a.motion.facing > 0.7 && a.motion.facing < 0.95, `left one turns right (${a.motion.facing})`);
  assert.ok(b.motion.facing < -0.7 && b.motion.facing > -0.95, `right one turns left (${b.motion.facing})`);
  for (const [w, o] of [
    [a, b],
    [b, a],
  ]) {
    const at = screenLook(w);
    const h = o.head();
    assert.ok(at && Math.abs(at.x - h.x) < 0.08 * H && Math.abs(at.y - h.y) < 0.1 * H, `${w.name} looks at ${o.name}'s head`);
  }
  for (let i = 0; i < 60; i++) {
    await g.tick();
    assert.equal(a.motion.gesture, b.motion.gesture);
    assert.ok(Math.abs(a.motion.gestureTime - b.motion.gestureTime) <= FRAME, "in step");
  }
  assert.ok(a.fx.lines.some((l) => linesOf("pattyCake").has(l.text)), "a pat-a-cake line");
  await g.until(() => a.motion.gesture === "highFive" && b.motion.gesture === "highFive", 15, "the high five");
  assert.ok(a.motion.gestureTime < 0.1 && Math.abs(a.motion.gestureTime - b.motion.gestureTime) <= FRAME, "slapped together");
  await g.until(() => !session(a) && !session(b), 10, "the end");
  const thanks = linesOf("thanks");
  assert.ok(a.fx.lines.some((l) => thanks.has(l.text)) && b.fx.lines.some((l) => thanks.has(l.text)), "both say thanks");
  await g.run(1);
  assert.ok(a.desktop.lastStatus.free && b.desktop.lastStatus.free, "free again");
  assert.notEqual(a.motion.gesture, "pattyCake");
  g.assertClean();
});

test("rock-paper-scissors hands are drawn fairly, ties play again, three rounds at most", () => {
  const { buildPlan, rpsWinner } = social;
  const r = seeded(11);
  const counts = [
    [0, 0, 0],
    [0, 0, 0],
  ];
  const outcomes = [0, 0, 0];
  let rounds = 0;
  let replays = 0;
  for (let i = 0; i < 1500; i++) {
    const plan = buildPlan("rps", { kind: "vrm", name: "A" }, { kind: "vrm", name: "B" }, null, r);
    // A round: the chant and reveal, then the hands held while the result is said.
    const chants = plan.steps.filter((s) => s.a[0].g === "rps" && !s.a[0].cont);
    assert.ok(chants.length >= 1 && chants.length <= 3);
    chants.forEach((s, k) => {
      const [h0, h1] = [s.a[0].v, s.a[1].v];
      counts[0][h0]++;
      counts[1][h1]++;
      rounds++;
      const won = rpsWinner(h0, h1);
      outcomes[won]++;
      assert.equal(s.a[1].g, "rps");
      assert.equal(s.a[0].say, "rps", "the chant is the inviter's");
      assert.equal(s.a[1].say, undefined);
      const next = plan.steps[plan.steps.indexOf(s) + 1];
      // The result is said while both hands are still out.
      for (const [side, h] of [
        [0, h0],
        [1, h1],
      ]) {
        assert.equal(next.a[side].g, "rps");
        assert.equal(next.a[side].cont, true);
        assert.equal(next.a[side].v, h);
      }
      if (won === 0) {
        assert.equal(next.a[0].say, "tie");
        if (k < 2) {
          assert.equal(chants.length > k + 1, true, "a tie plays again");
          replays++;
        }
      } else {
        assert.equal(k, chants.length - 1, "a win ends it");
        const [winner, loser] = won === 1 ? next.a : [next.a[1], next.a[0]];
        assert.equal(winner.say, "win");
        assert.equal(loser.say, "lose");
        const after = plan.steps[plan.steps.indexOf(next) + 1];
        const [cheer, pout] = won === 1 ? after.a : [after.a[1], after.a[0]];
        assert.equal(cheer.g, "cheer");
        assert.ok(pout.g === "shy" && (pout.m === "sad" || pout.m === "shy"), "a cute pout");
      }
    });
  }
  for (const side of counts) for (const n of side) assert.ok(n / rounds > 0.3 && n / rounds < 0.366, `hands ${side} of ${rounds}`);
  assert.ok(outcomes[1] / (outcomes[1] + outcomes[2]) > 0.45 && outcomes[1] / (outcomes[1] + outcomes[2]) < 0.55, `wins ${outcomes}`);
  assert.ok(replays > 200, "ties replay");
  // Rock beats scissors, scissors paper, paper rock.
  assert.equal(rpsWinner(0, 2), 1);
  assert.equal(rpsWinner(2, 1), 1);
  assert.equal(rpsWinner(1, 0), 1);
  assert.equal(rpsWinner(2, 0), 2);
  assert.equal(rpsWinner(1, 1), 0);
});

test("rock-paper-scissors in play: both show the plan's hands together, the chant over the inviter only, a tie then a win", async () => {
  const g = await group();
  const { a, b } = g;
  // A tie (rock, rock), then paper beats rock.
  const values = [0.1, 0.1, 0.5, 0.1];
  const plan = social.buildPlan("rps", { kind: "vrm", name: a.name }, { kind: "vrm", name: b.name }, null, () => values.shift() ?? 0.5);
  a.brain.makePlan = () => plan;
  a.brain.play("rps");
  await g.until(() => a.motion.gesture === "rps", 20, "the first round");
  const seen = [];
  const rounds = [];
  const chant = linesOf("rps");
  const results = new Set([...linesOf("tie"), ...linesOf("win"), ...linesOf("lose")]);
  let chantA = 0;
  let chantB = 0;
  let lastT = -1;
  let resultsWithHands = 0;
  await g.until(
    () => !session(a),
    20,
    "the game's end",
    () => {
      const [ma, mb] = [a.motion, b.motion];
      assert.equal(ma.gesture === "rps", mb.gesture === "rps", "together");
      const key = `${ma.gesture}/${mb.gesture}`;
      if (seen.at(-1)?.key !== key) seen.push({ key, ma: ma.mood, mb: mb.mood });
      if (ma.gesture === "rps") {
        assert.ok(Math.abs(ma.gestureTime - mb.gestureTime) <= FRAME);
        // A new round starts the fist pumps again.
        if (ma.gestureTime < lastT) rounds.push(null);
        if (!rounds.length) rounds.push(null);
        if (ma.gestureTime >= W.RPS_REVEAL) rounds[rounds.length - 1] = [ma.variant, mb.variant];
        lastT = ma.gestureTime;
        for (const w of [a, b]) if (w.fx.bubble_ && results.has(w.fx.bubble_.text) && ma.gestureTime >= W.RPS_REVEAL) resultsWithHands++;
      } else lastT = -1;
      if (a.fx.bubble_ && chant.has(a.fx.bubble_.text)) chantA++;
      if (b.fx.bubble_ && chant.has(b.fx.bubble_.text)) chantB++;
    },
  );
  assert.equal(rounds.length, 2, JSON.stringify(rounds));
  assert.deepEqual(rounds[0], [0, 0], "rock and rock");
  assert.deepEqual(rounds[1], [1, 0], "paper and rock");
  assert.ok(resultsWithHands > 15, "the result said while the hands are out");
  assert.ok(chantA > 0 && chantB === 0, "the chant over the inviter only");
  assert.ok(a.fx.lines.some((l) => linesOf("tie").has(l.text)), "a tie line");
  const end = seen.find((s) => s.key === "cheer/shy");
  assert.ok(end, `the winner cheers and the loser pouts: ${seen.map((s) => s.key)}`);
  assert.equal(end.mb, "sad");
  assert.ok(a.fx.lines.some((l) => linesOf("win").has(l.text)) && b.fx.lines.some((l) => linesOf("lose").has(l.text)));
  // The last hand stays on after the game, so it doesn't turn into a fist as the arm comes down.
  assert.equal(a.motion.variant, 1);
  g.assertClean();
});

test("Kuro plays pat-a-cake, dances and chats, but never rock-paper-scissors", async () => {
  assert.ok(!social.gamesFor("vrm", "cat").includes("rps"));
  assert.ok(!social.gamesFor("cat", "vrm").includes("rps"));
  assert.ok(social.gamesFor("vrm", "vrm").includes("rps"));
  const g = await group(["vrm", "cat"]);
  const { a, b } = g;
  // Asked for it by name, she finds nobody to play it with: a shrug.
  assert.equal(a.brain.play("rps"), false);
  assert.equal(session(a), null);
  // An invite to it anyway is declined.
  b.desktop.emit("social", 0, { kind: "invite", id: "x.1", game: "rps", meet: { on: "floor", screen: 0, window: 0, y: 1032, x0: 800, x1: 1000 } });
  assert.equal(b.desktop.outbox.at(-1)?.message.kind, "decline");
  b.desktop.outbox = [];
  const games = new Set();
  for (let i = 0; i < 6; i++) {
    await g.run(2);
    assert.ok(a.brain.play(), "she asks Kuro");
    await g.until(() => session(a)?.phase === "playing" || !session(a), 25, "playing");
    games.add(session(a)?.game);
    await g.until(
      () => !session(a) && !session(b),
      40,
      "the end",
      () => assert.ok(a.motion.gesture !== "rps" && b.motion.gesture !== "rps"),
    );
  }
  assert.ok(!games.has("rps"));
  assert.ok(games.size >= 2, `played ${[...games]}`);
  g.assertClean();
});

test("with Kuro she bends her knees for pat-a-cake, and stands back up after; dancing she stays on her feet", async () => {
  const g = await group(["vrm", "cat"]);
  const { a, b } = g;
  assert.ok(a.brain.play("pattyCake"));
  await g.until(() => a.motion.gesture === "pattyCake" && b.motion.gesture === "pattyCake", 20, "playing");
  await g.run(0.6);
  assert.equal(a.motion.base, "stand");
  assert.ok(a.motion.crouch > 0.3, `crouch ${a.motion.crouch}`);
  assert.equal(b.motion.crouch, 0);
  await g.until(() => !session(a) && !session(b), 30, "the end");
  await g.run(0.5);
  assert.equal(a.motion.crouch, 0);
  await g.run(2);
  assert.ok(a.brain.play("dance"));
  await g.until(() => session(a)?.phase === "playing", 20, "dancing");
  await g.run(1);
  assert.equal(a.motion.crouch, 0);
  g.assertClean();
});

test("dancing together: wider apart, the same dance from the same moment, in step to the frame, then a pose each", async () => {
  const g = await group();
  const { a, b } = g;
  a.brain.play("dance");
  await g.until(() => DANCES.includes(a.motion.gesture), 20, "dancing");
  assert.equal(b.motion.gesture, a.motion.gesture, "the same dance");
  // Arms out in some dances: about 0.9 H apart, not the 0.56 H of pat-a-cake.
  const gap = Math.abs(a.pos.x - b.pos.x) / Math.max(a.H, b.H);
  assert.ok(gap > 0.85 && gap < 0.95, `${gap.toFixed(2)} H apart`);
  assert.ok(a.motion.gestureTime < 0.1, "from its start");
  let frames = 0;
  while (DANCES.includes(a.motion.gesture)) {
    assert.equal(b.motion.gesture, a.motion.gesture);
    assert.ok(Math.abs(a.motion.gestureTime - b.motion.gestureTime) <= FRAME, `in step at ${a.motion.gestureTime}`);
    await g.tick();
    frames++;
  }
  const seconds = frames / 30;
  const phrase = social.PHRASE_SECONDS;
  assert.ok(seconds > 2 * phrase - 0.2 && seconds < 3 * phrase + 0.2, `${seconds.toFixed(1)} s of dancing`);
  assert.ok(a.fx.notes > 0, "notes");
  assert.equal(a.motion.gesture, "cheer");
  assert.equal(b.motion.gesture, "peace");
  await g.until(() => !session(a) && !session(b), 10, "the end");
  g.assertClean();
});

test("a chat: lines from the script, one after the other in each one's own bubble, the other listening", async () => {
  const g = await group(["vrm", "cat"]);
  const { a, b } = g;
  a.brain.play("chat");
  await g.until(() => session(a)?.phase === "playing", 20, "chatting");
  const plan = session(a).plan;
  const spoken = plan.steps.filter((s) => s.a[0].text || s.a[1].text);
  assert.ok(spoken.length >= 2);
  const heard = [];
  await g.until(
    () => !session(a),
    60,
    "the end",
    () => {
      for (const [w, who] of [
        [a, 0],
        [b, 1],
      ]) {
        const line = w.fx.bubble_;
        if (line && line.style === "chat" && heard.at(-1)?.text !== line.text) heard.push({ who, text: line.text });
      }
      const step = plan.steps.find((s) => s.a[0].text === a.fx.bubble_?.text || s.a[1].text === b.fx.bubble_?.text);
      void step;
    },
  );
  assert.deepEqual(
    heard.map((h) => h.who),
    spoken.map((s) => (s.a[0].text ? 0 : 1)),
    "each line in the speaker's bubble, in order",
  );
  for (let i = 1; i < heard.length; i++) assert.ok(heard[i].text !== heard[i - 1].text);
  // While one talks, the other listens.
  const talks = plan.steps.find((s) => s.a[0].text);
  assert.equal(talks.a[1].g, "listen");
  g.assertClean();
});

test("the speaker gestures her line and the listener listens, as they play it", async () => {
  const g = await group();
  const { a, b } = g;
  a.brain.play("chat");
  await g.until(() => session(a)?.phase === "playing", 20, "chatting");
  const plan = session(a).plan;
  await g.run(0.2);
  const first = plan.steps[0];
  const [speaker, listener] = first.a[0].text ? [a, b] : [b, a];
  const line = first.a[0].text ? first.a[0] : first.a[1];
  assert.equal(speaker.motion.gesture, line.g);
  assert.equal(listener.motion.gesture, "listen");
  assert.equal(speaker.fx.bubble_?.text, line.text);
  assert.equal(speaker.fx.bubble_?.style, "chat");
  g.assertClean();
});

test("crossed invites: both ask at once and the lower index's invite wins", async () => {
  const g = await group();
  const { a, b } = g;
  assert.ok(a.brain.play("pattyCake"));
  assert.ok(b.brain.play("dance"));
  await g.tick();
  await g.tick();
  assert.equal(session(a)?.role, 0);
  assert.equal(session(b)?.role, 1);
  assert.equal(session(a).id, session(b).id);
  assert.equal(session(b).game, "pattyCake");
  await g.until(() => a.motion.gesture === "pattyCake" && b.motion.gesture === "pattyCake", 20, "playing a's game");
  g.assertClean();
});

test("picked up mid-game, she stops and so does her partner", async () => {
  const g = await group();
  const { a, b } = g;
  a.brain.play("pattyCake");
  await g.until(() => a.motion.gesture === "pattyCake", 20, "playing");
  await g.run(1);
  await a.grab();
  assert.equal(session(a), null, "she stops at once");
  await g.tick();
  assert.equal(session(b), null, "her partner hears of it");
  await g.run(0.5);
  assert.notEqual(b.motion.gesture, "pattyCake");
  assert.equal(b.desktop.lastStatus.free, true, "and is free again");
  a.up();
  await g.settle();
  g.assertClean();
});

test("picked up on the way to her spot, the game is off", async () => {
  const g = await group();
  const { a, b } = g;
  a.brain.play("highFive");
  await g.until(() => a.mode === "walk" && b.mode === "walk", 5, "walking over");
  await b.grab();
  await g.tick();
  assert.equal(session(a), null);
  assert.equal(session(b), null);
  await g.run(1);
  assert.notEqual(a.mode, "walk", "she stops where she is");
  b.up();
  await g.settle();
  g.assertClean();
});

test("a partner who goes away (her window closed) ends the game; an invite nobody answers ends in 3 s", async () => {
  const g = await group();
  const { a, b } = g;
  a.brain.play("dance");
  await g.until(() => DANCES.includes(a.motion.gesture), 20, "dancing");
  g.remove(1);
  await g.tick();
  assert.equal(session(a), null);
  await g.run(0.3);
  assert.ok(!DANCES.includes(a.motion.gesture), "she stops dancing");
  g.gone.delete(1);
  g.tellPeers();
  await g.run(70, () => void 0);
  // Asked, but the invite is lost on the way.
  a.cursor(30, 60, 0);
  assert.ok(a.brain.play("pattyCake"));
  a.desktop.outbox = [];
  const asked = a.in.time;
  await g.until(() => !session(a), 5, "giving up");
  const waited = a.in.time - asked;
  assert.ok(waited > 2.9 && waited < 3.4, `waited ${waited.toFixed(2)} s`);
  assert.equal(session(b), null);
  g.assertClean();
});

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

/** Whether a body (feet x, floor y, height H) stands in a rect. */
const inRect = (w, r) => w.pos.x + 0.3 * w.H > r.left && w.pos.x - 0.3 * w.H < r.right && w.pos.y > r.top && w.pos.y - w.H < r.bottom;

test("while the user types: games only where they are clear of it; nothing between two of them across the zone", async () => {
  // Typing at the left end of the floor, away from them: games go on, out of it.
  {
    const g = await group(["vrm", "vrm"], { settings: { playAmount: 1 } });
    const { a, b } = g;
    const zone = { left: 0, top: 760, right: 260, bottom: 1080 };
    for (const w of g.worlds) w.typing(zone);
    const around = userAround(g);
    let games = 0;
    await g.run(600, (t) => {
      around(t);
      if (session(a)?.phase === "playing" && session(a).game !== "chat") games++;
      for (const w of g.worlds) assert.ok(!(session(w)?.phase === "playing" && inRect(w, zone)), `${w.name} plays in the zone`);
    });
    assert.ok(games > 0, "games away from where they type");
    void b;
    g.assertClean();
  }
  // Typing right between them: they step clear, and nothing starts across it (not even from the menu).
  {
    const g = await group(["vrm", "vrm"], { settings: { playAmount: 1 } });
    const { a, b } = g;
    const zone = { left: 700, top: 700, right: 1220, bottom: 1080 };
    for (const w of g.worlds) w.typing(zone);
    const around = userAround(g);
    let sessions = 0;
    await g.run(900, (t) => {
      around(t);
      if (session(a) || session(b)) sessions++;
    });
    assert.equal(sessions, 0, "no game across the zone in 15 minutes of typing");
    assert.ok(!inRect(a, zone) && !inRect(b, zone), "both clear of it");
    a.brain.play("pattyCake");
    await g.run(0.2);
    assert.equal(session(a), null);
    assert.equal(session(b), null);
    assert.ok(!g.protocol.includes("go"));
    // Typing stops: they play again on their own now and then.
    for (const w of g.worlds) w.typing(null);
    let games = 0;
    await g.run(600, (t) => {
      around(t);
      if (session(a)?.phase === "playing") games++;
    });
    assert.ok(games > 0, "games once the user stops typing");
    g.assertClean();
  }
});

test("games of their own: not in their first seconds, now and then after, more with the play amount up", async () => {
  const count = async (playAmount, seed) => {
    const g = await group(["vrm", "vrm"], { settings: { playAmount }, seed });
    let started = 0;
    let first = Infinity;
    let was = false;
    const around = userAround(g);
    await g.run(2400, (t) => {
      around(t);
      const s = session(g.a)?.phase === "playing" ? session(g.a) : session(g.b)?.phase === "playing" ? session(g.b) : null;
      const on = s !== null && s.game !== "chat";
      if (on && !was) {
        started++;
        first = Math.min(first, g.a.in.time);
      }
      was = on;
    });
    g.assertClean();
    return { started, first };
  };
  const mid = await count(0.5, 3);
  assert.ok(mid.first > 20, `the first at ${mid.first}`);
  assert.ok(mid.started >= 3 && mid.started <= 25, `${mid.started} games in 40 minutes`);
  const lazy = await count(0, 3);
  const wild = await count(1, 3);
  assert.ok(wild.started > mid.started && mid.started > lazy.started, `wild ${wild.started}, mid ${mid.started}, lazy ${lazy.started}`);
  assert.ok(lazy.started <= 5, `lazy ${lazy.started}`);
});

test("no games, chats or visits of their own while the user is away (no input for over two minutes)", async () => {
  const g = await group(["vrm", "vrm"], { settings: { playAmount: 1, chattiness: 1, napMinutes: 0 } });
  const { a, b } = g;
  let next = 0;
  let late = 0;
  await g.run(900, (t) => {
    if (t >= next) {
      next = t + 1;
      // Idle since the set-up's last pointer move.
      for (const w of g.worlds) w.desktop.emit("idle", t + 1.5);
    }
    if (t > 125 && (session(a) || session(b) || a.in.visitWith >= 0 || b.in.visitWith >= 0)) late++;
  });
  assert.equal(late, 0, "nothing of their own with nobody there");
  g.assertClean();
});

test("on a wide window they share, they play right there; otherwise they meet on the floor", async () => {
  const windows = [{ id: 5, x: 300, y: 600, w: 1300, h: 400 }];
  const g = await group(["vrm", "vrm"], { windows });
  const { a, b } = g;
  await a.carryTo(600, 600, -0.2);
  await b.carryTo(1300, 600, -0.2);
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1);
  assert.equal(a.support.kind, "ledge");
  assert.equal(b.support.kind, "ledge");
  a.brain.play("pattyCake");
  await g.until(() => a.motion.gesture === "pattyCake", 20, "playing");
  assert.equal(a.support.kind, "ledge", "on the window");
  assert.equal(b.support.kind, "ledge");
  assert.equal(session(a).meet.on, "ledge");
  await g.until(() => !session(a), 30, "the end");
  // One on the floor, one on the window: down to the floor.
  await b.grab();
  await b.drag(1500, 900);
  b.up();
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(70);
  await g.until(() => a.desktop.lastStatus.free && b.desktop.lastStatus.free, 30, "both free");
  assert.ok(a.brain.play("highFive") || b.brain.play("highFive"));
  await g.until(() => a.motion.gesture === "highFive" && b.motion.gesture === "highFive", 25, "a high five on the floor");
  assert.equal(a.support.kind, "floor");
  assert.equal(b.support.kind, "floor");
  g.assertClean();
});

test("nobody free to play: a little shrug and a word", async () => {
  const g = await group();
  const { a, b } = g;
  b.desktop.emit("command", "nap");
  await g.until(() => b.mode === "nap", 10, "napping");
  await g.run(0.5);
  assert.equal(a.in.peers[0].free, false);
  a.desktop.emit("command", "play");
  assert.equal(session(a), null);
  assert.equal(a.motion.mood === "sad" || a.in.moodName === "sad", true);
  assert.ok(a.fx.bubble_ && a.fx.bubble_.style === "cute", "a word");
  g.assertClean();
});

test("coming down from a window to her spot, she lands on her own side and never walks through her partner", async () => {
  const windows = [{ id: 6, x: 850, y: 620, w: 650, h: 380 }];
  const g = await group(["vrm", "cat"], { windows, places: [{ screen: 0, across: 0.3 }, { screen: 0, across: 0.3 }] });
  const { a, b } = g;
  await b.carryTo(1250, 620, -0.2);
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1.5);
  assert.equal(b.support.kind, "ledge");
  assert.equal(a.support.kind, "floor");
  assert.ok(a.brain.play("pattyCake"));
  await g.until(
    () => a.motion.gesture === "pattyCake",
    20,
    "pat-a-cake",
    () => {
      if (b.support?.kind === "floor" || b.mode === "air") assert.ok(b.pos.x > a.pos.x, `crossed at ${b.pos.x.toFixed(0)} / ${a.pos.x.toFixed(0)}`);
    },
  );
  assert.equal(b.support.kind, "floor");
  g.assertClean();
});

test("a third one standing where two of them play steps out of their way, and doesn't wander back in", async () => {
  const g = await group(["vrm", "vrm", "vrm"], { places: [{ screen: 0, across: 0.4 }, { screen: 0, across: 0.6 }, { screen: 0, across: 0.5 }], settings: { activity: 1 } });
  const { a, b, c } = g;
  // She asks the one past the middle one.
  assert.ok(a.brain.inviteTo(a.brain.peer(1), "pattyCake", true));
  await g.until(() => a.motion.gesture === "pattyCake" && b.motion.gesture === "pattyCake", 20, "playing");
  const H = Math.max(a.H, b.H);
  const lo = Math.min(a.pos.x, b.pos.x);
  const hi = Math.max(a.pos.x, b.pos.x);
  const inWay = () => c.pos.x > lo - 0.3 * H && c.pos.x < hi + 0.3 * H;
  await g.until(() => !inWay() && c.mode !== "walk", 4, "out of their way");
  await g.until(
    () => !a.in.social.session,
    20,
    "the game's end",
    () => assert.ok(!inWay() || c.mode === "walk", `back in their way at ${c.pos.x.toFixed(0)}`),
  );
  g.assertClean();
});

test("a third one off to the side never walks right across the others' game", async () => {
  const g = await group(["vrm", "vrm", "vrm"], { places: [{ screen: 0, across: 0.45 }, { screen: 0, across: 0.62 }, { screen: 0, across: 0.1 }], settings: { activity: 1 } });
  const { a, b, c } = g;
  assert.ok(a.brain.inviteTo(a.brain.peer(1), "pattyCake", true));
  await g.until(() => a.motion.gesture === "pattyCake" && b.motion.gesture === "pattyCake", 20, "playing");
  const lo = Math.min(a.pos.x, b.pos.x);
  assert.ok(c.pos.x < lo, "she starts off to the side");
  // She means to stroll over to the far side, right through them.
  c.in.enter("idle");
  c.in.plan = [{ kind: "walk", x: 1850 }];
  c.in.ideaIn = 0;
  await g.until(
    () => !a.in.social.session,
    20,
    "the game's end",
    () => assert.ok(c.pos.x < lo, `walked into their game at ${c.pos.x.toFixed(0)}`),
  );
  g.assertClean();
});

test("an idle stroll never ends on top of another one standing there", async () => {
  const g = await group(["vrm", "vrm", "vrm"], { places: [{ screen: 0, across: 0.4 }, { screen: 0, across: 0.5 }, { screen: 0, across: 0.6 }], settings: { activity: 1 } });
  const n = g.worlds.length;
  const prev = g.worlds.map((w) => w.mode);
  const walkedAt = new Array(n).fill(-10);
  const startedAt = new Array(n).fill(0);
  let ends = 0;
  await g.run(50, (t) => {
    for (let i = 0; i < n; i++) {
      const w = g.worlds[i];
      if (w.mode === "walk" && prev[i] !== "walk") startedAt[i] = t;
      if (prev[i] === "walk" && w.mode === "idle" && !session(w)) {
        ends++;
        for (let j = 0; j < n; j++) {
          const o = g.worlds[j];
          // Only the ones who stood still all along (she knew where they were).
          if (j === i || walkedAt[j] > startedAt[i] - 1.2 || o.mode === "walk" || Math.abs(o.pos.y - w.pos.y) > 2) continue;
          assert.ok(Math.abs(o.pos.x - w.pos.x) >= 0.44 * w.H, `${w.name} ended her stroll on ${o.name} (${w.pos.x.toFixed(0)} vs ${o.pos.x.toFixed(0)})`);
        }
      }
      if (w.mode === "walk") walkedAt[i] = t;
      prev[i] = w.mode;
    }
  });
  assert.ok(ends >= 3, `only ${ends} strolls`);
  g.assertClean();
});

test("a third one standing in the dancers' space never strolls across them: out on her own side", async () => {
  const g = await group(["vrm", "vrm", "vrm"], { places: [{ screen: 0, across: 0.38 }, { screen: 0, across: 0.5 }, { screen: 0, across: 0.6 }], settings: { activity: 0.2 } });
  const { a, b, c } = g;
  assert.ok(a.brain.inviteTo(a.brain.peer(1), "dance", true));
  // Told of their dance while she stands in their space, she means to stroll off to the far side.
  await g.until(() => c.in.keepOut.until > 0, 10, "told of their dance");
  const hi = c.in.keepOut.x1;
  assert.ok(c.pos.x > hi && c.mode === "idle", "in their space, on the right");
  c.in.plan = [{ kind: "walk", x: 200 }];
  c.in.ideaIn = 0;
  await g.until(
    () => !a.in.social.session,
    30,
    "the dance's end",
    () => assert.ok(c.pos.x > hi, `walked across them at ${c.pos.x.toFixed(0)}`),
  );
  assert.ok(c.pos.x > hi + 0.6 * c.H, `out of their way on her own side (${c.pos.x.toFixed(0)})`);
  g.assertClean();
});
