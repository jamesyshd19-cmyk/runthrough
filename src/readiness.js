// The main idea of Runthrough: a demo is ready only if the team practised the version they have now.
import { changedWords, fingerprint, isFullRun, keepRuns, totalSeconds, versionsFor } from "./plan.js";

export { isFullRun };

const GOOD_RUNS_NEEDED = 2;

/** A shorter run gives the team no time to switch to the backup, so it does not count as practice of it. */
export const MIN_BACKUP_SECONDS = 10;

const isWritten = (text) => text.trim() !== "";

/** A short run that worked says nothing, so we skip it. A short run that broke still counts as a failure. */
const isLive = (plan, run) => run.outcome === "broke" || (run.outcome === "worked" && isFullRun(plan, run));
const isBackupPractice = (run) => run.outcome !== "worked" && run.seconds >= MIN_BACKUP_SECONDS;

/** Counts back from the newest live run, and stops at the first one that failed or was too long. */
function countGoodRuns(plan, runs) {
  const liveRuns = runs.filter((run) => isLive(plan, run)).toReversed();
  const firstBad = liveRuns.findIndex((run) => run.outcome !== "worked" || run.seconds > plan.limitSeconds);
  return firstBad === -1 ? liveRuns.length : firstBad;
}

/** The runs that count for one version. Without a version, it is the demo that the team has now. */
function runsFor(plan, version = fingerprint(plan)) {
  const versions = versionsFor(plan, version);
  return plan.runs.filter((run) => versions.has(run.fingerprint));
}

export function goodRunStreak(plan) {
  return countGoodRuns(plan, runsFor(plan));
}

export function checkReadiness(plan) {
  const practisedBackup = (runs) => runs.some(isBackupPractice);
  const ranWell = (runs) => countGoodRuns(plan, runs) >= GOOD_RUNS_NEEDED;

  const planCheck = (id, ok) => ({ id, ok, stale: false });
  // "Stale" means the team did pass this check with one version, and then changed the demo. If the last run of this version failed, that is the reason, and not the change.
  const lastRun = runsFor(plan).findLast((run) => isLive(plan, run)), isFailed = lastRun && (lastRun.outcome !== "worked" || lastRun.seconds > plan.limitSeconds);
  const versions = new Set([...plan.runs.map((run) => run.fingerprint), ...plan.keptRuns.map(({ to }) => to)]);
  const passedBefore = (passes) => !isFailed && [...versions].some((version) => passes(runsFor(plan, version)));
  const runCheck = (id, passes) => {
    const ok = passes(runsFor(plan));
    return { id, ok, stale: !ok && passedBefore(passes) };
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

/**
 * Offers to keep the runs of the version before, if only words changed since then. Returns `{ from, to, words }`, or null.
 * `words` has the old and the new text. Only a person can say if the demo still works the same way.
 */
export function runsToKeep(plan) {
  const open = checkReadiness(plan).checks.filter((check) => !check.ok).map((check) => check.id);
  if (open.length === 0 || !["drill", "runs"].includes(open[0])) return null; // Ready, or something else comes first.
  const now = versionsFor(plan); // A team can already have practised the new words. These runs count too, so it looks behind them.
  const last = plan.runs.findLast((run) => !now.has(run.fingerprint) && (isLive(plan, run) || isBackupPractice(run)));
  if (!last) return null;
  const words = changedWords(plan, last);
  if (!words) return null;
  const pair = { from: last.fingerprint, to: fingerprint(plan) };
  const after = keepRuns(plan, pair);
  const needed = (one) => Math.min(goodRunStreak(one), GOOD_RUNS_NEEDED);
  const helps = needed(after) > needed(plan) || (open[0] === "drill" && runsFor(after).some(isBackupPractice));
  return helps ? { ...pair, words } : null;
}
