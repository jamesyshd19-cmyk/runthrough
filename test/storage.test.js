// These tests check the rules for src/storage.js in docs/how-it-works.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createPlan } from "../src/plan.js";
import { loadPlan, savePlan } from "../src/storage.js";

// A small stand-in for the browser's localStorage. It keeps the data in a Map.
function fakeStorage(saved = {}) {
  const data = new Map(Object.entries(saved));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); },
  };
}

// Browsers can block storage. Then every call throws.
function blockedStorage() {
  const fail = () => { throw new Error("Storage is blocked"); };
  return { getItem: fail, setItem: fail, removeItem: fail };
}

// A new plan has random ids, so compare it with those ids copied over.
function assertNewPlan(plan) {
  const expected = createPlan();
  expected.id = plan.id;
  expected.steps[0].id = plan.steps[0].id;
  assert.deepEqual(plan, expected);
}

test("loadPlan returns a new plan and no problem when nothing is saved", () => {
  const { plan, problem } = loadPlan(fakeStorage());
  assertNewPlan(plan);
  assert.equal(problem, null);
});

test("loadPlan returns the plan that savePlan saved", () => {
  const storage = fakeStorage();
  const plan = { ...createPlan(), name: "Plant Pal", moment: "The plant asks for water" };
  assert.equal(savePlan(storage, plan), true);
  assert.deepEqual(loadPlan(storage), { plan, problem: null });
});

test("savePlan uses the key runthrough:plan", () => {
  const storage = fakeStorage();
  savePlan(storage, createPlan());
  assert.equal(typeof storage.getItem("runthrough:plan"), "string");
});

test("loadPlan reports unreadable and returns a new plan when the saved data is not a plan", () => {
  for (const saved of ["{broken", '{"version": 2}']) {
    const { plan, problem } = loadPlan(fakeStorage({ "runthrough:plan": saved }));
    assertNewPlan(plan);
    assert.equal(problem, "unreadable");
  }
});

test("loadPlan moves unreadable text to runthrough:lost", () => {
  const storage = fakeStorage({ "runthrough:plan": "{broken" });
  loadPlan(storage);
  assert.equal(storage.getItem("runthrough:lost"), "{broken");
  assert.equal(storage.getItem("runthrough:plan"), null);
});

test("loadPlan reports blocked and returns a new plan when the storage throws", () => {
  const { plan, problem } = loadPlan(blockedStorage());
  assertNewPlan(plan);
  assert.equal(problem, "blocked");
});

test("savePlan returns false when the storage throws", () => {
  assert.equal(savePlan(blockedStorage(), createPlan()), false);
});
