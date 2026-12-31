// Only Git needs to see fields introduced by a later writer. The rules, plan checks and page use readTeam's plain view.
import { TeamError, readTeam } from "../../src/team.js";

const extra = Symbol("optional team fields");
const stop = () => {
  throw new TeamError("The team's shared project cannot be read safely. Pause team changes, copy your drafts and update Runthrough together. Restart your AI and the app. If this continues, ask the owner to check the plan history.", "UNSUPPORTED_TEAM");
};

export function readState(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { stop(); }
  if (raw?.runthroughTeam !== 1) stop();
  const team = readTeam(raw);
  // Attach the data while a record still has its original position. Object spread carries the symbol through edits,
  // even if messages get new numbers. A new task with an old number does not inherit anything.
  let exact;
  function remember(clean, source, list, index, optional) {
    const keys = Object.keys(source).filter(key => !Object.hasOwn(clean, key) && key !== optional);
    if (!keys.length) return;
    // An unknown number can be a long integer. Only pay for a lossless parse when there are extra fields.
    try {
      exact ??= JSON.parse(text, (_, value, context) => typeof value === "number" ? JSON.rawJSON(context.source) : value);
    } catch { stop(); }
    const record = list ? exact[list][index] : exact;
    clean[extra] = Object.fromEntries(keys.map(key => [key, record[key]]));
  }
  remember(team, raw);
  for (const [list, optional] of [["people"], ["tasks", "workId"], ["messages", "decision"]]) {
    // readTeam can discard malformed or excess records. Never let a save make that loss permanent.
    if (team[list].length !== raw[list].length) stop();
    team[list].forEach((clean, index) => {
      const source = raw[list][index];
      if (list === "tasks" && Object.hasOwn(source, "state") && source.state !== clean.state) stop();
      remember(clean, source, list, index, optional);
    });
  }
  return team;
}

export function writeState(team, maxBytes) {
  let text;
  try {
    text = JSON.stringify(team, (_, value) => value?.[extra] ? { ...value[extra], ...value } : value, 1);
  } catch { stop(); }
  if (Buffer.byteLength(text) > maxBytes) throw new TeamError("The shared project is too large to save safely. Pause changes and ask the owner to check the plan history.");
  return text;
}
