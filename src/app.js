// The screen. It reads the page, calls the rule modules, and draws the result.
// The rules live in the other files in this folder, so they can be tested without a browser.
import { LIMITS, addRun, createPlan, createStep, fingerprint, formatTime, mergeRuns, totalSeconds } from "./plan.js";
import { goTo, markBroken, pause, readTimes, resume, startSession } from "./session.js";
import { checkReadiness } from "./readiness.js";
import { fromFile, toFile, toText } from "./share.js";
import { PLAN_KEY, loadPlan, readSaved, savePlan } from "./storage.js";

const $ = (id) => document.getElementById(id);
const OWNER_COLOURS = 6;
const MAX_FILE_BYTES = 5_000_000; // The largest plan we can save is smaller than this.

let storage = null;
try {
  storage = window.localStorage;
} catch {
  // Some privacy settings block storage. The page still works, but it cannot remember the plan.
}

const loaded = loadPlan(storage);
let plan = loaded.plan;
// We could not read the saved plan or copy it. Do not save, because that would erase it.
if (loaded.problem === "stuck") storage = null;
let undoPlan = null;
let planWithUnsavedRun = null; // A run that finished after another tab opened a different project.
let session = null;
let changedElsewhere = false; // Another tab saved the plan during this run.
let outcomeChosen = false;    // The user picked an answer in the finish form.
let presenter = "";
let ticking = null;
let wakeLock = null;

// ---------- Small helpers ----------

/** Makes an element. Text is always set as text, never as HTML, so a shared file cannot run code. */
function make(tag, { text, ...properties } = {}, children = []) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  for (const [key, value] of Object.entries(properties)) {
    if (key.includes("-")) element.setAttribute(key, value);
    else element[key] = value;
  }
  element.append(...children);
  return element;
}

/** Gives each teammate one colour, in the order they appear in the plan. */
function ownerColour(owner) {
  const key = owner.trim().toLowerCase();
  if (!key) return "var(--owner-none)";
  const owners = [...new Set(plan.steps.map((step) => step.owner.trim().toLowerCase()).filter(Boolean))];
  return `var(--owner-${owners.indexOf(key) % OWNER_COLOURS})`;
}

/** Shows a message. The Undo button stays until the next edit, whatever the message says. */
function say(text) {
  $("message-text").textContent = text;
  $("message").hidden = !text;
  $("undo").hidden = !undoPlan;
}

function save() {
  if (!savePlan(storage, plan)) {
    say("This browser cannot save your plan. Use “Save file” before you close the page.");
  }
}

/** Replaces the whole plan and lets the user undo it. */
function replacePlan(next, text) {
  undoPlan = plan;
  plan = next;
  drawAll();
  say(text);
  save();
}

// ---------- Drawing the planner ----------

function drawAll() {
  $("name").value = plan.name;
  $("moment").value = plan.moment;
  $("limit").value = Number((plan.limitSeconds / 60).toFixed(2));
  $("backup-trigger").value = plan.backup.trigger;
  $("backup-action").value = plan.backup.action;
  drawSteps();
  drawRuns();
  drawResults();
}

/** Draws only the parts that depend on the inputs, so typing never loses the cursor. */
function drawResults() {
  drawTimeline();
  drawReadiness();
  document.querySelectorAll("#steps > li").forEach((row, index) => {
    row.style.setProperty("--owner", ownerColour(plan.steps[index].owner));
  });
  $("example").hidden = Boolean(plan.moment.trim() || plan.name.trim() || plan.runs.length
    || plan.steps.some((step) => step.title.trim() || step.owner.trim()));
}

function drawSteps() {
  $("steps").replaceChildren(...plan.steps.map(drawStep));
  $("add-step").disabled = plan.steps.length >= LIMITS.steps;
}

