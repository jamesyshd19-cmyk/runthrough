// The plan: what it contains, its limits, and how we clean data that we did not make ourselves.

export const LIMITS = {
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
};

export const OUTCOMES = ["worked", "broke", "drill"];

/**
 * People can add entries up to the limit. Two tabs that both had a full list can join to a longer one.
 * We keep such a list, because cutting it would lose what somebody wrote.
 */
const EXTRA_ROOM = 2;

const DEFAULT_LIMIT_SECONDS = 180;
const DEFAULT_STEP_SECONDS = 30;

/** An error with a cause we expect, such as a file that is not a plan. */
export class PlanError extends Error {}

const newId = () => crypto.randomUUID();

export function createStep(fields = {}) {
  return { id: newId(), title: "", owner: "", seconds: DEFAULT_STEP_SECONDS, notes: "", ...fields };
}

/** One thing to do before the project is submitted. */
export function createItem(fields = {}) {
  return { id: newId(), text: "", owner: "", done: false, ...fields };
}

/** A question that a judge may ask. */
export function createQuestion(fields = {}) {
  return { id: newId(), text: "", answer: "", owner: "", ...fields };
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
    deletedRuns: [],
    submission: { dueAt: "", items: [] },
    questions: [],
    edited: {},
  };
}

/** The parts of a plan that people edit. Practice runs are not here, because they have their own rules. */
const PARTS = ["name", "moment", "limitSeconds", "backup", "steps", "submission", "questions"];

// ---------- Cleaning untrusted data ----------

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const objectsIn = (value) => (Array.isArray(value) ? value.filter(isObject) : []);

function cleanText(value, limit) {
  if (typeof value !== "string") return "";
  const cut = value.trim().slice(0, limit);
  // An emoji is two units long. If the cut left only its first half, remove that half too.
  return cut.replace(/[\uD800-\uDBFF]$/, "").trim();
}

const isDate = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));
const cleanDate = (value) => (isDate(value) ? new Date(value).toISOString() : "");

function cleanNumber(value, min, max, fallback) {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

const isUsableId = (id) => typeof id === "string" && id !== "" && id.length <= LIMITS.shortText;

/** Keeps the first use of each id. Missing and repeated ids get a new one. */
function withUniqueIds(entries) {
  const used = new Set();
  return entries.map((entry) => {
    const id = isUsableId(entry.id) && !used.has(entry.id) ? entry.id : newId();
    used.add(id);
    return { ...entry, id };
  });
}

/** Drops broken entries before it cuts the list, so they do not use up the places of good ones. */
const cleanList = (value, limit, clean) => withUniqueIds(objectsIn(value).slice(0, limit * EXTRA_ROOM).map(clean));

function cleanStep(step) {
  return {
    id: step.id,
    title: cleanText(step.title, LIMITS.longText),
    owner: cleanText(step.owner, LIMITS.shortText),
    seconds: cleanNumber(step.seconds, LIMITS.minStepSeconds, LIMITS.maxStepSeconds, DEFAULT_STEP_SECONDS),
    notes: cleanText(step.notes, LIMITS.longText),
  };
}

function cleanItem(item) {
  return {
    id: item.id,
    text: cleanText(item.text, LIMITS.longText),
    owner: cleanText(item.owner, LIMITS.shortText),
    done: item.done === true,
  };
}

function cleanQuestion(question) {
  return {
    id: question.id,
    text: cleanText(question.text, LIMITS.longText),
    answer: cleanText(question.answer, LIMITS.longText),
    owner: cleanText(question.owner, LIMITS.shortText),
  };
}

const cleanRunTime = (value) => cleanNumber(value, 0, Number.MAX_SAFE_INTEGER, 0);

function cleanRun(run) {
  return {
    id: run.id,
    at: cleanDate(run.at),
    presenter: cleanText(run.presenter, LIMITS.shortText),
    outcome: run.outcome,
    seconds: cleanRunTime(run.seconds),
    steps: objectsIn(run.steps).slice(0, LIMITS.steps * EXTRA_ROOM).map((step) => ({
      title: cleanText(step.title, LIMITS.longText),
      owner: cleanText(step.owner, LIMITS.shortText),
      planned: cleanRunTime(step.planned),
      actual: cleanRunTime(step.actual),
    })),
    note: cleanText(run.note, LIMITS.longText),
    fingerprint: cleanText(run.fingerprint, LIMITS.longText),
  };
}

/** A run that repeats an earlier id is a copy. It gets no new id, because then it would count as more practice. */
function withoutCopies(runs) {
  const used = new Set();
  return runs.filter((run) => {
    if (used.has(run.id)) return false;
    if (isUsableId(run.id)) used.add(run.id);
    return true;
  });
}

const isEditTime = (time) => Number.isSafeInteger(time) && time > 0;

function cleanEdited(value) {
  const times = isObject(value) ? value : {};
  return Object.fromEntries(PARTS.filter((part) => isEditTime(times[part])).map((part) => [part, times[part]]));
}

const isUsableRun = (run) => OUTCOMES.includes(run.outcome) && isDate(run.at);

/** Builds a clean plan from a file or saved data. Never trust what is inside `value`. */
export function normalizePlan(value) {
  if (!isObject(value)) throw new PlanError("A plan must be an object.");
  if (value.version !== 1) throw new PlanError("This plan version is not supported.");
  if (!Array.isArray(value.steps)) throw new PlanError("A plan must have a list of steps.");

  const backup = isObject(value.backup) ? value.backup : {};
  const submission = isObject(value.submission) ? value.submission : {};
  const steps = cleanList(value.steps, LIMITS.steps, cleanStep);
  const deleted = new Set(Array.isArray(value.deletedRuns) ? value.deletedRuns.filter(isUsableId) : []);
  const keptRuns = objectsIn(value.runs).filter((run) => isUsableRun(run) && !deleted.has(run.id));
  const runs = withoutCopies(keptRuns)
    .slice(-LIMITS.runs)
    .map(cleanRun);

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
    steps: steps.length > 0 ? steps : [createStep()],
    runs: withUniqueIds(runs),
    deletedRuns: [...deleted].slice(-LIMITS.deletedRuns),
    submission: {
      dueAt: cleanDate(submission.dueAt),
      items: cleanList(submission.items, LIMITS.items, cleanItem),
    },
    questions: cleanList(value.questions, LIMITS.questions, cleanQuestion),
    edited: cleanEdited(value.edited),
  };
}

