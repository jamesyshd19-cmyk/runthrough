// Saving the plan in the browser. The caller passes the storage in, so a test can use a fake one.
import { createPlan } from "./plan.js";
import { fromFile } from "./share.js";

export const PLAN_KEY = "runthrough:plan";
const UNREADABLE_KEY = "runthrough:unreadable";

export function loadPlan(storage) {
  let saved;
  try {
    saved = storage.getItem(PLAN_KEY);
  } catch {
    return { plan: createPlan(), problem: "blocked" };
  }
  if (saved === null) return { plan: createPlan(), problem: null };

  try {
    const plan = fromFile(saved);
    // An old plan has no id. Save its new one now, so every tab uses the same id.
    if (JSON.parse(saved).id !== plan.id) savePlan(storage, plan);
    return { plan, problem: null };
  } catch {
    keepUnreadable(storage, saved);
    return { plan: createPlan(), problem: "unreadable" };
  }
}

/** Moves data we cannot read to another key. A copy could need more space than the browser allows. */
function keepUnreadable(storage, saved) {
  try {
    storage.removeItem(PLAN_KEY);
    storage.setItem(UNREADABLE_KEY, saved);
  } catch {
    try {
      storage.setItem(PLAN_KEY, saved); // Put it back.
    } catch {
      // The storage refuses every change, so there is nothing more we can do.
    }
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
