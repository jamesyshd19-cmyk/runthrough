// These tests check the rules for src/storage.js in docs/how-it-works.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PlanError, addRun, createPlan, deleteRun, stampEdits } from "../src/plan.js";
import { toFile, toLink } from "../src/share.js";
import {
  clearRunInProgress,
  listPlans,
  loadRunInProgress,
  loadSettings,
  openCopy,
  openPlan,
  planKey,
  readSaved,
  removePlan,
  savePlan,
  saveRunInProgress,
  saveSettings,
  startPlan,
} from "../src/storage.js";

const BETA_KEY = "runthrough:plan";
const NOON = Date.parse("2026-01-10T12:00:00.000Z");
const HOUR = 3_600_000;

// A small stand-in for the browser's localStorage. `maxLength` is the space for all saved text.
function fakeStorage(saved = {}, maxLength = Infinity) {
  const data = new Map(Object.entries(saved));
  return {
    get length() { return data.size; },
    key: (index) => [...data.keys()][index] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      const others = [...data].filter(([name]) => name !== key);
      const used = others.reduce((total, [name, text]) => total + name.length + text.length, 0);
      if (used + key.length + value.length > maxLength) throw new Error("Storage is full");
      data.set(key, String(value));
    },
    removeItem: (key) => { data.delete(key); },
    all: () => Object.fromEntries(data),
  };
}

// Browsers can block storage. Then every call throws.
function blockedStorage() {
  const fail = () => { throw new Error("Storage is blocked"); };
  return { get length() { return fail(); }, key: fail, getItem: fail, setItem: fail, removeItem: fail };
}

// Storage where only one key cannot be read.
function cannotRead(storage, blockedKey) {
  const getItem = (key) => {
    if (key === blockedKey) throw new Error("Storage is blocked");
    return storage.getItem(key);
  };
  return { ...storage, getItem };
}

const planNamed = (name, id = name) => ({ ...createPlan(), name, id });
const run = { at: "2026-01-10T10:00:00.000Z", presenter: "Ana", outcome: "worked", seconds: 90, steps: [], note: "" };

// The first beta did not have these fields.
function betaText(plan) {
  const { deletedRuns, submission, questions, ...old } = plan;
  return JSON.stringify({ ...old, steps: old.steps.map(({ notes, ...step }) => step) });
}

// A new plan has random ids, so compare it with those ids copied over.
function assertNewPlan(plan) {
  const expected = createPlan();
  expected.id = plan.id;
  expected.steps[0].id = plan.steps[0].id;
  assert.deepEqual(plan, expected);
}

// Saving and opening

test("each plan is saved under its own key, with the time", () => {
  const storage = fakeStorage();
  const plan = planNamed("Plant Pal", "p1");
  assert.equal(planKey("p1"), "runthrough:plan:p1");
  assert.equal(savePlan(storage, plan, NOON), true);
  const saved = JSON.parse(storage.getItem("runthrough:plan:p1"));
  assert.deepEqual(saved, { ...plan, savedAt: "2026-01-10T12:00:00.000Z" });
  assert.equal(storage.getItem("runthrough:last"), "p1");
});

test("savePlan uses the current time if no time is given", () => {
  const storage = fakeStorage();
  const before = Date.now();
  savePlan(storage, planNamed("a"));
  const savedAt = Date.parse(listPlans(storage)[0].savedAt);
  assert.ok(savedAt >= before && savedAt <= Date.now());
});

test("two projects never overwrite each other", () => {
  const storage = fakeStorage();
  const [one, two] = [planNamed("One"), planNamed("Two")];
  savePlan(storage, one);
  savePlan(storage, two);
  assert.deepEqual(openPlan(storage, "One"), { plan: one, problem: null });
  assert.deepEqual(openPlan(storage, "Two"), { plan: two, problem: null });
});

