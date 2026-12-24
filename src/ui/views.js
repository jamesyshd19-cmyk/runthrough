// The five parts of Runthrough. The part of the address after "#" says which one shows.
import { $ } from "./dom.js";

const VIEWS = ["build", "demo", "practice", "questions", "submission"];
const listeners = [];

let shown = "build";
let home = "build"; // What an address without "#" shows. It is the demo when the page opened from the link of a demo plan.

export const currentView = () => shown;

/** Runs `listener` each time another part shows. */
export const onView = (listener) => listeners.push(listener);

function show(name) {
  shown = name;
  $("planner").dataset.view = name;
  for (const view of VIEWS) $(`view-${view}`).hidden = view !== name;
  document.querySelectorAll(".views a").forEach((link) => {
    if (link.hash === `#${name}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  listeners.forEach((listener) => listener());
}

function showFromAddress() {
  const name = location.hash.slice(1);
  if (name && !VIEWS.includes(name)) home = "demo"; // "#example", or a link with a whole demo plan.
  show(VIEWS.includes(name) ? name : home);
}

/** Opens a part of the plan, and moves the keyboard to one field in it. */
export function openView(name, focusId) {
  if (location.hash !== `#${name}`) history.pushState(null, "", `#${name}`);
  show(name);
  if (focusId) $(focusId)?.focus();
}

export function connectViews() {
  window.addEventListener("hashchange", showFromAddress);
  window.addEventListener("popstate", showFromAddress);
  showFromAddress();
}