function drawStep(step, index) {
  const field = (className, label, input) => make("div", { className }, [
    make("label", { text: label, htmlFor: input.id }), input,
  ]);
  const title = make("input", { id: `title-${index}`, value: step.title, maxLength: LIMITS.longText, autocomplete: "off" });
  const owner = make("input", { id: `owner-${index}`, value: step.owner, maxLength: LIMITS.shortText, autocomplete: "off" });
  const seconds = make("input", {
    id: `seconds-${index}`, type: "number", value: step.seconds, step: 5,
    min: LIMITS.minStepSeconds, max: LIMITS.maxStepSeconds,
  });
  title.addEventListener("input", () => { step.title = title.value; changed(); });
  owner.addEventListener("input", () => { step.owner = owner.value; changed(); });
  connectNumber(seconds, LIMITS.minStepSeconds, LIMITS.maxStepSeconds, 1, () => step.seconds, (value) => { step.seconds = value; });

  const button = (text, label, disabled, action) => {
    const element = make("button", { type: "button", text, disabled, "aria-label": `${label} step ${index + 1}` });
    element.addEventListener("click", action);
    return element;
  };
  return make("li", { className: "step" }, [
    make("span", { className: "step-number", text: index + 1 }),
    field("step-title", "What the judges see", title),
    field("step-owner", "Who", owner),
    field("step-seconds", "Seconds", seconds),
    make("div", { className: "step-buttons" }, [
      button("↑", "Move up", index === 0, () => moveStep(index, -1)),
      button("↓", "Move down", index === plan.steps.length - 1, () => moveStep(index, 1)),
      button("×", "Delete", plan.steps.length === 1, () => deleteStep(index)),
    ]),
  ]);
}

function drawTimeline() {
  const total = totalSeconds(plan);
  const scale = Math.max(total, plan.limitSeconds);
  const blocks = plan.steps.map((step) => {
    const block = make("span");
    block.style.width = `${(step.seconds / scale) * 100}%`;
    block.style.setProperty("--owner", ownerColour(step.owner));
    return block;
  });
  const over = total - plan.limitSeconds;
  if (over > 0) {
    const line = make("span", { className: "limit-line" });
    line.style.left = `${(plan.limitSeconds / scale) * 100}%`;
    blocks.push(line);
  }
  $("timeline").replaceChildren(...blocks);
  $("timeline-text").classList.toggle("over", over > 0);
  const spare = over > 0 ? `${formatTime(over)} too long` : `${formatTime(-over)} spare`;
  $("timeline-text").textContent = `${formatTime(total)} planned of ${formatTime(plan.limitSeconds)}. ${spare}.`;
}

const CHECK_TEXT = {
  moment: "You wrote the one thing judges must see",
  steps: "Every step has a title and an owner",
  time: "The plan fits the time limit",
  backup: "You have a backup plan",
  drill: "You have practised the backup",
  runs: "The last two live runs worked, on time",
};

function drawReadiness() {
  const { ready, checks } = checkReadiness(plan);
  const left = checks.filter((check) => !check.ok).length;
  document.querySelector(".ready").classList.toggle("is-ready", ready);
  $("verdict").textContent = ready ? "Ready to show" : `Not ready yet: ${left} left`;
  $("checks").replaceChildren(...checks.map(({ id, ok, stale }) => {
    const text = make("span", { text: CHECK_TEXT[id], className: ok ? "done" : "" });
    text.prepend(make("span", { className: "visually-hidden", text: ok ? "Done: " : "To do: " }));
    if (stale) text.append(make("small", { text: "The demo changed. Do this again." }));
    return make("li", {}, [make("span", { className: "mark", text: ok ? "✓" : "○", "aria-hidden": "true" }), text]);
  }));
  const canStart = plan.steps.every((step) => step.title.trim());
  $("start").disabled = !canStart;
  const needsDrill = checks.some((check) => check.id === "drill" && !check.ok);
  const hint = !canStart ? "Give every step a title first."
    : needsDrill ? "To practise the backup, press “It broke” during a run." : "";
  $("start-hint").textContent = hint;
  $("start-hint").hidden = !hint;
}

const OUTCOME_TEXT = { worked: "The live demo worked", broke: "It broke, backup used", drill: "Backup practice" };