test("savePlan returns false when the storage is full or blocked, and keeps the old text", () => {
  assert.equal(savePlan(blockedStorage(), createPlan()), false);
  const text = JSON.stringify(planNamed("Old", "p1"));
  const storage = fakeStorage({ [planKey("p1")]: text }, text.length + 20);
  assert.equal(savePlan(storage, planNamed("A much longer name than before", "p1")), false);
  assert.equal(storage.getItem(planKey("p1")), text);
});

test("two tabs that save one after the other keep the runs of both", () => {
  const storage = fakeStorage();
  const start = addRun(planNamed("Plant Pal", "p1"), run);
  savePlan(storage, start);
  const one = addRun(start, { ...run, at: "2026-01-11T10:00:00.000Z" });
  const two = { ...addRun(start, { ...run, at: "2026-01-12T10:00:00.000Z" }), name: "Newer name" };
  assert.equal(savePlan(storage, one), true);
  assert.equal(savePlan(storage, two), true); // this tab never saw the run of the first tab
  const { plan } = openPlan(storage, "p1");
  assert.equal(plan.name, "Newer name");
  assert.deepEqual(plan.runs, [start.runs[0], one.runs[1], two.runs[1]]);
  assert.equal(two.runs.length, 2); // the caller's plan did not change
});

test("a run that either tab deleted does not come back with a save", () => {
  const start = addRun(planNamed("Plant Pal", "p1"), run);
  const deleted = deleteRun(start, start.runs[0].id);
  for (const [first, second] of [[start, deleted], [deleted, start]]) {
    const storage = fakeStorage();
    savePlan(storage, first);
    savePlan(storage, second);
    const { plan } = openPlan(storage, "p1");
    assert.deepEqual([plan.runs, plan.deletedRuns], [[], [start.runs[0].id]]);
  }
});

test("the times of the edits are saved, but an opened plan, a file and a link do not have them", () => {
  const storage = fakeStorage();
  const old = planNamed("Old", "p1");
  storage.setItem(planKey("p1"), JSON.stringify(old)); // an older version saves no marks
  assert.deepEqual(openPlan(storage, "p1").plan, old);
  assert.equal("marks" in openCopy(storage, "p1").plan, false);

  const next = stampEdits({ ...old, moment: "New" }, old, NOON);
  assert.equal(savePlan(storage, next, NOON), true);
  assert.deepEqual(openCopy(storage, "p1").plan.marks.times, { moment: NOON });
  const { plan } = openPlan(storage, "p1");
  assert.equal(plan.moment, "New");
  for (const text of [JSON.stringify(plan), toFile(plan), toLink(plan, "https://example.com/")]) assert.doesNotMatch(text, /marks/);
  assert.equal("marks" in readSaved(storage.getItem(planKey("p1"))), false);
});

test("savePlan never replaces saved text that it cannot read", () => {
  for (const text of ["{broken", "", '{"version":2,"steps":[]}']) {
    const storage = fakeStorage({ [planKey("p1")]: text });
    assert.equal(savePlan(storage, planNamed("Plant Pal", "p1")), false);
    assert.deepEqual(storage.all(), { [planKey("p1")]: text });
  }
  const storage = fakeStorage({ [planKey("p1")]: JSON.stringify(planNamed("Old", "p1")) });
  const before = storage.all();
  assert.equal(savePlan(cannotRead(storage, planKey("p1")), planNamed("New", "p1")), false);
  assert.deepEqual(storage.all(), before);
});

test("openPlan says why a plan did not open", () => {
  const storage = fakeStorage({ [planKey("broken")]: "{broken", [planKey("newer")]: '{"version":2,"steps":[]}' });
  assert.deepEqual(openPlan(storage, "nothing"), { plan: null, problem: "missing" });
  assert.deepEqual(openPlan(storage, "broken"), { plan: null, problem: "unreadable" });
  assert.deepEqual(openPlan(storage, "newer"), { plan: null, problem: "unreadable" });
  assert.deepEqual(openPlan(blockedStorage(), "p1"), { plan: null, problem: "blocked" });
});

