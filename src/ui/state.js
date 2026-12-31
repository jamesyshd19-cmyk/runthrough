// The plan on the screen, and the only code that changes which plan that is.
// It saves, keeps one Undo, and stays in step with other tabs.
import { LIMITS, addRun, changedParts, createPlan, deleteRun, fingerprint, markEdits, matchDeletedCopies, mergePlans, mergeRuns, sameResult, stampEdits, takeParts } from "../plan.js";
import { demoIds, demoKey, lastKey, noteDeletedPlan, openCopy, openPlan, planKey, readCopy, removePlan, savePlan, startPlan, tabKey, writeDemoIds } from "../storage.js";
import { $, ask, focusFirst, keepFocus, project } from "./dom.js";

const TAB_KEY = tabKey(project);
const MESSAGE_MS = 8000;
const MAX_ANSWERS = 50;
const CANNOT_SAVE = "This browser cannot save your plan. Use “Share or save” to save a file before you close the page.";
const DELETED = "Another tab may have deleted this plan. It is still on this screen. Your next edit saves it again.";

const OLD_TAB = "Another tab with an older version of this page keeps changing this plan, so your last edits may not be saved. Reload that tab, and then edit the plan again.";
const CANNOT_READ = "The saved copy of this plan cannot be read, so it was not replaced. Use “Share or save” to save your changes in a file.";
const UNCHECKED_EDITS = "If you leave, you may lose edits from this tab or the other tab. A file saves only the changes you can see here.";

/** Some privacy settings block storage. The page still works, but it cannot remember the plan. */
function findStorage(name) {
  try {
    return window[name];
  } catch {
    return null;
  }
}

export const storage = findStorage("localStorage");
export const tabStorage = findStorage("sessionStorage");

const memory = new Map(); // What the browser did not take. It is here until the page closes.
export const memoryOnly = (key) => memory.has(key);

export function readText(store, key, unavailable = null) {
  if (memory.has(key)) return memory.get(key);
  try {
    return store.getItem(key);
  } catch {
    return unavailable;
  }
}

/** An empty text removes the entry. If the browser blocks this, the page forgets it only after a reload. */
export function writeText(store, key, text) {
  try {
    if (text) store.setItem(key, text);
    else store.removeItem(key);
    memory.delete(key);
  } catch {
    memory.set(key, text);
  }
}

const started = startPlan(storage, readText(tabStorage, TAB_KEY), { project, oldTab: readText(tabStorage, tabKey()) });
export const otherPlans = Boolean(started.otherPlans);

// Opening a plan does not link it to the team. That takes a separate choice.
const links = demoKey(project);
const hereOnly = new Set();
function linkedIds() {
  try {
    // A new link in another tab still matters after one of our writes failed.
    return demoIds(storage.getItem(links));
  } catch {
    return null; // Leave a list we cannot read alone.
  }
}

export const linkedHere = id => hereOnly.has(id) || Boolean(linkedIds()?.includes(id));

export function keepDemo() {
  const id = app.plan.id, saved = linkedIds();
  if (saved?.includes(id)) return true;
  if (hereOnly.has(id)) return false;
  if (saved) {
    try {
      storage.setItem(links, writeDemoIds([id, ...saved].slice(0, 30)));
      return true;
    } catch { /* Keep only this choice in this tab, never a stale copy of the list. */ }
  }
  hereOnly.add(id);
  say("This browser cannot remember the team for this demo. You can still use it in this tab.", { stay: true });
  return false;
}

/** `app.plan` is the plan on the screen. `app.running` is true during a practice run. */
export const app = { plan: started.plan, running: false };

