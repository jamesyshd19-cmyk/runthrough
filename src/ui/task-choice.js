// The page receives a new board every few seconds. An open task is a decision about the one the person saw.
import { list, seenTask } from "../team.js";

/** The page replaces its board on a check. Keep the old task objects until the person reviews the changes. */
export function reviewTask({ me, team }, id) {
  const task = team?.tasks.find(item => item.id === id);
  const rest = task ? team.tasks.filter(item => item !== task && item.owner === task.owner && item.state !== "done") : [];
  return { me, planned: team?.planned, task, rest };
}

const different = (before, after) => JSON.stringify(before) !== JSON.stringify(after);

/** A change to another person's work or a new message does not disturb a handoff. */
export function taskChange(before, now, all) {
  const { task } = before;
  if (!now.task) return `${task.id} is no longer on the board. You can still copy your note.`;
  if (before.me !== now.me) return "Your name on this board changed. Close the task and check the team.";
  if (before.planned !== now.planned) return `The team has a new plan. Check what ${task.id} means now.`;
  if (different(task, now.task)) {
    if (task.owner !== now.task.owner) return `${task.id} changed hands. ${now.task.owner} has it now.`;
    const state = { doing: "is in progress", done: "is done", todo: "is back on the list" };
    return task.state !== now.task.state ? `${task.id} changed. It ${state[now.task.state]}.` : `${task.id} changed. Check the task again.`;
  }
  if (!all) return "";
  const added = now.rest.filter(item => !before.rest.some(old => old.id === item.id));
  const changed = before.rest.filter(old => different(old, now.rest.find(item => item.id === old.id)));
  if (!added.length && !changed.length) return "";
  const ids = items => list(items.map(item => item.id));
  return [
    `The open tasks for ${task.owner} changed.`,
    added.length && `Added to the list: ${ids(added)}.`,
    changed.length && `Changed or removed: ${ids(changed)}.`,
    "Select the group again if you still want to move it.",
  ].filter(Boolean).join(" ");
}

/** Construct the request before any confirmation. Never substitute fields from a poll in the meantime. */
export function taskRequest(review, action, { to, all, note }) {
  const group = action === "hand" && all && review.rest.length > 0;
  const tasks = group ? [review.task, ...review.rest] : [review.task];
  const seen = tasks.map(item => seenTask(review, item));
  const body = { do: action, task: review.task.id, reviewedBy: review.me, seen };
  if (action === "hand") {
    body.to = to;
    if (group) {
      body.task = tasks.map(item => item.id);
      body.allOpen = true;
    }
    const stopped = tasks.filter(item => item.state === "doing").map(item => item.id);
    if (stopped.length) body.stopped = group ? stopped : true;
    if (note || stopped.length) body.note = note;
  } else if (action !== "remove") body.note = note;
  return body;
}
