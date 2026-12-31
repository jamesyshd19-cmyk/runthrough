// The Demo part: the one thing to see, the steps, the timeline and the backup.
import { LIMITS, createStep, formatTime, isUntouched, totalSeconds } from "../plan.js";
import { examplePlan } from "../starters.js";
import { $, connectTime, field, isLive, lineBox, make, makeButton, showTime } from "./dom.js";
import { app, changed, focusUndo, forgetUndo, onDraw, readyToLeave, replacePlan, replaceWithUndo, say, switchTo } from "./state.js";
import { people, rowPainter } from "./people.js";
import { EXAMPLE_MESSAGE, showExample } from "./sharing.js";
import { currentView, nameProject, openView } from "./views.js";

// ---------- Drawing ----------

function drawInputs() {
  const { plan } = app;
  $("name").value = plan.name;
  $("moment").value = plan.moment;
  $("limit").value = showTime(plan.limitSeconds, 60);
  $("backup-trigger").value = plan.backup.trigger;
  $("backup-action").value = plan.backup.action;
  $("steps").replaceChildren(...plan.steps.map(drawStep));
  const full = plan.steps.length >= LIMITS.steps;
  $("add-step").disabled = full;
  $("add-step").textContent = full ? `${LIMITS.steps} steps is the most` : "Add a step";
}

function drawResults() {
  drawTimeline();
  drawSpeakers();
  nameProject("demo", app.plan.name);
  const empty = isUntouched(app.plan);
  $("draft-ai").hidden = app.plan.steps.some((step) => step.title.trim()); // Also with the goal and the people of the team.
  $("example").classList.toggle("link", !empty); // A real button for a new visitor, and a quiet link later.
  $("example").hidden = isNewVisitor(); // The top has the same button.
}

function drawSpeakers() {
  const names = people();
  const paint = rowPainter(names);
  const blocks = $("timeline").children;
  document.querySelectorAll("#steps > li").forEach((row, index) => {
    const { owner } = app.plan.steps[index];
    paint(row, owner);
    paint(blocks[index], owner);
  });
  fitNames();
  const list = $("people");
  if (list.options.length !== names.length || names.some((name, i) => list.options[i].value !== name)) {
    list.replaceChildren(...names.map(name => make("option", { value: name })));
  }
}

/** The visitor of the website comes from the example on Build, and has no demo plan yet. So the top shows the way to the example first. */
export const isNewVisitor = () => !isLive && isUntouched(app.plan);

function drawStep(step, index, steps) {
  const number = index + 1;
  const title = lineBox({ id: `title-${step.id}`, value: step.title, maxLength: LIMITS.longText, placeholder: "What the judges see" });
  const owner = make("input", {
    id: `owner-${step.id}`, value: step.owner, maxLength: LIMITS.shortText, autocomplete: "off", list: "people", placeholder: "Who",
  });
  const seconds = make("input", {
    id: `seconds-${step.id}`, maxLength: 12, autocomplete: "off", inputMode: "numeric",
  });
  title.addEventListener("input", () => { step.title = title.value; changed(); });
  owner.addEventListener("input", () => { step.owner = owner.value; changed(); });
  connectTime(seconds, {
    min: LIMITS.minStepSeconds,
    max: LIMITS.maxStepSeconds,
    step: 5,
    onTyping: forgetUndo,
    onProblem: say,
    read: () => step.seconds,
    write: (value) => { step.seconds = value; changed(); },
  });

  return make("li", {}, [
    make("div", { className: "row step", role: "group", "aria-label": `Step ${number}` }, [
      make("span", { className: "tile", text: number, "aria-hidden": "true" }),
      field("step-title", "What the judges see", title),
      field("step-owner", "Who", owner),
      field("step-seconds", "Seconds", seconds),
      make("div", { className: "row-buttons" }, [
        makeButton("", () => moveStep(index, -1), { className: "icon icon-up", id: `up-${step.id}`, disabled: index === 0, "aria-label": `Move step ${number} up` }),
        makeButton("", () => moveStep(index, 1), { className: "icon icon-down", id: `down-${step.id}`, disabled: number === steps.length, "aria-label": `Move step ${number} down` }),
        makeButton("", () => deleteStep(index), { className: "icon icon-delete", disabled: steps.length === 1, "aria-label": `Delete step ${number}` }),
      ]),
      drawNotes(step, number),
    ]),
  ]);
}

/** Notes stay out of the way until someone writes them. */
function drawNotes(step, number) {
  const box = make("div", { className: "step-notes" });
  const showBox = () => {
    const notes = make("textarea", {
      id: `notes-${step.id}`, className: "grow", rows: 2, value: step.notes, maxLength: LIMITS.longText,
      placeholder: "You see this on the screen during a run",
    });
    // Only the status is for a screen reader. As a description of the field, the counter would be read again at each letter.
    const counter = make("span", { className: "hint" });
    const status = make("span", { className: "visually-hidden", role: "status" });
    const updateCount = () => {
      const left = LIMITS.longText - notes.value.length;
      counter.hidden = left >= 50;
      counter.textContent = counter.hidden ? "" : `${left} character${left === 1 ? "" : "s"} left`;
      if (counter.hidden && status.textContent) status.textContent = "";
      else if (!counter.hidden && !status.textContent) status.textContent = "Fewer than 50 characters left";
    };
    notes.addEventListener("input", () => { step.notes = notes.value; updateCount(); changed(); });
    box.replaceChildren(make("label", { text: "What to say", htmlFor: notes.id }), notes, counter, status);
    updateCount();
    return notes;
  };
  if (step.notes) showBox();
  else box.append(makeButton("Add what to say", () => showBox().focus(), { className: "link", "aria-label": `Add what to say in step ${number}` }));
  return box;
}

