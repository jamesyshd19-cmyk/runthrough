// The marble run of the website on a fast, a slow and a far too slow computer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPace } from "../site/pace.js";

/** Plays some seconds. `cost` says how long one picture of a level takes, and the screen shows a picture only at its own times. Returns each change. */
function play(pace, seconds, cost, screen = 1000 / 60, state = { level: 0 }) {
  const changes = [];
  for (let time = 0; time < seconds * 1000;) {
    const gap = Math.max(1, Math.ceil(cost(state.level, time) / screen - 0.01)) * screen, next = pace.next(gap);
    time += gap;
    if (next === null) continue;
    changes.push(next);
    if (next === "stop") break;
    state.level = next;
  }
  return changes;
}

test("a fast computer keeps the best picture, also after single long waits", () => {
  const pace = openPace(4);
  assert.deepEqual(play(pace, 60, () => 5), []);
  assert.deepEqual(play(pace, 60, (_, time) => (time % 3000 < 17 ? 800 : 5)), []);
});

test("a slower computer gets a lighter picture, and it does not go up and down all the time", () => {
  assert.deepEqual(play(openPace(4), 5, (level) => [30, 12, 8, 5, 3][level]), [1]);
  assert.deepEqual(play(openPace(4), 5, (level) => [200, 90, 60, 12, 8][level]), [3]);
  const changes = play(openPace(4), 300, (level) => [30, 12, 8, 5, 3][level]);
  assert.ok(changes.length <= 7, String(changes));
  assert.equal(changes.at(-1), 1);
});

test("after a slow time, for example a video that another program makes, the best picture comes back", () => {
  const pace = openPace(4), state = { level: 0 };
  assert.ok(play(pace, 4, (level) => 45 - level * 5, undefined, state).length > 0);
  play(pace, 120, () => 5, undefined, state);
  assert.equal(state.level, 0);
});

test("a screen with 30 pictures in a second keeps a good picture and never stops", () => {
  const state = { level: 0 };
  assert.ok(!play(openPace(4), 120, () => 5, 1000 / 30, state).includes("stop"));
  assert.equal(state.level, 0);
});

test("a computer that is far too slow stops after some seconds", () => {
  const changes = play(openPace(4), 30, () => 90);
  assert.deepEqual(changes, [3, 4, "stop"]);
  assert.equal(play(openPace(4), 60, () => 900).at(-1), "stop");
});
