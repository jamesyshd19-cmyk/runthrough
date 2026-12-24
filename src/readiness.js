// The main idea of Runthrough: a demo is ready only if the team practised the version they have now.
import { fingerprint, isFullRun, totalSeconds } from "./plan.js";

export { isFullRun };

const GOOD_RUNS_NEEDED = 2;

/** A shorter run gives the team no time to switch to the backup, so it does not count as practice of it. */
export const MIN_BACKUP_SECONDS = 10;

const isWritten = (text) => text.trim() !== "";

/** Counts back from the newest live run, and stops at the first one that failed or was too long. */
function countGoodRuns(plan, runs) {
  // A short run that worked says nothing, so we skip it. A short run that broke still counts as a failure.
  const saysNothing = (run) => run.outcome === "drill" || (run.outcome === "worked" && !isFullRun(plan, run));
  const liveRuns = runs.filter((run) => !saysNothing(run)).toReversed();
  const firstBad = liveRuns.findIndex((run) => run.outcome !== "worked" || run.seconds > plan.limitSeconds);
  return firstBad === -1 ? liveRuns.length : firstBad;
}

function runsOfThisVersion(plan) {
  const current = fingerprint(plan);
  return plan.runs.filter((run) => run.fingerprint === current);
}

export function goodRunStreak(plan) {
  return countGoodRuns(plan, runsOfThisVersion(plan));
}

export function checkReadiness(plan) {
  const practisedBackup = (runs) => runs.some((run) => run.outcome !== "worked" && run.seconds >= MIN_BACKUP_SECONDS);
  const ranWell = (runs) => countGoodRuns(plan, runs) >= GOOD_RUNS_NEEDED;

  const planCheck = (id, ok) => ({ id, ok, stale: false });
  // "Stale" means the team did pass this check, and then changed the demo.
  const runCheck = (id, passes) => {
    const ok = passes(runsOfThisVersion(plan));
    return { id, ok, stale: !ok && passes(plan.runs) };
  };

  const allTitled = plan.steps.every((step) => isWritten(step.title));
  const allOwned = plan.steps.every((step) => isWritten(step.owner));
  const checks = [
    planCheck("moment", isWritten(plan.moment)),
    planCheck("steps", allTitled && allOwned),
    planCheck("time", allTitled && totalSeconds(plan) <= plan.limitSeconds),
    planCheck("backup", isWritten(plan.backup.trigger) && isWritten(plan.backup.action)),
    runCheck("drill", practisedBackup),
    runCheck("runs", ranWell),
  ];
  return { ready: checks.every((check) => check.ok), checks };
}