function drawRuns() {
  const current = fingerprint(plan);
  $("no-runs").hidden = plan.runs.length > 0;
  $("runs").replaceChildren(...plan.runs.toReversed().map((run) => {
    const old = run.fingerprint !== current;
    const when = new Date(run.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    const late = run.seconds > plan.limitSeconds ? ` ${formatTime(run.seconds - plan.limitSeconds)} over the limit.` : "";
    const details = make("div", {}, [
      make("p", { text: `${OUTCOME_TEXT[run.outcome]}.${late}` }),
      make("p", { className: "hint", text: `${run.presenter || "No presenter named"}, ${when}${old ? ". Before the last change" : ""}` }),
    ]);
    if (run.note) details.append(make("p", { text: `To fix: ${run.note}` }));
    return make("li", { className: old ? "old" : "" }, [
      make("span", { className: "run-time", text: formatTime(run.seconds) }), details,
    ]);
  }));
}

// ---------- Editing the plan ----------

/** Call this after any edit to the current plan. */
function changed() {
  undoPlan = null;
  say("");
  drawResults();
  drawRuns();
  save();
}

function connectNumber(input, min, max, unit, read, write) {
  input.addEventListener("input", () => {
    const value = Math.round(input.valueAsNumber * unit);
    if (value >= min && value <= max) { write(value); changed(); }
  });
  // When the user leaves the field, show the value that the plan really uses.
  input.addEventListener("change", () => {
    if (Number.isFinite(input.valueAsNumber)) {
      write(Math.min(max, Math.max(min, Math.round(input.valueAsNumber * unit))));
      changed();
    }
    input.value = Number((read() / unit).toFixed(2));
  });
}

function connectText(id, write) {
  $(id).addEventListener("input", () => { write($(id).value); changed(); });
}

function moveStep(index, by) {
  const [step] = plan.steps.splice(index, 1);
  plan.steps.splice(index + by, 0, step);
  drawSteps();
  changed();
  const buttons = $("steps").children[index + by].querySelectorAll(".step-buttons button");
  const same = by < 0 ? buttons[0] : buttons[1];
  (same.disabled ? buttons[by < 0 ? 1 : 0] : same).focus();
}

function deleteStep(index) {
  replacePlan({ ...plan, steps: plan.steps.filter((_, other) => other !== index) }, `Step ${index + 1} deleted.`);
  $(`title-${Math.min(index, plan.steps.length - 1)}`).focus();
}

function examplePlan() {
  return {
    ...createPlan(),
    name: "Last Plate",
    moment: "I reserve the last meal, and a second phone shows zero left.",
    limitSeconds: 180,
    backup: {
      trigger: "The reservation has not appeared on the second phone after 5 seconds",
      action: "Say “here is the run from an hour ago” and play the recording in tab 2",
    },
    steps: [
      createStep({ title: "Show the problem: food left over after lunch", owner: "Maya", seconds: 30 }),
      createStep({ title: "Reserve the last meal", owner: "Leo", seconds: 60 }),
      createStep({ title: "Show zero left on the second phone", owner: "Leo", seconds: 30 }),
      createStep({ title: "Say who it helps and what comes next", owner: "Maya", seconds: 45 }),
    ],
  };
}

connectText("name", (value) => { plan.name = value; });
connectText("moment", (value) => { plan.moment = value; });
connectText("backup-trigger", (value) => { plan.backup.trigger = value; });
connectText("backup-action", (value) => { plan.backup.action = value; });
connectNumber($("limit"), LIMITS.minLimitSeconds, LIMITS.maxLimitSeconds, 60, () => plan.limitSeconds, (value) => { plan.limitSeconds = value; });

$("add-step").addEventListener("click", () => {
  plan.steps.push(createStep());
  drawSteps();
  changed();
  $(`title-${plan.steps.length - 1}`).focus();
});
$("example").addEventListener("click", () => replacePlan(examplePlan(), "This is an example. Change it to match your demo."));
$("new-plan").addEventListener("click", () => replacePlan(createPlan(), "Started a new plan."));
$("undo").addEventListener("click", () => {
  if (!undoPlan) return;
  // Undo changes the plan, but it never removes a practice run.
  undoPlan = withMyRuns(undoPlan);
  // Swap the two plans, so pressing Undo again goes back.
  [plan, undoPlan] = [undoPlan, plan];
  drawAll();
  say("Undone.");
  save();
});

// ---------- Sharing ----------

$("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(toText(plan));
    say("Copied. Paste it into your team chat.");
  } catch {
    say("The browser blocked copying. Use “Save file” instead.");
  }
});

