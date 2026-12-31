// Small helpers for the page.
import { formatTime, parseTime } from "../plan.js";
import { RUNTHROUGH, isAddress, releaseAddress } from "../invite.js";

export const $ = (id) => document.getElementById(id);

export const BLOCKED = "This browser blocked the copy. The text is selected. Copy it with Ctrl+C, ⌘C or the menu of your phone.";

/** The server on a person's computer gives the page a key for its project. The public website has none, and shows an example. */
export const project = document.querySelector('meta[name="runthrough-team"]')?.content ?? "";
export const isLive = Boolean(project);
const version = document.querySelector('meta[name="runthrough-version"]')?.content;
export const boardVersion = { key: version ? project + "." + version : project, problem: "" };
export const RELEASE_HELP = isLive ? "Choose a release with your team. Run setup and reopen the board." : "Check the Runthrough release in team setup.";

// Never switch the commands in an open window to a release chosen elsewhere.
export function requireReopen(problem) {
  boardVersion.problem = problem;
  document.dispatchEvent(new Event("runthrough-version-changed"));
}

/** A link from a phone can include a release after the name of the dialog. Other links stay whole. */
export const viewHash = () => location.hash.replace(/^(#(?:start|install))\?.*$/, "$1");

/** The local launcher chooses once. On the website the choice stays only in the field. */
export function commandAddress() {
  if (isLive) {
    if (boardVersion.problem) return "";
    const address = document.querySelector('meta[name="runthrough-address"]')?.content ?? RUNTHROUGH;
    // A commit found only in project settings cannot be offered as either a trusted command or a bare one.
    if (address === RUNTHROUGH && document.querySelector('meta[name="runthrough-personal"]')) return "";
    return isAddress(address) ? address : "";
  }
  const version = $("setup-release").value;
  try { return version ? releaseAddress(version) : RUNTHROUGH; } catch { return ""; }
}

/** Makes an element. Text is always set as text, never as HTML, so a shared plan cannot run code. */
export function make(tag, { text, ...properties } = {}, children = []) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  for (const [key, value] of Object.entries(properties)) {
    // Names such as "aria-label" and "list" are attributes. The rest are properties.
    if (key.includes("-") || key === "list") element.setAttribute(key, value);
    else element[key] = value;
  }
  element.append(...children);
  return element;
}

export function makeButton(text, action, properties = {}) {
  const button = make("button", { type: "button", text, ...properties });
  button.addEventListener("click", action);
  return button;
}

/** The words of a command. A short one such as “-y” never breaks into two lines. */
export const commandWords = (text) => text.split(/( )/).map((word) => (word.length > 1 && word.length < 12 ? make("span", { className: "whole", text: word }) : word));

/** A label above its input. */
export function field(className, label, input) {
  return make("div", { className }, [make("label", { text: label, htmlFor: input.id }), input]);
}

/** A text box that grows with its text. Enter does not add a line, because the text is one sentence. */
export function lineBox(properties) {
  const box = make("textarea", { rows: 1, className: "grow", autocomplete: "off", ...properties });
  box.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) event.preventDefault();
  });
  return box;
}

/** In an empty list, the ready-made entries are the strong button. Later, one new entry is the usual next thing, so that button comes first. */
export function orderAddButtons(readyMade, one, isEmpty) {
  readyMade.classList.toggle("primary", isEmpty);
  const first = isEmpty ? readyMade : one;
  if (first.parentElement.firstElementChild !== first) first.parentElement.prepend(first);
}

/** 180 seconds is "3" in a field for minutes, and 150 is "2:30". */
export const showTime = (seconds, unit = 1) => (unit === 60 && seconds % 60 ? formatTime(seconds) : String(seconds / unit));

/**
 * Connects a text field to a time in seconds. It reads "90", "2.5" and "1:20", so it is not a number field:
 * browsers drop the ":" there, and 2:30 became 230. `unit` is the size of a number without a unit.
 * It saves when the user leaves the field, and never a half typed time: "2" can be the start of "2:30".
 * `onTyping` runs at each letter. `onProblem` gets a sentence when the field cannot use what the user wrote.
 */
