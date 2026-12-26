// These tests check the rules for src/share.js in docs/how-it-works.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIMITS, PlanError, createItem, createPlan, createQuestion, createStep, normalizePlan } from "../src/plan.js";
import { forTeam, fromFile, fromLink, toFile, toLink, toText } from "../src/share.js";

function samplePlan() {
  return {
    version: 1,
    id: "p1",
    name: "Plant Pal",
    moment: "The plant asks for water",
    limitSeconds: 180,
    backup: { trigger: "The sensor is offline", action: "Play the video" },
    steps: [
      { id: "s1", title: "Show the problem", owner: "Ana", seconds: 30, notes: "Private notes" },
      { id: "s2", title: "Show the plant", owner: "Ben", seconds: 60, notes: "" },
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
    deletedRuns: ["r0"],
    keptRuns: [],
    submission: { dueAt: "2026-01-11T12:00:00.000Z", items: [] },
    questions: [{ id: "q1", text: "Who is it for?", answer: "Private answer", owner: "Ben" }],
    edited: { name: 5 },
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

test("toText shows the time limit and the time of each step as m:ss", () => {
  const plan = { ...samplePlan(), limitSeconds: 240 };
  plan.steps[1].seconds = 75;
  assert.match(toText(plan), /limit: 4:00/);
  assert.match(toText(plan), /Show the plant \(Ben, 1:15\)/);
});

test("toText lists the written submission items with their owners", () => {
  const plan = samplePlan();
  plan.submission.items = [
    createItem({ text: "Record\nthe video", owner: "Ana", done: true }),
    createItem({ text: "Share the code" }),
    createItem({ text: "  ", owner: "Nobody" }),
  ];
  const lines = toText(plan).split("\n").filter((line) => line.startsWith("- ["));
  assert.deepEqual(lines, [
    "- [x] Record the video (Ana)",
    "- [ ] Share the code (no owner yet)",
  ]);
  assert.ok(!toText(samplePlan()).includes("- ["));
});

test("toText shows the speaker notes under their step, on one line", () => {
  const plan = samplePlan();
  plan.steps[0].notes = "Hold up\nthe plant";
  plan.steps[1].notes = " \n ";
  const lines = toText(plan).split("\n");
  const first = lines.indexOf("1. Show the problem (Ana, 0:30)");
  assert.deepEqual(lines.slice(first, first + 3), [
    "1. Show the problem (Ana, 0:30)",
    "   - Notes: Hold up the plant",
    "2. Show the plant (Ben, 1:00)",
  ]);
  assert.equal(lines.filter((line) => line.includes("Notes:")).length, 1);
});

test("toText shows the submission deadline with its time zone, also when the list is empty", () => {
  const plan = samplePlan();
  plan.submission.dueAt = "2026-07-15T12:34:00.000Z"; // every time zone is in the year 2026 then
  const line = toText(plan).split("\n").find((text) => text.startsWith("Submission deadline: "));
  const zone = new Intl.DateTimeFormat([], { timeZoneName: "short" })
    .formatToParts(new Date(plan.submission.dueAt)).find((part) => part.type === "timeZoneName").value;
  assert.match(line, /2026/);
  assert.ok(line.includes(zone), line);
  plan.submission.dueAt = "";
  assert.ok(!toText(plan).includes("deadline"));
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

test("toText does not include practice runs or questions", () => {
  assert.doesNotMatch(toText(samplePlan()), /Private (Presenter|note\b|answer)|Who is it for/);
});

test("toFile returns formatted JSON", () => {
  const text = toFile(samplePlan());
  assert.deepEqual(JSON.parse(text), samplePlan());
  assert.ok(text.includes("\n"));
});

test("a plan is the same after toFile and fromFile", () => {
  assert.deepEqual(fromFile(toFile(samplePlan())), samplePlan());
});

test("saving and reopening a plan preserves Arabic names and diacritics", () => {
  const plan = samplePlan();
  plan.name = "صديق النبات";
  plan.steps[0].owner = "مُنى";
  plan.steps[1].owner = "ياسر";
  plan.runs[0].presenter = "لَيْلى";

  assert.deepEqual(fromFile(toFile(plan)), plan);
});

test("fromFile throws PlanError when the text is not a plan", () => {
  for (const text of ["", "hello", '{"version": 1,', "null", '{"version": 2, "steps": []}']) {
    assert.throws(() => fromFile(text), PlanError);
  }
});

// Links

const BASE = "https://example.com/app/?theme=dark";
const hashOf = (link) => link.slice(link.indexOf("#"));
const linkWith = (text) => `#plan=${Buffer.from(text).toString("base64url")}`;

test("a plan opens again from its link, without the private parts", () => {
  const expected = samplePlan();
  expected.runs = [];
  expected.deletedRuns = [];
  expected.edited = {};
  expected.questions[0].answer = "";
  const plan = samplePlan();
  assert.deepEqual(fromLink(hashOf(toLink(plan, BASE))), expected);
  assert.deepEqual(plan, samplePlan()); // the plan did not change
});

test("a link for the team has the demo, and leaves the notes, questions and submission here", () => {
  const plan = samplePlan(), copy = fromLink(hashOf(toLink(forTeam(plan), BASE)));
  const demo = ({ name, moment, limitSeconds, backup, steps }) => ({ name, moment, limitSeconds, backup, steps: steps.map(({ title, owner, seconds }) => ({ title, owner, seconds })) });
  assert.deepEqual(demo(copy), demo(plan));
  assert.ok(copy.steps.every((step) => step.notes === "") && plan.steps.some((step) => step.notes));
  assert.deepEqual([copy.questions, copy.submission], [[], { dueAt: "", items: [] }]);
  assert.deepEqual(plan, samplePlan());
});

test("the private parts are not anywhere in the link", () => {
  const plan = { ...samplePlan(), deletedCopies: { r0: "private-rehearsal" } };
  const data = hashOf(toLink(plan, BASE)).slice("#plan=".length);
  const json = Buffer.from(data, "base64url").toString();
  assert.doesNotMatch(json, /deletedCopies|private-rehearsal/);
  assert.doesNotMatch(json, /Private Presenter|Private note"|Private answer|"r0"|"r1"/);
});

test("a file and a link never carry the marks, also if a caller gives them", () => {
  const plan = { ...samplePlan(), marks: { base: {}, times: { name: 5 }, gone: {} } };
  assert.equal(toFile(plan), toFile(samplePlan()));
  assert.equal(toLink(plan, BASE), toLink(samplePlan(), BASE));
});

test("a file does not keep edit times that are more than a day in the future", () => {
  const edited = { name: Date.now() + 3_600_000, moment: Date.now() + 2 * 86_400_000, steps: Number.MAX_SAFE_INTEGER };
  assert.deepEqual(fromFile(toFile({ ...samplePlan(), edited })).edited, { name: edited.name });
});

test("toLink replaces an old # part and keeps the rest of the address", () => {
  const link = toLink(samplePlan(), BASE);
  assert.ok(link.startsWith(`${BASE}#plan=`));
  assert.equal(toLink(samplePlan(), `${BASE}#plan=old#more`), link);
});

test("a link keeps every language and emoji, and uses only safe characters", () => {
  // Names of different lengths, so that base64 needs 0, 1 and 2 padding characters.
  for (const name of ["a", "ab", "abc", "植物の友", "نبتة", "🌱👩🏽‍💻", "ÿþ~?>", 'quote " \\ </script>']) {
    const link = toLink({ ...samplePlan(), name }, BASE);
    assert.match(hashOf(link), /^#plan=[A-Za-z0-9_-]+$/, name);
    assert.equal(fromLink(hashOf(link)).name, name);
  }
});

test("half an emoji in a field does not break the link", () => {
  const link = toLink({ ...samplePlan(), name: "Pal \ud83c" }, BASE);
  assert.equal(fromLink(hashOf(link)).name, "Pal");
});

test("a link that holds practice runs or answers does not bring them in", () => {
  const plan = fromLink(linkWith(JSON.stringify(samplePlan())));
  assert.deepEqual(plan.runs, []);
  assert.deepEqual(plan.deletedRuns, []);
  assert.equal(plan.questions[0].answer, "");
});

test("a file keeps the decisions about the runs and what the team practised, and a link does not", () => {
  const practised = { moment: "Private moment", limitSeconds: 180, backup: { trigger: "", action: "" }, stepIds: ["s1"] };
  const keptRuns = [{ from: "0123456789abcdef", to: "fedcba9876543210", at: 5, kept: true }];
  const plan = { ...samplePlan(), keptRuns };
  plan.runs[0].practised = practised;
  assert.deepEqual(fromFile(toFile(plan)), plan);
  for (const hash of [hashOf(toLink(plan, BASE)), linkWith(JSON.stringify(plan))]) {
    const opened = fromLink(hash);
    assert.deepEqual([opened.runs, opened.keptRuns], [[], []]);
  }
  assert.doesNotMatch(Buffer.from(hashOf(toLink(plan, BASE)).slice("#plan=".length), "base64url").toString(), /Private moment|0123456789abcdef/);
});

test("fromLink returns null when the hash is not a plan link", () => {
  for (const hash of ["", "#", "#help", "#plan", "#plans=abc", "plan=abc", "#x#plan=abc"]) {
    assert.equal(fromLink(hash), null, hash);
  }
});

test("fromLink throws PlanError when the data is broken", () => {
  const good = hashOf(toLink(samplePlan(), BASE));
  const broken = {
    empty: "#plan=",
    "not base64": "#plan=%%%",
    "cut short": good.slice(0, -10),
    "not UTF-8": `#plan=${Buffer.from([0xff, 0xfe, 0x7b]).toString("base64url")}`,
    "not JSON": linkWith("hello"),
    "not a plan": linkWith("[]"),
    "another version": linkWith('{"version":2,"steps":[]}'),
  };
  for (const [name, hash] of Object.entries(broken)) assert.throws(() => fromLink(hash), PlanError, name);
});

test("fromLink accepts 100,000 characters and refuses one more", () => {
  // Spaces after the JSON are allowed, so we can make data of any length.
  const json = JSON.stringify(createPlan());
  const longest = linkWith(json.padEnd(75000));
  assert.equal(longest.length, "#plan=".length + 100000);
  assert.ok(fromLink(longest));
  assert.throws(() => fromLink(linkWith(json.padEnd(75001))), PlanError);
});

test("toLink refuses a plan that fromLink would refuse, and says to use a file", () => {
  // Most Japanese characters take three bytes, so this plan has fewer letters than the limit.
  const text = "植".repeat(LIMITS.longText);
  const planWith = (count) => ({
    ...createPlan(),
    questions: Array.from({ length: LIMITS.questions }, () => createQuestion({ text })),
    submission: { dueAt: "", items: Array.from({ length: count }, () => createItem({ text })) },
    steps: Array.from({ length: LIMITS.steps }, () => createStep({ title: text, notes: text })),
  });
  assert.ok(fromLink(hashOf(toLink(planWith(0), BASE))));
  assert.throws(() => toLink(planWith(LIMITS.items), BASE), (error) =>
    error instanceof PlanError && /file/.test(error.message));
});

test("toLink and fromLink have the same limit", () => {
  const plan = { ...createPlan(), moment: "" };
  const spare = 75000 - Buffer.from(hashOf(toLink(plan, BASE)).slice("#plan=".length), "base64url").length;
  const longest = toLink({ ...plan, moment: "a".repeat(spare) }, BASE);
  assert.equal(hashOf(longest).length, "#plan=".length + 100000);
  assert.ok(fromLink(hashOf(longest)));
  assert.throws(() => toLink({ ...plan, moment: "a".repeat(spare + 1) }, BASE), PlanError);
});

test("the largest plan in plain letters fits in a link", () => {
  const short = "a".repeat(LIMITS.shortText);
  const long = "a".repeat(LIMITS.longText);
  const fill = (count, create) => Array.from({ length: count }, create);
  const plan = normalizePlan({
    ...createPlan(),
    name: short,
    moment: long,
    backup: { trigger: long, action: long },
    steps: fill(LIMITS.steps, () => createStep({ title: long, owner: short, notes: long })),
    submission: { dueAt: "", items: fill(LIMITS.items, () => createItem({ text: long, owner: short })) },
    questions: fill(LIMITS.questions, () => createQuestion({ text: long, owner: short })),
  });
  assert.deepEqual(fromLink(hashOf(toLink(plan, BASE))), plan);
});
