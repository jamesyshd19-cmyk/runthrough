// These tests check the rules for src/session.js in docs/how-it-works.md.
// Times are plain numbers in milliseconds, so no test has to wait.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cueFor, goTo, markBroken, pause, readTimes, resume, startSession } from "../src/session.js";

test("startSession starts on step 0 with no time spent", () => {
  assert.deepEqual(startSession(3, 1000), {
    index: 0,
    spent: [0, 0, 0],
    since: 1000,
    broke: false,
  });
});

test("goTo saves the time on the current step and starts the next step", () => {
  const session = goTo(startSession(2, 0), 1, 5000);
  assert.equal(session.index, 1);
  assert.deepEqual(readTimes(session, 7000), { steps: [5000, 2000], step: 2000, total: 7000 });
});

test("going back to a step adds to the time already spent there", () => {
  let session = startSession(2, 0);
  session = goTo(session, 1, 5000);
  session = goTo(session, 0, 7000);
  assert.deepEqual(readTimes(session, 8000), { steps: [6000, 2000], step: 6000, total: 8000 });
});

test("goTo holds the index inside the valid range", () => {
  const session = startSession(3, 0);
  assert.equal(goTo(session, -1, 1000).index, 0);
  assert.equal(goTo(session, 99, 1000).index, 2);
});

test("paused time does not count", () => {
  const paused = pause(startSession(1, 0), 3000);
  assert.equal(paused.since, null);
  assert.equal(readTimes(paused, 60000).total, 3000);
  assert.equal(readTimes(resume(paused, 60000), 62000).total, 5000);
});

test("pausing twice or resuming twice has no extra effect", () => {
  const running = startSession(1, 0);
  const paused = pause(running, 3000);
  assert.deepEqual(pause(paused, 9000), paused);
  assert.deepEqual(resume(running, 9000), running);
});

test("a paused session stays paused when the step changes", () => {
  let session = pause(startSession(2, 0), 3000);
  session = goTo(session, 1, 9000);
  assert.equal(session.index, 1);
  assert.equal(session.since, null);
  assert.deepEqual(readTimes(session, 20000), { steps: [3000, 0], step: 0, total: 3000 });
});

test("markBroken sets broke and keeps the times", () => {
  const session = startSession(2, 0);
  assert.deepEqual(markBroken(session), { ...session, broke: true });
});

test("no function changes the old session", () => {
  const running = startSession(2, 0);
  const paused = pause(running, 1000);
  const runningBefore = structuredClone(running);
  const pausedBefore = structuredClone(paused);

  goTo(running, 1, 2000);
  pause(running, 2000);
  markBroken(running);
  readTimes(running, 2000);
  resume(paused, 2000);
  goTo(paused, 1, 2000);

  assert.deepEqual(running, runningBefore);
  assert.deepEqual(paused, pausedBefore);
});

test("elapsed time is 0 when the clock moves backwards", () => {
  const session = startSession(2, 5000);
  assert.deepEqual(readTimes(session, 1000), { steps: [0, 0], step: 0, total: 0 });
  assert.deepEqual(pause(session, 1000).spent, [0, 0]);
  assert.deepEqual(goTo(session, 1, 1000).spent, [0, 0]);
});

test("a clock that moves backwards does not remove time already saved", () => {
  let session = pause(startSession(1, 0), 4000);
  session = resume(session, 10000);
  assert.equal(readTimes(session, 6000).total, 4000);
});

test("cueFor gives a sound once, when the time crosses 10 and 0 seconds", () => {
  const cues = [
    [11, 10, "soon"],
    [10.2, 9.9, "soon"],
    [10, 9, null], // it was already at 10
    [30, 20, null],
    [1, 0, "end"],
    [0.1, -0.1, "end"],
    [0, -1, null], // it was already at 0
    [-5, -6, null],
    [12, -1, "end"], // a slow tab can jump over both
    [-1, 20, null], // the presenter moved to another step
    [5, 5, null],
  ];
  for (const [before, after, cue] of cues) assert.equal(cueFor(before, after), cue, `${before} to ${after}`);
});
