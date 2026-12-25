// The Practice part: planned times against actual times, and every run so far.
import { MIN_STEP_PRACTICE, comparedRuns, deleteRun, formatTime, stepTimes, totalSeconds, useActualTimes, versionsFor } from "../plan.js";
import { MIN_BACKUP_SECONDS, isFullRun } from "../readiness.js";
import { $, ask, make, makeButton } from "./dom.js";
import { app, onDraw, replacePlan, replaceWithUndo } from "./state.js";
import { paint } from "./people.js";

const OUTCOME_TEXT = { worked: "The live demo worked", broke: "It broke, backup used", drill: "Backup practice" };

const CLOSE = 5; // Seconds. A smaller difference is not worth a change.

/** Red is only for a step that is worth a change. */
export const overPlan = (planned, actual) => (actual - planned >= CLOSE ? "over-plan" : "");

/** 12 becomes "0:12 over". */
function difference(planned, actual) {
  if (actual === planned) return "On time";
  return `${formatTime(Math.abs(actual - planned))} ${actual > planned ? "over" : "under"}`;
}

/** Says why a run is too short for the checks, or returns "". */
function whyTooShort(plan, run) {
  if (run.outcome === "worked") {
    return isFullRun(plan, run) ? "" : `Too short to count: a good run takes at least half of the planned time, and at least ${MIN_STEP_PRACTICE} seconds in each step.`;
  }
  return run.seconds >= MIN_BACKUP_SECONDS ? ""
    : `Too short to count: backup practice takes at least ${MIN_BACKUP_SECONDS} seconds.`;
}

/** What the answer in the finish form means for the checks, and the class for its colour. */
export function whatItMeans(plan, run) {
  const tooShort = whyTooShort(plan, run);
  // A live run that broke ends the row of good runs, also when it is too short for backup practice.
  if (run.outcome === "broke") return { text: `${tooShort || "This counts as backup practice."} Your two good runs in a row start again.`, colour: tooShort && "too-short" };
  if (tooShort) return { text: tooShort, colour: "too-short" };
  if (run.outcome === "drill") return { text: "This counts as backup practice.", colour: "good" };
  const over = run.seconds - plan.limitSeconds;
  return over > 0 ? { text: `Not a good run yet: ${formatTime(over)} over the limit. Your two good runs in a row start again.`, colour: "too-short" }
    : { text: `This is a good run, with ${formatTime(-over)} to spare.`, colour: "good" };
}

// ---------- Planned and actual times ----------

function drawCompare() {
  const times = stepTimes(app.plan);
  const runs = Math.max(...times.map((time) => time.runs));
  $("compare").hidden = runs === 0;
  if (runs === 0) return;

  const source = runs === 1 ? "From the one run that worked" : `The average of the last ${runs} runs that worked`;
  $("compare-text").textContent = `${source} since the last change. The outline is the plan. The solid bar is the actual time.`;

  const late = times.map(({ planned, actual }) => (actual ?? planned) - planned);
  const most = Math.max(...late);
  const early = -late.reduce((sum, seconds) => sum + seconds, 0);
  const compared = comparedRuns(app.plan);
  const over = Math.round(compared.reduce((sum, run) => sum + run.seconds, 0) / compared.length) - app.plan.limitSeconds; // Not from the steps, because each of them is rounded.
  if (most >= CLOSE) $("lesson").textContent = `Step ${late.indexOf(most) + 1} takes ${formatTime(most)} too long. Cut it, or give it more time.`;
  else if (over > 0) $("lesson").textContent = `No step alone takes too long, but together they are ${formatTime(over)} over the limit. Cut something.`;
  else if (late.every((seconds) => seconds > -CLOSE)) $("lesson").textContent = "Every step is close to its planned time.";
  else $("lesson").textContent = `No step takes too long.${early >= CLOSE ? ` You finish ${formatTime(early)} earlier than planned.` : ""}`;

  const longest = Math.max(...times.map(({ planned, actual }) => Math.max(planned, actual ?? 0)));
  $("compare-rows").replaceChildren(...app.plan.steps.map((step, index) => {
    const { planned, actual } = times[index];
    const bar = (className, seconds) => {
      const element = make("span", { className });
      element.style.width = `${((seconds ?? 0) / longest) * 100}%`;
      return element;
    };
    const row = make("tr", {}, [
      make("th", { scope: "row" }, [
        make("span", { text: step.title || `Step ${index + 1}` }),
        make("span", { className: "bars", "aria-hidden": "true" }, [bar("bar-planned", planned), bar("bar-actual", actual)]),
      ]),
      make("td", { text: formatTime(planned), "data-label": "Planned" }),
      make("td", { text: actual === null ? "None" : formatTime(actual), "data-label": "Actual" }),
      make("td", {
        text: actual === null ? "" : difference(planned, actual),
        className: overPlan(planned, actual), "data-label": "Difference",
      }),
    ]);
    paint(row, step.owner);
    return row;
  }));

  const suggested = useActualTimes(app.plan);
  $("use-actual-box").hidden = suggested.steps.every((step, index) => step.seconds === app.plan.steps[index].seconds);
  const tooMuch = totalSeconds(suggested) - app.plan.limitSeconds;
  $("use-actual-over").hidden = tooMuch <= 0;
  $("use-actual-over").textContent = `These times are ${formatTime(tooMuch)} over your limit, so you must cut something too.`;
}