export function connectTime(input, { min, max, unit = 1, step, read, write, onTyping, onProblem }) {
  const fit = (seconds) => Math.min(max, Math.max(min, seconds));
  input.value = showTime(read(), unit);
  input.addEventListener("input", onTyping);
  input.addEventListener("change", () => {
    const text = input.value.trim();
    const seconds = parseTime(text, unit);
    const used = Number.isFinite(seconds) ? fit(seconds) : read();
    if (used !== read()) write(used); // An edit closes the last message, so the new one comes after it.
    input.value = showTime(read(), unit);
    if (text && !Number.isFinite(seconds)) {
      onProblem(`“${text}” is not a time. Write ${unit === 60 ? "minutes, such as 3 or 2:30" : "seconds, such as 45 or 1:20"}.`);
    } else if (text && used !== seconds) onProblem(`The time must be from ${formatTime(min)} to ${formatTime(max)}.`);
  });
  input.addEventListener("keydown", (event) => {
    const change = { ArrowUp: step, ArrowDown: -step }[event.key];
    if (!change) return;
    event.preventDefault();
    const seconds = parseTime(input.value, unit);
    write(fit((Number.isFinite(seconds) ? seconds : read()) + change));
    input.value = showTime(read(), unit);
  });
}

// A reload, a closed tab and printing do not leave the field first, so finish the edit here.
for (const event of ["pagehide", "beforeprint"]) {
  window.addEventListener(event, () => document.activeElement?.dispatchEvent(new Event("change", { bubbles: true })));
}

/** When a task disappears, try the next task in its list, then the previous one. */
export function placesNear(element) {
  const list = element?.closest("ul, ol");
  if (!list) return [];
  const ids = [...list.querySelectorAll(":is(a, button)[id]")].map(item => item.id);
  const here = ids.indexOf(element.id);
  return here < 0 ? [] : [...ids.slice(here + 1), ...ids.slice(0, here).reverse()];
}

/** Gives the keyboard to the first of these places that takes it. A hidden, disabled or removed one does not. */
export const focusFirst = (ids) => ids.some((id) => {
  const place = $(id);
  place?.focus();
  return Boolean(place) && document.activeElement === place;
});

/** Restore the same field and selection after a draw. A task list also has a fallback if the item went away. */
export function keepFocus(draw, instead = []) {
  const { id, selectionStart, selectionEnd } = document.activeElement ?? {};
  const near = instead.length ? placesNear(document.activeElement) : [];
  draw();
  if (!id || document.activeElement?.id === id) return;
  const again = $(id);
  if (!again) {
    focusFirst([...near, ...instead]);
    return;
  }
  again.focus({ preventScroll: true });
  // Number and date inputs have no cursor position.
  if (typeof selectionStart === "number") again.setSelectionRange?.(selectionStart, selectionEnd);
}

let lastQuestion;

/**
 * Asks a yes or no question. The answer is null if the user presses Escape.
 * The answer that loses nothing is the strong button, and it has the focus. That is "no", unless `safeYes` is true.
 */
export function ask({ title, text, yes, no, safeYes = false }) {
  const dialog = $("ask-dialog");
  if (dialog.open) return Promise.resolve(null);
  // Closing a dialog posts an event. A quick second question must not answer both with its own button.
  lastQuestion?.();
  $("ask-title").textContent = title;
  $("ask-text").textContent = text;
  const answers = [{ value: "no", textContent: no }, { value: "yes", textContent: yes }];
  const [safe, other] = safeYes ? answers.toReversed() : answers;
  Object.assign($("ask-safe"), safe);
  Object.assign($("ask-other"), other);
  dialog.returnValue = "";
  dialog.showModal();
  $("ask-safe").focus();
  return new Promise((resolve) => {
    lastQuestion = function answer() {
      if (dialog.open) return; // A late event from the question before this one.
      dialog.removeEventListener("close", answer);
      lastQuestion = null;
      resolve({ yes: true, no: false }[dialog.returnValue] ?? null);
    };
    dialog.addEventListener("close", lastQuestion);
  });
}

/** Offers text to the user as a file. */
export function download(text, fileName) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  make("a", { href: url, download: fileName }).click();
  // Free the memory later. A slow computer may still be writing the file.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