test("an opened plan has the id of its key, so a save cannot reach another project", () => {
  // Someone can change the saved text by hand. The text below says that it is project "two".
  const { id, ...noId } = createPlan();
  const storage = fakeStorage({
    [planKey("one")]: JSON.stringify(planNamed("Wrong id", "two")),
    [planKey("three")]: JSON.stringify(noId),
  });
  assert.equal(openPlan(storage, "one").plan.id, "one");
  assert.equal(openPlan(storage, "three").plan.id, "three");
});

test("readSaved returns a clean plan or throws PlanError", () => {
  const plan = planNamed("Plant Pal");
  assert.deepEqual(readSaved(JSON.stringify({ ...plan, savedAt: "2026-01-10T12:00:00.000Z" })), plan);
  for (const text of ["{broken", "null", "[]", '{"version":2,"steps":[]}', null]) {
    assert.throws(() => readSaved(text), PlanError);
  }
});

// The list of plans

test("listPlans returns the newest plan first and unreadable text last", () => {
  const storage = fakeStorage();
  storage.setItem(planKey("broken"), "{broken");
  storage.setItem(planKey("no-date"), JSON.stringify(planNamed("No date", "no-date")));
  storage.setItem(planKey("bad-date"), JSON.stringify({ ...planNamed("Bad date", "bad-date"), savedAt: "soon" }));
  savePlan(storage, planNamed("Old", "old"), NOON);
  savePlan(storage, planNamed("New", "new"), NOON + HOUR);
  assert.deepEqual(listPlans(storage), [
    { id: "new", name: "New", moment: "", savedAt: "2026-01-10T13:00:00.000Z", readable: true },
    { id: "old", name: "Old", moment: "", savedAt: "2026-01-10T12:00:00.000Z", readable: true },
    { id: "bad-date", name: "Bad date", moment: "", savedAt: null, readable: true },
    { id: "no-date", name: "No date", moment: "", savedAt: null, readable: true },
    { id: "broken", name: "", moment: "", savedAt: null, readable: false },
  ]);
});

test("listPlans ignores keys that are not plans", () => {
  // Other pages on the same website address share this storage.
  const storage = fakeStorage({
    "runthrough:plan": "{}",
    "runthrough:plans": "{}",
    "runthrough:unreadable": "{broken",
    "other-app:runthrough:plan:x": "{}",
    theme: "dark",
  });
  savePlan(storage, planNamed("Mine", "mine"));
  saveSettings(storage, { sound: true });
  assert.deepEqual(listPlans(storage).map((entry) => entry.id), ["mine"]);
});

test("listPlans leaves out a plan that another tab removes at the same moment", () => {
  const storage = fakeStorage();
  savePlan(storage, planNamed("here"));
  savePlan(storage, planNamed("gone"));
  const getItem = (key) => (key === planKey("gone") ? null : storage.getItem(key));
  const racing = { length: storage.length, key: storage.key, getItem };
  assert.deepEqual(listPlans(racing).map((entry) => entry.id), ["here"]);
});

test("listPlans never throws", () => {
  assert.deepEqual(listPlans(blockedStorage()), []);
  assert.deepEqual(listPlans(null), []);
  assert.deepEqual(listPlans(fakeStorage()), []);
});

test("removePlan removes one plan only", () => {
  const storage = fakeStorage();
  savePlan(storage, planNamed("One"));
  savePlan(storage, planNamed("Two"));
  assert.equal(removePlan(storage, "One"), true);
  assert.equal(removePlan(storage, "never saved"), true);
  assert.deepEqual(listPlans(storage).map((entry) => entry.id), ["Two"]);
  assert.equal(removePlan(blockedStorage(), "Two"), false);
});

// Which plan a page opens

test("startPlan opens the wanted plan, then the last, then the newest, then a new one", () => {
  const storage = fakeStorage();
  const opened = (wantedId) => startPlan(storage, wantedId);
  assertNewPlan(opened().plan);
  assert.equal(opened().problem, null);

  savePlan(storage, planNamed("newest"), NOON + HOUR);
  savePlan(storage, planNamed("older"), NOON);
  savePlan(storage, planNamed("last"), NOON - HOUR);
  assert.equal(opened("older").plan.id, "older");
  assert.equal(opened("deleted").plan.id, "last"); // a missing plan is not a problem
  assert.equal(opened("deleted").problem, null);
  assert.equal(opened().plan.id, "last");
  removePlan(storage, "last");
  assert.deepEqual([opened().plan.id, opened().problem], ["newest", null]);
});

