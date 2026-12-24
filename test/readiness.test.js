// These tests check the rules for src/readiness.js in docs/how-it-works.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addRun, createPlan } from "../src/plan.js";
import { MIN_BACKUP_SECONDS, checkReadiness, goodRunStreak, isFullRun } from "../src/readiness.js";

// A complete plan with no practice runs yet. The planned total is 90 seconds.
function samplePlan() {
  return {
    version: 1,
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

// Adds one run for each outcome, oldest first. addRun sets the fingerprint.
function practise(plan, outcomes, seconds = 100) {
  for (const outcome of outcomes) {
    plan = addRun(plan, {
      at: "2026-01-10T10:00:00.000Z",
      presenter: "Ana",
      outcome,
      seconds,
      steps: plan.steps.map(({ title, owner, seconds: planned }) => ({ title, owner, planned, actual: 30 })),
      note: "",
    });
  }
  return plan;
}

// Any change to the moment makes a new version of the demo.
function changeDemo(plan) {
  return { ...plan, moment: "A different moment" };
}

function getCheck(plan, id) {
  return checkReadiness(plan).checks.find((check) => check.id === id);
}

test("the checks come back in the order of the spec", () => {
  const ids = checkReadiness(samplePlan()).checks.map((check) => check.id);
  assert.deepEqual(ids, ["moment", "steps", "time", "backup", "drill", "runs"]);
});

test("a complete plan with a drill and two good runs is ready", () => {
  const result = checkReadiness(practise(samplePlan(), ["drill", "worked", "worked"]));
  assert.equal(result.ready, true);
  assert.ok(result.checks.every((check) => check.ok && !check.stale));
});

test("one failed check means the demo is not ready", () => {
  const plan = practise({ ...samplePlan(), moment: "" }, ["drill", "worked", "worked"]);
  const result = checkReadiness(plan);
  const failed = result.checks.filter((check) => !check.ok).map((check) => check.id);
  assert.deepEqual(failed, ["moment"]);
  assert.equal(result.ready, false);
});

test("the steps check fails when one step has no title or no owner", () => {
  const noTitle = samplePlan();
  noTitle.steps[1].title = "";
  const noOwner = samplePlan();
  noOwner.steps[1].owner = "";
  assert.equal(getCheck(samplePlan(), "steps").ok, true);
  assert.equal(getCheck(noTitle, "steps").ok, false);
  assert.equal(getCheck(noOwner, "steps").ok, false);
});

test("the time check fails until every step has a title", () => {
  const plan = samplePlan();
  const steps = [{ ...plan.steps[0], title: " " }, ...plan.steps.slice(1)];
  assert.equal(getCheck({ ...plan, steps }, "time").ok, false);
  assert.equal(getCheck(createPlan(), "time").ok, false);
});

test("the time check passes at the time limit and fails above it", () => {
  assert.equal(getCheck({ ...samplePlan(), limitSeconds: 90 }, "time").ok, true);
  assert.equal(getCheck({ ...samplePlan(), limitSeconds: 89 }, "time").ok, false);
});

test("the backup check needs both the trigger and the action", () => {
  const withBackup = (trigger, action) => ({ ...samplePlan(), backup: { trigger, action } });
  assert.equal(getCheck(withBackup("Offline", "Play the video"), "backup").ok, true);
  assert.equal(getCheck(withBackup("Offline", ""), "backup").ok, false);
  assert.equal(getCheck(withBackup("", "Play the video"), "backup").ok, false);
});

// The drill check

test("the drill check needs a drill or a broken run", () => {
  const drillAfter = (...outcomes) => getCheck(practise(samplePlan(), outcomes), "drill");
  assert.deepEqual(drillAfter("worked", "worked"), { id: "drill", ok: false, stale: false });
  assert.equal(drillAfter("drill").ok, true);
  assert.equal(drillAfter("broke").ok, true);
});

test("the drill check is stale when the demo changed after the drill", () => {
  const plan = changeDemo(practise(samplePlan(), ["drill"]));
  assert.deepEqual(getCheck(plan, "drill"), { id: "drill", ok: false, stale: true });
});

test("using the backup for less than 10 seconds does not count", () => {
  assert.equal(MIN_BACKUP_SECONDS, 10);
  for (const outcome of ["drill", "broke"]) {
    assert.equal(getCheck(practise(samplePlan(), [outcome], 10), "drill").ok, true, outcome);
    const short = practise(samplePlan(), [outcome], 9);
    assert.deepEqual(getCheck(short, "drill"), { id: "drill", ok: false, stale: false }, outcome);
    assert.equal(getCheck(changeDemo(short), "drill").stale, false, outcome);
  }
});

// The runs check

test("the runs check needs two good live runs", () => {
  assert.equal(getCheck(samplePlan(), "runs").ok, false);
  assert.equal(getCheck(practise(samplePlan(), ["worked"]), "runs").ok, false);
  assert.equal(getCheck(practise(samplePlan(), ["worked", "worked"]), "runs").ok, true);
});

test("the runs check looks only at the last two live runs", () => {
  const okAfter = (...outcomes) => getCheck(practise(samplePlan(), outcomes), "runs").ok;
  assert.equal(okAfter("broke", "worked", "worked"), true);
  assert.equal(okAfter("worked", "worked", "broke"), false);
  assert.equal(okAfter("worked", "broke", "worked"), false);
});

test("the runs check skips drills", () => {
  const plan = practise(samplePlan(), ["worked", "drill", "worked", "drill"]);
  assert.equal(getCheck(plan, "runs").ok, true);
});

test("a run that ends exactly at the time limit is good, and one second more is not", () => {
  const exact = practise(samplePlan(), ["worked", "worked"], 180);
  const tooLong = practise(samplePlan(), ["worked", "worked"], 181);
  assert.equal(getCheck(exact, "runs").ok, true);
  assert.equal(getCheck(tooLong, "runs").ok, false);
  assert.equal(goodRunStreak(exact), 2);
  assert.equal(goodRunStreak(tooLong), 0);
});

test("the runs check is stale when good runs came before a change", () => {
  const stale = { id: "runs", ok: false, stale: true };
  const twoBefore = changeDemo(practise(samplePlan(), ["worked", "worked"]));
  const oneBefore = changeDemo(practise(samplePlan(), ["worked"]));
  assert.deepEqual(getCheck(twoBefore, "runs"), stale);
  assert.deepEqual(getCheck(practise(oneBefore, ["worked"]), "runs"), stale);
});

test("the runs check is not stale when the new version has a broken run", () => {
  const changed = changeDemo(practise(samplePlan(), ["worked", "worked"]));
  const plan = practise(changed, ["broke"]);
  assert.deepEqual(getCheck(plan, "runs"), { id: "runs", ok: false, stale: false });
});

test("the runs check is not stale when old runs are too long for a new time limit", () => {
  const plan = { ...practise(samplePlan(), ["worked", "worked"], 150), limitSeconds: 120 };
  assert.deepEqual(getCheck(plan, "runs"), { id: "runs", ok: false, stale: false });
});

test("stale is always false on the first four checks", () => {
  const ready = practise(samplePlan(), ["drill", "worked", "worked"]);
  const plan = {
    ...ready,
    moment: "",
    limitSeconds: 30,
    backup: { trigger: "", action: "" },
    steps: [{ id: "s1", title: "", owner: "", seconds: 60 }],
  };
  const firstFour = checkReadiness(plan).checks.slice(0, 4);
  assert.ok(firstFour.every((check) => check.ok === false && check.stale === false));
});

// goodRunStreak

test("goodRunStreak counts back to the last bad run and skips drills", () => {
  const streakAfter = (...outcomes) => goodRunStreak(practise(samplePlan(), outcomes));
  assert.equal(streakAfter(), 0);
  assert.equal(streakAfter("worked", "broke"), 0);
  assert.equal(streakAfter("worked", "broke", "worked", "drill", "worked", "drill"), 2);
});

test("goodRunStreak does not count runs from another version", () => {
  const changed = changeDemo(practise(samplePlan(), ["worked", "worked"]));
  assert.equal(goodRunStreak(changed), 0);
  assert.equal(goodRunStreak(practise(changed, ["worked"])), 1);
});

// Full runs

test("a run that skips a step is not full", () => {
  const run = (...times) => ({ seconds: 90, steps: times.map((actual) => ({ actual })) });
  assert.equal(isFullRun(samplePlan(), run(87, 3)), true);
  assert.equal(isFullRun(samplePlan(), run(88, 2)), false);
  // A file made by hand can have a run without all the steps.
  assert.equal(isFullRun(samplePlan(), run()), false);
  assert.equal(isFullRun(samplePlan(), run(90)), false);
});

test("a run is full if it took at least half of the planned time", () => {
  const plan = samplePlan(); // the planned total is 90 seconds
  assert.equal(isFullRun(plan, { steps: [{ actual: 40 }, { actual: 5 }], seconds: 45 }), true);
  assert.equal(isFullRun(plan, { steps: [{ actual: 40 }, { actual: 5 }], seconds: 44 }), false);
  assert.equal(isFullRun(plan, { steps: [{ actual: 40 }, { actual: 5 }], seconds: 0 }), false);
  plan.steps[1].seconds = 61; // half of 91 is 45.5
  assert.equal(isFullRun(plan, { steps: [{ actual: 40 }, { actual: 5 }], seconds: 45 }), false);
  assert.equal(isFullRun(plan, { steps: [{ actual: 40 }, { actual: 5 }], seconds: 46 }), true);
});

test("adding a step after two good runs says that the demo changed", () => {
  const plan = practise(samplePlan(), ["worked", "worked"]);
  const longer = { ...plan, steps: [...plan.steps, { id: "s3", title: "Thank them", owner: "Ana", seconds: 5 }] };
  assert.deepEqual(getCheck(longer, "runs"), { id: "runs", ok: false, stale: true });
  longer.steps[2].seconds = 300; // the old runs were full runs of the shorter demo
  assert.deepEqual(getCheck(longer, "runs"), { id: "runs", ok: false, stale: true });
});

test("clicking through the steps does not make the demo ready", () => {
  const plan = practise(practise(samplePlan(), ["drill"]), ["worked", "worked"], 0);
  assert.equal(checkReadiness(plan).ready, false);
  assert.deepEqual(getCheck(plan, "runs"), { id: "runs", ok: false, stale: false });
  assert.equal(goodRunStreak(plan), 0);
});

test("a short run that worked neither counts nor breaks the streak", () => {
  let plan = practise(samplePlan(), ["worked"]);
  plan = practise(plan, ["worked"], 10);
  assert.equal(goodRunStreak(plan), 1);
  plan = practise(practise(plan, ["worked"]), ["worked"], 10);
  assert.equal(goodRunStreak(plan), 2);
  assert.equal(getCheck(plan, "runs").ok, true);
});

test("a run that broke after a few seconds still breaks the streak", () => {
  const plan = practise(practise(samplePlan(), ["worked", "worked"]), ["broke"], 3);
  assert.equal(goodRunStreak(plan), 0);
  assert.equal(getCheck(plan, "runs").ok, false);
});

test("short runs of an old version do not make the runs check stale", () => {
  const plan = changeDemo(practise(samplePlan(), ["worked", "worked"], 10));
  assert.equal(getCheck(plan, "runs").stale, false);
});
