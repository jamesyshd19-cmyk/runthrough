// The plan: what it contains, its limits, and how we clean data that we did not make ourselves.

export const LIMITS = {
  steps: 12,
  runs: 50,
  shortText: 80,
  longText: 400,
  minStepSeconds: 5,
  maxStepSeconds: 900,
  minLimitSeconds: 30,
  maxLimitSeconds: 3600,
};

export const OUTCOMES = ["worked", "broke", "drill"];

const DEFAULT_LIMIT_SECONDS = 180;
const DEFAULT_STEP_SECONDS = 30;

/** An error with a cause we expect, such as a file that is not a plan. */
export class PlanError extends Error {}

const newId = () => crypto.randomUUID();

export function createStep(fields = {}) {
  return { id: newId(), title: "", owner: "", seconds: DEFAULT_STEP_SECONDS, ...fields };
}

export function createPlan() {
  return {
    version: 1,
    id: newId(),
    name: "",
    moment: "",
    limitSeconds: DEFAULT_LIMIT_SECONDS,
    backup: { trigger: "", action: "" },
    steps: [createStep()],
    runs: [],
  };
}

// ---------- Cleaning untrusted data ----------

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const objectsIn = (value) => (Array.isArray(value) ? value.filter(isObject) : []);

function cleanText(value, limit) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}

function cleanNumber(value, min, max, fallback) {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

const isUsableId = (id) => typeof id === "string" && id !== "" && id.length <= LIMITS.shortText;

/** Keeps the first use of each id. Missing and repeated ids get a new one. */
function withUniqueIds(items) {
  const used = new Set();
  return items.map((item) => {
    const id = isUsableId(item.id) && !used.has(item.id) ? item.id : newId();
    used.add(id);
    return { ...item, id };
  });
}

function cleanStep(step) {
  return {
    id: step.id,
    title: cleanText(step.title, LIMITS.longText),
    owner: cleanText(step.owner, LIMITS.shortText),
    seconds: cleanNumber(step.seconds, LIMITS.minStepSeconds, LIMITS.maxStepSeconds, DEFAULT_STEP_SECONDS),
  };
}

const cleanRunTime = (value) => cleanNumber(value, 0, Number.MAX_SAFE_INTEGER, 0);

function cleanRun(run) {
  return {
    id: run.id,
    at: new Date(run.at).toISOString(),
    presenter: cleanText(run.presenter, LIMITS.shortText),
    outcome: run.outcome,
    seconds: cleanRunTime(run.seconds),
    steps: objectsIn(run.steps).slice(0, LIMITS.steps).map((step) => ({
      title: cleanText(step.title, LIMITS.longText),
      owner: cleanText(step.owner, LIMITS.shortText),
      planned: cleanRunTime(step.planned),
      actual: cleanRunTime(step.actual),
    })),
    note: cleanText(run.note, LIMITS.longText),
    fingerprint: cleanText(run.fingerprint, LIMITS.longText),
  };
}

const isUsableRun = (run) =>
  OUTCOMES.includes(run.outcome) && typeof run.at === "string" && Number.isFinite(Date.parse(run.at));

/** Builds a clean plan from a file or saved data. Never trust what is inside `value`. */
export function normalizePlan(value) {
  if (!isObject(value)) throw new PlanError("A plan must be an object.");
  if (value.version !== 1) throw new PlanError("This plan version is not supported.");
  if (!Array.isArray(value.steps)) throw new PlanError("A plan must have a list of steps.");

  const backup = isObject(value.backup) ? value.backup : {};
  const steps = objectsIn(value.steps).slice(0, LIMITS.steps).map(cleanStep);
  const runs = objectsIn(value.runs).filter(isUsableRun).slice(-LIMITS.runs).map(cleanRun);

  return {
    version: 1,
    id: isUsableId(value.id) ? value.id : newId(),
    name: cleanText(value.name, LIMITS.shortText),
    moment: cleanText(value.moment, LIMITS.longText),
    limitSeconds: cleanNumber(value.limitSeconds, LIMITS.minLimitSeconds, LIMITS.maxLimitSeconds, DEFAULT_LIMIT_SECONDS),
    backup: {
      trigger: cleanText(backup.trigger, LIMITS.longText),
      action: cleanText(backup.action, LIMITS.longText),
    },
    steps: steps.length > 0 ? withUniqueIds(steps) : [createStep()],
    runs: withUniqueIds(runs),
  };
}

// ---------- Questions about a plan ----------

export function totalSeconds(plan) {
  return plan.steps.reduce((total, step) => total + step.seconds, 0);
}

/**
 * Returns a short code for this version of the demo. If the demo changes, the code changes.
 * Each run stores the code, so we can tell if the team practised the demo they have now.
 */
export function fingerprint(plan) {
  const demo = JSON.stringify([
    plan.moment.trim(),
    plan.limitSeconds,
    plan.backup.trigger.trim(),
    plan.backup.action.trim(),
    plan.steps.map((step) => [step.title.trim(), step.owner.trim(), step.seconds]),
  ]);
  // Two FNV-1a hashes with different starting values. This spots changes. It is not for security.
  const hash = (start) => {
    let result = start;
    for (let index = 0; index < demo.length; index += 1) {
      result = Math.imul(result ^ demo.charCodeAt(index), 0x01000193);
    }
    return (result >>> 0).toString(16).padStart(8, "0");
  };
  return hash(0x811c9dc5) + hash(0x1234567);
}

/** `practised` is the version the team ran. It differs from `plan` if another tab changed the plan during the run. */
export function addRun(plan, run, practised = plan) {
  const saved = { ...run, id: newId(), fingerprint: fingerprint(practised) };
  return { ...plan, runs: [...plan.runs, saved].slice(-LIMITS.runs) };
}

/**
 * Adds the runs that only `other` has. Use it for two copies of the same project.
 * Returns the same `plan` object if there is nothing to add.
 */
export function mergeRuns(plan, other) {
  const known = new Set(plan.runs.map((run) => run.id));
  const missing = other.runs.filter((run) => !known.has(run.id));
  // Sort by time, then by id, so every tab gets the same order.
  const sortKey = (run) => `${run.at} ${run.id}`;
  const runs = [...plan.runs, ...missing]
    .sort((one, next) => (sortKey(one) < sortKey(next) ? -1 : 1))
    .slice(-LIMITS.runs);
  return runs.some((run) => !known.has(run.id)) ? { ...plan, runs } : plan;
}

/** 75 becomes "1:15". Negative times start with a minus sign. */
export function formatTime(seconds) {
  const rounded = Number.isFinite(seconds) ? Math.round(seconds) : 0;
  const size = Math.abs(rounded);
  const sign = rounded < 0 ? "-" : "";
  return `${sign}${Math.floor(size / 60)}:${String(size % 60).padStart(2, "0")}`;
}
