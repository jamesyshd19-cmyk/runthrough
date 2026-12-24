// The plan on the screen, and the only code that changes which plan that is.
// It saves, keeps one Undo, and stays in step with other tabs.
import { createPlan, mergeRuns } from "../plan.js";
import { openPlan, planKey, removePlan, savePlan, startPlan } from "../storage.js";
import { $, ask, keepFocus } from "./dom.js";

const TAB_KEY = "runthrough:tab"; // In sessionStorage, so each tab remembers its own plan.
const MESSAGE_MS = 8000;
const CANNOT_SAVE = "This browser cannot save your plan. Use “Share or save” to save a file before you close the page.";

const CANNOT_READ = "The saved copy of this plan cannot be read, so it was not replaced. Use “Share or save” to save your changes in a file.";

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

function readText(store, key) {
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

const started = startPlan(storage, readText(tabStorage, TAB_KEY));

/** `app.plan` is the plan on the screen. `app.running` is true during a practice run. */
export const app = { plan: started.plan, running: false };

let undo = null;             // { plan } to swap back, or { deleted } to restore a whole plan.
let unsaved = false;          // The last save failed, so the edits are only on this screen.
let hiding = null;            // The timer that hides a message.
let changedElsewhere = false; // Another tab saved this plan during a run.
let lastText = readText(storage, planKey(app.plan.id)); // What this tab last read or saved.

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
  $("message-text").textContent = text;
  $("message").hidden = !text && !undo;
  $("undo").hidden = !undo;
  // On a phone the message can cover the field in use. The page scrolls just enough to show it.
  if (text && document.activeElement?.matches("input, textarea")) document.activeElement.scrollIntoView({ block: "nearest" });
}

// ---------- Saving ----------

/** The saved copy of the plan on the screen, or null if there is nothing we can read. */
function readStored() {
  return openPlan(storage, app.plan.id).plan;
}

export function save() {
  const key = planKey(app.plan.id);
  // If another tab saved since we last looked, keep its practice runs.
  if (readText(storage, key) !== lastText) {
    const stored = readStored();
    if (stored) app.plan = mergeRuns(app.plan, stored);
  }
  unsaved = !savePlan(storage, app.plan);
  if (unsaved) {
    // It also refuses to write over a saved copy that nobody can read.
    say(openPlan(storage, app.plan.id).problem === "unreadable" ? CANNOT_READ : CANNOT_SAVE, { stay: true });
    return;
  }
  lastText = readText(storage, key);
  rememberInTab();
}

function rememberInTab() {
  try {
    tabStorage.setItem(TAB_KEY, app.plan.id);
  } catch {
    // Then this tab opens the last plan after a reload.
  }
}

/** The user has the plan in a file, so nothing is lost if they leave it. */
export function savedInFile() {
  unsaved = false;
}

/** Call this before another plan opens. It asks first if this plan could not be saved. */
export async function readyToLeave() {
  if (unsaved) save(); // There may be space again.
  if (!unsaved) return true;
  return await ask({
    title: "Leave this plan? It is not saved",
    text: "This browser could not save your last changes. They are lost if you open another plan. To keep them, stay here and use “Share or save” to save a file.",
    yes: "Leave without saving",
    no: "Stay here",
  }) === true;
}

// ---------- Changing the plan ----------

/** Call this after any edit to `app.plan`. */
export function changed() {
  undo = null;
  say("");
  drawResults();
  save();
}

/** Replaces this plan with a new version of itself, for an edit that rebuilds the inputs. */
export function replacePlan(next, text = "") {
  undo = null;
  app.plan = next;
  redrawAll();
  say(text);
  save();
}

/** Like `replacePlan`, but for edits that remove something, so the user can undo them. */
export function replaceWithUndo(next, text, before = app.plan) {
  undo = { plan: before };
  app.plan = next;
  redrawAll();
  say(text);
  save();
}

/** Shows another plan. The plan that was open does not change. */
export function switchTo(plan, text, { saveNow = false } = {}) {
  if (undo?.plan) undo = null; // It belongs to the plan we leave. A deleted plan can still come back.
  app.plan = plan;
  unsaved = false;
  lastText = readText(storage, planKey(plan.id));
  rememberInTab();
  redrawAll();
  say(text);
  if (saveNow) save();
}

export function newPlan() {
  switchTo(createPlan(), "This is a new plan.");
}

