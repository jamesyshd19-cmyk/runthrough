// The places of Runthrough: Plan, Build and Demo. Demo has four parts of its own.
// The part of the address after "#" says which one shows.
import { $, viewHash } from "./dom.js";

const LABELS = { plan: "Plan", build: "Build", demo: "Demo", practice: "Practice", questions: "Questions", submission: "Submission" };
const VIEWS = Object.keys(LABELS);
const listeners = [];
const projects = { team: "", demo: "" }; // Plan and Build are about the team's project. The other parts are about the demo plan.

let asked = "build";
let shown = "build";
let hasTasks = true;

const partOf = (name) => (["plan", "build"].includes(name) ? "team" : "demo");

export const currentView = () => shown;

/** Runs `listener` each time another part shows. */
export const onView = (listener) => listeners.push(listener);

let sign = ""; // News for a person who looks at something else.

/** "Practice · Plant Pal · Runthrough". The part comes first, because a browser tab cuts off the end. */
function drawTitle() {
  document.title = [sign, LABELS[shown], projects[partOf(shown)], "Runthrough"].filter(Boolean).join(" · ");
}

/** Puts news in front of the title of the browser tab, or takes it away. */
export function signTitle(text) {
  sign = text;
  drawTitle();
}

/** The name for the title of the browser tab. `about` is "team" or "demo". */
export function nameProject(about, name) {
  projects[about] = name.trim();
  drawTitle();
}

/** The person asked for Build, sees Plan, and writes there. */
export function stayOnPlan() {
  if (asked === shown) return;
  asked = shown;
  history.replaceState(null, "", `#${shown}`);
}

/** Without tasks the page starts on Plan. When the tasks arrive, the same address shows the lanes. */
export function setTasks(has) {
  if (has === hasTasks) return;
  hasTasks = has;
  if (asked === "build") show(asked);
}

function show(name) {
  asked = name;
  shown = name === "build" && !hasTasks && location.hash !== "#build" ? "plan" : name; // A person who asks for Build gets it.
  Object.assign($("planner").dataset, { view: shown, part: partOf(shown) });
  for (const view of VIEWS) $(`view-${view}`).hidden = view !== shown;
  document.querySelectorAll(".views a, .parts a").forEach((link) => {
    const place = link.hash.slice(1);
    const isHere = place === shown || (place === "demo" && link.closest(".views") && partOf(shown) === "demo");
    if (isHere) link.setAttribute("aria-current", place === shown ? "page" : "true");
    else link.removeAttribute("aria-current");
  });
  drawTitle();
  listeners.forEach((listener) => listener());
}

function showFromAddress() {
  const address = viewHash().slice(1);
  // Back to the bare address must work even after opening a shared demo or #example.
  const name = ["", "workspace", "start", "install"].includes(address) ? "build" : address;
  show(VIEWS.includes(name) ? name : "demo");
}

/** Opens a part, and moves the keyboard to one field in it. */
export function openView(name, focusId) {
  if (name !== shown) {
    history.pushState(null, "", `#${name}`);
    show(name);
  }
  if (focusId) $(focusId)?.focus();
}

export function connectViews() {
  $("skip").addEventListener("click", (event) => {
    event.preventDefault(); // The address already identifies the view.
    $("workspace").focus({ preventScroll: true });
    $("workspace").scrollIntoView({ block: "start" });
  });
  window.addEventListener("hashchange", showFromAddress);
  window.addEventListener("popstate", showFromAddress);
  showFromAddress();
}
