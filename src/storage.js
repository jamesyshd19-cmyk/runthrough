// Saving plans in the browser. The caller passes the storage in, so a test can use a fake one.
// Any call to the storage can throw: the browser can block it, or it can be full.
import { LIMITS, OUTCOMES, cleanMarks, createPlan, mergePlans, mergeRuns, normalizePlan } from "./plan.js";
import { fromText } from "./share.js";

const PLAN_START = "runthrough:plan:";
const BETA_KEY = "runthrough:plan"; // the first beta saved its only plan here
const BETA_ID = "first-beta-plan";
const LAST_KEY = "runthrough:last";
const SETTINGS_KEY = "runthrough:settings";
const RUN_KEY = "runthrough:run";
const MAX_RUN_AGE = 12 * 60 * 60 * 1000;

/** Runs `action` and says if it worked. */
function worked(action) {
  try {
    action();
    return true;
  } catch {
    return false;
  }
}

// ---------- One plan ----------

/** Each plan has its own key, so two projects can never overwrite each other. */
export const planKey = (id) => PLAN_START + id;

function writePlan(storage, plan, now) {
  const savedAt = new Date(now).toISOString();
  storage.setItem(planKey(plan.id), JSON.stringify({ ...plan, savedAt }));
}

/**
 * Another tab can save this plan at any time. So this reads the saved copy first, and joins the two.
 * It does not write over a copy that it cannot read.
 */
export function savePlan(storage, plan, now = Date.now()) {
  return worked(() => {
    const saved = openCopy(storage, plan.id);
    if (saved.problem !== null && saved.problem !== "missing") throw new Error(`The saved copy is ${saved.problem}`);
    writePlan(storage, saved.plan ? mergePlans(plan, saved.plan) : plan, now);
    storage.setItem(LAST_KEY, plan.id);
  });
}

/** Reads saved text. Throws a PlanError if the text is not a plan. */
export function readSaved(text) {
  return fromText(text);
}

/**
 * Like `readSaved`, with the marks that say when each field was edited. Only tabs need them, to join their copies.
 * An older version of the app saves no marks. Then the copy has none.
 */
export function readCopy(text) {
  return addMarks(readSaved(text), JSON.parse(text).marks);
}

const addMarks = (plan, marks) => (marks ? { ...plan, marks: cleanMarks(marks, plan) } : plan);

/** The marks stay out of the plan on the screen, so a file or a link never carries them. */
export function openPlan(storage, id) {
  const { plan, problem } = openCopy(storage, id);
  if (plan) delete plan.marks;
  return { plan, problem };
}

export function openCopy(storage, id) {
  let text;
  try {
    text = storage.getItem(planKey(id));
  } catch {
    return { plan: null, problem: "blocked" };
  }
  if (text === null) return { plan: null, problem: "missing" };
  try {
    // Use the id from the key. If the text holds another id, a save would overwrite another project.
    return { plan: { ...readCopy(text), id }, problem: null };
  } catch {
    return { plan: null, problem: "unreadable" };
  }
}

export function removePlan(storage, id) {
  return worked(() => storage.removeItem(planKey(id)));
}

// ---------- The list of plans ----------

/** Other pages on the same website address share this storage, so keep only our own plan keys. */
function savedIds(storage) {
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
  return keys.filter((key) => key?.startsWith(PLAN_START)).map((key) => key.slice(PLAN_START.length));
}

function describePlan(id, text) {
  try {
    const { name, moment } = readSaved(text);
    const time = Date.parse(JSON.parse(text).savedAt);
    const savedAt = Number.isFinite(time) ? new Date(time).toISOString() : null;
    return { id, name, moment, savedAt, readable: true };
  } catch {
    return { id, name: "", moment: "", savedAt: null, readable: false };
  }
}

/** Readable plans first, then the newest. The id decides the rest, so the order is always the same. */
function byNewest(one, next) {
  if (one.readable !== next.readable) return one.readable ? -1 : 1;
  const time = (entry) => (entry.savedAt === null ? -Infinity : Date.parse(entry.savedAt));
  if (time(one) !== time(next)) return time(one) > time(next) ? -1 : 1;
  return one.id < next.id ? -1 : 1;
}

export function listPlans(storage) {
  try {
    return savedIds(storage)
      .map((id) => [id, storage.getItem(planKey(id))])
      .filter(([, text]) => text !== null) // another tab can remove a plan while we read
      .map(([id, text]) => describePlan(id, text))
      .sort(byNewest);
  } catch {
    return [];
  }
}

// ---------- Which plan a page opens ----------

