// Acceptance: "Sometimes when i click on someone and i click dance it does
// not work always." A dance asked from her menu (Dance ▸ <a dance>) starts
// within about 3 s whatever she is doing: walking, sitting on a window,
// resting, waving, or right after a peer asked her to play. Asked while she
// is carried, it starts once she is down or is dropped quietly, but never
// lingers to fire much later.

import assert from "node:assert/strict";
import test from "node:test";
import { world as W } from "./support/load.mjs";

const { Group, screen, DANCES } = W;

/** How long a dance from the menu may take to show. */
const WITHIN = 3;
const WINDOW = { id: 5, x: 300, y: 600, w: 900, h: 380 };

/** Two women on one monitor (a window to sit on), the pointer out of the way. */
async function pair(seed, opts = {}) {
  const g = new Group({
    screens: opts.screens ?? [screen(0, 0, 1920, 1080)],
    windows: [{ ...WINDOW }],
    members: [{}, {}],
    settings: { hop: false, play: false, social: true, ...opts.settings },
    seed,
  });
  await g.start(
    opts.places ?? [
      { screen: 0, across: 0.75 },
      { screen: 0, across: 0.2 },
    ],
  );
  await g.settle();
  for (const w of g.worlds) w.cursor(20, 60, 0);
  await g.run(1.5);
  return g;
}

/** Gets `a` into a state; throws when the harness cannot (a broken test set-up, not a dance failure). */
const STATES = {
  async walking(g) {
    const { a } = g;
    for (let i = 0; i < 10 && a.mode !== "walk"; i++) {
      a.brain.suggest("walk");
      await g.run(0.2);
    }
    assert.equal(a.mode, "walk", "set-up: walking");
  },
  async sitting(g) {
    const { a } = g;
    await a.carryTo(750, WINDOW.y, -0.2);
    await g.settle();
    for (const w of g.worlds) w.cursor(20, 60, 0);
    a.brain.suggest("sit");
    await g.tick();
    assert.equal(a.mode, "sit", "set-up: sitting on the window");
  },
  async resting(g) {
    const { a } = g;
    for (let i = 0; i < 10 && a.mode !== "rest"; i++) {
      a.brain.suggest("rest");
      await g.run(0.2);
    }
    assert.equal(a.mode, "rest", "set-up: resting");
  },
  async waving(g) {
    const { a } = g;
    a.brain.gesture("wave", 3);
    await g.tick();
    assert.equal(a.motion.gesture, "wave", "set-up: waving");
  },
  async invited(g) {
    const { a, b } = g;
    assert.ok(b.brain.inviteTo(b.brain.peer(0), "pattyCake", true), "set-up: the peer asks");
    // Asked and accepted (on her way to her spot, or about to be).
    await g.run(0.2);
  },
};

/** Asks for `id` from her menu; resolves with the seconds it took to show, or throws. */
async function danceFromMenu(g, id) {
  const { a } = g;
  const was = `${a.mode}, ${a.motion.gesture}${a.in.social.session ? `, in a ${a.in.social.session.phase} game` : ""}`;
  a.desktop.emit("command", `dance:${id}`);
  try {
    return await g.until(() => a.motion.gesture === id, WITHIN, `dance:${id} (asked while ${was})`);
  } catch (error) {
    throw new Error(`${error.message}; now ${a.mode}, ${a.motion.gesture}`);
  }
}

for (const [state, enter] of Object.entries(STATES)) {
  test(`Dance ▸ each dance while ${state}: she dances within ${WITHIN} s`, async () => {
    const fails = [];
    for (const [k, id] of DANCES.entries()) {
      const g = await pair(100 + 13 * k + state.length);
      await enter(g);
      try {
        await danceFromMenu(g, id);
        // Once started it goes on for a while, and the game she was asked to is off.
        await g.run(1.5);
        if (g.a.motion.gesture !== id) fails.push(`${id}: stopped after starting (${g.a.mode}, ${g.a.motion.gesture})`);
        if (state === "invited" && g.a.in.social.session) fails.push(`${id}: still in the peer's game`);
      } catch (error) {
        fails.push(error.message);
      }
      for (const w of g.worlds) for (const p of w.problems) fails.push(`${w.name}: ${p}`);
    }
    assert.deepEqual(fails, []);
  });
}

