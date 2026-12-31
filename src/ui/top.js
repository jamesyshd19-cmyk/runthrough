// The top of the demo (team.js draws the one of the team): the next thing to do, all the checks, and the way to start a run.
import { comparedRuns, fingerprint, formatTime, keepRuns, totalSeconds } from "../plan.js";
import { checkReadiness, goodRunStreak, runsToKeep } from "../readiness.js";
import { $, make, makeButton } from "./dom.js";
import { examplePlan } from "../starters.js";
import { app, decideWithUndo, onDraw } from "./state.js";
import { isNewVisitor, timeLimitStep } from "./demo.js";
import { marble } from "./marble.js";
import { runsHeading } from "./practice.js";
import { openView } from "./views.js";

const CHECK_TEXT = {
  moment: "The goal",
  steps: "Steps and owners",
  time: "Fits the time limit",
  backup: "A backup plan",
  drill: "Backup practised",
  runs: "Two good runs in a row",
};

/** Where to go to finish each check. */
function goToCheck(id) {
  const { steps, backup } = app.plan;
  const untitled = steps.find((step) => !step.title.trim());
  const unowned = steps.find((step) => !step.owner.trim());
  const targets = {
    moment: ["demo", "moment"],
    steps: ["demo", untitled ? `title-${untitled.id}` : `owner-${(unowned ?? steps[0]).id}`],
    time: ["demo", `seconds-${steps[timeLimitStep(app.plan)].id}`],
    backup: ["demo", backup.trigger.trim() && !backup.action.trim() ? "backup-action" : "backup-trigger"],
    drill: ["practice", runsHeading()],
    runs: ["practice", runsHeading()],
  };
  openView(...targets[id]);
}

const EXAMPLE = {
  title: "See Ana’s team practise",
  hint: `Their demo has ${examplePlan().steps.length} steps, a person for each one, and a backup if it breaks.`,
};

/** What to say about the first check that is not done yet. */
function nextThing(check) {
  const { steps, limitSeconds } = app.plan;
  switch (check?.id) {
    case "moment":
      return { title: "Start with the goal", hint: "It is the one thing judges must see.", button: "Write the goal" };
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
      const again = check.halfway;
      return {
        title: again ? "One more good run" : "Do two good runs in a row",
        hint: `${check.stale && !again ? "The demo changed since your good runs. " : ""}A good run works, and ends in ${formatTime(limitSeconds)} or less.`,
      };
    }
    default:
      return {
        title: "Ready to show",
        hint: "If you change the demo, practise it again.",
        button: app.plan.questions.length ? "" : "Add questions",
      };
  }
}

function drawCheck({ id, ok, stale, halfway }) {
  const label = make("span", {}, [
    make("span", { className: "visually-hidden", text: ok ? "Done: " : "To do: " }),
    CHECK_TEXT[id],
  ]);
  if (halfway) label.append(make("small", { text: "1 of 2 good runs. Do one more." }));
  else if (stale) label.append(make("small", { text: "The demo changed. Do this again." }));
  const button = makeButton("", () => goToCheck(id), { className: ok ? "check done" : "check" });
  button.append(make("span", { className: "mark", "aria-hidden": "true" }), label);
  return make("li", {}, [button]);
}

// ---------- Runs that stay after a change of the words ----------

let offer = null; // From `runsToKeep`: the versions, and the words that changed.
let asked = null; // The offer in the window.

function drawOffer(checks) {
  const before = JSON.stringify(offer);
  offer = runsToKeep(app.plan, checks);
  // Another tab changed the demo, so the words in the window are old.
  if ($("keep-dialog").open && JSON.stringify(offer) !== before) $("keep-dialog").close("");
  if (!offer && document.activeElement === $("keep-runs")) $("start-run").focus({ preventScroll: true });
  $("keep-runs").hidden = !offer;
}

