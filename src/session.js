// The clock for one practice run.
// It never reads the time itself. The caller passes `now`, so a test can move time forward at once.

export function startSession(stepCount, now) {
  return { index: 0, spent: Array(stepCount).fill(0), since: now, broke: false };
}

/** Time on the current step since the clock last started. It is 0 while paused. */
function runningTime(session, now) {
  return session.since === null ? 0 : Math.max(0, now - session.since);
}

/** Returns the time spent on each step, including time that is still running. */
function spentNow(session, now) {
  return session.spent.map((time, index) =>
    index === session.index ? time + runningTime(session, now) : time);
}

export function pause(session, now) {
  return { ...session, spent: spentNow(session, now), since: null };
}

export function resume(session, now) {
  return session.since === null ? { ...session, since: now } : session;
}

export function goTo(session, index, now) {
  const last = session.spent.length - 1;
  return {
    ...session,
    spent: spentNow(session, now),
    index: Math.min(last, Math.max(0, index)),
    since: session.since === null ? null : now,
  };
}

export function markBroken(session) {
  return { ...session, broke: true };
}

export function readTimes(session, now) {
  const steps = spentNow(session, now);
  return {
    steps,
    step: steps[session.index],
    total: steps.reduce((total, time) => total + time, 0),
  };
}

const WARNING_SECONDS = 10;

/** Compares the seconds left at the last check and now, so each sound plays once, when the time passes a mark. */
export function cueFor(before, after) {
  const crossed = (mark) => before > mark && after <= mark;
  if (crossed(0)) return "end";
  return crossed(WARNING_SECONDS) ? "soon" : null;
}
