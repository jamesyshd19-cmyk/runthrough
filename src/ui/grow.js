// A field for text grows with its words. The styles do it, but Safari before 26.2 and Firefox before 152 do not know how.
// There the page sets the height itself. Without this, a phone shows only the first line, and cuts it in the middle of the letters.
import { onDraw } from "./state.js";
import { onView } from "./views.js";

function fit(field) {
  const { scrollY } = window;
  field.style.height = "";
  field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
  if (window.scrollY !== scrollY) scrollTo({ top: scrollY, behavior: "instant" }); // For a moment the page was shorter.
}
/** The fields that nobody sees have no size. */
const fields = () => [...document.querySelectorAll("textarea.grow")].filter((field) => field.clientHeight);
const showAll = () => fields().filter((field) => field.scrollHeight > field.clientHeight).forEach(fit);

export function connectGrow() {
  if (CSS.supports("field-sizing", "content")) return;
  document.addEventListener("input", ({ target }) => { if (target.matches("textarea.grow")) fit(target); });
  onDraw({ results: showAll });
  onView(showAll);
  addEventListener("resize", () => fields().forEach(fit));
}
