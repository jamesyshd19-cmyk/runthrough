// These tests check the rules for src/plan.js in docs/how-it-works.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LIMITS,
  OUTCOMES,
  PlanError,
  addRun,
  changedParts,
  cleanMarks,
  createItem,
  createPlan,
  createQuestion,
  createStep,
  deleteRun,
  duplicatePlan,
  fingerprint,
  formatTime,
  isUntouched,
  keepRuns,
  matchDeletedCopies,
  mergePlans,
  mergeRuns,
  normalizePlan,
  parseTime,
  stampEdits,
  stepTimes,
  totalSeconds,
  useActualTimes,
  versionsFor,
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
      { id: "s1", title: "Show the problem", owner: "Ana", seconds: 30, notes: "Plants die" },
      { id: "s2", title: "Show the plant", owner: "Ben", seconds: 60, notes: "" },
    ],
    runs: [],
    deletedRuns: ["gone"],
    keptRuns: [],
    edited: { name: 5 },
    submission: {
      dueAt: "2026-01-11T12:00:00.000Z",
      items: [{ id: "i1", text: "Record the video", owner: "Ana", done: true }],
    },
    questions: [{ id: "q1", text: "Who is it for?", answer: "Busy people", owner: "Ben" }],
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
    items: 20,
    questions: 20,
    deletedRuns: 200,
    shortText: 80,
    longText: 400,
    minStepSeconds: 5,
    maxStepSeconds: 900,
    minLimitSeconds: 30,
    maxLimitSeconds: 3600,
  });
  assert.deepEqual(OUTCOMES, ["worked", "broke", "drill"]);
});

test("isUntouched is true only when nobody changed anything", () => {
  const plan = createPlan();
  assert.equal(isUntouched(plan), true);
  assert.equal(isUntouched(normalizePlan(JSON.parse(JSON.stringify(plan)))), true);
  const changes = [
    { moment: "x" }, { limitSeconds: 120 }, { backup: { trigger: "", action: "x" } }, { submission: { dueAt: "2026-01-10T10:00", items: [] } },
    { steps: [{ ...plan.steps[0], notes: "x" }] }, { questions: [{ id: "q", text: "", answer: "x", owner: "" }] }, { runs: [sampleRun()] },
  ];
  for (const change of changes) assert.equal(isUntouched({ ...plan, ...change }), false, JSON.stringify(change));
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
    steps: [{ id: plan.steps[0].id, title: "", owner: "", seconds: 30, notes: "" }],
    runs: [],
    deletedRuns: [],
    keptRuns: [],
    submission: { dueAt: "", items: [] },
    questions: [],
    edited: {},
  });
});

test("createStep uses defaults, lets fields replace them, and makes unique ids", () => {
  const first = createStep();
  const second = createStep({ title: "Open the app", seconds: 45 });
  assert.deepEqual(first, { id: first.id, title: "", owner: "", seconds: 30, notes: "" });
  assert.deepEqual(second, { id: second.id, title: "Open the app", owner: "", seconds: 45, notes: "" });
  assert.notEqual(first.id, second.id);
});

