// Rules we added after the first tests were written, because the first spec did not answer these questions.
import test from "node:test";
import assert from "node:assert/strict";
import { addRun, createPlan, createStep, fingerprint, formatTime, mergeRuns, normalizePlan } from "../src/plan.js";
import { checkReadiness } from "../src/readiness.js";
import { toText } from "../src/share.js";
import { LOST_KEY, PLAN_KEY, loadPlan } from "../src/storage.js";

const findCheck = (plan, id) => checkReadiness(plan).checks.find((check) => check.id === id);

test("spaces at the ends of text do not change the fingerprint", () => {
  const plan = { ...createPlan(), moment: "It works" };
  assert.equal(fingerprint({ ...plan, moment: "  It works " }), fingerprint(plan));
});

test("saving and reloading a plan does not make its runs look old", () => {
  const plan = { ...createPlan(), moment: "It works ", steps: [createStep({ title: "Show it ", owner: " Maya" })] };
  const run = { at: "2026-01-01T10:00:00.000Z", presenter: "", outcome: "drill", seconds: 20, steps: [], note: "" };
  const reloaded = normalizePlan(JSON.parse(JSON.stringify(addRun(plan, run))));
  assert.equal(findCheck(reloaded, "drill").ok, true);
});

test("spaces alone do not count as written", () => {
  const plan = { ...createPlan(), moment: "   ", backup: { trigger: " ", action: " " }, steps: [createStep({ title: " ", owner: " " })] };
  for (const id of ["moment", "steps", "backup"]) assert.equal(findCheck(plan, id).ok, false, id);
});

test("steps that are not objects are dropped", () => {
  const plan = normalizePlan({ ...createPlan(), steps: [null, "text", [], createStep({ title: "Real" })] });
  assert.deepEqual(plan.steps.map((step) => step.title), ["Real"]);
});

test("invalid runs do not push valid runs out of the list", () => {
  const good = { at: "2026-01-01T10:00:00.000Z", outcome: "worked", seconds: 10 };
  const plan = normalizePlan({ ...createPlan(), runs: [good, ...Array(60).fill(null)] });
  assert.equal(plan.runs.length, 1);
});

test("a time that is not a number reads 0:00", () => {
  assert.equal(formatTime(Number.NaN), "0:00");
  assert.equal(formatTime(-0.4), "0:00");
});

test("line breaks in a field stay on one line in the shared text", () => {
  const text = toText({ ...createPlan(), moment: "First\n# Second" });
  assert.match(text, /First # Second/);
});


test("a run keeps the fingerprint of the version that was practised", () => {
  const practised = { ...createPlan(), moment: "Before" };
  const latest = { ...practised, moment: "Edited in another tab" };
  const run = { at: "2026-01-01T10:00:00.000Z", presenter: "", outcome: "worked", seconds: 20, steps: [], note: "" };
  const saved = addRun(latest, run, practised);
  assert.equal(saved.moment, "Edited in another tab");
  assert.equal(saved.runs[0].fingerprint, fingerprint(practised));
});

test("each new plan has its own id, and a clean plan keeps it", () => {
  const plan = createPlan();
  assert.notEqual(plan.id, createPlan().id);
  assert.equal(normalizePlan(plan).id, plan.id);
  assert.ok(normalizePlan({ ...plan, id: 7 }).id);
});

test("ids that are too long are replaced", () => {
  const long = "x".repeat(81);
  const run = { id: long, at: "2026-01-01T10:00:00.000Z", outcome: "worked", seconds: 10 };
  const plan = normalizePlan({ ...createPlan(), id: long, steps: [createStep({ id: long })], runs: [run] });
  for (const id of [plan.id, plan.steps[0].id, plan.runs[0].id]) assert.ok(id.length > 0 && id.length <= 80);
});

test("an old saved plan without an id gets one id that stays the same", () => {
  const { id, ...oldPlan } = createPlan();
  // It must work even when the browser has no space left to save the id.
  const storage = { getItem: () => JSON.stringify(oldPlan), setItem: () => { throw new Error("full"); } };
  assert.equal(loadPlan(storage).plan.id, loadPlan(storage).plan.id);
});

test("loading a plan that already has an id does not write to storage", () => {
  const storage = { getItem: () => JSON.stringify(createPlan()), setItem: () => assert.fail("It must not write.") };
  assert.equal(loadPlan(storage).problem, null);
});

test("unreadable data is put back when it cannot be moved", () => {
  const saved = new Map([[PLAN_KEY, "{broken"]]);
  const storage = {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => { if (key !== PLAN_KEY) throw new Error("full"); saved.set(key, value); },
    removeItem: (key) => saved.delete(key),
  };
  assert.equal(loadPlan(storage).problem, "stuck");
  assert.equal(saved.get(PLAN_KEY), "{broken");
});

test("both keys have the same length, so moving a plan needs no extra space", () => {
  assert.equal(LOST_KEY.length, PLAN_KEY.length);
});

const runAt = (id, minute) => ({ id, at: `2026-01-01T10:${String(minute).padStart(2, "0")}:00.000Z`, outcome: "worked" });
const idsOf = (plan) => plan.runs.map((run) => run.id);

test("mergeRuns adds missing runs in time order and keeps the rest of the plan", () => {
  const plan = { ...createPlan(), name: "Latest", runs: [runAt("a", 1), runAt("c", 3)] };
  const merged = mergeRuns(plan, { ...plan, name: "Old", runs: [runAt("b", 2), runAt("c", 3)] });
  assert.deepEqual(idsOf(merged), ["a", "b", "c"]);
  assert.equal(merged.name, "Latest");
  assert.deepEqual(idsOf(plan), ["a", "c"]);
});

test("mergeRuns returns the same plan when nothing is new", () => {
  const full = { ...createPlan(), runs: Array.from({ length: 50 }, (_, index) => runAt(`r${index}`, index + 1)) };
  assert.equal(mergeRuns(full, { ...full, runs: [runAt("r3", 4)] }), full);
  // This run is older than all 50, so it would be cut again. It does not count as new.
  assert.equal(mergeRuns(full, { ...full, runs: [runAt("older", 0)] }), full);
});
