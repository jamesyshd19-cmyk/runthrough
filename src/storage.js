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
    return { plan: fromFile(saved), problem: null };
  } catch {
    try {
      storage.setItem(UNREADABLE_KEY, saved);
    } catch {
      // We cannot keep a copy, but the user can still start a new plan.
    }
    return { plan: createPlan(), problem: "unreadable" };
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
