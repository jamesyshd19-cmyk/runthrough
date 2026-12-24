// Small helpers for the page. They know nothing about plans.

export const $ = (id) => document.getElementById(id);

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

/** Connects a number input. `unit` changes what the user types into what the plan saves. */
export function connectNumber(input, { min, max, unit = 1, read, write }) {
  input.addEventListener("input", () => {
    const value = Math.round(input.valueAsNumber * unit);
    if (value >= min && value <= max) write(value);
  });
  // When the user leaves the field, show the value that the plan really uses.
  input.addEventListener("change", () => {
    if (Number.isFinite(input.valueAsNumber)) {
      const value = Math.min(max, Math.max(min, Math.round(input.valueAsNumber * unit)));
      if (value !== read()) write(value);
    }
    input.value = Number((read() / unit).toFixed(2));
  });
}

/** Runs `draw`, then puts the cursor back where it was if the same field is still on the page. */
export function keepFocus(draw) {
  const { id, selectionStart, selectionEnd } = document.activeElement ?? {};
  draw();
  if (!id || document.activeElement?.id === id) return;
  const again = $(id);
  again?.focus({ preventScroll: true });
  // Number and date inputs have no cursor position.
  if (typeof selectionStart === "number") again?.setSelectionRange?.(selectionStart, selectionEnd);
}

/**
 * Asks a yes or no question. The answer is null if the user presses Escape.
 * The answer that loses nothing is the strong button, and it has the focus. That is "no", unless `safeYes` is true.
 */
export function ask({ title, text, yes, no, safeYes = false }) {
  const dialog = $("ask-dialog");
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
    dialog.addEventListener("close", function answer() {
      if (dialog.open) return; // A late event from the question before this one.
      dialog.removeEventListener("close", answer);
      resolve({ yes: true, no: false }[dialog.returnValue] ?? null);
    });
  });
}

/** Offers text to the user as a file. */
export function download(text, fileName) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  make("a", { href: url, download: fileName }).click();
  // Free the memory later. A slow computer may still be writing the file.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
