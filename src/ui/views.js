// The four parts of the plan. The part of the address after "#" says which one shows.
import { $ } from "./dom.js";

const VIEWS = ["demo", "practice", "questions", "submission"];

function show(name) {
  for (const view of VIEWS) $(`view-${view}`).hidden = view !== name;
  document.querySelectorAll(".views a").forEach((link) => {
    if (link.hash === `#${name}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
}

function showFromAddress() {
  const name = location.hash.slice(1);
  if (VIEWS.includes(name)) show(name);
  else if (!location.hash) show("demo");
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
  show("demo");
  showFromAddress();
}
