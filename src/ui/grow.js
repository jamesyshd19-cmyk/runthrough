// A field for text grows with its words. The styles do it, but Safari before 26.2 and Firefox before 152 do not know how.
// There the page sets the height itself. Without this, a phone shows only the first line, and cuts it in the middle of the letters.
import { onDraw } from "./state.js";
import { onView } from "./views.js";

const isNeeded = !CSS.supports("field-sizing", "content");
const fitted = new WeakMap(); // The words that the height of a field fits.
function fit(field) {
  const { scrollY } = window;
  field.style.height = "";
  field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
  if (window.scrollY !== scrollY) scrollTo({ top: scrollY, behavior: "instant" }); // For a moment the page was shorter.
  fitted.set(field, field.value);
}
/** The fields that nobody sees have no size. */
const fields = () => [...document.querySelectorAll("textarea.grow")].filter((field) => field.clientHeight);
/** Also for a field that the page makes or fills without a key press. */
export function fitFields() {
  if (isNeeded) fields().filter((field) => fitted.get(field) !== field.value).forEach(fit);
}

export function connectGrow() {
  if (!isNeeded) return;
  document.addEventListener("input", ({ target }) => { if (target.matches("textarea.grow")) fit(target); });
  onDraw({ results: fitFields });
  onView(fitFields);
  addEventListener("resize", () => fields().forEach(fit));
}