let undo = null;     // { plan, parts } to put back what an edit changed, { decide, isYes } for a decision, or { deleted } to restore a whole plan.
let unsaved = false; // The last save failed, so the edits are only on this screen.
let unsavedRunEdits = false; // Failed edits in a live or resumed run stay protected after Stop until saved.
let hadCopy = started.savedBefore; // Do not rely on reading the same plan successfully twice.
let createdHere = !started.savedBefore;
let cameFrom = [];   // Where to return the keyboard when the message closes.
let hiding = null;   // The timer that hides a message.
let isLate = false;  // Another tab saved while the user was typing here, so this screen is not up to date.
let metOld = false;  // A tab with an older version of the app saved this plan.
let answers = 0;     // How often this tab then saved again by itself, since the last edit here.
// Both of these have `marks`, which say when each field was edited. `app.plan` never has them.
let seen = withMarks(app.plan); // The fields at the last save. They show what the user changed since then.
let known = seen;    // Everything that this tab knows. It has more than the screen while the user types or practises.
let pendingOther = null; // Edits received before we could check that the plan still exists.
const mayLoseEdits = () => unsaved || pendingOther !== null;
const localCopies = new Set(); // IDs given to copies in this tab that we have not written yet.
const recentCopies = new Map(); // Results that a simultaneous save can replace before a deletion arrives.

// ---------- Drawing ----------

const fullDraws = [];
const resultDraws = [];

/**
 * Each part of the screen registers here.
 * `full` rebuilds inputs. It runs when the plan is replaced.
 * `results` draws what depends on the inputs. It also runs while the user types, so it must not touch them.
 */
export function onDraw({ full, results }) {
  if (full) fullDraws.push(full);
  if (results) resultDraws.push(results);
}

const drawResults = () => resultDraws.forEach((draw) => draw());

export function redrawAll() {
  keepFocus(() => {
    fullDraws.forEach((draw) => draw());
    drawResults();
  });
}

/**
 * Shows a message. One with an Undo button stays until the next edit.
 * Problems stay too (`stay`). Other messages go away, because they cover part of the page.
 */
export function say(text, { stay = false } = {}) {
  clearTimeout(hiding);
  if (text && !undo && !stay) hiding = setTimeout(() => say(""), MESSAGE_MS);
  const active = document.activeElement;
  if ($("message").hidden) cameFrom = active?.id ? [active.id] : [];
  const inMessage = $("message").contains(active);
  $("message-text").textContent = text;
  $("message").hidden = !text && !undo;
  $("undo").hidden = !undo;
  if (inMessage && $("message").hidden) focusFirst(cameFrom);
  else if (!undo && active === $("undo")) $("close-message").focus();
  // On a phone the message can cover the field in use. The page scrolls just enough to show it.
  if (text && document.activeElement?.matches("input, textarea")) document.activeElement.scrollIntoView({ block: "nearest" });
}

/** The original button is gone. Try the restored field first, then a neighbour. */
export function focusUndo(...ids) {
  if (!undo) return focusFirst(ids);
  undo.focus = ids;
  cameFrom = [...ids, "workspace"]; // The user can switch views before closing the message.
  $("undo").focus({ preventScroll: true });
}

// ---------- Saving ----------

// A storage event only reaches other tabs. Report local changes as well so that an
// interrupted run can remember a saved copy even after the user switches plans.
let reportCopy = () => {};
export function onPlanCopy(callback) {
  reportCopy = callback;
}

// A different project in this tab might resume the plan after we leave.
const pendingDeletions = new Set();
function rememberDeletion(id) {
  if (noteDeletedPlan(tabStorage, id)) pendingDeletions.delete(id);
  else pendingDeletions.add(id);
}

// Keep the evidence in this tab only. A deletion names an ID, but the notes and times must also match.
function rememberResult(run) {
  recentCopies.delete(run.id);
  recentCopies.set(run.id, run);
  if (recentCopies.size > LIMITS.runs) recentCopies.delete(recentCopies.keys().next().value);
}

function rememberCopies(plan) {
  for (const run of plan.runs) if (run.keptFrom) rememberResult(run);
}

