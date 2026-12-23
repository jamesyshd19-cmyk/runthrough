// These tests check the rules for src/share.js in docs/how-it-works.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PlanError } from "../src/plan.js";
import { fromFile, toFile, toText } from "../src/share.js";

function samplePlan() {
  return {
    version: 1,
    id: "p1",
    name: "Plant Pal",
    moment: "The plant asks for water",
    limitSeconds: 180,
    backup: { trigger: "The sensor is offline", action: "Play the video" },
    steps: [
      { id: "s1", title: "Show the problem", owner: "Ana", seconds: 30 },
      { id: "s2", title: "Show the plant", owner: "Ben", seconds: 60 },
    ],
    runs: [
      {
        id: "r1",
        at: "2026-01-10T10:00:00.000Z",
        presenter: "Private Presenter",
        outcome: "worked",
        seconds: 95,
        steps: [{ title: "Show the problem", owner: "Ana", planned: 30, actual: 35 }],
        note: "Private note",
        fingerprint: "abc",
      },
    ],
  };
}

test("toText includes the name, the moment, the steps, the owners and the backup", () => {
  const text = toText(samplePlan());
  const expected = [
    "Plant Pal",
    "The plant asks for water",
    "Show the problem",
    "Ana",
    "Show the plant",
    "Ben",
    "The sensor is offline",
    "Play the video",
  ];
  for (const part of expected) assert.ok(text.includes(part), part);
});

test("toText numbers the steps in order", () => {
  const text = toText(samplePlan());
  assert.match(text, /^\s*1[.)].*Show the problem/m);
  assert.match(text, /^\s*2[.)].*Show the plant/m);
});

// The spec does not say how times look, so this test only checks that
// a different time gives a different text.
test("toText shows the time limit and the time of each step", () => {
  const newLimit = { ...samplePlan(), limitSeconds: 240 };
  const newStepTime = samplePlan();
  newStepTime.steps[1].seconds = 75;
  assert.notEqual(toText(newLimit), toText(samplePlan()));
  assert.notEqual(toText(newStepTime), toText(samplePlan()));
});

test("toText shows a placeholder for each empty field", () => {
  const complete = toText(samplePlan());
  assert.ok(!complete.includes("not decided yet"));
  assert.ok(!complete.includes("Untitled demo"));

  const clearField = {
    moment: (plan) => { plan.moment = ""; },
    title: (plan) => { plan.steps[0].title = ""; },
    owner: (plan) => { plan.steps[0].owner = ""; },
    trigger: (plan) => { plan.backup.trigger = ""; },
    action: (plan) => { plan.backup.action = ""; },
  };
  for (const [field, clear] of Object.entries(clearField)) {
    const plan = samplePlan();
    clear(plan);
    assert.ok(toText(plan).includes("not decided yet"), field);
  }
  assert.ok(toText({ ...samplePlan(), name: "" }).includes("Untitled demo"));
});

test("toText does not include practice runs", () => {
  assert.equal(toText(samplePlan()), toText({ ...samplePlan(), runs: [] }));
});

test("toFile returns formatted JSON", () => {
  const text = toFile(samplePlan());
  assert.deepEqual(JSON.parse(text), samplePlan());
  assert.ok(text.includes("\n"));
});

test("a plan is the same after toFile and fromFile", () => {
  assert.deepEqual(fromFile(toFile(samplePlan())), samplePlan());
});

test("fromFile throws PlanError when the text is not a plan", () => {
  for (const text of ["", "hello", '{"version": 1,', "null", '{"version": 2, "steps": []}']) {
    assert.throws(() => fromFile(text), PlanError);
  }
});