// ---------- The list of runs ----------

/** The title that shows now: the one of the list, or before the first run, the one that says how a run works. */
export const runsHeading = () => (app.plan.runs.length ? "all-runs-heading" : "runs-heading");

let drawn = ""; // What the list shows now. This also runs at each letter in the demo, and a long list takes time to build.

function drawRuns() {
  const versions = versionsFor(app.plan);
  const { runs, limitSeconds, steps } = app.plan;
  const now = JSON.stringify([runs, runs.map((run) => versions.has(run.fingerprint)), limitSeconds, steps.map((step) => step.seconds)]);
  if (now === drawn) return;
  drawn = now;
  $("practice-count").textContent = runs.length || "";
  $("no-runs").hidden = runs.length > 0;
  $("all-runs").hidden = runs.length === 0;
  // Remember which runs were open, so a redraw does not close them.
  const open = new Set([...document.querySelectorAll("#runs details[open]")].map((element) => element.dataset.run));
  $("runs").replaceChildren(...runs.toReversed().map((run) => drawRun(run, !versions.has(run.fingerprint), open.has(run.id))));
}

function drawRun(run, old, open) {
  const when = new Date(run.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const over = run.seconds - app.plan.limitSeconds;
  const tooShort = old ? "" : whyTooShort(app.plan, run); // An older version can have had fewer steps.
  const isGood = run.outcome === "worked" && over <= 0 && !tooShort && !old;
  const outcome = isGood ? `Good run, ${formatTime(-over)} to spare`
    : `${OUTCOME_TEXT[run.outcome]}${over > 0 ? `, ${formatTime(over)} over the limit` : ""}`;
  const details = make("div", { className: "run-text" }, [
    make("p", { className: "run-outcome", text: outcome }),
    make("p", { className: "hint", text: `${run.presenter ? `${run.presenter}, ` : ""}${when}${old ? ". Before the last change" : ""}` }),
  ]);
  if (tooShort) details.append(make("p", { className: "too-short", text: tooShort }));
  if (run.note) details.append(make("p", { text: `To fix: ${run.note}` }));
  if (run.steps.length) {
    const steps = make("details", { open }, [
      make("summary", { text: "Step times" }),
      make("ul", { className: "run-steps" }, run.steps.map((step) => make("li", {
        text: `${step.title || "Untitled step"}: ${formatTime(step.actual)} of ${formatTime(step.planned)}`,
      }))),
    ]);
    steps.dataset.run = run.id;
    details.append(steps);
  }
  return make("li", { className: `run${old ? " old" : ""}${isGood ? " good" : ""}` }, [
    make("span", { className: "run-time", text: formatTime(run.seconds) }),
    details,
    make("div", { className: "row-buttons" }, [
      makeButton("", () => askToDelete(run, when), { className: "icon icon-delete", "aria-label": `Delete the run from ${when}` }),
    ]),
  ]);
}

async function askToDelete(run, when) {
  const sure = await ask({
    title: "Delete this run?",
    text: `${formatTime(run.seconds)}, ${when}. You cannot undo this.`,
    yes: "Delete the run",
    no: "Keep it",
  });
  if (!sure) return;
  replacePlan(deleteRun(app.plan, run.id), "Run deleted.");
  $(runsHeading()).focus();
}

export function connectPractice() {
  onDraw({ results: () => { drawCompare(); drawRuns(); } });
  $("use-actual").addEventListener("click", () => {
    replaceWithUndo(useActualTimes(app.plan), "The plan now uses the actual times. Practise this version again.");
    $(runsHeading()).focus();
  });
}
