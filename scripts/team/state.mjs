// Only Git needs to see fields introduced by a later writer. The rules, plan checks and page use readTeam's plain view.
import { TeamError, readTeam } from "../../src/team.js";

const extra = Symbol("optional team fields");
export function unsupportedState(reason = "The team's shared project cannot be read safely.") {
  throw new TeamError(`${reason} Pause team changes, copy your drafts and update Runthrough together. Restart your AI and the app. If this continues, ask the owner to check the plan history.`, "UNSUPPORTED_TEAM");
}

export function readState(text) {
  let raw, team;
  try {
    raw = JSON.parse(text);
    team = readTeam(raw);
  } catch (error) {
    if (error instanceof TeamError) unsupportedState(error.message);
    if (error instanceof SyntaxError) unsupportedState();
    throw error;
  }
  // Attach the data while a record still has its original position. Object spread carries the symbol through edits,
  // even if messages get new numbers. A new task with an old number does not inherit anything.
  let exact;
  function remember(clean, source, list, index, optional) {
    const keys = [];
    for (const [key, value] of Object.entries(source)) {
      // A new representation of a known field is not additive. A list of recipients, for example,
      // would otherwise become an empty string and turn a private message into a public one.
      if (key === optional) {
        if (typeof value !== (key === "decision" ? "boolean" : "string")) unsupportedState();
      } else if (!Object.hasOwn(clean, key)) keys.push(key);
      else if (Array.isArray(clean[key])) {
        if (!Array.isArray(value) || (list && value.some(item => typeof item !== "string"))) unsupportedState();
      } else if (typeof value !== typeof clean[key]) unsupportedState();
    }
    if (!keys.length) return;
    // An unknown number can be a long integer. Only pay for a lossless parse when there are extra fields.
    try {
      exact ??= JSON.parse(text, (_, value, context) => typeof value === "number" ? JSON.rawJSON(context.source) : value);
    } catch { unsupportedState(); }
    const record = list ? exact[list][index] : exact;
    clean[extra] = Object.fromEntries(keys.map(key => [key, record[key]]));
  }
  remember(team, raw);
  for (const [list, optional] of [["people"], ["tasks", "workId"], ["messages", "decision"]]) {
    // readTeam can discard malformed or excess records. Never let a save make that loss permanent.
    if (team[list].length !== raw[list].length) unsupportedState();
    team[list].forEach((clean, index) => {
      const source = raw[list][index];
      if (list === "tasks" && Object.hasOwn(source, "state") && source.state !== clean.state) unsupportedState();
      remember(clean, source, list, index, optional);
    });
  }
  return team;
}

export function writeState(team, maxBytes) {
  let text;
  try {
    text = JSON.stringify(team, (_, value) => value?.[extra] ? { ...value[extra], ...value } : value, 1);
  } catch { unsupportedState(); }
  if (Buffer.byteLength(text) > maxBytes) throw new TeamError("The shared project is too large to save safely. Pause changes and ask the owner to check the plan history.");
  return text;
}