function askToKeep() {
  asked = offer;
  $("keep-words").replaceChildren(...asked.words.map(({ step, before, now }) => make("li", {}, [
    make("h3", { text: step ? `Step ${step}` : "The goal" }),
    make("dl", {}, [["Before", before], ["Now", now]].map(([name, text]) => make("div", {}, [
      make("dt", { text: name }),
      make("dd", { text: text || "(no words)" }),
    ]))),
  ])));
  $("keep-dialog").returnValue = "";
  $("keep-dialog").showModal();
  $("keep-dialog").scrollTop = 0;
}

function keepDialogClosed() {
  // The page hears of the answer a moment later. If another tab changed the demo in between, nobody saw these words.
  if ($("keep-dialog").returnValue !== "yes" || JSON.stringify(offer) !== JSON.stringify(asked)) return;
  const pair = asked;
  decideWithUndo((plan, isYes) => keepRuns(plan, pair, isYes), "Runs kept. You said that only the words changed.");
}

let lastChecks = "";

function drawTop() {
  const { ready, checks } = checkReadiness(app.plan);
  const buttons = checks.map(check => ({
    ...check, halfway: check.id === "runs" && !check.ok && goodRunStreak(app.plan) === 1,
  }));
  const done = checks.filter((check) => check.ok).length;
  const next = buttons.find((check) => !check.ok);
  const isNew = isNewVisitor();
  const { title, hint = "", button = "" } = isNew ? EXAMPLE : nextThing(next);

  drawOffer(checks); // It can move the focus to "Start a run".
  // The run that made the demo ready just ended, or the team kept its runs, and the focus is back on "Start a run". Show the good news.
  const isNews = ready && !$("top").classList.contains("demo-ready") && document.activeElement === $("start-run");
  $("top").classList.toggle("demo-ready", ready);
  if (isNews) window.scrollTo(0, 0);
  const mood = ready ? "happy" : "awake";
  if (!$("demo-face").querySelector(`.is-${mood}`)) $("demo-face").replaceChildren(marble(0, mood));
  drawProof(ready);
  $("next-count").textContent = `${done} of ${checks.length} done`;
  $("verdict").textContent = title;

  // A run needs a title for every step.
  $("start-run").hidden = app.plan.steps.some((step) => !step.title.trim());
  $("start-run").classList.toggle("primary", !button);
  $("start-hint").textContent = hint;
  $("start-hint").hidden = !hint;
  $("fix").hidden = !button;
  $("fix").textContent = button;
  $("show-example").hidden = $("own-goal").hidden = !isNew;

  // Keep focus on a check when another tab makes an unrelated edit.
  const key = JSON.stringify(buttons);
  if (key !== lastChecks) {
    $("checks").replaceChildren(...buttons.map(drawCheck));
    lastChecks = key;
  }
}

let lastProof = "";

/** The two good runs that made the demo ready, as large as a clock. */
function drawProof(ready) {
  $("proof").hidden = !ready;
  if (!ready) return;
  const { plan } = app;
  // When the demo is ready, both full runs in the comparison fit the limit.
  const good = comparedRuns(plan);
  const now = fingerprint(plan);
  const [firstKept, secondKept] = good.map(run => run.fingerprint !== now);
  const kept = firstKept && secondKept ? "Both runs kept" : firstKept ? "First run kept" : secondKept ? "Second run kept" : "";
  const limit = formatTime(plan.limitSeconds);
  const key = JSON.stringify([limit, kept, good.map(run => run.seconds)]);
  if (key === lastProof) return;
  lastProof = key;
  $("proof").replaceChildren(
    make("span", { text: "Last two good runs" }),
    ...good.map((run) => make("b", { text: formatTime(run.seconds) })),
    make("span", { text: kept ? `${kept}. Limit ${limit}.` : `Both fit the ${limit} limit.` }),
  );
}

export function connectTop() {
  onDraw({ results: drawTop });
  $("keep-runs").addEventListener("click", askToKeep);
  $("keep-dialog").addEventListener("close", keepDialogClosed);
  $("fix").addEventListener("click", () => {
    const next = checkReadiness(app.plan).checks.find((check) => !check.ok);
    if (next) goToCheck(next.id);
    // The demo is ready, so the judges' questions are what is left.
    else openView("questions", "add-common-questions");
  });
}
