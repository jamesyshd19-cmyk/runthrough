// Saving plans in the browser. The caller passes the storage in, so a test can use a fake one.
// Any call to the storage can throw: the browser can block it, or it can be full.
import { LIMITS, OUTCOMES, cleanMarks, createPlan, mergePlans, normalizePlan } from "./plan.js";
import { fromText, readPlanText } from "./share.js";

const PLAN_START = "runthrough:plan:";
const LAST_KEY = "runthrough:last";
const SETTINGS_KEY = "runthrough:settings";
const RUN_KEY = "runthrough:run";
const MAX_RUN_AGE = 12 * 60 * 60 * 1000;
const scoped = (key, project) => project ? `${key}:${project}` : key;
export const tabKey = project => scoped("runthrough:tab", project);
export const lastKey = project => scoped(LAST_KEY, project);
export const demoKey = project => scoped("runthrough:demos", project);

/** Old lists use spaces. A plan from a file can have a space in its ID, so keep those lists as JSON. */
export function demoIds(text) {
  if (!text) return [];
  if (!text.startsWith("[")) return text.split(" ").filter(Boolean);
  const ids = JSON.parse(text);
  if (!Array.isArray(ids) || !ids.every(id => typeof id === "string" && id)) throw new Error("Unreadable demo list");
  return ids;
}

