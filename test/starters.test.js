// These tests check the rules for src/starters.js in docs/how-it-works.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIMITS, createItem, createQuestion, normalizePlan } from "../src/plan.js";
import { checkReadiness } from "../src/readiness.js";
import { COMMON_ITEMS, COMMON_QUESTIONS, addMissing, examplePlan } from "../src/starters.js";

const textsOf = (list) => list.map((entry) => entry.text);

test("the ready-made lists fit in a plan and have no repeats", () => {
  const lists = [[COMMON_ITEMS, createItem, LIMITS.items], [COMMON_QUESTIONS, createQuestion, LIMITS.questions]];
  for (const [texts, create, limit] of lists) {
    assert.ok(texts.length > 0);
    for (const text of texts) assert.ok(text === text.trim() && text.length <= LIMITS.longText, text);
    // Every text must arrive, so none repeats another and the list is not too long.
    assert.deepEqual(textsOf(addMissing([], texts, create, limit)), [...texts]);
  }
});

test("the common items include a demo video and a public code link", () => {
  assert.ok(COMMON_ITEMS.some((text) => /video/i.test(text)));
  assert.ok(COMMON_ITEMS.some((text) => /code/i.test(text)));
});

test("addMissing adds new texts after the old entries and changes no input", () => {
  const list = [createItem({ text: "Own item", owner: "Ana", done: true })];
  const before = structuredClone(list);
  const result = addMissing(list, ["Video", "Code"], createItem, 20);
  assert.deepEqual(textsOf(result), ["Own item", "Video", "Code"]);
  assert.equal(result[0], list[0]);
  assert.equal(result[1].done, false);
  assert.ok(result[1].id);
  assert.deepEqual(list, before);
});

test("addMissing ignores case and spaces at the ends", () => {
  const list = [createItem({ text: "  demo VIDEO " })];
  assert.deepEqual(textsOf(addMissing(list, ["Demo video", "Code", "code "], createItem, 20)), ["  demo VIDEO ", "Code"]);
});

test("addMissing twice adds nothing the second time", () => {
  const once = addMissing([], COMMON_ITEMS, createItem, LIMITS.items);
  assert.deepEqual(addMissing(once, COMMON_ITEMS, createItem, LIMITS.items), once);
});

test("addMissing stops at the limit and never removes entries", () => {
  assert.deepEqual(textsOf(addMissing([createItem({ text: "A" })], ["A", "B", "C"], createItem, 2)), ["A", "B"]);
  const full = [createItem({ text: "A" }), createItem({ text: "B" })];
  assert.deepEqual(addMissing(full, ["C"], createItem, 1), full);
});

test("the example is a clean plan with every part filled in", () => {
  const plan = examplePlan();
  assert.deepEqual(normalizePlan(plan), plan);
  assert.ok(plan.name);
  assert.ok(plan.steps.length > 1 && plan.steps.every((step) => step.notes));
  assert.ok(plan.submission.items.length > 0);
  assert.ok(plan.questions.length > 0 && plan.questions.every((question) => question.answer));
});

test("the example passes each check that needs no practice", () => {
  const passed = checkReadiness(examplePlan()).checks.filter((check) => check.ok).map((check) => check.id);
  assert.deepEqual(passed, ["moment", "steps", "time", "backup"]);
});

test("each example has its own id", () => {
  assert.notEqual(examplePlan().id, examplePlan().id);
});