test("startPlan does not write when there is nothing to move", () => {
  const storage = fakeStorage();
  savePlan(storage, planNamed("p1"));
  const before = storage.all();
  startPlan(storage);
  startPlan(storage, "unknown");
  assert.deepEqual(storage.all(), before);
});

test("startPlan reports an unreadable plan, opens another one and changes nothing", () => {
  const storage = fakeStorage({ [planKey("broken")]: "{broken", "runthrough:last": "broken" });
  assertNewPlan(startPlan(storage).plan);
  assert.equal(startPlan(storage).problem, "unreadable");

  storage.setItem(planKey("good"), JSON.stringify(planNamed("good")));
  const before = storage.all();
  for (const wantedId of [null, "broken"]) {
    const { plan, problem } = startPlan(storage, wantedId);
    assert.deepEqual([plan.id, problem], ["good", "unreadable"]);
  }
  // The wanted plan opens, so the page does not look at the last one.
  assert.equal(startPlan(storage, "good").problem, null);
  assert.deepEqual(storage.all(), before);
});

test("an unreadable plan that nobody asked for is not a problem", () => {
  const storage = fakeStorage({ [planKey("broken")]: "{broken" });
  assertNewPlan(startPlan(storage).plan);
  assert.equal(startPlan(storage).problem, null);
});

test("startPlan gives a new plan when the storage is blocked", () => {
  for (const storage of [blockedStorage(), null]) {
    const { plan, problem } = startPlan(storage, "p1");
    assertNewPlan(plan);
    assert.equal(problem, "blocked");
  }
});

// Moving the plan from the first beta

test("startPlan moves the plan from the first beta to its own key", () => {
  const plan = addRun(planNamed("Plant Pal", "p1"), run);
  const storage = fakeStorage({ [BETA_KEY]: betaText(plan) });
  assert.deepEqual(startPlan(storage), { plan, problem: null });
  assert.equal(storage.getItem(BETA_KEY), null);
  assert.deepEqual(openPlan(storage, "p1").plan, plan);
  assert.ok(listPlans(storage)[0].savedAt);
});

test("a beta plan without a usable id gets a fixed id", () => {
  for (const id of [undefined, "", 7, "x".repeat(81)]) {
    const storage = fakeStorage({ [BETA_KEY]: betaText({ ...createPlan(), id }) });
    assert.equal(startPlan(storage).plan.id, "first-beta-plan");
    assert.equal(openPlan(storage, "first-beta-plan").problem, null);
  }
});

test("moving a beta plan does not change which plan was opened last", () => {
  const storage = fakeStorage({ [BETA_KEY]: betaText(planNamed("beta")) });
  savePlan(storage, planNamed("current"));
  assert.equal(startPlan(storage).plan.id, "current");
  assert.equal(openPlan(storage, "beta").problem, null);
});

test("if the beta plan was moved before, the newer text stays and the runs are merged", () => {
  const first = addRun(addRun(planNamed("Old name", "p1"), run), run);
  const newer = { ...deleteRun(first, first.runs[0].id), name: "New name" };
  const withNewRun = addRun(newer, { ...run, at: "2026-01-11T10:00:00.000Z" });
  const betaOnlyRun = addRun(first, { ...run, at: "2026-01-12T10:00:00.000Z" });
  const storage = fakeStorage({ [BETA_KEY]: betaText(betaOnlyRun) });
  savePlan(storage, withNewRun, NOON);

  const { plan } = startPlan(storage);
  assert.equal(plan.name, "New name");
  // The deleted run does not come back.
  assert.deepEqual(plan.runs, [first.runs[1], withNewRun.runs[1], betaOnlyRun.runs[2]]);
  assert.deepEqual(openPlan(storage, "p1").plan, plan);
  assert.equal(storage.getItem(BETA_KEY), null);
});