export function writeDemoIds(ids) {
  return ids.some(id => /\s|^\[/.test(id)) ? JSON.stringify(ids) : ids.join(" ");
}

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
export function savePlan(storage, plan, now = Date.now(), parse) {
  const written = worked(() => {
    const saved = openCopy(storage, plan.id, parse);
    if (saved.problem !== null && saved.problem !== "missing") throw new Error(`The saved copy is ${saved.problem}`);
    writePlan(storage, saved.plan ? mergePlans(plan, saved.plan) : plan, now);
  });
  // Losing the shortcut to this plan does not undo the save.
  if (written) worked(() => storage.setItem(LAST_KEY, plan.id));
  return written;
}

/** Reads saved text. Throws a PlanError if the text is not a plan. */
export function readSaved(text) {
  return fromText(text);
}

/**
 * Like `readSaved`, with the marks that say when each field was edited. Only tabs need them, to join their copies.
 * An older version of the app saves no marks. Then the copy has none.
 */
export function readCopy(text, parse) {
  const { plan, marks } = readPlanText(text, parse);
  return addMarks(plan, marks);
}

const addMarks = (plan, marks) => (marks ? { ...plan, marks: cleanMarks(marks, plan) } : plan);

/** The marks stay out of the plan on the screen, so a file or a link never carries them. */
export function openPlan(storage, id) {
  const { plan, problem } = openCopy(storage, id);
  if (plan) delete plan.marks;
  return { plan, problem };
}

export function openCopy(storage, id, parse) {
  let text;
  try {
    text = storage.getItem(planKey(id));
  } catch {
    return { plan: null, problem: "blocked" };
  }
  if (text === null) return { plan: null, problem: "missing" };
  try {
    // Use the id from the key. If the text holds another id, a save would overwrite another project.
    return { plan: { ...readCopy(text, parse), id }, problem: null };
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
    const { plan: { name, moment }, savedAt: date } = readPlanText(text);
    const time = Date.parse(date);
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

/** Chooses the plan for a page that opens. It always returns a plan. */
export function startPlan(storage, wantedId = null, { project = "", oldTab = null } = {}) {
  let problem = null;
  const tried = new Set();
  const linked = new Set();
  // Try this tab first. A failure to read an older choice must not hide a readable plan.
  function* choices() {
    yield wantedId;
    try {
      yield storage.getItem(lastKey(project));
    } catch {
      problem ??= !storage || !project ? "blocked" : "choice";
    }
    if (!project) return;
    try {
      // The port can belong to a different folder now. Old choices need a link to this team.
      for (const id of demoIds(storage.getItem(demoKey(project)))) linked.add(id);
      if (linked.has(oldTab)) yield oldTab;
      if (linked.size) {
        const last = storage.getItem(LAST_KEY);
        if (linked.has(last)) yield last;
      }
    } catch {
      problem ??= "choice";
    }
  }
  for (const id of choices()) {
    if (!id || tried.has(id)) continue;
    tried.add(id);
    const opened = openPlan(storage, id);
    if (opened.plan) return { plan: opened.plan, savedBefore: true, problem };
    if (opened.problem !== "missing") problem ??= opened.problem;
  }

  const plans = listPlans(storage);
  const newest = plans.find(entry => entry.readable && (!project || linked.has(entry.id)));
  const plan = newest ? openPlan(storage, newest.id).plan : null;
  const others = project && !plan && plans.some(entry => entry.readable);
  return { plan: plan ?? createPlan(), savedBefore: Boolean(plan), problem, ...(others && { otherPlans: true }) };
}

// ---------- A run in progress ----------
// This uses sessionStorage, which belongs to one tab. So a reload does not lose the run, and
// two tabs do not share one.

export function saveRunInProgress(tabStorage, value, project = "") {
  return worked(() => {
    // Always paused: the time while the page is closed is not practice time.
    const session = { ...value.session, since: null };
    tabStorage.setItem(scoped(RUN_KEY, project), JSON.stringify({ ...value, session }));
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

export function loadRunInProgress(tabStorage, now, project = "", unavailable = null) {
  let raw;
  try {
    raw = tabStorage.getItem(scoped(RUN_KEY, project));
  } catch {
    return unavailable; // A blocked read does not mean it is safe to overwrite the slot.
  }
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw);
    // With the marks, the page still knows after a reload which edits it has seen.
    const plan = addMarks(normalizePlan(value.plan), value.plan.marks);
    const session = cleanSession(value.session, plan.steps.length);
    const savedAt = new Date(value.savedAt);
    const isRecent = now - savedAt.getTime() <= MAX_RUN_AGE; // false for a date we cannot read
    if (!session || !isRecent || typeof value.planId !== "string" || value.planId === "") return null;

    const text = (entry, limit) => (typeof entry === "string" ? entry.trim().slice(0, limit) : "");
    return {
      planId: value.planId,
      ...(typeof value.hadCopy === "boolean" && { hadCopy: value.hadCopy }),
      ...(typeof value.unsaved === "boolean" && { unsaved: value.unsaved }),
      plan,
      runId: text(value.runId, LIMITS.shortText),
      presenter: text(value.presenter, LIMITS.shortText),
      outcome: OUTCOMES.includes(value.outcome) ? value.outcome : null, // null: the user has not picked one
      note: text(value.note, LIMITS.longText),
      session,
      savedAt: savedAt.toISOString(),
    };
  } catch {
    return null; // Data that is not a run.
  }
}

/** Keep the original note, times and fields when a different tab saves the plan during the question. */
export function markRunSaved(tabStorage, { planId, runId }, project = "") {
  return markCopy(tabStorage, scoped(RUN_KEY, project), planId, runId);
}

function markCopy(tabStorage, key, planId, runId) {
  return worked(() => {
    const text = tabStorage.getItem(key);
    let run;
    try { run = JSON.parse(text); } catch { return; } // A broken entry cannot be a paused run.
    if (run?.planId === planId && (runId === undefined || run.runId === runId) && run.hadCopy === false) {
      tabStorage.setItem(key, JSON.stringify({ ...run, hadCopy: true }));
    }
  });
}

/** The same plan can be imported and deleted while this tab is showing another project. */
export function noteDeletedPlan(tabStorage, planId) {
  let complete = true;
  return worked(() => {
    const count = tabStorage.length;
    for (let i = 0; i < count; i++) {
      const key = tabStorage.key(i);
      if (key !== RUN_KEY && !key?.startsWith(RUN_KEY + ":")) continue;
      if (!markCopy(tabStorage, key, planId)) complete = false;
    }
  }) && complete;
}

export function clearRunInProgress(tabStorage, project = "") {
  return worked(() => tabStorage.removeItem(scoped(RUN_KEY, project)));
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
