// The Practice part: planned times against actual times, and every run so far.
import { MIN_STEP_PRACTICE, comparedRuns, formatTime, stepTimes, totalSeconds, useActualTimes, versionsFor } from "../plan.js";
import { MIN_BACKUP_SECONDS, isFullRun } from "../readiness.js";
import { $, ask, make, makeButton } from "./dom.js";
import { app, deleteResult, onDraw, replaceWithUndo } from "./state.js";
import { rowPainter } from "./people.js";

const OUTCOME_TEXT = { worked: "The live demo worked", broke: "It broke, backup used", drill: "Backup practice" };

const CLOSE = 5; // Seconds. A smaller difference is not worth a change.

/** Red is only for a step that is worth a change. */
export const overPlan = (planned, actual) => (actual - planned >= CLOSE ? "over-plan" : "");

/** Use the plan from the rehearsal. A later edit can change the order or remove a step. */
export function lateSteps(steps) {
  const late = steps.map(({ actual, planned }, index) => ({ number: index + 1, extra: actual - planned }))
    .filter(step => step.extra >= CLOSE)
    .sort((a, b) => b.extra - a.extra);
  if (!late.length) return "";
  const longest = late.slice(0, 3).map(({ number, extra }, i) =>
    `${i ? "step" : "Step"} ${number}${i ? "" : " ran over"} by ${formatTime(extra)}`);
  if (late.length > 3) longest.push(`${late.length - 3} more`);
  return new Intl.ListFormat("en-GB").format(longest) + ".";
}

/** 12 becomes "0:12 over". */
function difference(planned, actual) {
  if (actual === planned) return "On time";
  return `${formatTime(Math.abs(actual - planned))} ${actual > planned ? "over" : "under"}`;
}

/** Says why a run is too short for the checks, or returns "". */
function whyTooShort(plan, run, versions) {
  if (run.outcome === "worked") {
    return isFullRun(plan, run, versions) ? "" : `Too short to count: a good run takes at least half of the planned time, and at least ${MIN_STEP_PRACTICE} seconds in each step.`;
  }
  return run.seconds >= MIN_BACKUP_SECONDS ? ""
    : `Too short to count: backup practice takes at least ${MIN_BACKUP_SECONDS} seconds.`;
}

/** What the answer in the finish form means for the checks, and the class for its colour. */
export function whatItMeans(plan, run) {
  const tooShort = whyTooShort(plan, run);
  const over = run.seconds - plan.limitSeconds;
  const timing = over > 0 ? ` This run was ${formatTime(over)} over the limit.` : "";
  // A live run that broke ends the row of good runs, also when it is too short for backup practice.
  if (run.outcome === "broke") return { text: `${tooShort || "This counts as backup practice."} Your two good runs in a row start again.${timing}`, colour: tooShort && "too-short" };
  if (tooShort) return { text: tooShort + timing, colour: "too-short" };
  if (run.outcome === "drill") return { text: "This counts as backup practice." + timing, colour: over > 0 ? "" : "good" };
  return over > 0 ? { text: `Not a good run yet: ${formatTime(over)} over the limit. Your two good runs in a row start again.`, colour: "too-short" }
    : { text: `This is a good run, with ${formatTime(-over)} to spare.`, colour: "good" };
}

// ---------- Planned and actual times ----------

let lastComparison = "";