test("full storage does not lose or hide the beta plan", () => {
  const text = betaText(planNamed("Plant Pal", "p1"));
  const storage = fakeStorage({ [BETA_KEY]: text }, text.length + 50);
  const { plan, problem } = startPlan(storage);
  assert.equal(plan.name, "Plant Pal");
  assert.equal(plan.id, "p1");
  assert.equal(problem, "blocked");
  assert.deepEqual(storage.all(), { [BETA_KEY]: text });
});

test("a move that stopped halfway is finished the next time", () => {
  const plan = addRun(planNamed("Plant Pal", "p1"), run);
  const storage = fakeStorage({ [BETA_KEY]: betaText(plan) });
  const stops = { ...storage, removeItem: () => { throw new Error("The browser closed"); } };
  assert.deepEqual(startPlan(stops).plan, plan);
  assert.ok(storage.getItem(BETA_KEY) && storage.getItem(planKey("p1")));

  assert.deepEqual(startPlan(storage), { plan, problem: null }); // one run, not two
  assert.equal(storage.getItem(BETA_KEY), null);
});

test("the last step of a move needs no free space", () => {
  const plan = planNamed("Plant Pal", "p1");
  const saved = { [BETA_KEY]: betaText(plan), [planKey("p1")]: JSON.stringify(plan) };
  const storage = fakeStorage(saved, 0);
  assert.equal(startPlan(storage).problem, null);
  assert.equal(storage.getItem(BETA_KEY), null);
});

test("beta text that we cannot read stays where it is", () => {
  const storage = fakeStorage({ [BETA_KEY]: "{broken" });
  assertNewPlan(startPlan(storage).plan);
  assert.deepEqual(storage.all(), { [BETA_KEY]: "{broken" });
});

test("a beta plan never replaces unreadable text under its own key", () => {
  const plan = planNamed("Plant Pal", "p1");
  const storage = fakeStorage({ [BETA_KEY]: betaText(plan), [planKey("p1")]: "{broken" });
  const opened = startPlan(storage).plan;
  assert.notEqual(opened.id, "p1"); // it gets a new id, so both texts are safe
  assert.deepEqual(opened, { ...plan, id: opened.id });
  assert.deepEqual(openPlan(storage, opened.id).plan, opened);
  assert.equal(storage.getItem(planKey("p1")), "{broken");
  assert.equal(storage.getItem(BETA_KEY), null);
});

test("the move stops if the browser blocks the plan's own key", () => {
  const saved = addRun(planNamed("Newer", "p1"), run);
  const storage = fakeStorage({ [BETA_KEY]: betaText(planNamed("Beta", "p1")), [planKey("p1")]: JSON.stringify(saved) });
  const before = storage.all();
  assert.equal(startPlan(cannotRead(storage, planKey("p1"))).problem, "blocked");
  assert.deepEqual(storage.all(), before);

  assert.deepEqual(startPlan(storage), { plan: saved, problem: null }); // the next start finishes the move
  assert.equal(storage.getItem(BETA_KEY), null);
});

// A run in progress

const SAVED_RUN = {
  planId: "p1",
  plan: planNamed("Plant Pal", "p1"),
  runId: "run-1",
  presenter: "Ana",
  outcome: "broke",
  note: "Charge the phone",
  session: { index: 0, spent: [4500.5], since: null, broke: true },
  savedAt: "2026-01-10T12:00:00.000Z",
};
const loadedRun = (changes, now = NOON) =>
  loadRunInProgress(fakeStorage({ "runthrough:run": JSON.stringify({ ...SAVED_RUN, ...changes }) }), now);

test("a run in progress comes back after a reload", () => {
  const storage = fakeStorage();
  assert.equal(loadRunInProgress(storage, NOON), null);
  assert.equal(saveRunInProgress(storage, SAVED_RUN), true);
  assert.ok(storage.getItem("runthrough:run"));
  assert.deepEqual(loadRunInProgress(storage, NOON + 1000), SAVED_RUN);
  assert.equal(clearRunInProgress(storage), true);
  assert.equal(loadRunInProgress(storage, NOON), null);
});

