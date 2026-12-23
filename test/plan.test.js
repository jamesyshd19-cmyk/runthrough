// These tests check the rules for src/plan.js in docs/how-it-works.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LIMITS,
  OUTCOMES,
  PlanError,
  addRun,
  createPlan,
  createStep,
  fingerprint,
  formatTime,
  normalizePlan,
  totalSeconds,
} from "../src/plan.js";

// A complete plan with clean values. Each call returns a new object.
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
    runs: [],
  };
}

function sampleRun(changes = {}) {
  return {
    id: "r1",
    at: "2026-01-10T10:00:00.000Z",
    presenter: "Ana",
    outcome: "worked",
    seconds: 90,
    steps: [{ title: "Show the problem", owner: "Ana", planned: 30, actual: 40 }],
    note: "Speak slower",
    fingerprint: "abc",
    ...changes,
  };
}

// Constants and new plans

test("LIMITS and OUTCOMES have the values in the spec", () => {
  assert.deepEqual(LIMITS, {
    steps: 12,
    runs: 50,
    shortText: 80,
    longText: 400,
    minStepSeconds: 5,
    maxStepSeconds: 900,
    minLimitSeconds: 30,
    maxLimitSeconds: 3600,
  });
  assert.deepEqual(OUTCOMES, ["worked", "broke", "drill"]);
});

test("createPlan returns the default plan with one empty step", () => {
  const plan = createPlan();
  assert.deepEqual(plan, {
    version: 1,
    id: plan.id,
    name: "",
    moment: "",
    limitSeconds: 180,
    backup: { trigger: "", action: "" },
    steps: [{ id: plan.steps[0].id, title: "", owner: "", seconds: 30 }],
    runs: [],
  });
});

test("createStep uses defaults, lets fields replace them, and makes unique ids", () => {
  const first = createStep();
  const second = createStep({ title: "Open the app", seconds: 45 });
  assert.deepEqual(first, { id: first.id, title: "", owner: "", seconds: 30 });
  assert.deepEqual(second, { id: second.id, title: "Open the app", owner: "", seconds: 45 });
  assert.notEqual(first.id, second.id);
});

// normalizePlan: the whole value

test("normalizePlan never changes its input", () => {
  const messy = {
    ...samplePlan(),
    name: "  Plant Pal  ",
    extra: true,
    steps: [{ id: "same", seconds: 1 }, { id: "same", seconds: 9999 }],
    runs: [sampleRun({ seconds: -5 }), "not a run"],
  };
  const before = structuredClone(messy);
  normalizePlan(messy);
  assert.deepEqual(messy, before);
});

test("normalizePlan throws PlanError for data that is not a plan", () => {
  const notPlans = [
    null,
    undefined,
    "text",
    42,
    [],
    { ...samplePlan(), version: undefined },
    { ...samplePlan(), version: 2 },
    { ...samplePlan(), steps: undefined },
    { ...samplePlan(), steps: { length: 1 } },
  ];
  for (const value of notPlans) {
    assert.throws(() => normalizePlan(value), PlanError);
  }
});

test("normalizePlan removes unknown fields at every level", () => {
  const plan = { ...samplePlan(), runs: [sampleRun()] };
  const dirty = structuredClone(plan);
  dirty.extra = 1;
  dirty.backup.extra = 1;
  dirty.steps[0].extra = 1;
  dirty.runs[0].extra = 1;
  dirty.runs[0].steps[0].extra = 1;
  assert.deepEqual(normalizePlan(dirty), plan);
});

test("normalizePlan ignores a __proto__ key in an imported file", () => {
  // JSON.parse makes "__proto__" a normal key, so a hostile file can hold one.
  const hostile = JSON.parse(
    '{"__proto__": {"hacked": true}, "version": 1, "steps": [{"__proto__": {"hacked": true}}]}',
  );
  const plan = normalizePlan(hostile);
  assert.equal(plan.hacked, undefined);
  assert.equal(plan.steps[0].hacked, undefined);
  assert.equal({}.hacked, undefined);
});

// normalizePlan: text

test("normalizePlan turns text that is not a string into empty text", () => {
  const plan = normalizePlan({
    ...samplePlan(),
    name: 42,
    moment: { html: "<b>" },
    backup: { trigger: null }, // the action is missing
    steps: [{ id: "s1", title: true, owner: ["Ana"], seconds: 30 }],
  });
  assert.equal(plan.name, "");
  assert.equal(plan.moment, "");
  assert.deepEqual(plan.backup, { trigger: "", action: "" });
  assert.equal(plan.steps[0].title, "");
  assert.equal(plan.steps[0].owner, "");
});