/** A late event can be the only copy of an edit. Keep it until a save or a confirmed deletion. */
function rememberOther(other) {
  if (!other) return;
  // The next event can delete the original. Match it now, before only its ID remains.
  // Keep unrelated runs out of the waiting copy in case the whole plan was deleted.
  const matches = known.runs.filter(copy => copy.keptFrom && other.runs.some(run => !run.keptFrom && sameResult(copy, run)));
  const incoming = matches.length ? mergeRuns(other, { ...other, runs: matches }) : other;
  pendingOther = pendingOther ? mergePlans(pendingOther, incoming) : incoming;
}

function readForMerge({ retry = false, parse } = {}) {
  let copy = openCopy(storage, app.plan.id, parse);
  if (retry && copy.problem === "blocked") copy = openCopy(storage, app.plan.id, parse);
  if (copy.problem === "missing") {
    pendingOther = null;
    // A new plan can have local results before its first successful save.
    if (hadCopy) recentCopies.clear();
  }
  return copy;
}

/** Before a split, save the other tab's changes to the original, without the practised edits. */
function keepOriginal(stored) {
  if (!pendingOther) return true;
  const merged = mergePlans(stored, pendingOther);
  if (merged !== stored && !savePlan(storage, merged)) return false;
  pendingOther = null;
  return true;
}

/** Use the words on stage and the latest decisions about the runs. */
function separatePlan(ours, joined) {
  return { ...mergeRuns(ours, joined), id: crypto.randomUUID() };
}

/** Still try to save the retired IDs for older files, but do not warn about losing a saved result. */
function missingOnlyLocalCopies(stored, plan) {
  if (!stored || !localCopies.size) return false;
  // Keep actual deletions, including a user deleting a local copy before it could save.
  const deletedRuns = plan.deletedRuns.filter(id => !localCopies.has(id) || plan.deletedCopies?.[id]
    || stored.runs.some(run => run.id === id));
  return deletedRuns.length < plan.deletedRuns.length && mergePlans(stored, { ...plan, deletedRuns }) === stored;
}

/** The saved copy of the plan on the screen, or null if there is nothing we can read. */
function readStored(parse) {
  return readForMerge({ parse }).plan;
}

/** The plan on this screen, for a run that goes on after a reload. */
export const planWithMarks = () => ({ ...app.plan, marks: seen.marks });
// Recovery keeps the words being practised, but must not bring back a deleted result.
export function planForRun() {
  const plan = [known, pendingOther].filter(Boolean).reduce(mergeRuns, planWithMarks());
  return { planId: app.plan.id, plan, hadCopy, unsaved };
}
export const newInThisTab = () => createdHere && !hadCopy;

/** Check before asking to continue. Another tab can delete the saved copy while the question is open. */
export function runSaveState(last) {
  const { plan: stored, problem } = openCopy(storage, last.planId);
  return {
    // A missing flag can also mean that someone deleted the plan before this page opened.
    savedBefore: last.hadCopy !== false || Boolean(stored) || problem === "unreadable",
    // Older runs did not say whether the latest edit saved. Protect it if we cannot check.
    unsavedBefore: last.unsaved ?? (!stored || mergePlans(stored, last.plan) !== stored
      || changedParts(stored, last.plan).length > 0),
  };
}

/** Keep the edits without opening another plan, restoring a deletion or replacing newer text. */
export function keepRunEdits(last) {
  if (app.plan.id !== last.planId || unsaved) return false;
  const stored = readStored();
  if (!stored) return false;
  const joined = mergePlans(stored, last.plan);
  // We do not know which fields failed to save. Check that the merge keeps them all.
  if (changedParts(joined, last.plan).length) return false;
  if (joined !== stored && !savePlan(storage, joined)) return false;
  sync();
  const saved = readStored();
  return Boolean(saved) && changedParts(saved, last.plan).length === 0;
}

/** Finds the marks of a plan that opens now. A plan that is not saved here has none yet. */
function withMarks(plan) {
  if (plan.marks) return structuredClone(plan);
  const stored = openCopy(storage, plan.id).plan;
  const isSaved = stored && changedParts(plan, stored).length === 0;
  return markEdits(structuredClone(plan), isSaved ? stored : plan);
}

