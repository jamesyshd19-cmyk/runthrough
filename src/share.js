// Turning a plan into text for a team chat, or into a file or a link and back again.
import { PlanError, formatTime, normalizePlan } from "./plan.js";

const oneLine = (text) => text.replace(/\s+/g, " ").trim();
const orUndecided = (text) => oneLine(text) || "not decided yet";

/** The time zone is in the text, because the reader can be in another one. */
const deadlineText = (iso) => new Date(iso).toLocaleString([], {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
});

export function toText(plan) {
  const steps = plan.steps.flatMap((step, index) => {
    const line = `${index + 1}. ${orUndecided(step.title)} (${orUndecided(step.owner)}, ${formatTime(step.seconds)})`;
    const notes = oneLine(step.notes);
    return notes ? [line, `   - Notes: ${notes}`] : [line];
  });
  const { dueAt } = plan.submission;
  const items = plan.submission.items
    .filter((item) => oneLine(item.text))
    .map((item) => `- [${item.done ? "x" : " "}] ${oneLine(item.text)} (${oneLine(item.owner) || "no owner yet"})`);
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
    ...(dueAt ? [`Submission deadline: ${deadlineText(dueAt)}`, ""] : []),
    ...(items.length > 0 ? ["To submit:", "", ...items, ""] : []),
  ].join("\n");
}

/** The marks are only for the tabs of one browser (see src/plan.js). They never go into a file or a link. */
const withoutMarks = ({ marks, ...plan }) => plan;

export function toFile(plan) {
  return `${JSON.stringify(withoutMarks(plan), null, 2)}\n`;
}

/** Read the browser's extra fields from the same text as the plan. Only storage uses them. */
export function readPlanText(text, parse = JSON.parse) {
  let value;
  try {
    value = parse(text);
  } catch {
    throw new PlanError("The file is not valid JSON.");
  }
  return { plan: normalizePlan(value), marks: value.marks, savedAt: value.savedAt };
}

/** Reads a plan from text that this browser saved, or from a file. */
export function fromText(text) {
  return readPlanText(text).plan;
}

const DAY = 24 * 60 * 60 * 1000;

/** The clock of another computer can be wrong. Edit times far in the future would win against each new edit here, so they do not count. */
export function fromFile(text) {
  const plan = fromText(text);
  const times = Object.entries(plan.edited).filter(([, time]) => time <= Date.now() + DAY);
  return { ...plan, edited: Object.fromEntries(times) };
}

// ---------- Links ----------

/** A page on this computer opens only here, so its links go to the app on the website. */
export const PUBLIC_APP = "https://runthrough-app.vercel.app/app/";

const LINK_START = "#plan=";
const MAX_LINK_DATA = 100_000;

/** A link can reach people outside the team, so it holds no practice runs and no answers. */
function forLink({ deletedCopies, ...plan }) {
  const questions = plan.questions.map((question) => ({ ...question, answer: "" }));
  return { ...withoutMarks(plan), runs: [], deletedRuns: [], keptRuns: [], questions, edited: {} };
}

/** What a team needs to practise the same demo. The words of the speaker, the questions and the submission stay here. */
export const forTeam = (plan) => ({ ...plan, steps: plan.steps.map((step) => ({ ...step, notes: "" })), questions: [], submission: { dueAt: "", items: [] } });

// Base64url is base64 with characters that are safe in a link. `btoa` and `atob` accept only one
// byte per character, so we change the text to UTF-8 bytes first. Then every language works.
function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(data) {
  const binary = atob(data.replaceAll("-", "+").replaceAll("_", "/"));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  // `fatal` makes broken text throw. Without it, the text would hold wrong characters.
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/**
 * Puts the plan after the `#`, because browsers do not send that part to a server.
 * Throws a PlanError if the plan is too big, so nobody sends a link that does not open.
 */
export function toLink(plan, base) {
  const data = toBase64Url(JSON.stringify(forLink(plan)));
  if (data.length > MAX_LINK_DATA) throw new PlanError("This plan is too big for a link. Save it as a file and send the file.");
  return base.split("#")[0] + LINK_START + data;
}

/** Returns the plan in a link, or null if the link has no plan. Throws a PlanError if the data is broken. */
export function fromLink(hash) {
  if (!hash.startsWith(LINK_START)) return null;
  const data = hash.slice(LINK_START.length);
  if (data.length > MAX_LINK_DATA) throw new PlanError("The link is too long.");
  let text;
  try {
    text = fromBase64Url(data);
  } catch {
    throw new PlanError("The link is damaged.");
  }
  // Someone else can make a link by hand, so remove the private parts here too.
  return forLink(fromFile(text));
}
