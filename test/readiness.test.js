// These tests check the rules for src/readiness.js in docs/how-it-works.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addRun, createPlan, fingerprint, keepRuns, mergeRuns, normalizePlan, stepTimes } from "../src/plan.js";
import { MIN_BACKUP_SECONDS, checkReadiness, goodRunStreak, isFullRun, runsToKeep } from "../src/readiness.js";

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
    keptRuns: [],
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

/** The title of step 1 with a text that differs only in its words. */
const fixWord = (plan, title = "Show the problems") => ({ ...plan, steps: plan.steps.with(0, { ...plan.steps[0], title }) });

/** Keeps the runs of `before` for the plan now. */
const keep = (plan, before) => keepRuns(plan, { from: fingerprint(before), to: fingerprint(plan) });

function getCheck(plan, id) {
  return checkReadiness(plan).checks.find((check) => check.id === id);
}

test("readiness and timing check the current version once per calculation, even with a long history", () => {
  const saved = practise(samplePlan(), ["drill", ...Array(40).fill("worked")]);
  let reads = 0;
  const plan = { ...saved, get keptRuns() { reads += 1; return saved.keptRuns; } };
  assert.equal(goodRunStreak(plan), 40);
  assert.equal(reads, 1);
  reads = 0;
  assert.equal(stepTimes(plan)[0].runs, 2);
  assert.equal(reads, 1);
  reads = 0;
  assert.equal(checkReadiness(plan).ready, true);
  assert.ok(reads <= 2); // The accepted versions and the list of earlier decisions.

  plan.moment = "A different demo";
  assert.equal(checkReadiness(plan).ready, false);
  assert.equal(goodRunStreak(plan), 0);
  assert.equal(stepTimes(plan)[0].runs, 0);
});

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
  assert.deepEqual(getCheck(twoBefore, "runs"), stale);
  assert.deepEqual(getCheck(practise(twoBefore, ["worked"]), "runs"), stale);
});

