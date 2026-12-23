// Turning a plan into text for a team chat, or into a file and back again.
import { PlanError, formatTime, normalizePlan } from "./plan.js";

const oneLine = (text) => text.replace(/\s+/g, " ").trim();
const orUndecided = (text) => oneLine(text) || "not decided yet";

export function toText(plan) {
  const steps = plan.steps.map((step, index) =>
    `${index + 1}. ${orUndecided(step.title)} (${orUndecided(step.owner)}, ${formatTime(step.seconds)})`);
  return [
    `# ${oneLine(plan.name) || "Untitled demo"}`,
    "",
    `Judges must see: ${orUndecided(plan.moment)}`,
    `Time limit: ${formatTime(plan.limitSeconds)}`,
    "",
    ...steps,
    "",
    `Switch to the backup when: ${orUndecided(plan.backup.trigger)}`,
    `Then: ${orUndecided(plan.backup.action)}`,
    "",
  ].join("\n");
}

export function toFile(plan) {
  return `${JSON.stringify(plan, null, 2)}\n`;
}

export function fromFile(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new PlanError("The file is not valid JSON.");
  }
  return normalizePlan(value);
}