test("a run in progress is always paused", () => {
  const running = { ...SAVED_RUN.session, since: 1234 };
  const storage = fakeStorage();
  const value = { ...SAVED_RUN, session: running };
  saveRunInProgress(storage, value);
  assert.equal(JSON.parse(storage.getItem("runthrough:run")).session.since, null);
  assert.equal(value.session.since, 1234); // the caller's session did not change
  assert.equal(loadedRun({ session: running }).session.since, null);
});

test("a run in progress is kept for 12 hours", () => {
  assert.ok(loadedRun({}, NOON + 12 * HOUR));
  assert.equal(loadedRun({}, NOON + 12 * HOUR + 1), null);
  assert.deepEqual(loadedRun({ savedAt: NOON }), SAVED_RUN); // milliseconds also work
  for (const savedAt of [undefined, null, "soon", {}]) assert.equal(loadedRun({ savedAt }), null);
});

test("a saved run that does not fit its plan is ignored", () => {
  const sessions = [
    undefined, null, "text", {},
    { index: 0 },
    { index: 0, spent: "1" },
    { index: 0, spent: [] },
    { index: 0, spent: [1, 2] }, // the plan has one step
    { index: 0, spent: [-1] },
    { index: 0, spent: [null] }, // JSON saves NaN and Infinity as null
    { index: 0, spent: ["5"] },
    { index: 1, spent: [1] },
    { index: -1, spent: [1] },
    { index: 0.5, spent: [1] },
    { spent: [1] },
  ];
  for (const session of sessions) assert.equal(loadedRun({ session }), null, JSON.stringify(session));
  for (const plan of [undefined, null, {}, { version: 2, steps: [] }]) assert.equal(loadedRun({ plan }), null);
  for (const planId of [undefined, null, "", 7]) assert.equal(loadedRun({ planId }), null);
});

test("a saved run is cleaned", () => {
  const value = loadedRun({
    extra: 1,
    presenter: `  ${"a".repeat(100)}`,
    session: { index: 0, spent: [1], broke: "yes", extra: 1 },
    plan: { ...SAVED_RUN.plan, extra: 1 },
  });
  assert.deepEqual(value, {
    ...SAVED_RUN,
    presenter: "a".repeat(80),
    session: { index: 0, spent: [1], since: null, broke: false },
  });
  assert.equal(loadedRun({ presenter: 5 }).presenter, "");
  assert.equal(loadedRun({ note: 5 }).note, "");
  assert.equal(loadedRun({ outcome: "won" }).outcome, null);
});

test("a run in progress never makes the page fail", () => {
  for (const storage of [blockedStorage(), null]) {
    assert.equal(saveRunInProgress(storage, SAVED_RUN), false);
    assert.equal(loadRunInProgress(storage, NOON), null);
    assert.equal(clearRunInProgress(storage), false);
  }
  for (const text of ["{broken", "null", "[]", "5"]) {
    assert.equal(loadRunInProgress(fakeStorage({ "runthrough:run": text }), NOON), null);
  }
});

// Settings

test("sound is off until someone turns it on", () => {
  const storage = fakeStorage();
  assert.deepEqual(loadSettings(storage), { sound: false });
  assert.equal(saveSettings(storage, { sound: true }), true);
  assert.deepEqual(loadSettings(storage), { sound: true });
  assert.equal(typeof storage.getItem("runthrough:settings"), "string");
});

test("broken or blocked settings give the default", () => {
  for (const text of ["{broken", "null", "[]", '"on"', '{"sound":"yes"}']) {
    assert.deepEqual(loadSettings(fakeStorage({ "runthrough:settings": text })), { sound: false });
  }
  assert.deepEqual(loadSettings(blockedStorage()), { sound: false });
  assert.equal(saveSettings(blockedStorage(), { sound: true }), false);
});