test("Dance ▸ <dance> asked by name, then a peer asks her to play: the dance starts and goes on", async () => {
  for (const [k, id] of DANCES.entries()) {
    const g = await pair(300 + k);
    const { a, b } = g;
    a.desktop.emit("command", `dance:${id}`);
    await g.run(0.2);
    b.brain.inviteTo(b.brain.peer(0), "pattyCake", true);
    await g.until(() => a.motion.gesture === id, WITHIN, `dance:${id} with an invite coming`);
    await g.run(1.5);
    assert.equal(a.motion.gesture, id, `${id} goes on`);
    assert.equal(a.in.social.session, null, "the invite is declined");
    g.assertClean();
  }
});

test("Dance ▸ Surprise me while walking: some dance within 3 s", async () => {
  const g = await pair(401);
  await STATES.walking(g);
  g.a.desktop.emit("command", "dance");
  await g.until(() => DANCES.includes(g.a.motion.gesture), WITHIN, "a dance");
  g.assertClean();
});

test("asked while she is carried: it starts soon after she is put down, or not at all; it never lingers", async () => {
  for (const [k, id] of DANCES.entries()) {
    const g = await pair(500 + k);
    const { a } = g;
    await a.grab();
    a.desktop.emit("command", `dance:${id}`);
    // Carried about for a moment, then let go above the floor.
    await a.drag(a.cursorAt.x + 200, a.cursorAt.y - 60, 0.6);
    await g.run(1);
    assert.equal(a.mode, "held", "set-up: still held");
    a.up();
    let landed = -1;
    let danced = -1;
    await g.run(12, (t) => {
      if (landed < 0 && a.support && a.mode !== "air") landed = t;
      if (danced < 0 && DANCES.includes(a.motion.gesture)) danced = t;
      return landed >= 0 && t > landed + 6;
    });
    assert.ok(landed >= 0, `${id}: landed (${a.mode})`);
    if (danced >= 0) {
      assert.ok(danced - landed <= WITHIN, `${id}: danced ${(danced - landed).toFixed(1)} s after landing, late`);
    }
    assert.ok(a.in.pendingDance == null, `${id}: a dance is still pending 6 s after landing`);
    // Nothing more comes of it later on.
    if (danced < 0) {
      await g.run(10, () => {
        assert.notEqual(a.motion.gesture, id, `${id}: danced long after being put down`);
      });
    }
    g.assertClean();
  }
});

// ------------------------------------------------------------------ the real causes
// Found on the 0.1.60 brain (see the report): she often stands idle with her
// next move already planned (a walk, a hop, a trip to another monitor) while
// she waits a few seconds to set off; a dance asked then waited for the wait
// and the whole trip. And typing near her dropped a pending dance.

/** The user is at the PC, not typing: `idle` about once a second. */
function userAround(g) {
  let next = 0;
  return (t) => {
    if (t >= next) {
      next = t + 1;
      for (const w of g.worlds) w.desktop.emit("idle", 2);
    }
  };
}

/** Runs until `a` stands idle with a move of her own planned and seconds to go before she sets off. */
async function waitForPlannedMove(g, kinds, limit = 240) {
  const { a } = g;
  const around = userAround(g);
  await g.until(
    () =>
      a.mode === "idle" &&
      !a.in.social.session &&
      !a.in.danceName &&
      a.in.ideaIn > 2 &&
      a.in.plan.length > 0 &&
      a.in.plan.every((step) => !step.free) &&
      a.in.plan.some((step) => kinds.includes(step.kind)),
    limit,
    `idle with a planned ${kinds.join("/")}`,
    around,
  );
}

test("Dance ▸ each dance while she stands about to set off (a walk planned): within 3 s, where she is", async () => {
  const fails = [];
  for (const [k, id] of DANCES.entries()) {
    // Nothing of the others' in the way of watching for her planned walk.
    const g = await pair(700 + k, { settings: { activity: 0.3, social: false, talk: false, playAmount: 0 } });
    const { a } = g;
    await waitForPlannedMove(g, ["walk"]);
    const x = a.pos.x;
    try {
      await danceFromMenu(g, id);
      if (Math.abs(a.pos.x - x) > a.H) fails.push(`${id}: walked ${Math.round(a.pos.x - x)} px off first`);
    } catch (error) {
      fails.push(error.message);
    }
  }
  assert.deepEqual(fails, []);
});