// ---------- Copies ----------

/** Makes another project with the same content. The team has not practised it yet. */
export function duplicatePlan(plan) {
  const ending = " copy";
  const name = cleanText(plan.name, LIMITS.shortText - ending.length);
  const withNewId = (entry) => ({ ...entry, id: newId() });
  return {
    ...plan,
    id: newId(),
    name: name && name + ending,
    backup: { ...plan.backup },
    steps: plan.steps.map(withNewId),
    runs: [],
    deletedRuns: [],
    edited: {},
    submission: { ...plan.submission, items: plan.submission.items.map(withNewId) },
    questions: plan.questions.map(withNewId),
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

// ---------- Practice runs ----------

/**
 * `practised` is the version the team ran. It differs from `plan` if another tab changed the plan during the run.
 * A run can have an id from when it started. If that id is here already, a copy of the tab saved the same run.
 */
export function addRun(plan, run, practised = plan) {
  const id = isUsableId(run.id) ? run.id : newId();
  if (plan.runs.some((saved) => saved.id === id)) return plan;
  // The clock of a computer can go back. A new run must still come after the one before it.
  const lastTime = plan.runs.length > 0 ? Date.parse(plan.runs.at(-1).at) : -Infinity;
  const at = Date.parse(run.at) > lastTime ? run.at : new Date(lastTime + 1).toISOString();
  const saved = { ...run, id, at, fingerprint: fingerprint(practised) };
  return { ...plan, runs: [...plan.runs, saved].slice(-LIMITS.runs) };
}

/** Remembers the id too. Without it, another tab that still has the run would bring it back. */
export function deleteRun(plan, runId) {
  const runs = plan.runs.filter((run) => run.id !== runId);
  if (runs.length === plan.runs.length) return plan;
  return { ...plan, runs, deletedRuns: [...plan.deletedRuns, runId].slice(-LIMITS.deletedRuns) };
}

/** Joins the deleted ids of two copies. */
function mergeDeleted(plan, other) {
  const known = new Set(plan.deletedRuns);
  const ourRuns = new Set(plan.runs.map((run) => run.id));
  const missing = other.deletedRuns.filter((id) => !known.has(id));
  // A full list loses ids at its start. An id that removes one of our runs is news, so it goes at
  // the end. The rest go at the start. This order also stops two tabs from pushing out each
  // other's ids forever.
  const news = missing.filter((id) => ourRuns.has(id));
  const older = missing.filter((id) => !ourRuns.has(id));
  return [...older, ...plan.deletedRuns, ...news].slice(-LIMITS.deletedRuns);
}

/** Sorts by time, then by id, so every tab gets the same order. */
const byTime = (one, next) => Date.parse(one.at) - Date.parse(next.at) || (one.id < next.id ? -1 : 1);

const isSameList = (one, other) => one.length === other.length && one.every((value, index) => value === other[index]);

/**
 * Combines the runs of two copies of the same project. Everything else comes from `plan`.
 * Returns the same `plan` object if nothing changes, so the caller knows that it need not save.
 */
export function mergeRuns(plan, other) {
  const known = new Set(plan.runs.map((run) => run.id));
  const deleted = new Set([...plan.deletedRuns, ...other.deletedRuns]);
  const runs = [...plan.runs, ...other.runs.filter((run) => !known.has(run.id))]
    .filter((run) => !deleted.has(run.id))
    .sort(byTime)
    .slice(-LIMITS.runs);
  const deletedRuns = mergeDeleted(plan, other);

  const nothingChanged = isSameList(runs, plan.runs) && isSameList(deletedRuns, plan.deletedRuns);
  return nothingChanged ? plan : { ...plan, runs, deletedRuns };
}

// ---------- Two copies of one plan ----------
// Two tabs can edit the same project. Each part keeps the time of its last edit, and the newest edit
// wins. So two copies join in the same way in every tab, and it does not matter which tab saved first.

/** Names the parts that differ. Spaces at the ends of text do not count. */
export function changedParts(plan, other) {
  const [one, two] = [normalizePlan(plan), normalizePlan(other)];
  return PARTS.filter((part) => JSON.stringify(one[part]) !== JSON.stringify(two[part]));
}

const pick = (values, parts) => Object.fromEntries(parts.map((part) => [part, values[part]]));

/** Returns `plan` with some parts from `other`. */
export const takeParts = (plan, other, parts) => ({ ...plan, ...pick(other, parts) });

/** Sets the edit time of each part that changed since `before`, an older copy of the same plan. */
export function stampEdits(plan, before, now = Date.now()) {
  const edited = { ...before.edited };
  for (const part of changedParts(plan, before)) {
    edited[part] = Math.max(now, (edited[part] ?? 0) + 1); // the clock can go back
  }
  return { ...plan, edited };
}

const isEqual = (one, other) => JSON.stringify(one) === JSON.stringify(other);

/** Puts the change from `before` to `ours` on top of `theirs`. If both changed the same text, ours wins. */
function mergeValue(before, ours, theirs) {
  if (isEqual(ours, before)) return theirs;
  if (isEqual(theirs, before)) return ours;
  if (Array.isArray(ours)) return mergeList(before, ours, theirs);
  if (!isObject(ours)) return ours;
  return Object.fromEntries(Object.keys(ours).map((key) => [key, mergeValue(before[key], ours[key], theirs[key])]));
}

/** True if the entries that both lists have are in another order. */
function isMoved(before, ours) {
  const idsAlsoIn = (list, other) => list.map(({ id }) => id).filter((id) => other.some((entry) => entry.id === id));
  return !isSameList(idsAlsoIn(before, ours), idsAlsoIn(ours, before));
}

/**
 * Matches the entries by id. An entry that one side deleted and the other side changed stays, so no text is lost.
 * The order is theirs, unless we moved an entry. New entries go to the end.
 */
function mergeList(before, ours, theirs) {
  const find = (list, id) => list.find((entry) => entry.id === id);
  const merged = theirs
    .filter(({ id }) => find(ours, id) || !isEqual(find(before, id), find(theirs, id)))
    .map((entry) => {
      const [old, our] = [find(before, entry.id), find(ours, entry.id)];
      return old && our ? mergeValue(old, our, entry) : entry;
    });
  const onlyOurs = ours.filter((entry) => !find(theirs, entry.id) && !isEqual(find(before, entry.id), entry));
  const all = [...merged, ...onlyOurs];
  if (!isMoved(before, ours)) return all;
  const moved = ours.map(({ id }) => find(all, id)).filter(Boolean);
  return [...moved, ...all.filter((entry) => !moved.includes(entry))];
}

/**
 * Like `stampEdits`, for a tab that has not shown the newest copy yet, because the user is typing.
 * If `newest` has another edit of the same part, it joins the two field by field.
 */
export function addEdits(plan, before, newest, now = Date.now()) {
  const stamped = stampEdits(plan, before, now);
  // Saved text has no space at the end, so compare clean copies. Or a space would look like an edit.
  const [cleanPlan, cleanBefore] = [normalizePlan(plan), normalizePlan(before)];
  const shared = changedParts(plan, before).filter((part) => (newest.edited[part] ?? 0) > (before.edited[part] ?? 0));
  for (const part of shared) {
    stamped[part] = mergeValue(cleanBefore[part], cleanPlan[part], newest[part]);
    stamped.edited[part] = Math.max(stamped.edited[part], newest.edited[part]) + 1;
  }
  // Each side can delete the steps that the other side kept. A plan always has a step.
  if (stamped.steps.length === 0) stamped.steps = plan.steps;
  return stamped;
}

/** Combines two copies of the same project. Returns the same `plan` object if `other` has nothing new. */
export function mergePlans(plan, other) {
  // A part can have the same text and still differ by a space at the end. The user may be typing the
  // next word, so only parts with other text count.
  const different = changedParts(plan, other);
  const isNewer = (part) => {
    const [ours, theirs] = [plan.edited[part] ?? 0, other.edited[part] ?? 0];
    if (ours !== theirs) return theirs > ours;
    // Two edits in the same millisecond. Every tab must choose the same one, so compare the text.
    return ours > 0 && different.includes(part) && JSON.stringify(other[part]) > JSON.stringify(plan[part]);
  };
  const merged = mergeRuns(plan, other);
  const newer = PARTS.filter(isNewer);
  if (newer.length === 0) return merged;
  const parts = newer.filter((part) => different.includes(part));
  return { ...takeParts(merged, other, parts), edited: { ...plan.edited, ...pick(other.edited, newer) } };
}

// ---------- Planned and actual times ----------

/** A step that ends sooner was skipped. */
export const MIN_STEP_PRACTICE = 3;

/** Someone who only clicks through the steps did not practise. A full run takes at least half of the planned time, and skips no step. */
export function isFullRun(plan, run) {
  // A file made by hand can have a run without all the steps. An older version can really have had fewer.
  const isOld = Boolean(run.fingerprint) && run.fingerprint !== fingerprint(plan);
  const skipsNothing = run.steps.length >= (isOld ? 1 : plan.steps.length) && run.steps.every((step) => step.actual >= MIN_STEP_PRACTICE);
  const planned = isOld ? run.steps.reduce((sum, step) => sum + step.planned, 0) : totalSeconds(plan);
  return skipsNothing && run.seconds >= planned / 2;
}

/** The team gets faster, so old runs would teach it wrong times. */
const RUNS_TO_COMPARE = 2;

/** Compares each planned time with the average time in the last complete runs of this version that worked. */
export function stepTimes(plan) {
  const current = fingerprint(plan);
  // A run that broke or stopped early has steps with no real time, so it would teach us wrong times.
  const goodRuns = plan.runs
    .filter((run) => run.outcome === "worked" && run.fingerprint === current && isFullRun(plan, run))
    .slice(-RUNS_TO_COMPARE);
  return plan.steps.map((step, index) => {
    const times = goodRuns.map((run) => run.steps[index].actual);
    const total = times.reduce((sum, time) => sum + time, 0);
    return {
      planned: step.seconds,
      actual: times.length > 0 ? Math.round(total / times.length) : null,
      runs: times.length,
    };
  });
}

/** Rounds up to 5 seconds, because a plan that is a little too long is safer than one that is too short. */
export function useActualTimes(plan) {
  const times = stepTimes(plan);
  if (times.every((time) => time.actual === null)) return plan;
  const roundUp = (seconds) =>
    cleanNumber(Math.ceil(seconds / 5) * 5, LIMITS.minStepSeconds, LIMITS.maxStepSeconds, DEFAULT_STEP_SECONDS);
  const steps = plan.steps.map((step, index) =>
    times[index].actual === null ? step : { ...step, seconds: roundUp(times[index].actual) });
  return { ...plan, steps };
}

// ---------- Text ----------

/** 75 becomes "1:15". Negative times start with a minus sign. */
export function formatTime(seconds) {
  const rounded = Number.isFinite(seconds) ? Math.round(seconds) : 0;
  const size = Math.abs(rounded);
  const sign = rounded < 0 ? "-" : "";
  return `${sign}${Math.floor(size / 60)}:${String(size % 60).padStart(2, "0")}`;
}

/**
 * Reads a time that a person wrote, and returns whole seconds, or NaN. `unit` is the number of seconds
 * in a number without a unit. Reads 90, "90", "90 s", "2 min", "1 min 30 s", "2.5", "2,5" and "1:30".
 */
export function parseTime(value, unit = 1) {
  if (typeof value === "number") return Math.round(value * unit);
  if (typeof value !== "string") return NaN;
  const text = value.trim();
  const clock = /^(\d{1,4}):([0-5]\d)$/.exec(text);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const both = /^(\d{1,4}) ?(?:m|mins?|minutes?) ?([0-5]?\d) ?(?:s|secs?|seconds?)$/i.exec(text);
  if (both) return Number(both[1]) * 60 + Number(both[2]);
  const amount = /^(\d{1,6}(?:[.,]\d{1,6})?) ?(?:(s|secs?|seconds?)|(m|mins?|minutes?))?$/i.exec(text);
  if (!amount) return NaN;
  return Math.round(Number(amount[1].replace(",", ".")) * (amount[2] ? 1 : amount[3] ? 60 : unit));
}
