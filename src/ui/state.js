// The plan on the screen, and the only code that changes which plan that is.
// It saves, keeps one Undo, and stays in step with other tabs.
import { addEdits, changedParts, createPlan, mergePlans, stampEdits, takeParts } from "../plan.js";
import { openPlan, planKey, readSaved, removePlan, savePlan, startPlan } from "../storage.js";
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

let undo = null;     // { plan, parts } to put back what an edit changed, or { deleted } to restore a whole plan.
let unsaved = false; // The last save failed, so the edits are only on this screen.
let hiding = null;   // The timer that hides a message.
let seen = structuredClone(app.plan); // The plan at the last save. It shows what the user changed since then.
let isLate = false;  // Another tab saved while the user was typing here, so this screen is not up to date.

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

/** Makes `plan` the plan on this screen. Its edit times are right already. */
function adopt(plan) {
  app.plan = plan;
  seen = structuredClone(plan);
}

/** Saves the edits on this screen. Call it after each edit. */
export function save() {
  const now = Date.now(); // One time for both copies, or the clock could tick between them.
  const joined = addEdits(app.plan, seen, readStored() ?? seen, now);
  adopt(stampEdits(app.plan, seen, now));
  sync(joined);
  rememberInTab();
}

/** Joins this screen with the saved copy, and with `other` if there is one. Then saves, if the saved copy misses something. */
function sync(other = null) {
  const stored = readStored();
  const joined = [stored, other].filter(Boolean).reduce(mergePlans, app.plan);
  const isSaved = stored && mergePlans(stored, joined) === stored;
  unsaved = !isSaved && !savePlan(storage, joined);
  isLate = joined !== app.plan && isTyping();
  if (joined !== app.plan && !isLate) {
    dropOldUndo(changedParts(app.plan, joined));
    adopt(joined);
    redrawAll();
  }
  // It also refuses to write over a saved copy that nobody can read.
  if (unsaved) say(openPlan(storage, app.plan.id).problem === "unreadable" ? CANNOT_READ : CANNOT_SAVE, { stay: true });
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

/** Undo must not remove an edit from another tab, so it forgets the parts that the other tab changed. */
function dropOldUndo(parts) {
  if (!undo?.parts) return;
  const left = undo.parts.filter((part) => !parts.includes(part));
  undo = left.length > 0 ? { ...undo, parts: left } : null;
}

function rememberInTab() {
  try {
    tabStorage.setItem(TAB_KEY, app.plan.id);
  } catch {
    // Then this tab opens the last plan after a reload.
  }
}

/** Call this before another plan opens. It asks first if this plan could not be saved. */
export async function readyToLeave() {
  if (unsaved) save(); // There may be space again.
  if (!unsaved) return true;
  return await ask({
    title: "Leave this plan? It is not saved",
    text: "This browser could not save your last changes. They are lost if you open another plan, unless you have them in a file. To save a file, stay here and use “Share or save”.",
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
  say(text);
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

/** Shows this plan after it was joined with a copy from a file. The parts keep the times of their edits, so an old text never looks new. */
export function joinWithUndo(other, text) {
  const next = mergePlans(app.plan, other);
  const parts = changedParts(app.plan, next);
  undo = parts.length > 0 ? { plan: app.plan, parts } : null;
  adopt(next);
  redrawAll();
  const nothingNew = parts.length === 0 && changedParts(next, other).length > 0;
  say(nothingNew ? `${text} No text in the file was newer, so your text stays.` : text);
  save();
}

/** Shows another plan. The plan that was open does not change. */
export function switchTo(plan, text, { saveNow = false } = {}) {
  if (undo?.parts) undo = null; // It belongs to the plan we leave. A deleted plan can still come back.
  app.plan = plan;
  unsaved = false;
  seen = structuredClone(plan);
  isLate = false;
  rememberInTab();
  redrawAll();
  say(text);
  if (saveNow) save();
}

export function newPlan() {
  switchTo(createPlan(), "This is a new plan.");
}

export function deletePlan(id, name) {
  const wasOpen = id === app.plan.id;
  // Undo must also bring back edits that could not be saved.
  const text = wasOpen && unsaved ? JSON.stringify(app.plan) : readText(storage, planKey(id));
  if (!removePlan(storage, id)) {
    say("This browser could not delete the plan.", { stay: true });
    return;
  }
  undo = { deleted: { id, text, wasOpen } };
  const message = `“${name}” deleted.`;
  if (wasOpen) switchTo(startPlan(storage).plan, message);
  else say(message);
}

export function undoLast() {
  if (!undo) return;
  if (undo.deleted) restorePlan(undo.deleted);
  else swapPlans(undo);
}

/** Puts back only what the edit changed, so practice runs and other edits stay. Pressing it again goes back. */
function swapPlans({ plan: before, parts }) {
  undo = { plan: app.plan, parts };
  app.plan = takeParts(app.plan, before, parts);
  redrawAll();
  say("Undone.");
  save();
}

function restorePlan({ id, text, wasOpen }) {
  try {
    // Another tab may have saved the plan again. Then join the two copies, so that no practice run is lost.
    if (storage.getItem(planKey(id)) !== null) {
      if (!savePlan(storage, { ...readSaved(text), id })) throw new Error("The copies could not be joined");
    } else if (text !== null) storage.setItem(planKey(id), text);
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

/** Shows what another tab saved. `text` is what that tab wrote. A save at the same moment may have replaced it. */
function showOtherTab(text = null) {
  const before = app.plan;
  let other = null;
  try {
    if (text !== null) other = { ...readSaved(text), id: app.plan.id };
  } catch {
    // Then there is only the saved copy to look at.
  }
  sync(other);
  if (app.plan !== before && !unsaved) say(undo ? $("message-text").textContent : "Updated from another tab.");
}

/** The newest copy of this plan, for a run that just ended. */
export function newestPlan() {
  const stored = readStored();
  if (stored) adopt(mergePlans(app.plan, stored));
  return app.plan;
}

/** After a run that was not saved, show what another tab did in the meantime. */
export function catchUp() {
  if (readStored()) showOtherTab();
}

export function listenForOtherTabs() {
  window.addEventListener("storage", (event) => {
    // The key is null when another tab clears everything.
    if (event.storageArea !== storage || (event.key !== null && event.key !== planKey(app.plan.id))) return;
    if (event.newValue === null) {
      if (!app.running) say("Another tab deleted this plan. It is still on this screen. Your next edit saves it again.", { stay: true });
      return;
    }
    if (!app.running) showOtherTab(event.newValue); // During a run, wait until it ends.
  });
  window.addEventListener("beforeunload", (event) => {
    if (unsaved) event.preventDefault();
  });
  $("planner").addEventListener("focusout", catchUpLater);
  window.addEventListener("blur", catchUpLater);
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
