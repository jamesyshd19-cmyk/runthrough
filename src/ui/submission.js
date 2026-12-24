// The Submission part: what the event asks for, who does it, and how long is left.
import { LIMITS, createItem } from "../plan.js";
import { COMMON_ITEMS, addMissing } from "../starters.js";
import { submissionStatus } from "../submission.js";
import { $, field, lineBox, make, makeButton } from "./dom.js";
import { app, changed, onDraw, replacePlan, replaceWithUndo } from "./state.js";
import { paint } from "./people.js";

const REDRAW_MS = 10_000;

/** The saved time is in UTC. The input needs local time, such as "2026-05-02T18:00". */
function toLocalInput(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  const two = (number) => String(number).padStart(2, "0");
  const year = String(date.getFullYear()).padStart(4, "0");
  return `${year}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** 312 becomes "5 h 12 min". */
function minutesText(minutes) {
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days} ${days === 1 ? "day" : "days"} ${hours} h`;
  return hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

// ---------- Drawing ----------

/** On a wide screen this line replaces the label of each box. A screen reader still reads the labels. */
const itemHead = make("div", { className: "step-head item-head", "aria-hidden": "true" }, [
  make("span", { text: "What" }), make("span", { text: "Who" }),
]);

function drawInputs() {
  const { items, dueAt } = app.plan.submission;
  $("due").value = toLocalInput(dueAt);
  $("items").replaceChildren(...items.map(drawItem));
  const full = items.length >= LIMITS.items;
  $("add-item").disabled = full;
  $("add-item").textContent = full ? `${LIMITS.items} items is the most` : "Add an item";
}

function drawResults() {
  const { items } = app.plan.submission;
  document.querySelectorAll("#items > li").forEach((row, index) => {
    paint(row, items[index].owner);
    row.classList.toggle("is-done", items[index].done);
  });
  $("no-items").hidden = items.length > 0;
  itemHead.hidden = items.length === 0;
  $("add-common-items").classList.toggle("primary", items.length === 0);
  $("add-common-items").hidden = addCommon().length === items.length;
  drawCountdown();
}

/** This also runs on a timer, so it must not touch the inputs. */
function drawCountdown() {
  const { done, total, due } = submissionStatus(app.plan, Date.now());
  const finished = total > 0 && done === total;
  const left = !due ? "" : due.late ? `${minutesText(due.minutes)} late` : `${minutesText(due.minutes)} left`;
  $("countdown").textContent = left || "No deadline yet";
  $("countdown").classList.toggle("none", !due);
  $("countdown").classList.toggle("late", Boolean(due?.late) && !finished);
  $("submission-count").textContent = total ? `${done} of ${total}` : "";

  const progress = finished ? "All items done" : total ? `${done} of ${total} items done` : "Nothing on the list yet";
  $("rail-deadline").hidden = !due;
  $("rail-deadline").replaceChildren(make("b", { text: `Submission: ${left}` }), make("span", { text: progress }));
}

function drawItem(item, index) {
  const number = index + 1;
  const done = make("input", {
    id: `done-${item.id}`, type: "checkbox", className: "item-done", checked: item.done, "aria-label": `Item ${number} is done`,
  });
  const text = lineBox({ id: `item-${item.id}`, value: item.text, maxLength: LIMITS.longText });
  const owner = make("input", {
    id: `item-owner-${item.id}`, value: item.owner, maxLength: LIMITS.shortText, autocomplete: "off", list: "people",
  });
  done.addEventListener("change", () => { item.done = done.checked; changed(); });
  text.addEventListener("input", () => { item.text = text.value; changed(); });
  owner.addEventListener("input", () => { item.owner = owner.value; changed(); });
  return make("li", {}, [
    make("div", { className: "row item", role: "group", "aria-label": `Item ${number}` }, [
      done,
      field("item-text", "What", text),
      field("item-owner", "Who", owner),
      make("div", { className: "row-buttons" }, [
        makeButton("", () => deleteItem(index), { className: "icon icon-delete", "aria-label": `Delete item ${number}` }),
      ]),
    ]),
  ]);
}

// ---------- Editing ----------

const withItems = (items) => ({ ...app.plan, submission: { ...app.plan.submission, items } });

const addCommon = () =>
  addMissing(app.plan.submission.items, COMMON_ITEMS, createItem, LIMITS.items);

function deleteItem(index) {
  const items = app.plan.submission.items.filter((_, other) => other !== index);
  replaceWithUndo(withItems(items), `Item ${index + 1} deleted.`);
  const next = items[Math.min(index, items.length - 1)];
  $(next ? `item-${next.id}` : "add-item").focus();
}

export function connectSubmission() {
  $("items").before(itemHead);
  onDraw({ full: drawInputs, results: drawResults });

  $("due").addEventListener("input", () => {
    const input = $("due");
    // While someone types a date, it can be incomplete, or in the year 0002. Wait for a real one.
    if (!input.validity.valid) return;
    app.plan.submission.dueAt = input.value ? new Date(input.value).toISOString() : "";
    changed();
  });
  $("add-item").addEventListener("click", () => {
    const item = createItem();
    replacePlan(withItems([...app.plan.submission.items, item]));
    $(`item-${item.id}`).focus();
  });
  $("add-common-items").addEventListener("click", () => {
    const first = app.plan.submission.items.length;
    replacePlan(withItems(addCommon()), "Usual items added. Check them against the event’s rules.");
    $(`item-${app.plan.submission.items[first].id}`).focus();
  });

  setInterval(drawCountdown, REDRAW_MS);
  document.addEventListener("visibilitychange", drawCountdown);
}
