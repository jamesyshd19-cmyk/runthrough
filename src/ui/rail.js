// The left side: the next thing to do, all the checks, and the way to start a run.
import { fingerprint, formatTime, totalSeconds } from "../plan.js";
import { checkReadiness, goodRunStreak, isFullRun } from "../readiness.js";
import { $, make, makeButton } from "./dom.js";
import { app, onDraw } from "./state.js";
import { openView } from "./views.js";

const CHECK_TEXT = {
  moment: "The one thing to see",
  steps: "Steps and owners",
  time: "Fits the time limit",
  backup: "A backup plan",
  drill: "Backup practised",
  runs: "Two good runs in a row",
};
const PRACTICE_CHECKS = ["drill", "runs"];

/** Where to go to finish each check. */
function goToCheck(id) {
  const { steps, backup } = app.plan;
  const untitled = steps.find((step) => !step.title.trim());
  const unowned = steps.find((step) => !step.owner.trim());
  const targets = {
    moment: ["demo", "moment"],
    steps: ["demo", untitled ? `title-${untitled.id}` : `owner-${(unowned ?? steps[0]).id}`],
    time: ["demo", `seconds-${steps[0].id}`],
    backup: ["demo", backup.trigger.trim() && !backup.action.trim() ? "backup-action" : "backup-trigger"],
    drill: ["practice", "runs-heading"],
    runs: ["practice", "runs-heading"],
  };
  openView(...targets[id]);
}

/** What to say about the first check that is not done yet. */
function nextThing(check) {
  const { steps, limitSeconds } = app.plan;
  switch (check?.id) {
    case "moment":
      return { title: "Decide the one thing judges must see", button: "Write the goal" };
    case "steps":
      return steps.every((step) => step.title.trim())
        ? { title: "Give every step an owner", button: "Add owners" }
        : { title: "Write down each step of the demo", button: "Write the steps" };
    case "time":
      return { title: `Cut ${formatTime(totalSeconds(app.plan) - limitSeconds)} to fit the time limit`, button: "Change the times" };
    case "backup":
      return { title: "Decide what to do if it breaks", button: "Write the backup" };
    case "drill":
      return {
        title: "Practise the backup",
        hint: `${check.stale ? "The demo changed since the last time. " : ""}Start a run, then press “It broke”.`,
      };
    case "runs": {
      const again = goodRunStreak(app.plan) === 1;
      return {
        title: again ? "One more good run" : "Do two good runs in a row",
        hint: `${check.stale ? "The demo changed since your good runs. " : ""}A good run works, and ends in ${formatTime(limitSeconds)} or less.`,
      };
    }
    default:
      return { title: "Ready to show", hint: "If you change the demo, practise it again." };
  }
}

function drawCheck({ id, ok, stale }) {
  const label = make("span", {}, [
    make("span", { className: "visually-hidden", text: ok ? "Done: " : "To do: " }),
    CHECK_TEXT[id],
  ]);
  if (stale) label.append(make("small", { text: "The demo changed. Do this again." }));
  const button = makeButton("", () => goToCheck(id), { className: ok ? "check done" : "check" });
  button.append(make("span", { className: "mark", text: ok ? "✓" : "○", "aria-hidden": "true" }), label);
  return make("li", {}, [button]);
}

function drawRail() {
  const { ready, checks } = checkReadiness(app.plan);
  const done = checks.filter((check) => check.ok).length;
  const next = checks.find((check) => !check.ok);
  const { title, hint = "", button } = nextThing(next);

  // The run that made the demo ready just ended, and the focus is back on "Start a run". Show the good news.
  const isNews = ready && !$("rail").classList.contains("ready") && document.activeElement === $("start");
  $("rail").classList.toggle("ready", ready);
  if (isNews) window.scrollTo(0, 0);
  $("meter").replaceChildren(...checks.map(({ ok }) => make("span", { className: ok ? "done" : "", text: ok ? "✓" : "" })));
  drawProof(ready);
  $("next-count").textContent = ready ? "All six checks done" : `Not ready yet: ${done} of ${checks.length} done`;
  $("verdict").textContent = title;
  $("bar-state").textContent = ready ? "Ready to show" : `${done} of ${checks.length} done`;

  // Until every step is written, the way to a run is the first empty step. It has the place of "Start a run".
  const untitled = app.plan.steps.findIndex((step) => !step.title.trim()) + 1;
  $("start").hidden = untitled > 0;
  $("start").classList.toggle("strong", !button);
  $("write-step").hidden = !untitled || next.id === "steps";
  $("write-step").textContent = `Write step ${untitled}`;
  $("start-hint").textContent = hint || (untitled ? `To start a run, fill in “What the judges see” in step ${untitled}.` : "");
  $("start-hint").hidden = !$("start-hint").textContent;
  $("fix").hidden = !button;
  $("fix").textContent = button ?? "";

  const isPractice = (check) => PRACTICE_CHECKS.includes(check.id);
  $("checks-plan").replaceChildren(...checks.filter((check) => !isPractice(check)).map(drawCheck));
  $("checks-practice").replaceChildren(...checks.filter(isPractice).map(drawCheck));
}

/** The two good runs that made the demo ready, as large as a clock. */
function drawProof(ready) {
  $("proof").hidden = !ready;
  if (!ready) return;
  const { plan } = app;
  const good = plan.runs.filter((run) => run.outcome === "worked" && isFullRun(plan, run) && run.fingerprint === fingerprint(plan));
  $("proof").replaceChildren(
    make("span", { text: "Your last two runs" }),
    ...good.slice(-2).map((run) => make("b", { text: formatTime(run.seconds) })),
    make("span", { text: `Both worked, inside the ${formatTime(plan.limitSeconds)} limit.` }),
  );
}

export function connectRail() {
  onDraw({ results: drawRail });
  $("write-step").addEventListener("click", () => goToCheck("steps"));
  $("fix").addEventListener("click", () => {
    const next = checkReadiness(app.plan).checks.find((check) => !check.ok);
    if (next) goToCheck(next.id);
  });

  // On a small screen the list starts closed, so the plan itself is near the top.
  const wide = window.matchMedia("(min-width: 60.01rem)");
  const fit = () => { $("check-list").open = wide.matches; };
  wide.addEventListener("change", fit);
  fit();
}