/** Makes `copy` the plan on this screen. Its edit times are right already. */
function adopt(copy, { opening = false } = {}) {
  // Only the opening snapshot also supplies the runs for later merges. Typing compares editable fields alone.
  seen = structuredClone(opening ? copy : { ...copy, runs: [] });
  if (opening) known = seen;
  const { marks, ...plan } = copy;
  app.plan = plan;
}

/** Saves the edits on this screen. Call it after each edit. */
export function save() {
  // Other tabs can write between reads. Reuse only the parsed JSON for identical text during this save.
  // Each read still cleans the plan, checks the clock and assigns missing IDs.
  let last;
  function parse(text) {
    if (!last || last.text !== text) last = { text, value: JSON.parse(text) };
    return last.value;
  }
  const newest = [readStored(parse), pendingOther].filter(Boolean).reduce(mergePlans, known);
  adopt(stampEdits(app.plan, seen, Date.now(), newest));
  answers = 0;
  sync(null, { isEdit: true, parse });
  rememberInTab();
}

/**
 * Joins this screen with all that this tab knows, with the saved copy, and with `other` if there is one.
 * Then it saves, if the saved copy misses something. A tab can write over a save that did not reach it yet,
 * and then each tab finds out here that its own edit is missing. It stops when the saved copy has everything.
 */
function sync(other = null, { isEdit = false, parse } = {}) {
  const { plan: stored, problem } = readForMerge({ retry: Boolean(other), parse });
  if (stored || other) hadCopy = true;
  // Even a late event from before a deletion must not save the plan again.
  if (!isEdit && hadCopy && problem === "missing") {
    if (!app.running) say(DELETED, { stay: true });
    return;
  }
  if (other && !other.marks) metOld = true;
  // A second read inside savePlan could succeed after a deletion. A refresh must never recreate the plan.
  if (problem === "blocked" || problem === "unreadable") {
    rememberOther(other);
    if (isEdit) {
      // Save and Undo both need the latest local edit, even when the browser refused the read.
      unsaved = true;
      known = mergePlans(planWithMarks(), known);
    }
    if (!app.running) say(problem === "blocked" ? CANNOT_SAVE : CANNOT_READ, { stay: true });
    return;
  }
  const ours = planWithMarks();
  const joined = [stored, known, pendingOther, other].filter(Boolean).reduce(mergePlans, ours);
  // A newer field could hide a failed edit. Keep the run intact until we can save it separately.
  if (app.running && unsaved && changedParts(joined, ours).length) {
    known = mergeRuns(known, joined);
    return rememberOther(other);
  }
  if (!app.running && stored && unsavedRunEdits && changedParts(joined, ours).length) {
    rememberOther(other);
    if (!keepOriginal(stored)) return say(CANNOT_SAVE, { stay: true });
    switchTo(separatePlan(ours, joined),
      "Your changes are in a separate plan. The other plan has newer edits.", { unsavedBefore: true });
    return save();
  }
  known = joined;
  const { marks, ...plain } = known;
  const mine = stored?.marks ? known : plain;
  const isSaved = stored && mergePlans(stored, mine) === stored;
  // An older version cannot see which edit of a field is newer. Without a limit, all tabs could answer each other forever.
  if (metOld && !isSaved) answers += 1;
  const isTooMuch = answers > MAX_ANSWERS;
  const wrote = !isSaved && !isTooMuch && savePlan(storage, known, Date.now(), parse);
  unsaved = !isSaved && !wrote && !missingOnlyLocalCopies(stored, mine);
  if (!unsaved) {
    if (wrote) localCopies.clear();
    pendingOther = null;
    // A recovered first save also has to open in a new tab for this project.
    if (project && (isEdit || unsavedRunEdits || !hadCopy)) writeText(storage, lastKey(project), app.plan.id);
    reportCopy(planKey(app.plan.id));
    hadCopy = true;
    unsavedRunEdits = false;
  }
  isLate = known !== ours && (app.running || isTyping());
  if (known !== ours && !isLate) {
    dropOldUndo(known);
    adopt(known);
    redrawAll();
  }
  if (!unsaved || app.running) return;
  // It also refuses to write over a saved copy that nobody can read.
  const isUnreadable = openPlan(storage, app.plan.id).problem === "unreadable";
  say(isUnreadable ? CANNOT_READ : isTooMuch ? OLD_TAB : CANNOT_SAVE, { stay: true });
}