function drawCompare(versions) {
  const compared = comparedRuns(app.plan, versions);
  const runs = compared.length;
  $("compare").hidden = runs === 0;
  if (runs === 0) return;

  // The rows depend on the demo and its times, not on the project name or notes.
  const times = stepTimes(app.plan, compared);
  const labels = app.plan.steps.map(({ title, owner }) => [title, owner]);
  const key = JSON.stringify([app.plan.limitSeconds, labels, times, compared.map(run => run.seconds)]);
  if (key === lastComparison) return;
  lastComparison = key;

  const source = runs === 1 ? "From the only full run" : `The average uses the last ${runs} full runs`;
  const totals = compared.map(run => formatTime(run.seconds)).join(" and ");
  $("compare-text").textContent = `${source} that worked for this plan (${totals}). The outline is the plan. The solid bar is the actual time.`;

  const late = times.map(({ planned, actual }) => (actual ?? planned) - planned);
  const most = Math.max(...late);
  // Round the average once. Adding rounded step times can give a different total.
  const averageSeconds = Math.round(compared.reduce((sum, run) => sum + run.seconds, 0) / runs);
  const early = totalSeconds(app.plan) - averageSeconds;
  const over = averageSeconds - app.plan.limitSeconds;
  const last = compared.at(-1).seconds;
  const lastFits = last <= app.plan.limitSeconds;
  const lastRun = `The last full run that worked took ${formatTime(last)}`;
  const step = late.indexOf(most) + 1;
  const subject = runs > 1 ? "The average" : "The demo";
  let lesson;
  if (over > 0) {
    const next = lastFits ? `${lastRun}, within the limit.`
      : most >= CLOSE ? `Try shortening step ${step} first.` : "Shorten the demo.";
    const reason = most >= CLOSE ? ` Step ${step} took ${formatTime(most)} longer than planned.` : "";
    lesson = `${subject} is ${formatTime(over)} over the limit.${reason} ${next}`;
  } else if (most >= CLOSE) {
    lesson = `Step ${step} took ${formatTime(most)} longer than planned. ${subject} fits the limit.`;
  } else if (late.every(seconds => seconds > -CLOSE)) {
    lesson = "Every step is close to its planned time.";
  } else {
    lesson = `No step takes too long.${early >= CLOSE ? ` You finish ${formatTime(early)} earlier than planned.` : ""}`;
  }
  if (over <= 0 && !lastFits) lesson += ` ${lastRun}, ${formatTime(last - app.plan.limitSeconds)} over the limit.`;
  $("lesson").textContent = lesson;

  const longest = Math.max(...times.map(({ planned, actual }) => Math.max(planned, actual ?? 0)));
  const paint = rowPainter();
  $("compare-rows").replaceChildren(...app.plan.steps.map((step, index) => {
    const { planned, actual } = times[index];
    const bar = (className, seconds) => {
      const element = make("span", { className });
      element.style.width = `${((seconds ?? 0) / longest) * 100}%`;
      return element;
    };
    const row = make("tr", {}, [
      make("th", { scope: "row" }, [
        make("span", { text: step.title ? `${index + 1}. ${step.title}` : `Step ${index + 1}` }),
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

  const suggested = useActualTimes(app.plan, times);
  const close = late.every(seconds => Math.abs(seconds) < CLOSE);
  $("use-actual-box").hidden = close || suggested.steps.every((step, index) => step.seconds === app.plan.steps[index].seconds);
  const tooMuch = totalSeconds(suggested) - app.plan.limitSeconds;
  $("use-actual-over").hidden = tooMuch <= 0;
  $("use-actual-over").textContent = `These times are ${formatTime(tooMuch)} over your limit, so you must cut something too.`;
}

// ---------- The list of runs ----------

/** The title that shows now: the one of the list, or before the first run, the one that says how a run works. */
export const runsHeading = () => (app.plan.runs.length ? "all-runs-heading" : "runs-heading");

let lastRuns = "", lastStatus = "";
let rows = [];

function drawRuns(versions) {
  const { runs, limitSeconds, steps } = app.plan;
  const saved = JSON.stringify(runs);
  const status = JSON.stringify([runs.map(run => versions.has(run.fingerprint)), limitSeconds, steps.map(step => step.seconds)]);
  if (saved === lastRuns && status === lastStatus) return;
  // Editing the demo changes which runs count. The recorded times, notes and open rows stay in place.
  if (saved !== lastRuns) {
    $("practice-count").textContent = runs.length || "";
    $("no-runs").hidden = runs.length > 0;
    $("all-runs").hidden = runs.length === 0;
    const open = new Set([...document.querySelectorAll("#runs details[open]")].map(element => element.dataset.run));
    const dates = runs.length ? new Intl.DateTimeFormat([], { dateStyle: "medium", timeStyle: "short" }) : null;
    rows = runs.toReversed().map(run => drawRun(run, dates.format(new Date(run.at)), open.has(run.id)));
    $("runs").replaceChildren(...rows.map(({ row }) => row));
    lastRuns = saved;
  }
  for (const row of rows) showStatus(row, versions);
  lastStatus = status;
}

function showStatus({ row, run, when, result, hint }, versions) {
  const old = !versions.has(run.fingerprint);
  const limit = run.practised?.limitSeconds || (old ? null : app.plan.limitSeconds);
  const over = limit === null ? 0 : run.seconds - limit;
  const tooShort = old ? "" : whyTooShort(app.plan, run, versions); // An older version can have had fewer steps.
  const isGood = run.outcome === "worked" && over <= 0 && !tooShort && !old;
  row.className = `run${old ? " old" : ""}${isGood ? " good" : ""}`;
  result.textContent = isGood ? `Good run, ${formatTime(-over)} to spare`
    : `${OUTCOME_TEXT[run.outcome]}${over > 0 ? `, ${formatTime(over)} over the limit` : ""}`;
  hint.textContent = `${run.presenter ? `${run.presenter}, ` : ""}${when}${old ? ". Before the last change" : ""}`;
  row.querySelector(".too-short")?.remove();
  if (tooShort) hint.after(make("p", { className: "too-short", text: tooShort }));
}

function drawRun(run, when, open) {
  const result = make("p", { className: "run-outcome" });
  const hint = make("p", { className: "hint" });
  const details = make("div", { className: "run-text" }, [result, hint]);
  const late = lateSteps(run.steps);
  if (late) details.append(make("p", { className: "run-late", text: late }));
  if (run.note) details.append(make("p", { text: `To fix: ${run.note}` }));
  if (run.steps.length) {
    const steps = make("details", { open }, [
      make("summary", { text: "Step times" }),
      make("ol", { className: "run-steps" }, run.steps.map((step) => make("li", {
        className: overPlan(step.planned, step.actual),
        text: `${step.title || "Untitled step"}: ${formatTime(step.actual)} of ${formatTime(step.planned)}`,
      }))),
    ]);
    steps.dataset.run = run.id;
    details.append(steps);
  }
  const row = make("li", {}, [
    make("span", { className: "run-time", text: formatTime(run.seconds) }),
    details,
    make("div", { className: "row-buttons" }, [
      makeButton("", () => askToDelete(run, when), { className: "icon icon-delete", "aria-label": `Delete the run from ${when}` }),
    ]),
  ]);
  return { row, run, when, result, hint };
}

async function askToDelete(run, when) {
  const planId = app.plan.id;
  const sure = await ask({
    title: "Delete this run?",
    text: `${formatTime(run.seconds)}, ${when}. You cannot undo this.`,
    yes: "Delete the run",
    no: "Keep it",
  });
  if (!sure) return;
  deleteResult(planId, run);
  $(runsHeading()).focus();
}

export function connectPractice() {
  onDraw({ results: () => {
    const versions = versionsFor(app.plan);
    drawCompare(versions);
    drawRuns(versions);
  } });
  $("use-actual").addEventListener("click", () => {
    replaceWithUndo(useActualTimes(app.plan), "The plan now uses the actual times. Practise this version again.");
    $(runsHeading()).focus();
  });
}