test("Dance ▸ each dance while she is about to visit another monitor: within 3 s, on the monitor she was clicked on", async () => {
  const fails = [];
  const screens = [screen(0, 0, 1920, 1080), screen(1920, 0, 1920, 1080)];
  for (const [k, id] of DANCES.entries()) {
    const g = await pair(800 + k, {
      screens,
      // No games in the way of watching for a trip.
      settings: { activity: 0.3, travel: 1, social: false },
      // On the floor, clear of the window (trips start from a floor).
      places: [
        { screen: 0, across: 0.85 },
        { screen: 1, across: 0.5 },
      ],
    });
    const { a } = g;
    await waitForPlannedMove(g, ["cross", "warp"]);
    const right = a.pos.x >= 1920;
    try {
      await danceFromMenu(g, id);
      if (a.pos.x >= 1920 !== right) fails.push(`${id}: went to the other monitor first`);
    } catch (error) {
      fails.push(error.message);
    }
  }
  assert.deepEqual(fails, []);
});

test("Dance ▸ each dance while she steps clear of the user's typing: dancing within 6 s, for real", async () => {
  const fails = [];
  for (const [k, id] of DANCES.entries()) {
    const g = await pair(900 + k);
    const { a } = g;
    const x = Math.round(a.pos.x);
    for (const w of g.worlds) w.typing({ left: x - 250, top: 700, right: x + 250, bottom: 1040 });
    try {
      await g.until(() => a.mode === "walk" && a.in.walkFree, 4, "set-up: stepping clear of the typing");
    } catch (error) {
      fails.push(`${id}: ${error.message}`);
      continue;
    }
    a.desktop.emit("command", `dance:${id}`);
    // Within 6 s she dances, and it is a dance (2 s on end), not a moment.
    let since = -1;
    let done = -1;
    await g.run(9, (t) => {
      if (a.motion.gesture === id) {
        if (since < 0) since = t;
        if (t - since >= 2 && done < 0) done = since;
      } else since = -1;
      return done >= 0;
    });
    if (done < 0 || done > 6) fails.push(`${id}: no dance within 6 s while typing (${a.mode}, ${a.motion.gesture}, pending ${a.in.pendingDance})`);
  }
  assert.deepEqual(fails, []);
});

test("Dance ▸ <dance> while napping: she wakes and dances within 3 s", async () => {
  const g = await pair(1001);
  const { a } = g;
  a.desktop.emit("command", "nap");
  await g.until(() => a.mode === "nap", 10, "set-up: napping");
  await g.run(3);
  await danceFromMenu(g, "danceIdol");
  g.assertClean();
});

test("Dance ▸ <dance> while tucked away: she comes out and dances within 3 s", async () => {
  const g = await pair(1002);
  const { a } = g;
  a.desktop.emit("command", "tuck");
  await g.until(() => a.mode === "tucked", 15, "set-up: tucked away");
  await g.run(2);
  await danceFromMenu(g, "danceWave");
  g.assertClean();
});

test("Dance ▸ <dance> in the middle of a game with a peer: she ends it and dances within 3 s", async () => {
  const g = await pair(1003, {
    places: [
      { screen: 0, across: 0.45 },
      { screen: 0, across: 0.6 },
    ],
  });
  const { a, b } = g;
  assert.ok(b.brain.play("pattyCake"), "set-up: the peer asks");
  await g.until(() => a.in.social.session?.phase === "playing", 20, "set-up: playing");
  await g.run(1);
  await danceFromMenu(g, "danceSpin");
  assert.equal(a.in.social.session, null, "the game is over");
  await g.run(0.5);
  assert.equal(b.in.social.session, null, "for her partner too");
  g.assertClean();
});

test("Dance ▸ clicked twice: the second dance shows within 3 s", async () => {
  const g = await pair(1004);
  const { a } = g;
  a.desktop.emit("command", "dance:danceStep");
  await g.run(0.5);
  await danceFromMenu(g, "danceRobot");
  g.assertClean();
});

test("Dance ▸ <dance> right after a full-screen app came and went: within 3 s", async () => {
  const g = await pair(1005);
  const { a } = g;
  a.desktop.emit("fullscreen", true);
  await g.run(1);
  a.desktop.emit("fullscreen", false);
  await g.run(0.2);
  await danceFromMenu(g, "danceHop");
  g.assertClean();
});