/** A redraw replaces the fields. That would break a word or a number that is only half there. */
function isTyping() {
  const field = document.activeElement;
  return document.hasFocus() && $("planner").contains(field) && field.matches("textarea, input:not([type=checkbox])");
}

/** When the user leaves a field, show what we kept back. Wait a moment, because a redraw during a click would lose the click. */
function catchUpLater() {
  if (isLate) setTimeout(() => { if (isLate && !app.running) showOtherTab(); }, 300);
}

/** Undo must not remove an edit from another tab, so it forgets what the other tab changed. `next` is the plan with that edit. */
function dropOldUndo(next) {
  const aboutRuns = (plan) => JSON.stringify([fingerprint(plan), plan.keptRuns]);
  if (undo?.decide && aboutRuns(next) !== aboutRuns(app.plan)) undo = null;
  if (!undo?.parts) return;
  const parts = changedParts(app.plan, next);
  const left = undo.parts.filter((part) => !parts.includes(part));
  undo = left.length > 0 ? { ...undo, parts: left } : null;
}

const rememberInTab = () => writeText(tabStorage, TAB_KEY, app.plan.id); // Without it, this tab opens the last plan after a reload.

/** Call this before another plan opens. It asks first if this plan could not be saved. */
export async function readyToLeave() {
  // This is a retry, not a new edit. It must still respect a deletion in another tab.
  if (mayLoseEdits()) sync();
  if (!mayLoseEdits()) return true;
  return await ask({
    title: pendingOther ? "Leave before checking all changes?" : "Leave this plan? It is not saved",
    text: pendingOther ? UNCHECKED_EDITS
      : "This browser could not save your last changes. They are lost if you open another plan, unless you have them in a file. To save a file, stay here and use “Share or save”.",
    yes: "Leave without saving",
    no: "Stay here",
  }) === true;
}

// ---------- Changing the plan ----------

/** Undo goes away at the first letter, also in a field that saves later. Else a click on it would come after that save. */
export function forgetUndo() {
  undo = null;
  say("");
}

/** Call this after any edit to `app.plan`. */
export function changed() {
  forgetUndo();
  drawResults();
  save();
}

/** Replaces this plan with a new version of itself, for an edit that rebuilds the inputs. */
export function replacePlan(next, text = "") {
  undo = null;
  app.plan = next;
  redrawAll();
  if (text !== null) say(text); // A team link can fail even when the plan saves. Keep that warning.
  save();
}

/** Like `replacePlan`, but for edits that remove something, so the user can undo them. */
export function replaceWithUndo(next, text, before = app.plan) {
  const parts = changedParts(before, next);
  undo = parts.length > 0 ? { plan: before, parts } : null;
  app.plan = next;
  redrawAll();
  say(text);
  save();
}

/** For a decision that stays in the plan with its date. `decide(plan, isYes)` returns the plan with it. Undo is a newer decision, so it also wins in other tabs. */
export function decideWithUndo(decide, text, isYes = true) {
  undo = { decide, isYes };
  app.plan = decide(app.plan, isYes);
  redrawAll();
  say(text);
  save();
}