$("export").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([toFile(plan)], { type: "application/json" }));
  const name = plan.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "demo";
  make("a", { href: url, download: `${name}-runthrough.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

$("import").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  try {
    if (file.size > MAX_FILE_BYTES) throw new Error("too big");
    replacePlan(fromFile(await file.text()), "Opened the file.");
  } catch {
    say("That file is not a Runthrough plan. Your current plan did not change.");
  }
});

/** Returns the plan another tab saved, or null if there is nothing we can read. */
function planFromOtherTab() {
  try {
    return readSaved(storage.getItem(PLAN_KEY));
  } catch {
    return null;
  }
}

/** Adds the runs of the same project that only this tab has, so no run is dropped. */
function withMyRuns(target) {
  return [plan, undoPlan].filter((mine) => mine?.id === target.id).reduce((all, mine) => mergeRuns(all, mine), target);
}

/** Shows the plan another tab saved. If it is a different project, Undo brings the old one back. */
function showOtherTab() {
  const saved = planFromOtherTab();
  if (!saved) return;
  const latest = withMyRuns(saved);
  const sameProject = latest.id === plan.id;
  if (!sameProject) {
    // Undo goes back to the plan we show now. But if Undo holds the only copy of a run, leave it alone.
    const holdsOnlyCopy = undoPlan && undoPlan === planWithUnsavedRun && undoPlan.id !== latest.id;
    if (!holdsOnlyCopy) undoPlan = withMyRuns(plan);
  }
  plan = latest;
  drawAll();
  // Keep the message that explains a waiting Undo.
  if (!sameProject) say("Another tab opened a different plan. To go back, press Undo before you edit.");
  else if (!undoPlan) say("Updated from another tab.");
  if (latest !== saved) save(); // Give the other tab the runs it did not have.
}

// Another tab saved the plan. Show the newest one. During a run, wait until the run ends.
window.addEventListener("storage", (event) => {
  if (event.key !== PLAN_KEY || event.newValue === null) return;
  if (session) {
    changedElsewhere = true;
    return;
  }
  showOtherTab();
});

// ---------- The practice run ----------

$("start").addEventListener("click", () => {
  $("presenter").value = presenter;
  $("start-dialog").returnValue = "cancel";
  $("start-dialog").showModal();
});

$("start-dialog").addEventListener("close", () => {
  if ($("start-dialog").returnValue !== "start") return;
  presenter = $("presenter").value.trim();
  session = startSession(plan.steps.length, performance.now());
  changedElsewhere = false;
  outcomeChosen = false;
  $("note").value = "";
  $("planner").inert = true;
  $("stage").hidden = false;
  document.body.style.overflow = "hidden";
  runClock();
  drawStage();
  announceStep();
  $("next").focus();
});

function runClock() {
  clearInterval(ticking);
  ticking = setInterval(drawStage, 200);
  keepScreenOn();
}

async function keepScreenOn() {
  try {
    const lock = await navigator.wakeLock?.request("screen");
    const alreadyHeld = wakeLock && !wakeLock.released;
    if (!session || alreadyHeld) lock?.release();
    else wakeLock = lock;
  } catch {
    // The run still works if the browser refuses.
  }
}

function drawStage() {
  const times = readTimes(session, performance.now());
  const step = plan.steps[session.index];
  const next = plan.steps[session.index + 1];
  // Round up, so the clock shows 0:00 only when the time is really used up.
  const left = Math.ceil(step.seconds - times.step / 1000);
  const totalLeft = Math.ceil(plan.limitSeconds - times.total / 1000);

  $("stage").style.setProperty("--owner", ownerColour(step.owner));
  $("fill").style.transform = `scaleY(${Math.max(0, 1 - times.step / 1000 / step.seconds)})`;
  $("stage-count").textContent = `Step ${session.index + 1} of ${plan.steps.length}`;
  $("stage-total").textContent = totalLeft < 0 ? `${formatTime(-totalLeft)} over the limit` : `${formatTime(totalLeft)} left in total`;
  $("stage-owner").textContent = step.owner || "No owner";
  $("stage-title").textContent = step.title;
  $("stage-time").textContent = formatTime(left);
  $("stage-state").textContent = session.since === null ? "Paused" : left < 0 ? "Over time. Move on." : "";
  $("stage-next").textContent = next ? `Next: ${next.owner ? `${next.owner}, ` : ""}${next.title}` : "This is the last step";
  $("next").textContent = next ? "Next" : "Finish";
  $("back").disabled = session.index === 0;
  $("pause").textContent = session.since === null ? "Continue" : "Pause";
  $("broke").disabled = session.broke;
  $("stage-backup").hidden = !session.broke;
}

function announceStep() {
  const step = plan.steps[session.index];
  $("stage-announce").textContent = `Step ${session.index + 1}. ${step.owner || "No owner"}. ${step.title}. ${step.seconds} seconds.`;
}

function changeStep(by) {
  const now = performance.now();
  if (by > 0 && session.index === plan.steps.length - 1) {
    session = pause(session, now);
    askWhatHappened();
    return;
  }
  session = goTo(session, session.index + by, now);
  drawStage();
  announceStep();
}

function togglePause() {
  const now = performance.now();
  session = session.since === null ? resume(session, now) : pause(session, now);
  drawStage();
}

function useBackup() {
  if (session.broke) return;
  session = markBroken(session);
  outcomeChosen = false;
  const action = plan.backup.action.trim();
  $("stage-backup-text").textContent = action || "You have no backup plan yet. Decide now, then write it down after this run.";
  $("stage-announce").textContent = `Use the backup. ${action}`;
  drawStage();
  $("next").focus();
}

function askWhatHappened() {
  clearInterval(ticking);
  drawStage();
  const times = readTimes(session, performance.now());
  $("finish-title").textContent = `That took ${formatTime(times.total / 1000)} of ${formatTime(plan.limitSeconds)}`;
  $("finish-steps").replaceChildren(...plan.steps.map((step, index) => {
    const actual = Math.round(times.steps[index] / 1000);
    return make("tr", {}, [
      make("td", { text: step.title }),
      make("td", { text: formatTime(step.seconds) }),
      make("td", { text: formatTime(actual), className: actual > step.seconds ? "over-plan" : "" }),
    ]);
  }));
  // Suggest an answer, but keep the user's own answer if they came back to this form.
  if (!outcomeChosen) {
    document.querySelector(`[name="outcome"][value="${session.broke ? "broke" : "worked"}"]`).checked = true;
  }
  $("finish-dialog").returnValue = "back";
  $("finish-dialog").showModal();
  document.querySelector('[name="outcome"]:checked').focus();
}

document.querySelectorAll('[name="outcome"]').forEach((option) => {
  option.addEventListener("change", () => { outcomeChosen = true; });
});

$("finish-dialog").addEventListener("close", () => {
  const choice = $("finish-dialog").returnValue;
  if (choice === "save") {
    const times = readTimes(session, performance.now());
    const run = {
      at: new Date().toISOString(),
      presenter,
      outcome: document.querySelector('[name="outcome"]:checked').value,
      seconds: Math.round(times.total / 1000),
      steps: plan.steps.map((step, index) => ({
        title: step.title, owner: step.owner, planned: step.seconds, actual: Math.round(times.steps[index] / 1000),
      })),
      note: $("note").value.trim(),
    };
    const saved = (changedElsewhere && planFromOtherTab()) || plan;
    const latest = withMyRuns(saved);
    let message = "Run saved.";
    if (latest.id === plan.id) {
      // Keep edits from another tab, but mark the run with the version the team really practised.
      plan = addRun(latest, run, plan);
      if (undoPlan && undoPlan === planWithUnsavedRun) message = "Run saved. Undo still brings back your other plan, with its run.";
      else undoPlan = null;
    } else {
      // Never add a run to a different project. Undo brings back the old project, with this run.
      planWithUnsavedRun = addRun(plan, run);
      undoPlan = planWithUnsavedRun;
      plan = latest;
      message = "Another tab opened a different plan. To go back to the plan you practised, with this run, press Undo before you edit.";
    }
    leaveStage();
    say(message);
    if (plan !== saved) save(); // If they are the same, the other tab already saved it.
  } else if (choice === "discard") {
    leaveWithoutSaving();
  } else {
    // Escape closes the form. Go back to the paused run, so nothing is lost by accident.
    runClock();
    drawStage();
    $("next").focus();
  }
});

function leaveWithoutSaving() {
  if (!undoPlan) say(""); // Clear "Run saved." from an earlier run, because this run was not saved.
  if (changedElsewhere) showOtherTab();
  leaveStage();
}

function leaveStage() {
  clearInterval(ticking);
  wakeLock?.release();
  wakeLock = null;
  session = null;
  $("stage").hidden = true;
  $("planner").inert = false;
  document.body.style.overflow = "";
  drawAll();
  $("start").focus();
}

$("next").addEventListener("click", () => changeStep(1));
$("back").addEventListener("click", () => changeStep(-1));
$("pause").addEventListener("click", togglePause);
$("broke").addEventListener("click", useBackup);
$("stop").addEventListener("click", () => {
  session = pause(session, performance.now());
  drawStage();
  if (window.confirm("Stop this run without saving it?")) leaveWithoutSaving();
});

document.addEventListener("keydown", (event) => {
  if (!session || $("finish-dialog").open || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  const actions = {
    ArrowRight: () => changeStep(1),
    ArrowLeft: () => { if (session.index > 0) changeStep(-1); },
    p: togglePause,
    b: useBackup,
  };
  const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (!action) return;
  event.preventDefault();
  action();
});

// Browsers release the wake lock when the tab is hidden, so ask again when it comes back.
document.addEventListener("visibilitychange", () => {
  if (session && document.visibilityState === "visible") keepScreenOn();
});

window.addEventListener("beforeunload", (event) => {
  if (session) event.preventDefault();
});

// ---------- Start ----------

drawAll();
if (loaded.problem === "unreadable") {
  say("The saved plan could not be read, so this is a new one. The old data is still in this browser.");
} else if (loaded.problem === "stuck") {
  say("The saved plan could not be read or copied, so this page cannot save. Use “Save file” before you close it.");
} else if (loaded.problem === "blocked") {
  say("This browser cannot save your plan. Use “Save file” before you close the page.");
}
