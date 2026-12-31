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
    keptRuns: [],
    submission: { dueAt: "", items: [] },
    questions: [],
    edited: {},
  };
}

/** Nobody changed anything in this plan: no word, no time, no date, and no run. */
export const isUntouched = (plan) => plan.runs.length === 0 && bare(plan) === bare(createPlan());
const bare = ({ name, moment, limitSeconds, backup, steps, submission, questions }) => JSON.stringify(
  [name, moment, limitSeconds, backup.trigger, backup.action, steps.map(({ title, owner, notes, seconds }) => [title, owner, notes, seconds]), submission.dueAt, submission.items, questions]);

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

/** What the team practised, besides the steps. A run from an older version of the app does not have it. */
function cleanPractised({ moment, limitSeconds, backup, stepIds }) {
  return {
    moment: cleanText(moment, LIMITS.longText),
    limitSeconds: cleanRunTime(limitSeconds),
    backup: { trigger: cleanText(backup?.trigger, LIMITS.longText), action: cleanText(backup?.action, LIMITS.longText) },
    stepIds: (Array.isArray(stepIds) ? stepIds : []).filter(isUsableId).slice(0, LIMITS.steps * EXTRA_ROOM),
  };
}

function cleanRun(run) {
  return {
    id: run.id,
    ...(isUsableId(run.keptFrom) && run.keptFrom !== run.id ? { keptFrom: run.keptFrom } : {}),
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
    ...(isObject(run.practised) ? { practised: cleanPractised(run.practised) } : {}),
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

/**
 * No clock is wrong by 100 years, so a later time is not real, and it counts as no time.
 * The limit moves with the clock. With a fixed one, an edit after a time just below it could get no time that we can read.
 */
const CENTURY = 100 * 365 * 24 * 60 * 60 * 1000;
const isEditTime = (time) => Number.isSafeInteger(time) && time > 0 && time < Date.now() + CENTURY;

function cleanEdited(value) {
  const times = isObject(value) ? value : {};
  return Object.fromEntries(PARTS.filter((part) => isEditTime(times[part])).map((part) => [part, times[part]]));
}

const MAX_DECISIONS = 50;

/**
 * Keeps the newest decision about each pair of versions, and the newest 50 of all. If two have the same time, "no" wins.
 * The order is always the same, so two tabs that join their copies get the same list.
 */
function newestDecisions(decisions) {
  const pair = ({ from, to }) => from + to;
  const newest = new Map();
  for (const decision of decisions) {
    const known = newest.get(pair(decision));
    if (!known || decision.at > known.at || (decision.at === known.at && !decision.kept)) newest.set(pair(decision), decision);
  }
  return [...newest.values()].sort((one, next) => one.at - next.at || (pair(one) < pair(next) ? -1 : 1)).slice(-MAX_DECISIONS);
}

const isFingerprint = (value) => typeof value === "string" && /^[0-9a-f]{16}$/.test(value);

const cleanKept = (value) => newestDecisions(objectsIn(value)
  .filter(({ from, to, at }) => isFingerprint(from) && isFingerprint(to) && from !== to && isEditTime(at))
  .map(({ from, to, at, kept }) => ({ from, to, at, kept: kept === true })));

const isUsableRun = (run) => OUTCOMES.includes(run.outcome) && isDate(run.at);

/** Only these parts take part in field comparisons. Saved rehearsals have their own merge rules. */
function editableParts(value) {
  if (!isObject(value)) throw new PlanError("A plan must be an object.");
  if (value.version !== 1) throw new PlanError("This plan version is not supported.");
  if (!Array.isArray(value.steps)) throw new PlanError("A plan must have a list of steps.");

  const backup = isObject(value.backup) ? value.backup : {};
  const submission = isObject(value.submission) ? value.submission : {};
  const steps = cleanList(value.steps, LIMITS.steps, cleanStep);
  return {
    name: cleanText(value.name, LIMITS.shortText),
    moment: cleanText(value.moment, LIMITS.longText),
    limitSeconds: cleanNumber(value.limitSeconds, LIMITS.minLimitSeconds, LIMITS.maxLimitSeconds, DEFAULT_LIMIT_SECONDS),
    backup: {
      trigger: cleanText(backup.trigger, LIMITS.longText),
      action: cleanText(backup.action, LIMITS.longText),
    },
    steps: steps.length > 0 ? steps : [createStep()],
    submission: {
      dueAt: cleanDate(submission.dueAt),
      items: cleanList(submission.items, LIMITS.items, cleanItem),
    },
    questions: cleanList(value.questions, LIMITS.questions, cleanQuestion),
    edited: cleanEdited(value.edited),
  };
}

/** Builds a clean plan from a file or saved data. Never trust what is inside `value`. */
export function normalizePlan(value) {
  const { submission, questions, edited, ...demo } = editableParts(value);
  const deleted = new Set(Array.isArray(value.deletedRuns) ? value.deletedRuns.filter(isUsableId) : []);
  const deletedRuns = [...deleted].slice(-LIMITS.deletedRuns);
  const keptRuns = objectsIn(value.runs).filter((run) => isUsableRun(run) && !deleted.has(run.id));
  const runs = withoutCopies(keptRuns).slice(-LIMITS.runs).map(cleanRun);
  return {
    version: 1,
    id: isUsableId(value.id) ? value.id : newId(),
    ...demo,
    runs: withUniqueIds(runs),
    deletedRuns,
    ...deletedCopies(deletedRuns, value.deletedCopies),
    keptRuns: cleanKept(value.keptRuns),
    submission, questions, edited,
  };
}

// ---------- Copies ----------

/** Makes another project with the same content. The team has not practised it yet. */
export function duplicatePlan(plan) {
  const { deletedCopies: ignored, ...content } = plan;
  const ending = " copy";
  const name = cleanText(plan.name, LIMITS.shortText - ending.length);
  const withNewId = (entry) => ({ ...entry, id: newId() });
  return {
    ...content,
    id: newId(),
    name: name && name + ending,
    backup: { ...plan.backup },
    steps: plan.steps.map(withNewId),
    runs: [],
    deletedRuns: [],
    keptRuns: [],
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

/** A local fallback has its own ID. Compare results only within the same rehearsal. */
export function sameResult(one, two) {
  return (one.keptFrom ?? one.id) === (two.keptFrom ?? two.id)
    && one.fingerprint === two.fingerprint && one.presenter === two.presenter
    && one.seconds === two.seconds && one.outcome === two.outcome && one.note === two.note
    && isEqual(one.steps, two.steps);
}

// Prefer the original saved result. Between two identical local copies, keep
// the first by time and ID so the tabs agree regardless of which merged first.
function distinctResults(runs, deleted) {
  const duplicates = [];
  const kept = runs.filter((run, index) => {
    // Even a late save of a deleted result can identify an identical copy below.
    if (deleted.has(run.id)) return false;
    if (!run.keptFrom) return true;
    const duplicate = runs.some((other, i) => (!other.keptFrom || i < index) && sameResult(run, other));
    if (duplicate) duplicates.push(run.id);
    return !duplicate;
  });
  return { runs: kept.slice(-LIMITS.runs), duplicates };
}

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
  const { moment, limitSeconds, backup: { trigger, action }, steps } = practised;
  const saved = {
    ...run, id, at, fingerprint: fingerprint(practised),
    practised: { moment, limitSeconds, backup: { trigger, action }, stepIds: idsOf(steps) },
  };
  if (plan.runs.some(item => sameResult(item, saved))) return plan;
  return { ...plan, runs: [...plan.runs, saved].slice(-LIMITS.runs) };
}

// A kept copy and its original may contain different notes. Remember which
// rehearsal needs a question without deleting the other tab's actual result.
function deletedCopies(ids, ...sources) {
  const pairs = [];
  for (const id of ids) {
    const source = sources.find(map => isObject(map) && Object.hasOwn(map, id) && isUsableId(map[id]));
    if (source) pairs.push([id, source[id]]);
  }
  return pairs.length ? { deletedCopies: Object.fromEntries(pairs) } : {};
}

/** Remembers the IDs too. Without them, another tab that still has the runs would bring them back. */
function recordDeletions(plan, ids, from) {
  if (!ids.length) return plan;
  const { deletedCopies: previous, ...rest } = plan;
  const runs = plan.runs.filter(run => !ids.includes(run.id));
  const deletedRuns = [...plan.deletedRuns, ...ids].slice(-LIMITS.deletedRuns);
  return { ...rest, runs, deletedRuns, ...deletedCopies(deletedRuns, previous, from) };
}

export function deleteRun(plan, runId) {
  const run = plan.runs.find(item => item.id === runId);
  return run ? recordDeletions(plan, [runId], { [runId]: run.keptFrom }) : plan;
}

/** A kept result and its original have different IDs. An ID alone cannot prove the notes match. */
export function matchDeletedCopies(plan, before, local) {
  // Only kept copies can be retired automatically. An original is removed by an explicit deletion.
  const removed = before.runs.filter(run => plan.deletedRuns.includes(run.id)
    && (!run.keptFrom || plan.deletedCopies?.[run.id] === run.keptFrom));
  if (!removed.length) return plan;
  const copies = local.runs.filter(copy => !plan.deletedRuns.includes(copy.id)
    && removed.some(run => sameResult(copy, run)));
  // The explicit deletion already names the rehearsal. The other IDs are duplicates only.
  return recordDeletions(plan, copies.map(copy => copy.id));
}

/** Joins the deleted ids of two copies. */
function mergeDeleted(plan, other, duplicates) {
  const known = new Set(plan.deletedRuns);
  const ourRuns = new Set(plan.runs.map((run) => run.id));
  const missing = other.deletedRuns.filter((id) => !known.has(id));
  // A full list loses ids at its start. An id that removes one of our runs is news, so it goes at
  // the end. The rest go at the start. This order also stops two tabs from pushing out each
  // other's ids forever.
  const news = missing.filter((id) => ourRuns.has(id));
  const older = missing.filter((id) => !ourRuns.has(id));
  // A practising tab can still show a discarded copy after somebody deletes the winner.
  // Retire only the duplicate ID. The rehearsal itself has not been deleted.
  return [...older, ...plan.deletedRuns, ...news, ...duplicates].slice(-LIMITS.deletedRuns);
}

/** Sorts by time, then by id, so every tab gets the same order. */
const byTime = (one, next) => Date.parse(one.at) - Date.parse(next.at) || (one.id < next.id ? -1 : 1);

const isSameList = (one, other) => one.length === other.length && one.every((value, index) => value === other[index]);

/**
 * Combines the runs of two copies of the same project, and the decisions about them. Everything else comes from `plan`.
 * Returns the same `plan` object if nothing changes, so the caller knows that it need not save.
 */
export function mergeRuns(plan, other) {
  const known = new Set(plan.runs.map((run) => run.id));
  const deleted = new Set([...plan.deletedRuns, ...other.deletedRuns]);
  // A copy that an older version of the app saved lost what the team practised in a run. Then the other copy gives it back.
  const practised = new Map(other.runs.map((run) => [run.id, run.practised]));
  const ours = plan.runs.map((run) => (run.practised || !practised.get(run.id) ? run : { ...run, practised: practised.get(run.id) }));
  const all = [...ours, ...other.runs.filter((run) => !known.has(run.id))].sort(byTime);
  const { runs, duplicates } = distinctResults(all, deleted);
  const deletedRuns = mergeDeleted(plan, other, duplicates);

  const keptRuns = newestDecisions([...plan.keptRuns, ...other.keptRuns]);

  const copies = deletedCopies(deletedRuns, plan.deletedCopies, other.deletedCopies);
  const nothingChanged = isSameList(runs, plan.runs) && isSameList(deletedRuns, plan.deletedRuns)
    && isEqual(keptRuns, plan.keptRuns) && isEqual(copies.deletedCopies, plan.deletedCopies);
  if (nothingChanged) return plan;
  const { deletedCopies: previous, ...rest } = plan;
  return { ...rest, runs, deletedRuns, keptRuns, ...copies };
}

// ---------- Runs that stay after a change of the words ----------
// `run.fingerprint` never changes. The plan has a list of decisions: "the runs of version `from` also count for version `to`".
// To undo one is a newer decision with `kept: false`. So the newest one wins in every tab.

/** Decides if the runs of version `from` count for version `to`. */
export function keepRuns(plan, { from, to }, kept = true, now = Date.now()) {
  const last = plan.keptRuns.find((decision) => decision.from === from && decision.to === to);
  const at = Math.max(now, (last?.at ?? 0) + 1); // the clock can go back
  return { ...plan, keptRuns: newestDecisions([...plan.keptRuns, { from, to, at, kept }]) };
}

/** The versions whose runs count for `version`: itself, those that the team kept for it, and those that the team kept for these. */
export function versionsFor(plan, version = fingerprint(plan)) {
  const versions = new Set([version]);
  // A loop over a set also visits what it adds.
  for (const to of versions) {
    for (const decision of plan.keptRuns) if (decision.kept && decision.to === to) versions.add(decision.from);
  }
  return versions;
}

const withoutWords = (demo) => fingerprint({ ...demo, moment: "", steps: demo.steps.map((step) => ({ ...step, title: "" })) });

/**
 * Compares the demo that the team practised in `run` with the plan now. Returns `[{ step, before, now }]` for each text
 * that differs. `step` is the number of the step, or 0 for the main moment. Returns null if more than these words differ,
 * or if the run does not say what the team practised.
 */
export function changedWords(plan, run) {
  if (!run.practised) return null;
  const steps = run.steps.map(({ title, owner, planned }) => ({ title, owner, seconds: planned }));
  const before = { ...run.practised, steps };
  if (fingerprint(before) !== run.fingerprint || withoutWords(before) !== withoutWords(plan)) return null;
  if (!isEqual(run.practised.stepIds, idsOf(plan.steps))) return null; // Two steps with the same owner and time changed places.
  const old = steps.map((step) => step.title.trim()), titles = plan.steps.map((step) => step.title.trim());
  // The words of one step are in the place of another one now. That is a new order.
  if (old.some((title, index) => title !== titles[index] && titles.some((now, place) => now === title && old[place] !== title))) return null;
  const words = [[before.moment, plan.moment], ...steps.map((step, index) => [step.title, plan.steps[index].title])];
  return words.map(([one, two], step) => ({ step, before: one.trim(), now: two.trim() })).filter((text) => text.before !== text.now);
}

// ---------- Two copies of one plan ----------
// Two tabs can edit the same project, and a save can reach the other tab late. So a tab can write over an
// edit that it never saw. To join any two copies, `marks` says when each field was edited last, and the
// newest edit of a field wins. After the tabs exchanged their copies, all of them have the same plan. Until
// then, the order of new steps, or a field of a step that came back, can differ between tabs that joined three
// or more copies in another order.
// `marks` is only in the browser storage and in the memory of a tab. A plan in a file has only `edited`.

/** Names the parts that differ. Spaces at the ends of text do not count. */
export function changedParts(plan, other) {
  const [one, two] = [editableParts(plan), editableParts(other)];
  return PARTS.filter((part) => !isEqual(one[part], two[part]));
}

const isEqual = (one, other) => one === other || JSON.stringify(one) === JSON.stringify(other);

const pick = (values, parts) => Object.fromEntries(parts.map((part) => [part, values[part]]));

/** Returns `plan` with some parts from `other`. */
export const takeParts = (plan, other, parts) => ({ ...plan, ...pick(other, parts) });

/** The fields that are there once, with the part that each one belongs to. */
const FIELDS = { name: "name", moment: "moment", limitSeconds: "limitSeconds", trigger: "backup", action: "backup", dueAt: "submission" };
const LISTS = {
  steps: { part: "steps", limit: LIMITS.steps, fields: ["title", "owner", "seconds", "notes"] },
  items: { part: "submission", limit: LIMITS.items, fields: ["text", "owner", "done"] },
  questions: { part: "questions", limit: LIMITS.questions, fields: ["text", "answer", "owner"] },
};
const MAX_GONE = 100; // Old deletions go away, or the saved plan would grow forever.

const fieldsOf = ({ name, moment, limitSeconds, backup, submission }) =>
  ({ name, moment, limitSeconds, trigger: backup.trigger, action: backup.action, dueAt: submission.dueAt });
const listsOf = ({ steps, submission, questions }) => ({ steps, items: submission.items, questions });
const contentOf = ({ name, moment, limitSeconds, trigger, action, dueAt }, { steps, items, questions }) =>
  ({ name, moment, limitSeconds, backup: { trigger, action }, steps, submission: { dueAt, items }, questions });

// A field has the key "name" or "steps/<id>/title". An entry has "steps/<id>", and "steps" is the order of the list.
const entryKey = (list, id) => `${list}/${id}`;
const entryKeys = (list, id) => {
  const entry = entryKey(list, id);
  return LISTS[list].fields.map((field) => `${entry}/${field}`);
};
function partOf(key) {
  const slash = key.indexOf("/");
  return slash < 0 ? FIELDS[key] ?? LISTS[key].part : LISTS[key.slice(0, slash)].part;
}

/**
 * - `times`: the last edit of each field that somebody edited after `base`.
 * - `base`: for each part, the time for all other fields. A copy without marks is from a file or an older version.
 *   It only says when a part was edited, so there each field of the part counts as edited at that time.
 * - `gone`: for each deleted entry, when it was deleted, and the time of each field that the user saw then.
 *   So we can tell a text that the user deleted from a text that the user did not see yet.
 */
function makeMarks(plan, base, timeOf, gone) {
  const times = {};
  function keep(key, part) {
    const time = timeOf(key);
    if (time > (base[part] ?? 0)) times[key] = time;
  }
  // Keep the saved order without building a second list of keys or splitting them to find the part.
  for (const [key, part] of Object.entries(FIELDS)) keep(key, part);
  for (const [list, entries] of Object.entries(listsOf(plan))) {
    const { part } = LISTS[list];
    keep(list, part);
    for (const { id } of entries) {
      for (const key of entryKeys(list, id)) keep(key, part);
    }
  }
  const newestFirst = Object.entries(gone).sort(([one, [a]], [next, [b]]) => b - a || (one < next ? -1 : 1));
  return { base, times, gone: Object.fromEntries(newestFirst.slice(0, MAX_GONE)) };
}

const marksOf = (plan) => plan.marks ?? { base: cleanEdited(plan.edited), times: {}, gone: {} };

/** Cleans saved marks. `plan` is the clean plan that they belong to. */
export function cleanMarks(value, plan) {
  if (!isObject(value)) return marksOf(plan);
  const [times, gone] = [value.times, value.gone].map((entry) => (isObject(entry) ? entry : {}));
  const isUsable = ([key, seen]) => {
    const [list, ...id] = key.split("/");
    return Object.hasOwn(LISTS, list) && isUsableId(id.join("/")) && Array.isArray(seen)
      && seen.length === LISTS[list].fields.length + 1 && seen.every((time) => time === 0 || isEditTime(time));
  };
  const timeOf = (key) => (isEditTime(times[key]) ? times[key] : 0);
  return makeMarks(plan, cleanEdited(value.base), timeOf, Object.fromEntries(Object.entries(gone).filter(isUsable)));
}

/** What the functions below need to know about one copy. */
function lookAt(plan) {
  const { base, times, gone } = marksOf(plan);
  const clean = editableParts(plan);
  const baseOf = (part) => base[part] ?? 0;
  const timeOf = (key) => times[key] ?? baseOf(partOf(key));
  return { plan, clean, fields: fieldsOf(clean), lists: listsOf(clean), base, gone, baseOf, timeOf };
}

const find = (list, id) => list.find((entry) => entry.id === id);
const idsOf = (list) => list.map(({ id }) => id);

/** Adds the ids that only `other` has. Each one keeps its place before the next id that both have. At the end of `other`, it goes to the end. */
function addMissing(ids, other) {
  if (isSameList(ids, other)) return ids;
  const isExtra = (id) => !ids.includes(id);
  /** The extra ids of `other` that come just before `id`. Without an id, those at its end. */
  const extrasBefore = (id) => {
    const before = id === undefined ? other : other.slice(0, Math.max(0, other.indexOf(id)));
    return before.slice(before.findLastIndex((entry) => !isExtra(entry)) + 1);
  };
  return [...ids.flatMap((id) => [...extrasBefore(id), id]), ...extrasBefore()];
}

/** Returns `plan` with marks. Each field that differs from `before`, an older copy, gets the time from `newTime`. */
export function markEdits(plan, before, newTime = (key) => plan.edited[partOf(key)] ?? 0) {
  const [ours, old] = [lookAt(plan), lookAt(before)];
  const times = {};
  const mark = (key, isEdit) => { times[key] = isEdit ? Math.max(newTime(key), old.timeOf(key) + 1) : old.timeOf(key); };
  const gone = { ...old.gone };
  for (const key of Object.keys(FIELDS)) mark(key, !isEqual(ours.fields[key], old.fields[key]));

  for (const [list, { fields }] of Object.entries(LISTS)) {
    const [entries, oldEntries] = [ours.lists[list], old.lists[list]];
    if (isEqual(entries, oldEntries)) continue;
    for (const entry of entries) {
      const oldEntry = find(oldEntries, entry.id);
      const seen = gone[entryKey(list, entry.id)]?.slice(1);
      const keys = entryKeys(list, entry.id);
      keys.forEach((key, index) => {
        if (oldEntry) mark(key, !isEqual(entry[fields[index]], oldEntry[fields[index]]));
        else times[key] = newTime(key);
      });
      // The user keeps a deleted entry: with Undo, or with an edit beside the last step (see mergeList). Then it is not deleted any more.
      // The time is only just later than the deletion, so a text that another tab wrote in the meantime still wins.
      if (seen?.every((time, index) => times[keys[index]] <= time)) times[keys[0]] = seen[0] + 1;
    }
    for (const { id } of oldEntries.filter(({ id }) => !find(entries, id))) {
      const key = entryKey(list, id);
      const seen = [newTime(list), ...entryKeys(list, id).map(old.timeOf)];
      gone[key] = seen.map((time, index) => Math.max(time, gone[key]?.[index] ?? 0));
    }
    // New entries come at the end, and that is no new order. An entry that Undo puts back in its old place is one.
    const [ids, oldIds] = [idsOf(entries), idsOf(oldEntries)];
    const usual = [...oldIds.filter((id) => ids.includes(id)), ...ids.filter((id) => !oldIds.includes(id))];
    mark(list, !isEqual(ids, usual));
  }
  // An unchanged list keeps the order and every field time from the previous save.
  const timeOf = (key) => Object.hasOwn(times, key) ? times[key] : old.timeOf(key);
  return { ...plan, marks: makeMarks(ours.clean, old.base, timeOf, gone) };
}

/**
 * Sets the time of each part and each field that changed since `before`, an older copy of the same plan.
 * `newest` can hold later edits that the user did not see yet. The edit of the user counts as newer than those.
 */
export function stampEdits(plan, before, now = Date.now(), newest = before) {
  const edited = { ...before.edited };
  for (const part of changedParts(plan, before)) {
    edited[part] = Math.max(now, (edited[part] ?? 0) + 1); // the clock can go back
  }
  const { timeOf } = lookAt(newest);
  return markEdits({ ...plan, edited }, before, (key) => Math.max(now, timeOf(key) + 1));
}

/**
 * Combines two copies of the same project. For each field, the newest edit wins. An entry that one side
 * deleted stays if the other side has an edit of it that the user did not see. New entries go to the end.
 * Returns the same `plan` object if `other` has nothing new.
 */
export function mergePlans(plan, other) {
  const [ours, theirs] = [lookAt(plan), lookAt(other)];
  const times = {}; // The time of each field in the joined plan.
  const gone = { ...ours.gone };
  for (const [key, their] of Object.entries(theirs.gone)) {
    gone[key] = gone[key]?.map((time, index) => Math.max(time, their[index])) ?? their;
  }

  /** Nobody edited this part in either copy. Then it stays ours. */
  const isUntouched = (part) => [ours, theirs].every(({ clean }) => !clean.edited[part]);

  /** Two edits can have the same time. Every tab must choose the same one, so compare the text. */
  function isTheirs(key, one, two) {
    const [our, their] = [ours.timeOf(key), theirs.timeOf(key)];
    times[key] = Math.max(our, their);
    // Equal fields still need the later time, but never need a tie-break.
    if (one === two || isUntouched(partOf(key))) return false;
    return our === their ? JSON.stringify(two) > JSON.stringify(one) : their > our;
  }

  /** A text stays ours if only a space at the end differs. The user may be typing the next word. */
  const choose = (key, mine, one, two) => (isTheirs(key, one, two) && !isEqual(one, two) ? two : mine);

  /** An entry is deleted if the people who deleted it saw the last edit of each field. */
  function mergeEntry(list, id, mine, our, their) {
    const { part } = LISTS[list];
    if (!our && isUntouched(part)) return {};
    const keys = entryKeys(list, id);
    const source = mine ?? their;
    const entry = { ...source };
    LISTS[list].fields.forEach((field, index) => {
      if (our && their) entry[field] = choose(keys[index], mine[field], our[field], their[field]);
      else {
        times[keys[index]] = (our ? ours : theirs).timeOf(keys[index]);
        entry[field] = source[field];
      }
    });
    const seen = gone[entryKey(list, id)]?.slice(1);
    // A file or an older version cannot say what was deleted. So an older entry that it does not have counts as deleted.
    const oldest = our && their ? 0 : (our ? theirs : ours).baseOf(part);
    const isNews = keys.some((key, index) => times[key] >= oldest && times[key] > (seen?.[index] ?? -1));
    return { isNews, entry };
  }

  function mergeList(list) {
    const [one, two, raw] = [ours.lists[list], theirs.lists[list], listsOf(plan)[list]];
    const [entries, deleted] = [new Map(), new Map()];
    for (const id of new Set([...idsOf(one), ...idsOf(two)])) {
      const our = find(one, id);
      const { isNews, entry } = mergeEntry(list, id, our && (find(raw, id) ?? our), our, find(two, id));
      if (entry) (isNews ? entries : deleted).set(id, entry);
    }
    // Each side can delete the steps that the other side kept. A plan always has a step, so the one that was deleted first stays.
    // It still counts as deleted. So it goes away in a join with a copy that has another step.
    if (list === "steps" && entries.size === 0) {
      const deletedAt = (id) => gone[entryKey(list, id)]?.[0] ?? Infinity;
      const [first] = [...deleted.keys()].sort((id, next) => deletedAt(id) - deletedAt(next) || (id < next ? -1 : 1));
      entries.set(first, deleted.get(first));
    }
    const [our, their] = [one, two].map((side) => idsOf(side).filter((id) => entries.has(id)));
    const order = isTheirs(list, our, their) ? addMissing(their, our) : addMissing(our, their);
    return order.slice(0, LISTS[list].limit * EXTRA_ROOM).map((id) => entries.get(id));
  }

  const raw = fieldsOf(plan);
  const fields = Object.fromEntries(Object.keys(FIELDS).map((key) => [key, choose(key, raw[key], ours.fields[key], theirs.fields[key])]));
  const lists = Object.fromEntries(Object.keys(LISTS).map((list) => [list, mergeList(list)]));
  const joined = contentOf(fields, lists);
  const clean = editableParts({ ...plan, ...joined });

  /** A file or an older version only sees this time. So a part that is not the same as the newest copy of it is newer than both. */
  function editedTime(part) {
    const [our, their] = [ours, theirs].map((side) => side.clean.edited[part] ?? 0);
    const newest = [our >= their && ours, their >= our && theirs].filter(Boolean);
    const isSame = newest.every((side) => isEqual(side.clean[part], clean[part]));
    return Math.max(our, their) + (isSame || Math.max(our, their) === 0 ? 0 : 1);
  }
  const timesOf = (timeOf) => cleanEdited(Object.fromEntries(PARTS.map((part) => [part, timeOf(part)])));
  const edited = timesOf(editedTime);
  const base = timesOf((part) => Math.max(ours.baseOf(part), theirs.baseOf(part)));

  const marks = makeMarks(clean, base, (key) => times[key] ?? 0, gone);

  const merged = mergeRuns(plan, other);
  const changed = PARTS.filter((part) => !isEqual(ours.clean[part], clean[part]));
  if (changed.length === 0 && isEqual(ours.clean.edited, edited) && isEqual(marksOf(plan), marks)) return merged;
  const result = { ...takeParts(merged, joined, changed), edited };
  return plan.marks || other.marks ? { ...result, marks } : result;
}

// ---------- Planned and actual times ----------

/** A step that ends sooner was skipped. */
export const MIN_STEP_PRACTICE = 3;

/** Someone who only clicks through the steps did not practise. A full run takes at least half of the planned time, and skips no step. */
export function isFullRun(plan, run, currentVersions) {
  // A file made by hand can have a run without all the steps. An older version can really have had fewer.
  const isOld = Boolean(run.fingerprint) && !(currentVersions ?? versionsFor(plan)).has(run.fingerprint);
  const skipsNothing = run.steps.length >= (isOld ? 1 : plan.steps.length) && run.steps.every((step) => step.actual >= MIN_STEP_PRACTICE);
  const planned = isOld ? run.steps.reduce((sum, step) => sum + step.planned, 0) : totalSeconds(plan);
  return skipsNothing && run.seconds >= planned / 2;
}

/** The team gets faster, so old runs would teach it wrong times. */
const RUNS_TO_COMPARE = 2;

/** The last complete runs of this version that worked. A run that broke or stopped early has steps with no real time, so it would teach us wrong times. */
export function comparedRuns(plan, versions = versionsFor(plan)) {
  const good = [];
  for (let i = plan.runs.length - 1; i >= 0 && good.length < RUNS_TO_COMPARE; i -= 1) {
    const run = plan.runs[i];
    if (run.outcome === "worked" && versions.has(run.fingerprint) && isFullRun(plan, run, versions)) good.unshift(run);
  }
  return good;
}

/** Compares each planned time with the average time in these runs. */
export function stepTimes(plan, goodRuns = comparedRuns(plan)) {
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
export function useActualTimes(plan, times = stepTimes(plan)) {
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
