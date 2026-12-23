// The main idea of Runthrough: a demo is ready only if the team practised the version they have now.
import { fingerprint, totalSeconds } from "./plan.js";

const GOOD_RUNS_NEEDED = 2;

const isWritten = (text) => text.trim() !== "";

/** Counts back from the newest live run, and stops at the first one that failed or was too long. */
function countGoodRuns(runs, limitSeconds) {
  const liveRuns = runs.filter((run) => run.outcome !== "drill").toReversed();
  const firstBad = liveRuns.findIndex((run) => run.outcome !== "worked" || run.seconds > limitSeconds);
  return firstBad === -1 ? liveRuns.length : firstBad;
}

function runsOfThisVersion(plan) {
  const current = fingerprint(plan);
  return plan.runs.filter((run) => run.fingerprint === current);
}

export function goodRunStreak(plan) {
  return countGoodRuns(runsOfThisVersion(plan), plan.limitSeconds);
}

export function checkReadiness(plan) {
  const practisedBackup = (runs) => runs.some((run) => run.outcome !== "worked");
  const ranWell = (runs) => countGoodRuns(runs, plan.limitSeconds) >= GOOD_RUNS_NEEDED;

  const planCheck = (id, ok) => ({ id, ok, stale: false });
  // "Stale" means the team did pass this check, and then changed the demo.
  const runCheck = (id, passes) => {
    const ok = passes(runsOfThisVersion(plan));
    return { id, ok, stale: !ok && passes(plan.runs) };
  };

  const checks = [
    planCheck("moment", isWritten(plan.moment)),
    planCheck("steps", plan.steps.every((step) => isWritten(step.title) && isWritten(step.owner))),
    planCheck("time", totalSeconds(plan) <= plan.limitSeconds),
    planCheck("backup", isWritten(plan.backup.trigger) && isWritten(plan.backup.action)),
    runCheck("drill", practisedBackup),
    runCheck("runs", ranWell),
  ];
  return { ready: checks.every((check) => check.ok), checks };
}
