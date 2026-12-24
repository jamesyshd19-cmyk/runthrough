// These tests check the rules for src/submission.js in docs/how-it-works.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createItem, createPlan } from "../src/plan.js";
import { submissionStatus } from "../src/submission.js";

const DUE_AT = "2026-01-11T12:00:00.000Z";
const DUE = Date.parse(DUE_AT);
const MINUTE = 60_000;

const planWith = (submission) => ({ ...createPlan(), submission: { dueAt: "", items: [], ...submission } });

test("a plan with no items and no deadline has nothing to do", () => {
  assert.deepEqual(submissionStatus(createPlan(), DUE), { done: 0, total: 0, due: null });
});

test("submissionStatus counts only the items with written text", () => {
  const items = [
    createItem({ text: "Video", done: true }),
    createItem({ text: "Code" }),
    createItem({ text: "", done: true }),
    createItem({ text: " \n", done: true }),
  ];
  const { done, total } = submissionStatus(planWith({ items }), DUE);
  assert.deepEqual({ done, total }, { done: 1, total: 2 });
});

test("submissionStatus rounds the minutes down on both sides of the deadline", () => {
  const dueAfter = (time) => submissionStatus(planWith({ dueAt: DUE_AT }), DUE + time).due;
  assert.deepEqual(dueAfter(-90 * MINUTE), { minutes: 90, late: false });
  assert.deepEqual(dueAfter(-MINUTE - 1), { minutes: 1, late: false });
  assert.deepEqual(dueAfter(-1), { minutes: 0, late: false });
  assert.deepEqual(dueAfter(0), { minutes: 0, late: false }); // exactly at the deadline is not late
  assert.deepEqual(dueAfter(1), { minutes: 0, late: true });
  assert.deepEqual(dueAfter(2 * MINUTE - 1), { minutes: 1, late: true });
});

test("a deadline that is not a date counts as no deadline", () => {
  assert.equal(submissionStatus(planWith({ dueAt: "soon" }), DUE).due, null);
});