test("one good run of each of two versions is not two good runs of one", () => {
  const plan = practise(changeDemo(practise(samplePlan(), ["worked"])), ["worked"]);
  assert.deepEqual(getCheck(plan, "runs"), { id: "runs", ok: false, stale: false });
  assert.equal(getCheck({ ...plan, moment: "A third moment" }, "runs").stale, false);
  // The runs that the team kept belong to the same version.
  const kept = keep(practise(fixWord(practise(samplePlan(), ["worked"])), ["worked"]), samplePlan());
  assert.equal(getCheck(kept, "runs").ok, true);
  assert.equal(getCheck({ ...kept, limitSeconds: 170 }, "runs").stale, true);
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

// Runs that stay after a change of the words

const ALL = ["drill", "worked", "worked"];
const isReady = (plan) => checkReadiness(plan).ready;

test("after a change of the words, the page can offer to keep the runs, and shows the old and the new words", () => {
  const ready = practise(samplePlan(), ALL);
  assert.equal(runsToKeep(ready), null);
  const plan = { ...fixWord(ready), moment: "The plant asks for some water" };
  const offer = runsToKeep(plan);
  assert.deepEqual(offer, {
    from: fingerprint(ready),
    to: fingerprint(plan),
    words: [
      { step: 0, before: "The plant asks for water", now: "The plant asks for some water" },
      { step: 1, before: "Show the problem", now: "Show the problems" },
    ],
  });
  assert.equal(isReady(plan), false);
  const kept = keepRuns(plan, offer);
  assert.equal(isReady(kept), true);
  assert.equal(runsToKeep(kept), null);
  assert.deepEqual(kept.runs, plan.runs); // the saved runs do not change
  assert.deepEqual(stepTimes(kept).map((time) => time.runs), [2, 2]);
  // It also works after a save, and with a space at the end of a text.
  assert.deepEqual(runsToKeep(normalizePlan(JSON.parse(JSON.stringify({ ...plan, moment: `${plan.moment} ` })))), offer);
});

test("there is no offer if more than the words changed", () => {
  const ready = practise({ ...samplePlan(), steps: samplePlan().steps.map((step) => ({ ...step, owner: "Ana", seconds: 45 })) }, ALL);
  const [one, two] = ready.steps;
  const fixed = fixWord(ready);
  const step = (change) => ({ ...fixed, steps: fixed.steps.with(1, { ...two, ...change }) });
  const changes = {
    "one more step": { ...fixed, steps: [...fixed.steps, { id: "s3", title: "Thank them", owner: "Ana", seconds: 5 }] },
    "one step less": { ...fixed, steps: [fixed.steps[0]] },
    "another order": { ...ready, steps: [two, one] }, // Both have the same owner and time, so only the titles seem to differ.
    "a new step in the place of an old one": step({ id: "s3", title: "Something else" }),
    "another person": step({ owner: "Ben" }),
    "another planned time": step({ seconds: 50 }),
    "another time limit": { ...fixed, limitSeconds: 200 },
    "another moment to switch": { ...fixed, backup: { ...ready.backup, trigger: "No light" } },
    "another backup": { ...fixed, backup: { ...ready.backup, action: "Show pictures" } },
  };
  assert.ok(runsToKeep(fixed));
  for (const [name, plan] of Object.entries(changes)) assert.equal(runsToKeep(plan), null, name);
});

test("titles that changed places are a new order, and not a typo", () => {
  const ready = practise({ ...samplePlan(), steps: samplePlan().steps.map((step) => ({ ...step, owner: "Ana", seconds: 45 })) }, ALL);
  const [one, two] = ready.steps;
  assert.equal(runsToKeep({ ...ready, steps: [{ ...one, title: two.title }, { ...two, title: one.title }] }), null);
  assert.equal(runsToKeep({ ...ready, steps: [{ ...one, title: "A new start" }, { ...two, title: one.title }] }), null);
  assert.ok(runsToKeep({ ...ready, steps: [{ ...one, title: `${one.title}!` }, two] }));
  // Two steps can have the same title. The one that stays did not move.
  const same = practise({ ...ready, runs: [], steps: [one, { ...two, title: one.title }] }, ALL);
  assert.ok(runsToKeep(fixWord(same)));
});

test("a copy from an older version of the app does not take away the offer", () => {
  const plan = normalizePlan(fixWord(practise(samplePlan(), ALL))), old = { ...plan, runs: plan.runs.map(({ practised, ...run }) => run) };
  for (const [one, other] of [[plan, old], [old, plan]]) assert.deepEqual(runsToKeep(mergeRuns(one, other)), runsToKeep(plan));
  assert.equal(mergeRuns(plan, old), plan); // Nothing to save.
});

test("a run that failed with this version is the reason, and not the change", () => {
  const a = practise(samplePlan(), ["worked", "worked"]), b = practise({ ...a, moment: "B" }, ["broke"]);
  const later = practise({ ...practise({ ...b, moment: "C" }, ["worked"]), moment: "D" }, ["worked"]);
  assert.equal(getCheck({ ...later, moment: "B" }, "runs").stale, false);
  assert.equal(getCheck({ ...later, moment: "E" }, "runs").stale, true);
});

test("there is no offer for a run of an older version of the app, or for one that does not fit its code", () => {
  const plan = fixWord(practise(samplePlan(), ALL));
  const withRuns = (change) => ({ ...plan, runs: plan.runs.map(change) });
  assert.equal(runsToKeep(withRuns(({ practised, ...run }) => run)), null);
  assert.equal(runsToKeep(withRuns((run) => ({ ...run, fingerprint: "" }))), null);
  assert.equal(runsToKeep(withRuns((run) => ({ ...run, practised: { ...run.practised, moment: "Other" } }))), null);
});

test("the offer is about the newest run that counts, and only when it helps", () => {
  const ready = practise(samplePlan(), ALL);
  const fixed = fixWord(ready);
  // The newest run is of another demo, so the good runs before it do not come back.
  const other = practise({ ...fixed, limitSeconds: 170 }, ["worked"]);
  assert.equal(runsToKeep({ ...other, limitSeconds: 180 }), null);
  // Runs with the new words do not hide the offer. They count together with the old ones.
  assert.ok(runsToKeep(practise(fixed, ["worked", "drill"], 5)));
  const again = practise(fixed, ["worked"]);
  assert.equal(isReady(keepRuns(again, runsToKeep(again))), true);
  assert.equal(isReady(keepRuns(practise(fixed, ["broke"]), runsToKeep(ready) ?? runsToKeep(fixed))), false); // The last run failed.
  // Runs that pass no check are not worth a question.
  assert.equal(runsToKeep(fixWord(practise(samplePlan(), ["worked"], 181))), null);
  assert.equal(runsToKeep(fixWord(practise(samplePlan(), ["broke"], 5))), null);
  assert.equal(runsToKeep(fixWord(samplePlan())), null);
  assert.ok(runsToKeep(fixWord(practise(samplePlan(), ["worked"]))));
  // Something else comes first.
  assert.equal(runsToKeep(fixWord(ready, "")), null);
});

test("a run that failed also stays, so nobody loses only the bad runs", () => {
  const plan = fixWord(practise(samplePlan(), ["worked", "worked", "broke"]));
  const kept = keepRuns(plan, runsToKeep(plan));
  assert.equal(getCheck(kept, "drill").ok, true);
  assert.equal(goodRunStreak(kept), 0);
});

test("a second change of the words keeps the runs of both versions with one press", () => {
  const first = practise(samplePlan(), ["drill", "worked"]);
  const second = practise(keep(fixWord(first), first), ["worked"]);
  assert.equal(isReady(second), true);
  const third = fixWord(second, "Show our problem");
  assert.equal(isReady(third), false);
  const offer = runsToKeep(third);
  assert.deepEqual(offer.words, [{ step: 1, before: "Show the problems", now: "Show our problem" }]);
  const kept = keepRuns(third, offer);
  assert.equal(isReady(kept), true);
  // Without a run of the second version, the words of the first one are the old ones.
  const noRun = fixWord(keep(fixWord(first), first), "Show our problem");
  assert.deepEqual(runsToKeep(noRun).words, [{ step: 1, before: "Show the problem", now: "Show our problem" }]);
});

test("after a real change, the runs do not count, and going back brings them back", () => {
  const ready = practise(samplePlan(), ALL);
  const kept = keep(fixWord(ready), ready);
  const changed = { ...kept, limitSeconds: 170 };
  assert.equal(isReady(changed), false);
  assert.equal(runsToKeep(changed), null);
  assert.equal(getCheck(changed, "runs").stale, true);
  assert.equal(isReady({ ...changed, limitSeconds: 180 }), true);
  assert.equal(isReady(fixWord(kept, "Show the problem")), true); // The first version has its own runs.
});

test("there is no offer if the earlier runs help with nothing", () => {
  const twice = practise(samplePlan(), ["worked", "worked"]), fixed = fixWord(twice);
  assert.ok(runsToKeep(practise(fixed, ["worked"])));
  assert.equal(runsToKeep(practise(fixed, ["worked", "worked"])), null); // Only the backup is missing, and nobody practised it.
});

test("Undo is a newer decision, in each order of two copies", () => {
  const ready = practise(samplePlan(), ALL);
  const fixed = { ...fixWord(ready), deletedRuns: [] };
  const offer = runsToKeep(fixed);
  const kept = keepRuns(fixed, offer, true, 100);
  const undone = keepRuns(kept, offer, false, 50); // The clock went back.
  const again = keepRuns(undone, offer, true, 60);
  assert.deepEqual([kept, undone, again].map(isReady), [true, false, true]);
  assert.ok(runsToKeep(undone));
  const joined = (one, other) => [mergeRuns(one, other), mergeRuns(other, one)].map(isReady);
  assert.deepEqual(joined(fixed, kept), [true, true]);
  assert.deepEqual(joined(kept, undone), [false, false]);
  assert.deepEqual(joined(undone, again), [true, true]);
  assert.deepEqual(joined(kept, again), [true, true]);
});