let lastTimeline = "";

/** Each block is one step. Its width is its share of the time. */
function drawTimeline() {
  const { steps, limitSeconds } = app.plan;
  // Editing a name changes the labels and colours, but not the widths or times.
  const key = JSON.stringify([limitSeconds, steps.map(step => step.seconds)]);
  if (key === lastTimeline) return;
  lastTimeline = key;
  const total = totalSeconds(app.plan);
  const scale = Math.max(total, limitSeconds);
  const blocks = steps.map(step => {
    const block = make("div", { className: "block" }, [
      make("b"),
      make("span", { text: formatTime(step.seconds) }),
    ]);
    block.style.width = `${(step.seconds / scale) * 100}%`;
    return block;
  });
  const over = total - limitSeconds;
  if (over > 0) {
    const tooLong = make("div", { className: "too-long" });
    tooLong.style.left = `${(limitSeconds / scale) * 100}%`;
    blocks.push(tooLong);
  }
  $("timeline").replaceChildren(...blocks);
  $("timeline-text").classList.toggle("over", over > 0);
  const spare = over > 0 ? `${formatTime(over)} too long` : `${formatTime(-over)} spare`;
  $("timeline-text").textContent = `${formatTime(total)} planned of ${formatTime(limitSeconds)}. ${spare}.`;
  const review = $("review-time");
  review.hidden = over <= 0;
  if (over > 0) review.textContent = `Review step ${timeLimitStep(app.plan) + 1}`;
}

/** The first step that would finish after the limit, even when the previous one ends exactly on time. */
export function timeLimitStep({ steps, limitSeconds }) {
  let left = limitSeconds;
  const index = steps.findIndex(step => {
    left -= step.seconds;
    return left < 0;
  });
  return Math.max(0, index);
}

/** A name that does not fit in its block becomes the step number. */
function fitNames(force = false) {
  const changed = [];
  document.querySelectorAll("#timeline b").forEach((name, index) => {
    const title = app.plan.steps[index].owner.trim() || `Step ${index + 1}`;
    if (!force && name.title === title) return;
    name.title = title;
    name.textContent = title;
    changed.push({ name, number: index + 1 });
  });
  // Read all widths before changing any labels, so the browser can do one layout.
  const long = changed.filter(({ name }) => !name.nextElementSibling.offsetWidth || name.scrollWidth > name.clientWidth);
  for (const { name, number } of long) name.textContent = number;
}

// ---------- Editing ----------

function moveStep(index, by) {
  const steps = [...app.plan.steps];
  const [step] = steps.splice(index, 1);
  steps.splice(index + by, 0, step);
  replacePlan({ ...app.plan, steps });
  // At the end of the list the button is disabled, so use the other one.
  const [same, other] = by < 0 ? ["up", "down"] : ["down", "up"];
  const button = $(`${same}-${step.id}`);
  const next = button.disabled ? $(`${other}-${step.id}`) : button;
  next.focus();
  next.scrollIntoView({ block: "nearest" });
}

function deleteStep(index) {
  const removed = app.plan.steps[index];
  const steps = app.plan.steps.filter((_, other) => other !== index);
  const next = steps[index] ?? steps[index - 1];
  replaceWithUndo({ ...app.plan, steps }, `Step ${index + 1} deleted.`);
  // Undo is many Tab presses away. Typing into the next title by mistake would also clear it.
  focusUndo(`title-${removed.id}`, `title-${next.id}`, "add-step");
}

function connectText(id, write) {
  $(id).addEventListener("input", () => { write(app.plan, $(id).value); changed(); });
}

/** Never writes over a plan: an empty one gives way, and any other one stays and shows a preview first. */
async function openExample() {
  if (!isUntouched(app.plan)) {
    showExample();
    return;
  }
  if (!await readyToLeave()) return;
  switchTo(examplePlan(), EXAMPLE_MESSAGE, { saveNow: true });
  $(currentView() === "practice" ? "runs-heading" : "moment").focus();
}

export function connectDemo() {
  onDraw({ full: drawInputs, results: drawResults });

  connectText("name", (plan, value) => { plan.name = value; });
  connectText("moment", (plan, value) => { plan.moment = value; });
  connectText("backup-trigger", (plan, value) => { plan.backup.trigger = value; });
  connectText("backup-action", (plan, value) => { plan.backup.action = value; });
  connectTime($("limit"), {
    min: LIMITS.minLimitSeconds,
    max: LIMITS.maxLimitSeconds,
    unit: 60,
    step: 30,
    onTyping: forgetUndo,
    onProblem: say,
    read: () => app.plan.limitSeconds,
    write: (value) => { app.plan.limitSeconds = value; changed(); },
  });

  $("add-step").addEventListener("click", () => {
    const step = createStep();
    replacePlan({ ...app.plan, steps: [...app.plan.steps, step] });
    $(`title-${step.id}`).focus();
  });
  $("review-time").addEventListener("click", () => {
    const seconds = $(`seconds-${app.plan.steps[timeLimitStep(app.plan)].id}`);
    seconds.focus();
    seconds.select();
  });
  const refit = () => fitNames(true);
  new ResizeObserver(refit).observe($("timeline"));
  // A new font can change the width of a name without resizing its block.
  document.fonts.addEventListener("loadingdone", refit);
  for (const id of ["example", "show-example"]) $(id).addEventListener("click", openExample);
  $("own-goal").addEventListener("click", () => openView("demo", "moment"));
}
