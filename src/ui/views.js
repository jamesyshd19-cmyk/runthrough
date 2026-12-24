// The five parts of Runthrough. The part of the address after "#" says which one shows.
import { $ } from "./dom.js";

const LABELS = { build: "Build", demo: "Demo", practice: "Practice", questions: "Questions", submission: "Submission" };
const VIEWS = Object.keys(LABELS);
const listeners = [];
const projects = { build: "", demo: "" }; // Build is about the team's project. The other parts are about the demo plan.

let shown = "build";
let home = "build"; // What an address without "#" shows. It is the demo when the page opened from the link of a demo plan.

export const currentView = () => shown;

/** Runs `listener` each time another part shows. */
export const onView = (listener) => listeners.push(listener);

/** "Practice · Plant Pal · Runthrough". The part comes first, because a browser tab cuts off the end. */
function drawTitle() {
  const project = projects[shown === "build" ? "build" : "demo"];
  document.title = [LABELS[shown], project, "Runthrough"].filter(Boolean).join(" · ");
}

/** The name for the title of the browser tab. `about` is "build" or "demo". */
export function nameProject(about, name) {
  projects[about] = name.trim();
  drawTitle();
}

function show(name) {
  shown = name;
  $("planner").dataset.view = name;
  for (const view of VIEWS) $(`view-${view}`).hidden = view !== name;
  document.querySelectorAll(".views a").forEach((link) => {
    if (link.hash === `#${name}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  drawTitle();
  listeners.forEach((listener) => listener());
}

function showFromAddress() {
  const address = location.hash.slice(1);
  const name = address === "start" ? "build" : address; // "#start" is Build with the setup open (see sharing.js).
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
