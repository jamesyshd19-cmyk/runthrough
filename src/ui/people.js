// Everyone on the team, and one colour for each of them.
import { COLOURS } from "./marble.js";
import { app } from "./state.js";

const keyOf = (name) => name.trim().toLowerCase();

/** The names in the plan, in the order they appear. "Maya" and "maya" are the same person. */
export function people() {
  const { steps, questions, submission } = app.plan;
  const names = new Map();
  for (const { owner } of [...steps, ...questions, ...submission.items]) {
    const key = keyOf(owner);
    if (key && !names.has(key)) names.set(key, owner.trim());
  }
  return [...names.values()];
}

/** The number of the colour of a person in the demo plan, or -1. The same person has the same colour on every screen. */
export function colourOf(owner) {
  const key = keyOf(owner);
  const index = people().findIndex((name) => keyOf(name) === key);
  return index < 0 ? -1 : index % COLOURS;
}

/** Sets the colour that styles.css uses for this element and everything in it. */
export function paint(element, owner, colour = colourOf(owner)) {
  if (element.dataset.owner !== String(colour)) element.dataset.owner = colour;
  return element;
}

/** Look up the people once for all rows of a list. Rebuild the colours on the next draw. */
export function rowPainter(names = people()) {
  const colours = new Map(names.map((name, index) => [keyOf(name), index % COLOURS]));
  return (row, owner) => paint(row, owner, colours.get(keyOf(owner)) ?? -1);
}

/** The colours of a team. People who are in the demo plan too keep their colour from there. The others get the free ones. */
export function teamColours(names) {
  const colours = new Map(names.map((name) => [name, colourOf(name)]).filter(([, colour]) => colour >= 0));
  names.filter((name) => !colours.has(name)).forEach((name) => {
    const used = [...colours.values()];
    const times = (colour) => used.filter((other) => other === colour).length;
    colours.set(name, [...Array(COLOURS).keys()].sort((a, b) => times(a) - times(b) || a - b)[0]);
  });
  return colours;
}