/** Shows this plan after it was joined with a copy from a file. The parts keep the times of their edits, so an old text never looks new. */
export function joinWithUndo(other, text) {
  const next = mergePlans(app.plan, other);
  const parts = changedParts(app.plan, next);
  undo = parts.length > 0 ? { plan: app.plan, parts } : null;
  adopt(markEdits(next, seen));
  redrawAll();
  const nothingNew = parts.length === 0 && changedParts(next, other).length > 0;
  say(nothingNew ? `${text} No text in the file was newer, so your text stays.` : text);
  save();
}

/** Shows another plan. The plan that was open does not change. */
export function switchTo(plan, text, { saveNow = false, savedBefore = false, unsavedBefore = false, fresh = false } = {}) {
  if (!undo?.deleted) undo = null; // It belongs to the plan we leave. A deleted plan can still come back.
  if (plan.id !== app.plan.id) {
    localCopies.clear();
    recentCopies.clear();
  }
  unsaved = unsavedBefore;
  unsavedRunEdits = false;
  metOld = false;
  answers = 0;
  adopt(withMarks(plan), { opening: true });
  pendingOther = null;
  hadCopy = savedBefore;
  createdHere = fresh; // Even an empty file or shared link is an existing plan.
  isLate = false;
  rememberInTab();
  redrawAll();
  say(text);
  if (saveNow) save();
}

export function newPlan() {
  switchTo(createPlan(), "This is a new plan.", { fresh: true });
}

export function deletePlan(id, name) {
  const wasOpen = id === app.plan.id;
  // First reconcile edits with the saved copy. Never delete one version using only the other for Undo.
  if (wasOpen && mayLoseEdits()) {
    sync();
    if (app.plan.id !== id) return; // The new copy and the original both stay.
    if (mayLoseEdits()) {
      say(pendingOther ? "The plan was not deleted. " + UNCHECKED_EDITS
        : "This browser could not save your changes. The plan was not deleted. Use “Share or save” to keep a file.", { stay: true });
      return;
    }
  }
  const text = readText(storage, planKey(id));
  if (text === null || !removePlan(storage, id)) {
    say("This browser could not delete the plan.", { stay: true });
    return;
  }
  rememberDeletion(id);
  reportCopy(planKey(id));
  undo = { deleted: { id, text, wasOpen } };
  const message = `“${name}” deleted.`;
  if (wasOpen) {
    const { plan, savedBefore } = startPlan(storage, null, { project });
    switchTo(plan, message, { savedBefore, fresh: !savedBefore });
  } else say(message);
}

export function undoLast() {
  if (!undo) return;
  if (undo.deleted) restorePlan(undo.deleted);
  else if (undo.decide) decideWithUndo(undo.decide, undo.isYes ? "Undone." : "Done again.", !undo.isYes);
  else swapPlans(undo);
}

/** Puts back only what the edit changed, so practice runs and other edits stay. Pressing it again goes back. */
function swapPlans({ plan: before, parts, focus }) {
  undo = { plan: app.plan, parts, focus };
  app.plan = takeParts(app.plan, before, parts);
  redrawAll();
  say("Undone.");
  save();
  if (focus && document.activeElement === $("undo")) focusFirst(focus);
}

async function restorePlan({ id, text, wasOpen }) {
  if (wasOpen && mayLoseEdits() && !await readyToLeave()) return;
  try {
    // Another tab may have saved the plan again. Then join the two copies, so that no practice run is lost.
    if (storage.getItem(planKey(id)) !== null) {
      if (!savePlan(storage, { ...readCopy(text), id })) throw new Error("The copies could not be joined");
    } else if (text !== null) storage.setItem(planKey(id), text);
  } catch {
    say("This browser could not bring the plan back. Try Undo again.");
    return;
  }
  undo = null;
  reportCopy(planKey(id));
  const { plan } = wasOpen ? openPlan(storage, id) : { plan: null };
  if (plan) switchTo(plan, "The plan is back.", { savedBefore: true });
  else say("The plan is back.");
}

// ---------- Two tabs ----------

