// Saving the plan in the browser. The caller passes the storage in, so a test can use a fake one.
import { createPlan } from "./plan.js";
import { fromFile } from "./share.js";

export const PLAN_KEY = "runthrough:plan";
const UNREADABLE_KEY = "runthrough:unreadable";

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
    // Keep a copy, because the next save replaces the original.
    try {
      storage.setItem(UNREADABLE_KEY, saved);
      return { plan: createPlan(), problem: "unreadable" };
    } catch {
      return { plan: createPlan(), problem: "stuck" };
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