/** Returns the plan from the first beta, or null if there is none that we can read. */
function readBetaPlan(storage) {
  const text = storage.getItem(BETA_KEY);
  if (text === null) return null;
  try {
    const plan = readSaved(text);
    // A clean plan always has an id. If it is not the saved one, the saved one was missing or bad.
    // Then use a fixed id, so that every tab moves the plan to the same key.
    return JSON.parse(text).id === plan.id ? plan : { ...plan, id: BETA_ID };
  } catch {
    return null; // leave the text where it is
  }
}

/**
 * Moves the plan from the first beta to its own key. The old text goes only after the new text is
 * saved. So if this stops at any point, nothing is lost, and the next start finishes the job.
 * Returns the plan if it could not be moved, or null if there is nothing left to do.
 */
function moveBetaPlan(storage) {
  let plan = readBetaPlan(storage);
  if (plan === null) return null;

  const moved = worked(() => {
    const existing = openPlan(storage, plan.id);
    if (existing.problem === "blocked") throw new Error("We cannot see what is saved there");
    if (existing.problem === "unreadable") plan = { ...plan, id: createPlan().id };
    if (existing.plan) plan = mergeRuns(existing.plan, plan);
    // mergeRuns returns the same object if there is nothing new. Then we need no free space.
    if (plan !== existing.plan) writePlan(storage, plan, Date.now());
    storage.removeItem(BETA_KEY);
  });
  return moved ? null : plan;
}

/** Chooses the plan for a page that opens. It always returns a plan. */
export function startPlan(storage, wantedId = null) {
  let notMoved;
  let lastId;
  try {
    notMoved = moveBetaPlan(storage);
    lastId = storage.getItem(LAST_KEY);
  } catch {
    return { plan: createPlan(), problem: "blocked" };
  }

  let problem = notMoved ? "blocked" : null;
  for (const id of [wantedId, lastId]) {
    if (id === null) continue;
    const opened = openPlan(storage, id);
    if (opened.plan) return { plan: opened.plan, problem };
    if (opened.problem !== "missing") problem ??= opened.problem;
  }
  if (notMoved) return { plan: notMoved, problem };

  const newest = listPlans(storage).find((entry) => entry.readable);
  const plan = newest ? openPlan(storage, newest.id).plan : null;
  return { plan: plan ?? createPlan(), problem };
}

// ---------- A run in progress ----------
// This uses sessionStorage, which belongs to one tab. So a reload does not lose the run, and
// two tabs do not share one.

export function saveRunInProgress(tabStorage, value) {
  return worked(() => {
    // Always paused: the time while the page is closed is not practice time.
    const session = { ...value.session, since: null };
    tabStorage.setItem(RUN_KEY, JSON.stringify({ ...value, session }));
  });
}

/** Returns a paused session that fits the plan, or null. */
function cleanSession(session, stepCount) {
  const { index, spent, broke } = session;
  const isTime = (time) => Number.isFinite(time) && time >= 0;
  const fits = Array.isArray(spent) && spent.length === stepCount && spent.every(isTime)
    && Number.isInteger(index) && index >= 0 && index < stepCount;
  return fits ? { index, spent, since: null, broke: broke === true } : null;
}

export function loadRunInProgress(tabStorage, now) {
  try {
    const value = JSON.parse(tabStorage.getItem(RUN_KEY));
    // With the marks, the page still knows after a reload which edits it has seen.
    const plan = addMarks(normalizePlan(value.plan), value.plan.marks);
    const session = cleanSession(value.session, plan.steps.length);
    const savedAt = new Date(value.savedAt);
    const isRecent = now - savedAt.getTime() <= MAX_RUN_AGE; // false for a date we cannot read
    if (!session || !isRecent || typeof value.planId !== "string" || value.planId === "") return null;

    const text = (entry, limit) => (typeof entry === "string" ? entry.trim().slice(0, limit) : "");
    return {
      planId: value.planId,
      plan,
      runId: text(value.runId, LIMITS.shortText),
      presenter: text(value.presenter, LIMITS.shortText),
      outcome: OUTCOMES.includes(value.outcome) ? value.outcome : null, // null: the user has not picked one
      note: text(value.note, LIMITS.longText),
      session,
      savedAt: savedAt.toISOString(),
    };
  } catch {
    return null; // blocked storage, no saved run, or data that is not a run
  }
}

export function clearRunInProgress(tabStorage) {
  return worked(() => tabStorage.removeItem(RUN_KEY));
}

// ---------- Settings ----------

export function loadSettings(storage) {
  try {
    return { sound: JSON.parse(storage.getItem(SETTINGS_KEY))?.sound === true };
  } catch {
    return { sound: false };
  }
}

export function saveSettings(storage, settings) {
  return worked(() => storage.setItem(SETTINGS_KEY, JSON.stringify({ sound: settings.sound === true })));
}