/** Reads what another tab wrote, or returns null if nobody can read it. */
function readOther(text) {
  try {
    return { ...readCopy(text), id: app.plan.id };
  } catch {
    return null; // Then there is only the saved copy to look at.
  }
}

/** Shows what another tab saved. `other` is what that tab wrote. A save at the same moment may have replaced it. */
function showOtherTab(other = null) {
  const before = app.plan;
  sync(other);
  if (app.plan !== before && app.plan.id === before.id && !unsaved) say(undo ? $("message-text").textContent : "Updated from another tab.");
}

/** An identical result can replace the copy while the confirmation is open, even before a redraw. */
export function deleteResult(planId, run) {
  if (app.plan.id !== planId) return;
  const { plan: stored, problem } = readForMerge({ retry: true });
  // Without a storage area, the only copy is here. The user can still edit and export it.
  if (storage && (problem === "blocked" || problem === "unreadable")) {
    return say("The run was not deleted. Try again when this browser can read the saved plan.", { stay: true });
  }
  if (hadCopy && problem === "missing") {
    return say("The run was not deleted. Another tab removed this plan. Edit the plan to save it again first.", { stay: true });
  }
  const latest = [stored, known, pendingOther].filter(Boolean).reduce(mergeRuns, app.plan);
  const current = latest.runs.find(item => sameResult(item, run));
  if (!current) {
    say("This run is no longer in the plan.");
    return sync();
  }
  rememberResult(current);
  replacePlan(deleteRun(latest, current.id), "Run deleted.");
}

/** Compare before leaving the stage. A duplicate tab can finish the same paused run. */
function runConflict(run, stored) {
  const copies = [app.plan, known, stored, pendingOther].filter(Boolean);
  if (copies.some(plan => plan.deletedRuns.includes(run.id)
    || Object.values(plan.deletedCopies ?? {}).includes(run.id))) return "deleted";
  const result = { ...run, fingerprint: fingerprint(app.plan) };
  const matches = copies.flatMap(plan => plan.runs.filter(item => item.id === run.id || item.keptFrom === run.id));
  if (matches.length && !matches.some(item => sameResult(item, result))) return "different";
  return "";
}

/** Write before closing the finish form. A failed write must not join a different run by ID. */
export function saveFinishedRun(run, { another = false } = {}) {
  const { plan: stored, problem } = readForMerge({ retry: true });
  const conflict = runConflict(run, stored);
  if (conflict) return conflict;
  if (problem === "blocked" || problem === "unreadable") {
    // Even a live tab can have a duplicate. Only the explicit choice permits a new ID.
    return another ? "local" : "unknown";
  }
  const ours = planWithMarks();
  const joined = [stored, known, pendingOther].filter(Boolean).reduce(mergePlans, ours);
  const separate = unsavedRunEdits && stored && changedParts(joined, ours).length > 0;
  if (separate && !keepOriginal(stored)) return "failed";
  const plan = separate ? separatePlan(ours, joined) : joined;
  const next = addRun(plan, run, app.plan);
  // A duplicate can already have saved this result. A redundant write could fail
  // and offer to keep the same rehearsal under a second ID.
  const duplicate = !separate && stored && next === plan;
  if (!duplicate || mergePlans(stored, next) !== stored) {
    if (savePlan(storage, next)) localCopies.clear();
    else if (!duplicate || !missingOnlyLocalCopies(stored, next)) return "failed";
  }

  let message = "Run saved.";
  if (separate) message = "Run and changes saved in a separate plan. The other plan has newer edits.";
  else if (hadCopy && !stored) message = "Run saved. Another tab may have deleted this plan, so the plan is saved again too.";
  if (project) writeText(storage, lastKey(project), next.id);
  reportCopy(planKey(next.id));
  undo = null;
  switchTo(next, message, { savedBefore: true });
  return "";
}

