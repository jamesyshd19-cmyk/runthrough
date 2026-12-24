// The list of things to do before the project is submitted, and the time that is left.

const MINUTE = 60_000;

/** Returns null if there is no deadline. Minutes are always rounded down. */
function timeLeft(dueAt, now) {
  const due = Date.parse(dueAt);
  if (!Number.isFinite(due)) return null;
  return { minutes: Math.floor(Math.abs(due - now) / MINUTE), late: now > due };
}

export function submissionStatus(plan, now) {
  // An empty row is not a thing to do yet, so it does not count.
  const items = plan.submission.items.filter((item) => item.text.trim() !== "");
  return {
    done: items.filter((item) => item.done).length,
    total: items.length,
    due: timeLeft(plan.submission.dueAt, now),
  };
}
