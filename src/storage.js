// Saving the plan in the browser. The caller passes the storage in, so a test can use a fake one.
import { createPlan } from "./plan.js";
import { fromFile } from "./share.js";

export const PLAN_KEY = "runthrough:plan";
// The same length as PLAN_KEY, so moving a plan here never needs more space.
export const LOST_KEY = "runthrough:lost";

/** Reads saved text. Throws a PlanError if the text is not a plan. */
export function readSaved(text) {
  const plan = fromFile(text);
  // Plans from the first beta have no id. A fixed one lets every tab agree without saving anything.
  return JSON.parse(text).id === plan.id ? plan : { ...plan, id: "first-beta-plan" };
}

export function loadPlan(storage) {
  let saved;
  try {
    saved = storage.getItem(PLAN_KEY);
  } catch {
    return { plan: createPlan(), problem: "blocked" };
  }
  if (saved === null) return { plan: createPlan(), problem: null };

  try {
    return { plan: readSaved(saved), problem: null };
  } catch {
    return { plan: createPlan(), problem: moveUnreadable(storage, saved) ? "unreadable" : "stuck" };
  }
}

/** Moves text we cannot read to another key, so the next save does not replace it. */
function moveUnreadable(storage, saved) {
  try {
    storage.removeItem(PLAN_KEY);
    storage.setItem(LOST_KEY, saved);
    return true;
  } catch {
    try {
      storage.setItem(PLAN_KEY, saved); // Put it back.
    } catch {
      // The storage refuses every change, so there is nothing more we can do.
    }
    return false;
  }
}

export function savePlan(storage, plan) {
  try {
    storage.setItem(PLAN_KEY, JSON.stringify(plan));
    return true;
  } catch {
    return false;
  }
}
