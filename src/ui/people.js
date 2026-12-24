// Everyone on the team, and one colour for each of them.
import { app } from "./state.js";

const COLOURS = 6; // --owner-0 to --owner-5 in styles.css

const keyOf = (name) => name.trim().toLowerCase();

/** The names in the plan, in the order they appear. "Maya" and "maya" are the same person. */
export function people() {
  const { steps, questions, submission } = app.plan;
  const names = new Map();
  for (const { owner } of [...steps, ...questions, ...submission.items]) {
    if (keyOf(owner) && !names.has(keyOf(owner))) names.set(keyOf(owner), owner.trim());
  }
  return [...names.values()];
}

/** The same person has the same colour on every screen. */
export function ownerColour(owner) {
  const index = people().findIndex((name) => keyOf(name) === keyOf(owner));
  return index < 0 ? "var(--owner-none)" : `var(--owner-${index % COLOURS})`;
}

/** Sets the colour that styles.css uses for this element and everything in it. */
export function paint(element, owner) {
  element.style.setProperty("--owner", ownerColour(owner));
}