test("normalizePlan trims text at both ends before it cuts the text", () => {
  const nameFor = (name) => normalizePlan({ ...samplePlan(), name }).name;
  assert.equal(nameFor("  Plant Pal \n"), "Plant Pal");
  assert.equal(nameFor(" ".repeat(50) + "a".repeat(80)), "a".repeat(80));
});

test("normalizePlan cuts long text to the short or the long limit", () => {
  const long = "a".repeat(1000);
  const plan = normalizePlan({
    ...samplePlan(),
    name: long,
    moment: long,
    backup: { trigger: long, action: long },
    steps: [{ id: "s1", title: long, owner: long, seconds: 30 }],
    runs: [sampleRun({ presenter: long, note: long })],
  });
  const shortTexts = [plan.name, plan.steps[0].owner, plan.runs[0].presenter];
  const longTexts = [
    plan.moment,
    plan.backup.trigger,
    plan.backup.action,
    plan.steps[0].title,
    plan.runs[0].note,
  ];
  for (const text of shortTexts) assert.equal(text.length, 80);
  for (const text of longTexts) assert.equal(text.length, 400);
});

// normalizePlan: numbers

test("normalizePlan holds numbers inside their limits", () => {
  const plan = {
    ...samplePlan(),
    limitSeconds: 1,
    steps: [0, 5, 900, 901].map((seconds, i) => ({ id: `s${i}`, seconds })),
    runs: [sampleRun({ seconds: -20 })],
  };
  const clean = normalizePlan(plan);
  assert.equal(clean.limitSeconds, 30);
  assert.equal(normalizePlan({ ...plan, limitSeconds: 99999 }).limitSeconds, 3600);
  assert.deepEqual(clean.steps.map((step) => step.seconds), [5, 5, 900, 900]);
  assert.equal(clean.runs[0].seconds, 0);
});

test("normalizePlan rounds numbers to whole seconds", () => {
  const plan = normalizePlan({
    ...samplePlan(),
    limitSeconds: 120.4,
    steps: [{ id: "s1", seconds: 20.6 }],
    runs: [sampleRun({ steps: [{ title: "Open", owner: "Ana", planned: 30.4, actual: 12.6 }] })],
  });
  assert.equal(plan.limitSeconds, 120);
  assert.equal(plan.steps[0].seconds, 21);
  assert.equal(plan.runs[0].steps[0].planned, 30);
  assert.equal(plan.runs[0].steps[0].actual, 13);
});

test("normalizePlan uses the default for a value that is not a finite number", () => {
  for (const bad of [undefined, null, NaN, Infinity, -Infinity, "fast", {}]) {
    const plan = normalizePlan({
      ...samplePlan(),
      limitSeconds: bad,
      steps: [{ id: "s1", seconds: bad }],
      runs: [sampleRun({ seconds: bad })],
    });
    assert.equal(plan.limitSeconds, 180);
    assert.equal(plan.steps[0].seconds, 30);
    assert.equal(plan.runs[0].seconds, 0);
  }
});

// normalizePlan: steps

test("normalizePlan keeps only the first 12 steps", () => {
  const steps = Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, title: `Step ${i}` }));
  const plan = normalizePlan({ ...samplePlan(), steps });
  assert.equal(plan.steps.length, 12);
  assert.equal(plan.steps[0].title, "Step 0");
  assert.equal(plan.steps[11].title, "Step 11");
});

test("normalizePlan adds one empty step to a plan with no steps", () => {
  const { steps } = normalizePlan({ ...samplePlan(), steps: [] });
  assert.equal(steps.length, 1);
  assert.equal(steps[0].title, "");
  assert.equal(steps[0].owner, "");
  assert.equal(steps[0].seconds, 30);
  assert.ok(steps[0].id);
});

test("normalizePlan replaces missing, empty and repeated step ids", () => {
  const steps = [{ title: "A" }, { id: "" }, { id: "same" }, { id: "same" }];
  const ids = normalizePlan({ ...samplePlan(), steps }).steps.map((step) => step.id);
  assert.ok(ids.every((id) => typeof id === "string" && id !== ""));
  assert.equal(ids[2], "same"); // the first step that used the id keeps it
  assert.equal(new Set(ids).size, 4);
});

// normalizePlan: runs

test("normalizePlan gives missing and repeated run ids new unique ids", () => {
  const runs = [sampleRun({ id: "same" }), sampleRun({ id: "same" }), sampleRun({ id: undefined })];
  const ids = normalizePlan({ ...samplePlan(), runs }).runs.map((run) => run.id);
  assert.equal(ids[0], "same");
  assert.ok(ids[2]);
  assert.equal(new Set(ids).size, 3);
});