/** Another tab can save while the failed finish form is open. Reuse an identical result. */
export function keepFinishedRun(run, { another = false } = {}) {
  const { plan: stored, problem } = readForMerge();
  const conflict = runConflict(run, stored);
  if (conflict) return conflict;
  if (!another && (problem === "blocked" || problem === "unreadable")) return "unknown";
  undo = null;
  const result = { ...run, fingerprint: fingerprint(app.plan) };
  const saved = [stored, known, pendingOther, app.plan]
    .map(plan => plan?.runs.find(item => sameResult(item, result))).find(Boolean);
  const local = another ? run : { ...run, id: crypto.randomUUID(), keptFrom: run.id };
  // Bring the other tab's results into view now, before the next edit. Keep
  // the practised text on screen even if it was the only copy of a failed edit.
  const rehearsals = [stored, known, pendingOther].filter(Boolean).reduce(mergeRuns, planWithMarks());
  const next = addRun(rehearsals, saved || local);
  known = mergePlans(next, known);
  if (saved && stored && !pendingOther && !changedParts(stored, next).length) {
    const merged = mergePlans(stored, known);
    if (merged === stored || missingOnlyLocalCopies(stored, known)) {
      switchTo(merged, "Another tab saved this run.", { savedBefore: true });
      return;
    }
  }
  if (!saved && !another) {
    for (const id of localCopies) {
      if (!next.deletedRuns.includes(id) && !next.runs.some(item => item.id === id)) localCopies.delete(id);
    }
    localCopies.add(local.id);
  }
  adopt(next);
  unsaved = true;
  redrawAll();
  say(CANNOT_SAVE, { stay: true });
}

/** Either kind of run can hold the only copy of an edit. Recheck storage after a reload. */
export function beginRun({ resumed = false } = {}) {
  app.running = true;
  unsavedRunEdits = unsaved;
  if (resumed || pendingOther) sync();
}

/** After a run that was not saved, show what another tab did in the meantime. */
export function catchUp() {
  if (hadCopy || unsaved || readStored()) showOtherTab();
}

export function listenForOtherTabs() {
  window.addEventListener("pagehide", () => pendingDeletions.forEach(rememberDeletion));
  window.addEventListener("storage", (event) => {
    // The key is null when another tab clears everything.
    if (event.storageArea !== storage) return;
    if (event.key?.startsWith(planKey(""))) {
      if (event.newValue === null) rememberDeletion(event.key.slice(planKey("").length));
      reportCopy(event.key);
    }
    if (event.key !== null && event.key !== planKey(app.plan.id)) return;
    if (event.newValue === null) {
      pendingOther = null;
      recentCopies.clear();
      if (event.key !== null && event.oldValue !== null) hadCopy = true;
      if (!app.running && hadCopy) say(DELETED, { stay: true });
      return;
    }
    // During a run, the screen waits until it ends. But an edit that got lost goes back at once.
    let other = readOther(event.newValue);
    if (other) {
      const before = other.deletedCopies && event.oldValue && readOther(event.oldValue);
      if (before) rememberCopies(before);
      // Either tab may close just after writing. Match a deletion from either side while we have both results.
      const evidence = { runs: [...recentCopies.values()] };
      known = matchDeletedCopies(known, evidence, other);
      other = matchDeletedCopies(other, evidence, known);
      rememberCopies(other);
    }
    if (app.running) sync(other);
    else showOtherTab(other);
  });
  window.addEventListener("beforeunload", (event) => {
    if (mayLoseEdits()) event.preventDefault();
  });
  $("planner").addEventListener("focusout", catchUpLater);
  window.addEventListener("blur", catchUpLater);
  $("undo").addEventListener("click", undoLast);
  $("close-message").addEventListener("click", forgetUndo);
}

export function sayStartProblem() {
  if (started.problem === "choice") say("This browser could not read the last choice for this project. Check “Your plans” for saved demos.", { stay: true });
  if (started.problem === "blocked") say(CANNOT_SAVE, { stay: true });
  if (started.problem === "unreadable") {
    say("The last plan could not be read, so this is a different one. Its data is still in this browser.", { stay: true });
  }
}