test("createItem and createQuestion use defaults and let fields replace them", () => {
  const item = createItem();
  const question = createQuestion();
  assert.deepEqual(item, { id: item.id, text: "", owner: "", done: false });
  assert.deepEqual(question, { id: question.id, text: "", answer: "", owner: "" });
  assert.equal(createItem({ text: "Video", done: true }).done, true);
  assert.equal(createQuestion({ text: "Why?" }).text, "Why?");
  assert.notEqual(item.id, createItem().id);
  assert.notEqual(question.id, createQuestion().id);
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
  dirty.submission.extra = 1;
  dirty.submission.items[0].extra = 1;
  dirty.questions[0].extra = 1;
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

test("a plan from the first beta opens with empty new parts", () => {
  const { deletedRuns, submission, questions, ...oldPlan } = samplePlan();
  oldPlan.steps = oldPlan.steps.map(({ notes, ...step }) => step);
  const plan = normalizePlan(oldPlan);
  assert.deepEqual(plan.steps.map((step) => step.notes), ["", ""]);
  assert.deepEqual(plan.deletedRuns, []);
  assert.deepEqual(plan.submission, { dueAt: "", items: [] });
  assert.deepEqual(plan.questions, []);
});

test("cleaning a clean plan again changes nothing", () => {
  // The cut falls just after a space here, so the first cleaning must also trim the new end.
  const name = `${"a".repeat(79)} and more`;
  const once = normalizePlan({ ...samplePlan(), name, runs: [sampleRun()] });
  assert.equal(once.name, "a".repeat(79));
  assert.deepEqual(normalizePlan(once), once);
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

test("normalizePlan uses the right limit for the new text fields", () => {
  const long = "a".repeat(1000);
  const plan = normalizePlan({
    ...samplePlan(),
    steps: [{ notes: long }],
    submission: { items: [{ text: long, owner: long }] },
    questions: [{ text: long, answer: long, owner: long }],
  });
  const [item] = plan.submission.items;
  const [question] = plan.questions;
  for (const text of [item.owner, question.owner]) assert.equal(text.length, 80);
  for (const text of [plan.steps[0].notes, item.text, question.text, question.answer]) {
    assert.equal(text.length, 400);
  }
});

test("normalizePlan does not cut an emoji in half", () => {
  // An emoji is two units long. Units 80 and 81 are one emoji here.
  const plan = normalizePlan({ ...samplePlan(), name: "a".repeat(79) + "🌱" });
  assert.equal(plan.name, "a".repeat(79));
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

test("normalizePlan keeps at most twice the number of steps that people can add", () => {
  const steps = Array.from({ length: 50 }, (_, i) => ({ id: `s${i}`, title: `Step ${i}` }));
  const plan = normalizePlan({ ...samplePlan(), steps });
  assert.equal(plan.steps.length, 24);
  assert.equal(plan.steps[0].title, "Step 0");
  assert.equal(plan.steps[23].title, "Step 23");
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

test("normalizePlan gives each run without a usable id its own new id", () => {
  const runs = [undefined, "", 7, "x".repeat(81), "x".repeat(81)].map((id) => sampleRun({ id }));
  const ids = normalizePlan({ ...samplePlan(), runs }).runs.map((run) => run.id);
  assert.ok(ids.every((id) => typeof id === "string" && id !== "" && id.length <= 80));
  assert.equal(new Set(ids).size, 5);
});

test("normalizePlan drops a copy of a run, so it cannot count as more practice", () => {
  const runs = [sampleRun({ id: "same", note: "first" }), sampleRun({ id: "other" }), sampleRun({ id: "same", note: "copy" })];
  const plan = normalizePlan({ ...samplePlan(), runs });
  assert.deepEqual(plan.runs.map((run) => [run.id, run.note]), [["same", "first"], ["other", runs[1].note]]);
});

test("normalizePlan drops copies before it counts the newest 50, and only copies of valid runs", () => {
  const real = Array.from({ length: 50 }, (_, i) => sampleRun({ id: `r${i}` }));
  const broken = sampleRun({ id: "r0", outcome: "unknown" });
  const plan = normalizePlan({ ...samplePlan(), runs: [broken, ...real, ...real] });
  assert.deepEqual(plan.runs.map((run) => run.id), real.map((run) => run.id));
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

test("normalizePlan drops deleted runs before it counts the newest 50", () => {
  const runs = Array.from({ length: 60 }, (_, i) => sampleRun({ id: `r${i}` }));
  const plan = normalizePlan({ ...samplePlan(), runs, deletedRuns: ["r59", "r58"] });
  assert.equal(plan.runs.length, 50);
  assert.equal(plan.runs.at(-1).id, "r57");
});

test("normalizePlan keeps the last 200 usable deleted ids, without repeats", () => {
  const ids = Array.from({ length: 205 }, (_, i) => `d${i}`);
  const deletedRuns = [...ids, "", null, 7, "x".repeat(81), "d204"];
  const plan = normalizePlan({ ...samplePlan(), deletedRuns });
  assert.deepEqual(plan.deletedRuns, ids.slice(5));
  for (const bad of [undefined, null, "d1", { 0: "d1" }]) {
    assert.deepEqual(normalizePlan({ ...samplePlan(), deletedRuns: bad }).deletedRuns, []);
  }
});

test("normalizePlan saves run times as ISO strings", () => {
  const plan = normalizePlan({ ...samplePlan(), runs: [sampleRun({ at: "2026-01-10T12:00:00+02:00" })] });
  assert.equal(plan.runs[0].at, "2026-01-10T10:00:00.000Z");
});

// normalizePlan: the submission and the questions

test("normalizePlan keeps a deadline only if it is a date in text", () => {
  const dueAt = (value) => normalizePlan({ ...samplePlan(), submission: { dueAt: value } }).submission.dueAt;
  assert.equal(dueAt("2026-01-11T14:00:00+02:00"), "2026-01-11T12:00:00.000Z");
  for (const bad of ["", "tomorrow", undefined, null, 5, {}, "2026-13-45"]) assert.equal(dueAt(bad), "");
});

test("done is true only for the value true", () => {
  const items = [true, "true", 1, {}, false, undefined].map((done) => ({ text: "Video", done }));
  const plan = normalizePlan({ ...samplePlan(), submission: { items } });
  assert.deepEqual(plan.submission.items.map((item) => item.done), [true, false, false, false, false, false]);
});

test("normalizePlan cleans the item and question lists", () => {
  const list = [null, "text", ["x"], { id: "same" }, { id: "same" }, ...Array(50).fill({ text: "More" })];
  const plan = normalizePlan({ ...samplePlan(), submission: { items: list }, questions: list });
  for (const entries of [plan.submission.items, plan.questions]) {
    assert.equal(entries.length, 40); // broken entries do not use up places
    assert.equal(entries[0].id, "same");
    assert.equal(new Set(entries.map((entry) => entry.id)).size, 40);
  }
});

test("normalizePlan replaces lists and parts of the wrong type", () => {
  for (const bad of [undefined, null, "text", 5, [], { length: 3 }]) {
    const plan = normalizePlan({ ...samplePlan(), submission: bad, questions: bad, backup: bad });
    assert.deepEqual(plan.submission, { dueAt: "", items: [] });
    assert.deepEqual(plan.questions, []);
    assert.deepEqual(plan.backup, { trigger: "", action: "" });
    assert.deepEqual(normalizePlan({ ...samplePlan(), submission: { items: bad } }).submission.items, []);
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

test("fingerprint ignores everything that is not part of the demo", () => {
  const plan = samplePlan();
  plan.name = "Another name";
  plan.id = "another-plan";
  plan.steps[0].id = "another-id";
  plan.steps[0].notes = "Other words";
  plan.runs = [sampleRun()];
  plan.deletedRuns = [];
  plan.submission = { dueAt: "", items: [] };
  plan.questions = [];
  assert.equal(fingerprint(plan), fingerprint(samplePlan()));
});

test("fingerprint gives the same code as the first beta", () => {
  // Saved runs hold this code. If the recipe changes, every saved run looks old.
  assert.equal(fingerprint(samplePlan()), "56d902d87009512e");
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
  const once = addRun(samplePlan(), sampleRun({ id: undefined }));
  const twice = addRun(once, sampleRun({ id: undefined }));
  assert.ok(twice.runs[0].id);
  assert.ok(twice.runs[1].id);
  assert.notEqual(twice.runs[0].id, twice.runs[1].id);
});

test("addRun does not count one rehearsal twice", () => {
  const plan = addRun(samplePlan(), sampleRun({ id: "same" }));
  assert.equal(plan.runs[0].id, "same");
  assert.equal(addRun(plan, sampleRun({ id: "same" })), plan);
});

test("addRun keeps the order when the clock of the computer goes back", () => {
  const first = addRun(samplePlan(), sampleRun({ id: "a", at: "2026-01-10T12:00:00.000Z" }));
  const both = addRun(first, sampleRun({ id: "b", at: "2026-01-09T12:00:00.000Z" }));
  assert.equal(both.runs[1].at, "2026-01-10T12:00:00.001Z");
  assert.deepEqual(mergeRuns(both, first).runs.map((run) => run.id), ["a", "b"]);
});

test("addRun stores the current fingerprint of the plan on the run", () => {
  const plan = addRun(samplePlan(), sampleRun({ fingerprint: "old" }));
  assert.equal(plan.runs[0].fingerprint, fingerprint(samplePlan()));
});

test("addRun adds at the end and keeps only the newest 50 runs", () => {
  let plan = samplePlan();
  for (let i = 0; i <= 50; i += 1) plan = addRun(plan, sampleRun({ id: undefined, note: `run ${i}` }));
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

// deleteRun

test("deleteRun removes the run and remembers its id", () => {
  const plan = { ...samplePlan(), runs: [sampleRun(), sampleRun({ id: "r2" })] };
  const before = structuredClone(plan);
  const result = deleteRun(plan, "r1");
  assert.deepEqual(result.runs.map((run) => run.id), ["r2"]);
  assert.deepEqual(result.deletedRuns, ["gone", "r1"]);
  assert.deepEqual(plan, before);
});

test("deleteRun returns the same plan for an unknown id", () => {
  const plan = { ...samplePlan(), runs: [sampleRun()] };
  assert.equal(deleteRun(plan, "unknown"), plan);
  assert.equal(deleteRun(plan, "gone"), plan);
});

test("deleteRun remembers only the last 200 ids", () => {
  const deletedRuns = Array.from({ length: 200 }, (_, i) => `d${i}`);
  const result = deleteRun({ ...samplePlan(), runs: [sampleRun()], deletedRuns }, "r1");
  assert.equal(result.deletedRuns.length, 200);
  assert.equal(result.deletedRuns[0], "d1");
  assert.equal(result.deletedRuns.at(-1), "r1");
});

// mergeRuns

// A run made at the given second of one day. Larger numbers are newer.
function runAt(id, second) {
  return sampleRun({ id, at: new Date(Date.UTC(2026, 0, 1) + second * 1000).toISOString() });
}
const copyWith = (runs, deletedRuns = []) => ({ ...samplePlan(), runs, deletedRuns });
const idsOf = (plan) => plan.runs.map((run) => run.id);

test("mergeRuns gives the same runs in both directions", () => {
  const many = (name, start) => Array.from({ length: 40 }, (_, i) => runAt(`${name}${i}`, start + i * 2));
  const pairs = {
    "different runs": [copyWith([runAt("a", 1), runAt("c", 3)]), copyWith([runAt("b", 2)])],
    "runs at the same time": [copyWith([runAt("b", 1)]), copyWith([runAt("a", 1), runAt("c", 1)])],
    "runs in the wrong order": [copyWith([runAt("c", 3), runAt("a", 1)]), copyWith([runAt("a", 1)])],
    "deleted in one copy": [copyWith([runAt("a", 1), runAt("b", 2)]), copyWith([runAt("b", 2)], ["a"])],
    "deleted in both copies": [copyWith([runAt("b", 2)], ["a"]), copyWith([runAt("a", 1)], ["b"])],
    "more than 50 runs": [copyWith(many("a", 0)), copyWith(many("b", 1), ["a39", "a38"])],
    "no runs": [copyWith([]), copyWith([])],
  };
  for (const [name, [one, two]] of Object.entries(pairs)) {
    const forward = mergeRuns(one, two);
    const back = mergeRuns(two, one);
    assert.deepEqual(forward.runs, back.runs, name);
    assert.deepEqual(forward.deletedRuns.toSorted(), back.deletedRuns.toSorted(), name);
    // Two open tabs must agree after one exchange. If not, they would save forever.
    assert.equal(mergeRuns(forward, back), forward, name);
    assert.equal(mergeRuns(back, forward), back, name);
  }
});

test("mergeRuns counts a local result once after reading either copy", () => {
  const local = normalizePlan(copyWith([{ ...runAt("local", 1), keptFrom: "original" }]));
  assert.equal(local.runs[0].keptFrom, "original");
  const original = copyWith([runAt("original", 3)]);
  const pending = copyWith([{ ...runAt("pending", 2), keptFrom: "original" }]);
  for (const [other, expected] of [[original, "original"], [pending, "local"]]) {
    const read = normalizePlan(other);
    for (const merged of [mergeRuns(local, read), mergeRuns(read, local)]) {
      assert.deepEqual(idsOf(normalizePlan(merged)), [expected]);
    }
  }
});

test("deleting the surviving result also removes its stale identical copy", () => {
  const kept = { ...runAt("kept", 3), keptFrom: "original" };
  const different = { ...kept, id: "different", note: "Show the graph" };
  const stale = copyWith([kept, different, runAt("unrelated", 4)]);
  for (const winner of [runAt("original", 5), { ...runAt("first", 2), keptFrom: "original" }]) {
    const saved = copyWith([winner]);
    for (const joined of [mergeRuns(stale, saved), mergeRuns(saved, stale)]) {
      const known = normalizePlan(joined);
      assert.equal(known.deletedCopies, undefined); // Nobody has deleted the rehearsal yet.
      assert.ok(idsOf(known).includes(winner.id));
      // While the screen is frozen for practice, another tab deletes the winner.
      const deleted = deleteRun(saved, winner.id);
      const after = mergeRuns(mergeRuns(stale, deleted), known);
      assert.deepEqual(idsOf(after), ["different", "unrelated"]);
      assert.equal(mergeRuns(after, stale), after);
    }
  }
});

test("a late save arriving after its deletion cannot revive the identical local result", () => {
  const local = copyWith([{ ...runAt("local", 1), keptFrom: "original" }]);
  const saved = copyWith([runAt("original", 2)]);
  const deleted = deleteRun(saved, "original");
  const late = mergeRuns(mergeRuns(local, deleted), saved);
  assert.deepEqual(late.runs, []);
  assert.equal(mergeRuns(late, local), late);
});

test("even a full deletion list remembers a duplicate without marking older runs as deleted", () => {
  const full = Array.from({ length: LIMITS.deletedRuns }, (_, i) => `deleted-${i}`);
  const local = copyWith([runAt("older", 0), { ...runAt("kept", 1), keptFrom: "original" }], full);
  const saved = copyWith([runAt("original", 2), ...Array.from({ length: 49 }, (_, i) => runAt(`r${i}`, i + 3))], full);
  for (const merged of [mergeRuns(local, saved), mergeRuns(saved, local)]) {
    assert.deepEqual(idsOf(merged), idsOf(saved));
    assert.deepEqual(merged.deletedRuns, [...full.slice(1), "kept"]);
    assert.equal(mergeRuns(merged, local), merged);
  }
});

test("mergeRuns keeps different notes, different times and separate rehearsals", () => {
  const local = { ...runAt("local", 1), keptFrom: "original" };
  const changes = copyWith([
    { ...local, id: "note", note: "Speak faster" },
    { ...local, id: "time", seconds: 91 },
    { ...local, id: "step", steps: [{ ...local.steps[0], actual: 41 }] },
    runAt("other", 1),
  ]);
  const original = copyWith([runAt("original", 1)]);
  for (const merged of [mergeRuns(original, changes), mergeRuns(changes, original)]) {
    assert.deepEqual(idsOf(merged), ["note", "original", "other", "step", "time"]);
  }
});

test("addRun counts the original only once if its result was kept locally", () => {
  const plan = addRun(samplePlan(), sampleRun({ id: "local", keptFrom: "r1" }));
  const read = normalizePlan(plan);
  assert.equal(addRun(read, sampleRun()), read);
});

test("deleting a kept result remembers the rehearsal without deleting a different result", () => {
  const local = { ...runAt("local", 1), keptFrom: "original" };
  const original = copyWith([{ ...runAt("original", 2), note: "A different note" }]);
  const deleted = normalizePlan(deleteRun(copyWith([local]), local.id));
  for (const merged of [mergeRuns(original, deleted), mergeRuns(deleted, original)]) {
    assert.deepEqual(merged.deletedCopies, { local: "original" });
    assert.deepEqual(merged.runs, original.runs);
    assert.equal(duplicatePlan(merged).deletedCopies, undefined);
    assert.equal(normalizePlan({ ...merged, deletedRuns: [] }).deletedCopies, undefined);
  }
});

test("only a confirmed deletion of the same kept result retires a local copy", () => {
  const result = { ...runAt("saved", 3), keptFrom: "first" };
  const local = copyWith([
    { ...result, id: "mine" },
    { ...result, id: "different", note: "Other" },
    runAt("another", 3),
  ]);
  const before = copyWith([result]);
  const dropped = copyWith([], ["saved"]);
  assert.equal(matchDeletedCopies(dropped, before, local), dropped); // Automatic deduplication.
  const deleted = deleteRun(before, "saved");
  assert.equal(matchDeletedCopies(deleted, copyWith([]), local), deleted); // No matching evidence.
  const after = matchDeletedCopies(deleted, before, local);
  assert.deepEqual(after.deletedRuns, ["saved", "mine"]);
  assert.deepEqual(after.deletedCopies, { saved: "first" });
  assert.deepEqual(idsOf(mergeRuns(after, local)), ["another", "different"]);
});

test("matching a deleted original preserves a separate rehearsal with the same notes and times", () => {
  const original = runAt("original", 1);
  const before = copyWith([original]);
  const local = copyWith([
    { ...original, id: "kept", keptFrom: original.id },
    { ...original, id: "separate" },
  ]);
  const after = matchDeletedCopies(deleteRun(before, original.id), before, local);
  assert.deepEqual(idsOf(mergeRuns(after, local)), ["separate"]);
});

test("mergeRuns removes a run that either copy deleted", () => {
  const withRun = copyWith([runAt("a", 1), runAt("b", 2)]);
  const withoutRun = deleteRun(withRun, "a");
  for (const merged of [mergeRuns(withRun, withoutRun), mergeRuns(withoutRun, withRun)]) {
    assert.deepEqual(idsOf(merged), ["b"]);
    assert.deepEqual(merged.deletedRuns, ["a"]);
  }
});

test("mergeRuns drops deleted runs before it cuts the list to 50", () => {
  const runs = Array.from({ length: 50 }, (_, i) => runAt(`r${i}`, i + 10));
  const merged = mergeRuns(copyWith(runs), copyWith([runAt("older", 1)], ["r49"]));
  assert.equal(merged.runs.length, 50);
  assert.equal(merged.runs[0].id, "older");
});

test("mergeRuns keeps everything else from the first plan and changes no input", () => {
  const one = { ...copyWith([runAt("a", 1)]), name: "Latest" };
  const two = { ...copyWith([runAt("b", 2)], ["x"]), name: "Old", questions: [] };
  const before = structuredClone([one, two]);
  const { runs, deletedRuns, ...rest } = mergeRuns(one, two);
  const { runs: _, deletedRuns: __, ...expected } = one;
  assert.deepEqual(rest, expected);
  assert.deepEqual([one, two], before);
});

test("full lists of deleted ids still remove runs, and two tabs still agree", () => {
  const ids = (name) => Array.from({ length: 200 }, (_, i) => `${name}${i}`);
  const one = copyWith([runAt("b5", 1), runAt("keep", 2)], ids("a"));
  const two = copyWith([runAt("a7", 1), runAt("keep", 2)], ids("b"));
  const forward = mergeRuns(one, two);
  const back = mergeRuns(two, one);
  assert.deepEqual(idsOf(forward), ["keep"]);
  assert.deepEqual(idsOf(back), ["keep"]);
  assert.equal(forward.deletedRuns.length, 200);
  // The id that just removed a run is news, so it must not be the one that is cut.
  assert.ok(forward.deletedRuns.includes("b5"));
  assert.ok(back.deletedRuns.includes("a7"));
  assert.equal(mergeRuns(forward, back), forward);
  assert.equal(mergeRuns(back, forward), back);
});

// duplicatePlan

test("duplicatePlan copies the content with new ids and no practice", () => {
  const plan = { ...samplePlan(), runs: [sampleRun()] };
  const before = structuredClone(plan);
  const copy = duplicatePlan(plan);
  assert.deepEqual(plan, before);
  assert.equal(copy.name, "Plant Pal copy");
  assert.deepEqual(copy.runs, []);
  assert.deepEqual(copy.deletedRuns, []);

  const entriesOf = (some) => [some, ...some.steps, ...some.submission.items, ...some.questions];
  const oldEntries = entriesOf(plan);
  entriesOf(copy).forEach((entry, i) => assert.notEqual(entry.id, oldEntries[i].id));
  assert.equal(fingerprint(copy), fingerprint(plan));
  assert.equal(copy.steps[0].notes, "Plants die");
  assert.equal(copy.submission.dueAt, plan.submission.dueAt);
  assert.equal(copy.submission.items[0].done, true);
  assert.equal(copy.questions[0].answer, "Busy people");
});

test("a change to the duplicate does not reach the original", () => {
  const plan = samplePlan();
  const copy = duplicatePlan(plan);
  copy.backup.trigger = "New";
  copy.steps[0].title = "New";
  copy.submission.items[0].text = "New";
  copy.questions[0].text = "New";
  assert.deepEqual(plan, samplePlan());
});

test("duplicatePlan keeps ` copy` on a long name and leaves an empty name empty", () => {
  const nameOf = (name) => duplicatePlan({ ...samplePlan(), name }).name;
  assert.equal(nameOf("a".repeat(80)), `${"a".repeat(75)} copy`);
  assert.equal(nameOf(`${"a".repeat(74)}🌱🌱🌱`), `${"a".repeat(74)} copy`);
  assert.equal(nameOf(""), "");
  assert.equal(nameOf("  "), "");
});

// Two copies of one plan

test("changedParts names the parts that people edited, but not runs, ids or spaces at the ends", () => {
  const plan = samplePlan();
  const other = { ...plan, id: "p2", name: ` ${plan.name} `, moment: "New", runs: [sampleRun()], backup: { trigger: "x", action: "y" } };
  assert.deepEqual(changedParts(plan, other), ["moment", "backup"]);
  assert.deepEqual(changedParts(plan, plan), []);
});

test("a plan with saved runs is not empty without reading all their details", () => {
  const plan = createPlan();
  plan.runs.push({ ...sampleRun(), get note() { assert.fail("Reading a rehearsal note to test for an empty plan"); } });
  assert.equal(isUntouched(plan), false);
});

test("editing one field does not clean every rehearsal step again", () => {
  const before = samplePlan();
  const steps = sampleRun().steps;
  let reads = 0;
  before.runs = [{ ...sampleRun(), get steps() { reads += 1; return steps; } }];
  const edit = stampEdits({ ...before, name: "New " }, before, 100);
  const joined = mergePlans(edit, before);
  assert.deepEqual(changedParts(joined, before), ["name"]);
  assert.equal(joined, edit);
  assert.equal(joined.name, "New ");
  assert.equal(reads, 0);
});

test("stampEdits sets the time of the parts that changed since the last save", () => {
  const saved = { ...samplePlan(), edited: { name: 5, moment: 900 } };
  const stamped = stampEdits({ ...saved, name: "New", moment: "New" }, saved, 100);
  assert.deepEqual(stamped.edited, { name: 100, moment: 901 }); // the clock went back, but the edit is still newer
  assert.deepEqual(stampEdits(saved, saved, 100).edited, saved.edited);
});

test("a step id with a slash can name a deletion and another step's edit at once", () => {
  const before = samplePlan();
  before.steps[1].id = "s1/title";
  const plan = stampEdits({ ...before, steps: [{ ...before.steps[0], title: "New" }] }, before, 100);
  assert.equal(plan.marks.times["steps/s1/title"], 100);
  assert.deepEqual(plan.marks.gone["steps/s1/title"], [100, 0, 0, 0, 0]);
  assert.deepEqual(cleanMarks(JSON.parse(JSON.stringify(plan.marks)), normalizePlan(plan)), plan.marks);
});

test("field times follow the new list order and omit edits at the base time", () => {
  const before = { ...samplePlan(), edited: { steps: 50 } };
  const steps = before.steps.toReversed().map(step => ({ ...step, title: "New" }));
  const { marks } = stampEdits({ ...before, steps }, before, 100);
  assert.deepEqual(Object.keys(marks.times), ["steps", "steps/s2/title", "steps/s1/title"]);
  assert.deepEqual(marks.base, { steps: 50 });
});

test("renaming keeps the latest order and field times even when both lists look the same", () => {
  const before = { ...samplePlan(), edited: { steps: 50 } };
  const steps = before.steps.toReversed().map(step => ({ ...step, title: "New" }));
  const early = stampEdits({ ...before, steps }, before, 100);
  const late = stampEdits({ ...before, steps }, before, 200);
  const saved = stampEdits({ ...early, name: "Garden" }, early, 300);
  assert.equal(saved.marks.times.steps, 100);
  assert.equal(saved.marks.times["steps/s1/title"], 100);
  for (const plan of [mergePlans(saved, late), mergePlans(late, saved)]) {
    assert.equal(plan.name, "Garden");
    assert.equal(plan.marks.times.steps, 200);
    assert.equal(plan.marks.times["steps/s1/title"], 200);
    assert.deepEqual(plan.marks.base, { steps: 50 });
  }
});

test("mergePlans keeps edits to different parts from both copies, in both directions", () => {
  const saved = samplePlan();
  const one = stampEdits({ ...saved, name: "From one" }, saved, 100);
  const two = stampEdits({ ...saved, moment: "From two" }, saved, 100);
  for (const merged of [mergePlans(one, two), mergePlans(two, one)]) {
    assert.deepEqual([merged.name, merged.moment], ["From one", "From two"]);
  }
});

// A tab where the user types does not show the newest copy yet. This is what that tab does when it saves.
const addEdits = (plan, before, newest, now) => mergePlans(stampEdits(plan, before, now, newest), newest);
/** A copy that another tab saved from the same start. */
const savedThere = (plan, before) => stampEdits(plan, before, 6);

test("an edit goes on top of another edit of the same part", () => {
  const before = { ...samplePlan(), edited: { steps: 5, backup: 5 } };
  const step = before.steps[0];
  const ours = structuredClone(before);
  ours.steps[0].title = "Ours";
  ours.backup.action = "Ours";
  const theirs = structuredClone(before);
  theirs.steps[0].notes = "Theirs";
  theirs.steps[1].title = "Theirs too";
  theirs.steps.push(createStep({ id: "new", title: "Added there" }));
  theirs.edited = { steps: 900, backup: 5 }; // only the steps are newer than what we saw
  const joined = addEdits(ours, before, theirs, 100);
  assert.deepEqual(joined.steps[0], { ...step, title: "Ours", notes: "Theirs" });
  assert.deepEqual(joined.steps.slice(1).map(({ title }) => title), ["Theirs too", "Added there"]);
  assert.deepEqual(joined.backup, ours.backup);
  assert.deepEqual(joined.edited, { steps: 901, backup: 100 });
  assert.equal(ours.steps[0].notes, step.notes); // the plan on the screen does not change
});

test("joining keeps deletions, but never drops an entry that the other side changed", () => {
  const steps = ["a", "b", "c", "d"].map((id) => createStep({ id, title: id }));
  const before = { ...samplePlan(), steps, edited: { steps: 5 } };
  const ours = { ...before, steps: [steps[2], { ...steps[3], title: "d ours" }, createStep({ id: "e", title: "e" })] }; // a and b deleted
  const theirs = savedThere({ ...before, steps: [steps[0], { ...steps[1], title: "b theirs" }, steps[2]] }, before); // d deleted
  assert.deepEqual(addEdits(ours, before, theirs, 100).steps.map(({ title }) => title), ["b theirs", "c", "d ours", "e"]);
});

test("joining never gives a plan without steps", () => {
  const steps = ["a", "b"].map((id) => createStep({ id, title: id }));
  const before = { ...samplePlan(), steps, edited: { steps: 5 } };
  const [ours, theirs] = [stampEdits({ ...before, steps: [steps[0]] }, before, 100), savedThere({ ...before, steps: [steps[1]] }, before)];
  const joined = mergePlans(ours, theirs);
  assert.deepEqual(joined.steps, [steps[0]]);
  assert.deepEqual(mergePlans(theirs, ours).steps, [steps[0]]);
  for (const old of [ours, theirs]) assert.equal(mergePlans(joined, old), joined); // a late copy does not delete it again
});

test("joining does not see a space at the end as an edit", () => {
  const typed = { ...samplePlan(), edited: { steps: 5 } };
  typed.steps[0].title += " ";
  const theirs = normalizePlan(typed);
  theirs.steps[1].title = "Theirs";
  const newest = savedThere(theirs, typed);
  const joined = addEdits({ ...typed, steps: typed.steps.slice(1) }, typed, newest, 100);
  assert.deepEqual(joined.steps.map(({ title }) => title), ["Theirs"]);
});

test("stepTimes compares only the last two good runs", () => {
  const plan = [[80, 80], [40, 50], [42, 52]].reduce((before, times) => practise(before, times), samplePlan());
  assert.deepEqual(stepTimes(plan).map(({ actual, runs }) => [actual, runs]), [[41, 2], [51, 2]]);
});

test("joining keeps our new order, and otherwise their order", () => {
  const steps = ["a", "b", "c"].map((id) => createStep({ id, title: id }));
  const before = { ...samplePlan(), steps, edited: { steps: 5 } };
  const [a, b, c] = steps;
  const theirs = savedThere({ ...before, steps: [a, { ...b, owner: "Theirs" }, c, createStep({ id: "d", title: "d" })] }, before);
  const moved = addEdits({ ...before, steps: [b, a, c] }, before, theirs, 100).steps;
  assert.deepEqual(moved.map(({ id }) => id), ["b", "a", "c", "d"]);
  assert.equal(moved[0].owner, "Theirs");
  const typed = { ...before, steps: [{ ...a, title: "Ours" }, b, c] };
  assert.deepEqual(addEdits(typed, before, savedThere({ ...before, steps: [c, b, a] }, before), 100).steps.map(({ title }) => title), ["c", "b", "Ours"]);
});

test("two full lists can join to a longer one, and nothing is cut", () => {
  const steps = Array.from({ length: LIMITS.steps }, (_, index) => createStep({ id: `s${index}`, title: `Step ${index}` }));
  const before = { ...samplePlan(), steps, edited: { steps: 5 } };
  const ours = { ...before, steps: [{ ...steps[0], title: "Ours" }, ...steps.slice(1)] };
  const theirs = savedThere({ ...before, steps: [...steps.slice(1), createStep({ id: "new", title: "Theirs" })] }, before);
  const titles = normalizePlan(addEdits(ours, before, theirs, 100)).steps.map(({ title }) => title);
  assert.equal(titles.length, LIMITS.steps + 1);
  assert.ok(titles.includes("Ours") && titles.includes("Theirs"));
});

test("mergePlans keeps a space at the end, because the user may be typing the next word", () => {
  const saved = { ...samplePlan(), name: "Plant", edited: { name: 5 } };
  const typing = { ...saved, name: "Plant " };
  assert.equal(mergePlans(typing, saved), typing);
  assert.equal(mergePlans(typing, { ...saved, edited: { name: 6 } }).name, "Plant ");
});

test("mergePlans takes the newest edit of the same part, and both copies agree on a tie", () => {
  const saved = samplePlan();
  const edit = (name, now) => stampEdits({ ...saved, name }, saved, now);
  assert.equal(mergePlans(edit("Old", 100), edit("New", 200)).name, "New");
  assert.equal(mergePlans(edit("New", 200), edit("Old", 100)).name, "New");
  assert.equal(mergePlans(edit("A", 100), edit("B", 100)).name, mergePlans(edit("B", 100), edit("A", 100)).name);
});

test("mergePlans returns the same plan if the other copy has nothing new, and joins the runs", () => {
  const plan = { ...samplePlan(), runs: [sampleRun()] };
  assert.equal(mergePlans(plan, samplePlan()), plan);
  assert.equal(mergePlans(samplePlan(), plan).runs.length, 1);
});

test("equal edit times use saved text order for numbers and keep spaces in the local field", () => {
  const before = samplePlan();
  const edit = (seconds, owner) => stampEdits({
    ...before, steps: [{ ...before.steps[0], seconds, owner }, before.steps[1]],
  }, before, 100);
  const one = edit(9, "Ana "), two = edit(10, "Ana");
  // The text "9" sorts after "10". Both tabs must make the same choice.
  for (const [ours, other] of [[one, two], [two, one]]) {
    const joined = mergePlans(ours, other);
    assert.equal(joined.steps[0].seconds, 9);
    assert.equal(joined.steps[0].owner, ours.steps[0].owner);
    assert.equal(joined.marks.times["steps/s1/owner"], undefined);
  }
});

test("mergePlans gives the same result for any order of three copies", () => {
  const saved = samplePlan();
  const copies = [
    stampEdits({ ...saved, name: "One", moment: "One" }, saved, 100),
    stampEdits({ ...saved, name: "Two", backup: { trigger: "Two", action: "" } }, saved, 150),
    stampEdits({ ...saved, moment: "Three", limitSeconds: 60 }, saved, 100),
  ];
  const results = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]
    .map((order) => order.map((index) => copies[index]).reduce(mergePlans));
  for (const result of results) assert.deepEqual(changedParts(result, results[0]), []);
});

test("a deleted entry stays deleted, unless the other side has an edit that the user did not see", () => {
  const before = { ...samplePlan(), edited: { steps: 50 } };
  const typed = stampEdits({ ...before, steps: [{ ...before.steps[0], title: "New" }, before.steps[1]] }, before, 60);
  const unseen = stampEdits({ ...before, steps: [{ ...before.steps[0], notes: "Not seen" }, before.steps[1]] }, before, 55);
  const deleted = stampEdits({ ...typed, steps: typed.steps.slice(1) }, typed, 70);
  assert.deepEqual(mergePlans(deleted, typed), deleted);
  assert.deepEqual(mergePlans(typed, deleted).steps.map(({ id }) => id), ["s2"]);
  // The text that nobody saw is older than the title that the user saw, but it is still not lost.
  for (const joined of [mergePlans(deleted, unseen), mergePlans(unseen, deleted)]) {
    assert.deepEqual(joined.steps.map(({ id, notes }) => [id, notes]).sort(), [["s1", "Not seen"], ["s2", ""]]);
  }
  // Undo is a new edit, so an old copy does not delete the step again.
  const back = stampEdits({ ...deleted, steps: typed.steps }, deleted, 80);
  assert.equal(mergePlans(back, deleted), back);
  assert.deepEqual(mergePlans(deleted, back).steps, typed.steps);
});

test("a newer copy without marks wins as a whole part, because it comes from a file or an older version", () => {
  const before = { ...samplePlan(), edited: { steps: 50, backup: 50 } };
  const ours = stampEdits({ ...before, steps: before.steps.slice(0, 1), backup: { trigger: "Ours", action: "" } }, before, 100);
  const file = { ...before, name: "File", steps: [{ ...before.steps[0], owner: "File" }], edited: { name: 9, steps: 200, backup: 60 } };
  for (const joined of [mergePlans(ours, file), mergePlans(file, ours)]) {
    assert.deepEqual([joined.name, joined.steps, joined.backup], ["File", file.steps, ours.backup]);
    assert.deepEqual(joined.edited, { name: 9, backup: 100, steps: 200 });
  }
  assert.equal("marks" in mergePlans(before, file), false);
});

test("the marks do not grow forever, and broken marks cannot harm a plan", () => {
  let plan = stampEdits({ ...samplePlan(), questions: [] }, samplePlan(), 100);
  for (let time = 101; time < 400; time += 2) {
    const more = stampEdits({ ...plan, questions: [createQuestion({ text: "x" })] }, plan, time);
    plan = stampEdits({ ...more, questions: [] }, more, time + 1);
  }
  assert.equal(Object.keys(plan.marks.gone).length, 100);
  assert.deepEqual(cleanMarks(JSON.parse(JSON.stringify(plan.marks)), normalizePlan(plan)), plan.marks);

  // Two tabs with other deletions still agree, so they do not save forever.
  const [step, ...rest] = samplePlan().steps;
  const other = stampEdits({ ...samplePlan(), steps: rest }, samplePlan(), 250);
  const [one, two] = [mergePlans(plan, other), mergePlans(other, plan)];
  assert.ok(one.marks.gone[`steps/${step.id}`] && Object.keys(one.marks.gone).length === 100);
  assert.deepEqual([mergePlans(one, two), mergePlans(two, one)], [one, two]);
  assert.deepEqual(one.marks, two.marks);

  const clean = normalizePlan(samplePlan());
  const none = { base: { name: 5 }, times: {}, gone: {} };
  for (const bad of [undefined, null, [], "text"]) assert.deepEqual(cleanMarks(bad, clean), none);
  const bad = JSON.parse(`{ "base": { "name": 5, "other": 5 }, "times": { "moment": "7", "steps/s1/title": -1, "steps/other/title": 9, "__proto__": 9 },
    "gone": { "steps/s9": [1, 2], "other/s9": [1, 1, 1, 1, 1], "steps/": [1, 1, 1, 1, 1], "steps/s8": [1, "1", 1, 1, 1], "__proto__": [1, 1, 1, 1, 1] } }`);
  assert.deepEqual(cleanMarks(bad, clean), none);
});

// A longer test: JOIN_CASES=5000 node --test test/plan.test.js
test("three copies with random edits join to the same steps in each order, and then come to rest", () => {
  let state = 77;
  const random = (count) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 2 ** 32 * count);
  };
  for (let round = 0; round < Number(process.env.JOIN_CASES ?? 50); round += 1) {
    const steps = ["a", "b", "c"].slice(0, 2 + random(2)).map((id) => createStep({ id, title: id }));
    const start = { ...samplePlan(), steps };
    const copies = [1, 2, 3].map((name) => {
      let copy = start;
      for (let count = 1 + random(2); count > 0; count -= 1) {
        const index = random(copy.steps.length);
        const others = copy.steps.filter((_, other) => other !== index);
        const next = [
          () => (others.length > 0 ? others : copy.steps),
          () => [...copy.steps, createStep({ id: `new${name}${count}` })],
          () => copy.steps.with(index, { ...copy.steps[index], [["title", "owner", "notes"][random(3)]]: `Text ${name}${count}` }),
          () => [copy.steps[index], ...others],
        ][random(4)]();
        copy = stampEdits({ ...copy, steps: next }, copy, 100 + random(6));
      }
      return copy;
    });
    const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    const joined = orders.map((order) => order.map((index) => copies[index]).reduce(mergePlans));
    const message = `Round ${round}: ${JSON.stringify(copies.map((copy) => copy.steps.map(({ id }) => id)))}`;
    const idsIn = (plan) => plan.steps.map(({ id }) => id).sort().join();
    // If all steps were deleted, one of them stays, and that can be another one until the next exchange.
    const isOnlyOne = joined.every((plan) => plan.steps.length === 1);
    for (const plan of joined) assert.ok(isOnlyOne || idsIn(plan) === idsIn(joined[0]), message);
    // The order of new steps, and an old text in a step that came back, can still differ. After one exchange the
    // steps are the same everywhere. The time of the whole part can need one more.
    const exchange = (plans) => plans.map((plan) => plans.reduce(mergePlans, plan));
    const once = exchange(joined);
    for (const plan of once) assert.deepEqual(plan.steps, once[0].steps, message);
    const last = exchange(once);
    for (const plan of last) for (const other of last) assert.equal(mergePlans(plan, other), plan, message);
  }
});

test("normalizePlan keeps only real edit times", () => {
  const edited = { name: 5, moment: "7", steps: -1, backup: 1.5, limitSeconds: Infinity, runs: 5, other: 5 };
  assert.deepEqual(normalizePlan({ ...samplePlan(), edited }).edited, { name: 5 });
  for (const bad of [undefined, null, "text", []]) assert.deepEqual(normalizePlan({ ...samplePlan(), edited: bad }).edited, {});
});

// stepTimes and useActualTimes

// Adds one run of the current version with these seconds for each step.
function practise(plan, actual, outcome = "worked") {
  const steps = plan.steps.map((step, i) => ({
    title: step.title, owner: step.owner, planned: step.seconds, actual: actual[i],
  }));
  return addRun(plan, sampleRun({ id: undefined, outcome, steps }));
}

test("stepTimes gives null when there are no runs", () => {
  assert.deepEqual(stepTimes(samplePlan()), [
    { planned: 30, actual: null, runs: 0 },
    { planned: 60, actual: null, runs: 0 },
  ]);
});

test("stepTimes uses the average of good runs of this version", () => {
  let plan = samplePlan();
  plan = practise(plan, [40, 50]);
  plan = practise(plan, [45, 52]);
  plan = practise(plan, [90, 90], "broke"); // the backup took over, so these are not demo times
  plan = practise(plan, [900, 900], "drill");
  plan = { ...plan, runs: [...plan.runs, sampleRun()] }; // another version
  assert.deepEqual(stepTimes(plan), [
    { planned: 30, actual: 43, runs: 2 }, // 42.5, rounded
    { planned: 60, actual: 51, runs: 2 },
  ]);
});

test("stepTimes ignores an imported run with missing step times", () => {
  const plan = practise(practise(samplePlan(), [40, 50]), [20, 70]);
  plan.runs[0].steps.pop();
  assert.deepEqual(stepTimes(plan), [
    { planned: 30, actual: 20, runs: 1 },
    { planned: 60, actual: 70, runs: 1 },
  ]);
});

test("useActualTimes rounds up to 5 seconds and holds the limits", () => {
  const secondsAfter = (...actual) => useActualTimes(practise(samplePlan(), actual)).steps.map((step) => step.seconds);
  assert.deepEqual(secondsAfter(41, 45), [45, 45]);
  assert.deepEqual(secondsAfter(3, 2000), [5, 900]);
});

test("useActualTimes changes only the step times, and only in a new plan", () => {
  const plan = practise(samplePlan(), [41, 45]);
  const before = structuredClone(plan);
  const result = useActualTimes(plan);
  assert.deepEqual(plan, before);
  assert.equal(result.steps[0].title, "Show the problem");
  assert.equal(result.steps[0].notes, "Plants die");
  assert.equal(result.runs, plan.runs);
});

test("useActualTimes keeps the plan when there is nothing to use", () => {
  const plan = samplePlan();
  assert.equal(useActualTimes(plan), plan);
  const onlyDrill = practise(plan, [10, 10], "drill");
  assert.equal(useActualTimes(onlyDrill), onlyDrill);
  // A run without all the steps teaches nothing.
  const half = practise(plan, [41, 45]);
  half.runs[0].steps.pop();
  assert.equal(useActualTimes(half), half);
});

test("parseTime reads times the way people write them", () => {
  for (const [text, seconds] of [["45", 45], ["1:20", 80], [" 90 s ", 90], ["2 min", 120], ["1m 30s", 90], [75, 75]]) {
    assert.equal(parseTime(text), seconds, String(text));
  }
  for (const [text, seconds] of [["3", 180], ["2:30", 150], ["2.5", 150], ["2,5", 150], ["150 s", 150], ["0:45", 45]]) {
    assert.equal(parseTime(text, 60), seconds, text);
  }
  for (const text of ["", "2:", "2:3", "1:75", "soon", "-5", "1e3", null, undefined, {}]) {
    assert.ok(Number.isNaN(parseTime(text)), String(text));
  }
});

// Decisions about the runs of an older version

const code = (number) => String(number).padStart(16, "0");
const decision = (from, to, at, kept = true) => ({ from: code(from), to: code(to), at, kept });

test("addRun saves what the team practised, and reading it cleans it", () => {
  const plan = samplePlan();
  const [run] = addRun({ ...plan, moment: "Later" }, sampleRun(), plan).runs;
  const practised = { moment: plan.moment, limitSeconds: 180, backup: plan.backup, stepIds: ["s1", "s2"] };
  assert.deepEqual(run.practised, practised);
  const read = (value) => normalizePlan({ ...plan, runs: [{ ...run, practised: value }] }).runs[0];
  assert.deepEqual(read(practised), run);
  for (const bad of [undefined, null, "text", []]) assert.equal("practised" in read(bad), false);
  const bad = { moment: 5, limitSeconds: "9", backup: null, stepIds: ["", 5, "s1", "x".repeat(81), ...Array(30).fill("s")], extra: 1 };
  const clean = { moment: "", limitSeconds: 0, backup: { trigger: "", action: "" }, stepIds: ["s1", ...Array(23).fill("s")] };
  assert.deepEqual(read(bad).practised, clean);
  assert.equal(read({ ...practised, moment: "x".repeat(500) }).practised.moment.length, 400);
});

test("normalizePlan drops decisions that are not real, and keeps the newest 50", () => {
  const read = (keptRuns) => normalizePlan({ ...samplePlan(), keptRuns }).keptRuns;
  const good = decision(1, 2, 5);
  const bad = [null, "text", decision(1, 1, 5), decision(1, 2, 0), decision(1, 2, "5"), decision(1, 2, Number.MAX_SAFE_INTEGER),
    { ...good, from: "abc" }, { ...good, to: ["0000000000000002"] }, { ...good, from: `${good.from}\n` }];
  assert.deepEqual(read([...bad, { ...good, extra: 1 }]), [good]);
  assert.deepEqual(read([{ ...good, kept: "yes" }]), [{ ...good, kept: false }]);
  assert.deepEqual(read([decision(1, 2, 5, false), decision(1, 2, 7), decision(1, 2, 6, false)]), [decision(1, 2, 7)]);
  for (const value of [undefined, null, "text", {}]) assert.deepEqual(read(value), []);
  const many = read(Array.from({ length: 60 }, (_, index) => decision(1, index + 2, index + 1)));
  assert.deepEqual([many.length, many[0].at, many.at(-1).at], [50, 11, 60]);
});

test("a version brings the versions that the team kept for it, also in a circle", () => {
  const plan = { ...samplePlan(), keptRuns: [decision(1, 2, 1), decision(2, 3, 2), decision(3, 1, 3), decision(4, 3, 4, false)] };
  for (const version of [1, 2, 3]) assert.deepEqual([...versionsFor(plan, code(version))].sort(), [1, 2, 3].map(code));
  assert.deepEqual([...versionsFor(plan, code(4))], [code(4)]);
});

test("two copies join their decisions in the same way in both orders, and then nothing is new", () => {
  const full = Array.from({ length: 50 }, (_, index) => decision(9, index + 10, index + 100));
  const one = { ...samplePlan(), keptRuns: [decision(3, 2, 6), decision(1, 2, 7, false)] };
  const cases = [
    [one, { ...one, keptRuns: [decision(1, 2, 5), decision(4, 2, 6)] }],
    [one, { ...one, keptRuns: [decision(1, 2, 7)] }], // The same time: "no" wins.
    [one, { ...one, keptRuns: full }],
  ];
  for (const [ours, theirs] of cases) {
    const joined = mergePlans(ours, theirs);
    assert.deepEqual(mergePlans(theirs, ours).keptRuns, joined.keptRuns);
    assert.equal(mergePlans(joined, theirs), joined);
    assert.equal(mergePlans(joined, ours), joined);
    assert.equal(versionsFor(joined, code(2)).has(code(1)), false);
  }
  const later = keepRuns(one, { from: code(1), to: code(2) }, true, 1);
  assert.equal(later.keptRuns.at(-1).at, 8); // later than the decision before, also if the clock went back
  assert.deepEqual(duplicatePlan(later).keptRuns, []);
});