test("normalizePlan keeps only the newest 50 runs, in order", () => {
  const runs = Array.from({ length: 60 }, (_, i) => sampleRun({ id: `r${i}` }));
  const ids = normalizePlan({ ...samplePlan(), runs }).runs.map((run) => run.id);
  assert.deepEqual(ids, runs.slice(10).map((run) => run.id));
});

test("normalizePlan drops runs that are not valid", () => {
  const runs = [
    null,
    "run",
    sampleRun({ id: "a", outcome: "won" }),
    sampleRun({ id: "b", outcome: undefined }),
    sampleRun({ id: "c", at: "not a date" }),
    sampleRun({ id: "d", at: undefined }),
    sampleRun({ id: "good" }),
  ];
  const plan = normalizePlan({ ...samplePlan(), runs });
  assert.deepEqual(plan.runs.map((run) => run.id), ["good"]);
});

test("normalizePlan turns a runs value that is not an array into an empty list", () => {
  for (const runs of [undefined, null, "runs", { 0: sampleRun() }]) {
    assert.deepEqual(normalizePlan({ ...samplePlan(), runs }).runs, []);
  }
});

// totalSeconds

test("totalSeconds adds the planned step times", () => {
  assert.equal(totalSeconds(samplePlan()), 90);
});

// fingerprint

test("fingerprint changes when any part of the demo changes", () => {
  const changes = {
    moment: (plan) => { plan.moment = "New"; },
    limit: (plan) => { plan.limitSeconds = 120; },
    trigger: (plan) => { plan.backup.trigger = "New"; },
    action: (plan) => { plan.backup.action = "New"; },
    title: (plan) => { plan.steps[0].title = "New"; },
    owner: (plan) => { plan.steps[0].owner = "New"; },
    seconds: (plan) => { plan.steps[0].seconds = 31; },
    order: (plan) => { plan.steps.reverse(); },
    // The same letters, but one word moves from the title to the owner.
    "title and owner": (plan) => { Object.assign(plan.steps[0], { title: "Show the", owner: " problemAna" }); },
  };
  for (const [part, change] of Object.entries(changes)) {
    const plan = samplePlan();
    change(plan);
    assert.notEqual(fingerprint(plan), fingerprint(samplePlan()), part);
  }
});

test("fingerprint ignores the project name, step ids and runs", () => {
  const plan = samplePlan();
  plan.name = "Another name";
  plan.steps[0].id = "another-id";
  plan.runs = [sampleRun()];
  assert.equal(fingerprint(plan), fingerprint(samplePlan()));
});

// addRun

test("addRun does not change the old plan or the run", () => {
  const plan = samplePlan();
  const run = sampleRun();
  addRun(plan, run);
  assert.deepEqual(plan, samplePlan());
  assert.deepEqual(run, sampleRun());
});

test("addRun gives each run a unique id", () => {
  const once = addRun(samplePlan(), sampleRun());
  const twice = addRun(once, sampleRun());
  assert.ok(twice.runs[0].id);
  assert.ok(twice.runs[1].id);
  assert.notEqual(twice.runs[0].id, twice.runs[1].id);
});

test("addRun stores the current fingerprint of the plan on the run", () => {
  const plan = addRun(samplePlan(), sampleRun({ fingerprint: "old" }));
  assert.equal(plan.runs[0].fingerprint, fingerprint(samplePlan()));
});

test("addRun adds at the end and keeps only the newest 50 runs", () => {
  let plan = samplePlan();
  for (let i = 0; i <= 50; i += 1) plan = addRun(plan, sampleRun({ note: `run ${i}` }));
  assert.equal(plan.runs.length, 50);
  assert.equal(plan.runs[0].note, "run 1");
  assert.equal(plan.runs[49].note, "run 50");
});

// formatTime

test("formatTime shows minutes and two-digit seconds, rounded", () => {
  assert.equal(formatTime(0), "0:00");
  assert.equal(formatTime(5), "0:05");
  assert.equal(formatTime(65), "1:05");
  assert.equal(formatTime(600), "10:00");
  assert.equal(formatTime(59.4), "0:59");
  assert.equal(formatTime(59.6), "1:00");
});

test("formatTime starts negative times with a minus sign", () => {
  assert.equal(formatTime(-5), "-0:05");
  assert.equal(formatTime(-65), "-1:05");
  assert.equal(formatTime(-59.6), "-1:00");
});

test("formatTime never returns -0:00", () => {
  assert.equal(formatTime(-0), "0:00");
  assert.equal(formatTime(-0.4), "0:00");
});
