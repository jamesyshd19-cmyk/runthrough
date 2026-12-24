// The list of plans in this browser, and opening a plan from a file.
import { changedParts, createPlan, duplicatePlan, mergePlans, mergeRuns } from "../plan.js";
import { fromFile } from "../share.js";
import { listPlans, openPlan, planKey } from "../storage.js";
import { $, ask, download, make, makeButton } from "./dom.js";
import { app, deletePlan, newPlan, readyToLeave, replaceWithUndo, say, storage, switchTo } from "./state.js";

const MAX_FILE_BYTES = 5_000_000; // The largest plan we can save is smaller than this.
const CANNOT_OPEN = "That plan could not be opened. Your current plan did not change.";

const nameOf = (plan) => plan.name.trim() || "Untitled plan";

function drawList() {
  const plans = listPlans(storage);
  const rows = plans.map(drawEntry);
  if (!plans.some((entry) => entry.id === app.plan.id)) {
    rows.unshift(make("li", { className: "is-open" }, [
      make("div", {}, [make("b", { text: nameOf(app.plan) }), make("p", { className: "hint", text: "Open now. Not saved yet" })]),
    ]));
  }
  $("plan-list").replaceChildren(...rows);
}

function drawEntry(entry) {
  const isOpen = entry.id === app.plan.id;
  const name = entry.readable ? nameOf(entry) : "A plan that cannot be read";
  const saved = entry.savedAt
    ? `Saved ${new Date(entry.savedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : "";
  const hint = !entry.readable ? "A newer version of Runthrough may have made it. Save its data before you delete it."
    : [isOpen ? "Open now" : "", saved].filter(Boolean).join(". ");

  const action = (text, run) => makeButton(text, () => {
    $("plans-dialog").close();
    run();
  }, { "aria-label": `${text}: ${name}` });
  const buttons = entry.readable
    ? [...(isOpen ? [] : [action("Open", () => openSaved(entry.id))]), action("Duplicate", () => duplicate(entry.id))]
    : [action("Save its data", () => download(storage.getItem(planKey(entry.id)), "unreadable-runthrough.json"))];
  buttons.push(action("Delete", () => deletePlan(entry.id, name)));

  return make("li", { className: isOpen ? "is-open" : "" }, [
    make("div", {}, [make("b", { text: name }), make("p", { className: "hint", text: hint })]),
    make("div", { className: "plan-buttons" }, buttons),
  ]);
}

async function openSaved(id) {
  if (!await readyToLeave()) return;
  const { plan } = openPlan(storage, id);
  if (plan) switchTo(plan, `“${nameOf(plan)}” is open.`);
  else say(CANNOT_OPEN);
}

async function duplicate(id) {
  if (!await readyToLeave()) return;
  const plan = id === app.plan.id ? app.plan : openPlan(storage, id).plan;
  if (!plan) {
    say(CANNOT_OPEN);
    return;
  }
  const copy = duplicatePlan(plan);
  switchTo(copy, `This is a copy: “${nameOf(copy)}”.`, { saveNow: true });
}

/** A file from a teammate can hold newer edits of the same project. Returns the function that combines two copies, or null. */
async function chooseMerge(plan, saved) {
  const hasTimes = Object.keys(plan.edited).length > 0; // files from the first beta have none
  if (!hasTimes || changedParts(plan, saved).length === 0) return mergeRuns;
  const useFile = await ask({
    title: "You have this plan already",
    text: "Join them to keep the newest edit of each part, from this browser or from the file. Practice runs from both stay.",
    yes: "Use the file",
    no: "Join them",
  });
  if (useFile === null) return null;
  return useFile ? mergeRuns : mergePlans;
}

async function openFile(file) {
  let plan;
  try {
    if (file.size > MAX_FILE_BYTES) throw new Error("too big");
    plan = fromFile(await file.text());
  } catch {
    say("That file is not a Runthrough plan. Your current plan did not change.");
    return;
  }
  if (plan.id !== app.plan.id && !await readyToLeave()) return;
  const saved = plan.id === app.plan.id ? { plan: app.plan, problem: null } : openPlan(storage, plan.id);
  if (saved.plan) {
    const merge = await chooseMerge(plan, saved.plan);
    if (!merge) return;
    if (plan.id !== app.plan.id) switchTo(saved.plan, "");
    replaceWithUndo(merge(plan, app.plan), "Opened the file.");
  } else {
    // Never write over saved data that we could not read.
    if (saved.problem === "unreadable") plan = { ...plan, id: createPlan().id };
    switchTo(plan, "Opened the file.", { saveNow: true });
  }
}

export function connectPlans() {
  $("plans").addEventListener("click", () => {
    drawList();
    $("plans-dialog").showModal();
  });
  $("new-plan").addEventListener("click", async () => {
    $("plans-dialog").close();
    if (!await readyToLeave()) return;
    newPlan();
    $("name").focus();
  });
  $("import").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", async (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (!file) return;
    $("plans-dialog").close();
    await openFile(file);
  });
  document.querySelectorAll("dialog .close").forEach((button) => {
    button.addEventListener("click", () => button.closest("dialog").close());
  });
}