export function deletePlan(id, name) {
  const text = readText(storage, planKey(id));
  if (!removePlan(storage, id)) {
    say("This browser could not delete the plan.", { stay: true });
    return;
  }
  const wasOpen = id === app.plan.id;
  undo = { deleted: { id, text, wasOpen } };
  const message = `“${name}” deleted.`;
  if (wasOpen) switchTo(startPlan(storage).plan, message);
  else say(message);
}

export function undoLast() {
  if (!undo) return;
  if (undo.deleted) restorePlan(undo.deleted);
  else swapPlans(undo.plan);
}

/** Undo changes the plan, but it never removes a practice run. Pressing it again goes back. */
function swapPlans(before) {
  undo = { plan: app.plan };
  app.plan = mergeRuns(before, app.plan);
  redrawAll();
  say("Undone.");
  save();
}

function restorePlan({ id, text, wasOpen }) {
  try {
    // Another tab may have saved the plan again. Then its copy is newer, so keep it.
    if (text !== null && storage.getItem(planKey(id)) === null) storage.setItem(planKey(id), text);
  } catch {
    say("This browser could not bring the plan back. Try Undo again.");
    return;
  }
  undo = null;
  const { plan } = wasOpen ? openPlan(storage, id) : { plan: null };
  if (plan) switchTo(plan, "The plan is back.");
  else say("The plan is back.");
}

// ---------- Two tabs ----------

/**
 * Another tab changed the plan after an edit that can be undone.
 * Undo then puts back only what that edit changed. If the other tab changed the same part, there is nothing to undo.
 */
function undoOnTopOf(latest) {
  const isSame = (a, b, key) => JSON.stringify(a[key]) === JSON.stringify(b[key]);
  const before = undo.plan;
  const after = app.plan;
  const parts = Object.keys(before).filter((key) =>
    !["runs", "deletedRuns"].includes(key) && !isSame(before, after, key) && isSame(latest, after, key));
  if (!parts.length) return null;
  return { plan: { ...latest, ...Object.fromEntries(parts.map((key) => [key, before[key]])) } };
}

/** Shows the version another tab saved, with the runs of both copies. */
export function showOtherTab() {
  changedElsewhere = false;
  const stored = readStored();
  if (!stored) return;
  const latest = mergeRuns(stored, app.plan);
  if (undo?.plan) undo = undoOnTopOf(latest);
  app.plan = latest;
  lastText = readText(storage, planKey(latest.id));
  redrawAll();
  say(undo ? $("message-text").textContent : "Updated from another tab.");
  if (latest !== stored) save(); // Give the other tab the runs it did not have.
}

/** The newest copy of this plan, for a run that just ended. */
export function newestPlan() {
  const stored = changedElsewhere ? readStored() : null;
  changedElsewhere = false;
  return stored ? mergeRuns(stored, app.plan) : app.plan;
}

/** Puts back the plan that was on the screen when the page closed during a run. */
export function returnToRunningPlan(plan) {
  switchTo(plan, "");
  // The saved copy can be newer. Then look at it when the run ends.
  const stored = readStored();
  changedElsewhere = stored !== null && JSON.stringify(stored) !== JSON.stringify(plan);
}

/** After a run that was not saved, show what another tab did in the meantime. */
export function catchUp() {
  if (changedElsewhere) showOtherTab();
}

export function listenForOtherTabs() {
  window.addEventListener("storage", (event) => {
    // The key is null when another tab clears everything.
    if (event.storageArea !== storage || (event.key !== null && event.key !== planKey(app.plan.id))) return;
    if (event.newValue === null) {
      lastText = null;
      if (!app.running) say("Another tab deleted this plan. It is still on this screen. Your next edit saves it again.", { stay: true });
      return;
    }
    if (app.running) changedElsewhere = true; // Wait until the run ends.
    else showOtherTab();
  });
  window.addEventListener("beforeunload", (event) => {
    if (unsaved) event.preventDefault();
  });
  $("undo").addEventListener("click", undoLast);
  $("close-message").addEventListener("click", () => {
    undo = null;
    say("");
  });
}

export function sayStartProblem() {
  if (started.problem === "blocked") say(CANNOT_SAVE, { stay: true });
  if (started.problem === "unreadable") {
    say("The last plan could not be read, so this is a different one. Its data is still in this browser.", { stay: true });
  }
}
