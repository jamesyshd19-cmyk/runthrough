"use strict";

// Put the full https address of a support page here. While it is empty, the link stays hidden.
const SUPPORT_URL = "";

const $ = (id) => document.getElementById(id);

if (SUPPORT_URL) {
  $("support").querySelector("a").href = SUPPORT_URL;
  $("support").hidden = false;
}

// ---------- The practice run on the first screen ----------

// A shorter copy of examplePlan() in src/starters.js. "leaves" is when the presenter moves on if nobody presses Next.
// Ana talks for too long, so visitors see what that looks like.
const LIMIT = 50;
const STEPS = [
  { owner: "Ana", colour: "var(--blue)", title: "Show the problem", seconds: 10, leaves: 13 },
  { owner: "Ben", colour: "var(--red)", title: "Put the sensor in dry soil and wait for the message", seconds: 14, leaves: 13 },
  { owner: "Chloe", colour: "var(--green)", title: "Explain how it works", seconds: 10, leaves: 9 },
  { owner: "Ana", colour: "var(--blue)", title: "Say what comes next", seconds: 8, leaves: 7 },
];
const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");

let index = 0;
let spent = STEPS.map(() => 0); // seconds used in each step
let paused = lessMotion.matches;
let broke = false;
let finished = false;
let onScreen = true;
let last = performance.now();

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);

function formatTime(seconds) {
  const whole = Math.abs(seconds);
  return `${seconds < 0 ? "-" : ""}${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

function setText(id, text) {
  if ($(id).textContent !== text) $(id).textContent = text;
}

function draw() {
  const step = STEPS[index];
  // Round up, so the clock shows 0:00 only when the time is really used up.
  const left = Math.ceil(step.seconds - spent[index]);
  const used = Math.round(sum(spent));
  const totalLeft = Math.ceil(LIMIT - sum(spent));
  // The same rule as in the app: half of the planned time, and 3 seconds for each step.
  const planned = sum(STEPS.map(({ seconds }) => seconds));
  const tooFast = sum(spent) < planned / 2 || spent.some((seconds) => seconds < 3);
  const untouched = index === 0 && sum(spent) === 0;
  // With reduced motion, the colour moves once a second.
  const share = lessMotion.matches ? left / step.seconds : 1 - spent[index] / step.seconds;

  // Over time, the screen turns white, as in the app. A paused run stays dark.
  const isOver = !finished && !paused && left <= 0;

  $("stage").style.setProperty("--owner", step.colour);
  $("stage").classList.toggle("is-over", isOver);
  $("stage").classList.toggle("is-broken", broke && !finished);
  $("fill").style.transform = `scaleY(${finished ? 1 : Math.max(0, share)})`;
  setText("time", formatTime(finished ? used : left));
  setText("count", finished ? "Run finished" : `Step ${index + 1} of ${STEPS.length}`);
  setText("total", finished ? `${formatTime(used)} used of ${formatTime(LIMIT)}` : totalLeft < 0 ? `${formatTime(-totalLeft)} over the limit` : `${formatTime(totalLeft)} left in total`);
  $("total").classList.toggle("over", totalLeft < 0);
  $("total").classList.toggle("strong", finished);
  setText("owner", finished ? (tooFast ? "Too fast to count" : used > LIMIT ? "Too long" : "On time") : step.owner);
  setText("step", finished ? (tooFast ? "Give each step its time, then go again." : "Fix one thing, then go again.") : step.title);
  setText("state", finished ? "" : paused ? (untouched ? "Press Continue to play" : "Paused") : !isOver ? "Playing by itself" : index === STEPS.length - 1 ? "Over time. Finish." : "Over time. Move on.");
  setText("next", finished ? "Restart" : index === STEPS.length - 1 ? "Finish" : "Next");
  setText("pause", paused ? "Continue" : "Pause");
  $("back").disabled = finished || index === 0;
  $("pause").disabled = finished;
  $("broke").disabled = finished || broke;
  $("backup").hidden = finished || !broke;
}

function tick() {
  const now = performance.now();
  const passed = (now - last) / 1000;
  last = now;
  // A long gap means the browser slept, so it does not count.
  if (paused || finished || !onScreen || document.hidden || passed > 2) return;
  spent[index] += passed;
  if (spent[index] >= STEPS[index].leaves) goForward();
  draw();
}

function goForward() {
  if (index === STEPS.length - 1) finished = true;
  else index += 1;
}

function restart() {
  index = 0;
  spent = STEPS.map(() => 0);
  broke = false;
  finished = false;
  paused = false;
}

/** Draws the result of a button press, and says it to people who use a screen reader. */
function pressed(message) {
  draw();
  const backup = $("backup").hidden ? "" : `${$("backup").textContent} `;
  $("announce").textContent = message ?? `${backup}${$("count").textContent}. ${$("owner").textContent}. ${$("step").textContent}`;
  // A disabled button loses the keyboard, so move on to Next.
  if (document.activeElement === document.body || document.activeElement.disabled) $("next").focus();
}

$("next").addEventListener("click", () => {
  if (finished) restart();
  else goForward();
  pressed();
});
$("back").addEventListener("click", () => {
  index = Math.max(0, index - 1);
  spent[index] = 0;
  pressed();
});
$("pause").addEventListener("click", () => {
  paused = !paused;
  pressed(paused ? "Paused" : "Running");
});
$("broke").addEventListener("click", () => {
  broke = true;
  pressed();
});

new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; }).observe($("stage"));
$("controls").hidden = false;
draw();
setInterval(tick, 200);

// ---------- "Ready" starts again when the demo changes ----------

const practised = $("moment").defaultValue;

function drawReady() {
  const moment = $("moment").value.trim();
  const same = moment === practised;
  for (const check of document.querySelectorAll("[data-check=run]")) {
    check.classList.toggle("todo", !same);
    check.classList.toggle("stale", !same);
  }
  document.querySelector("[data-check=moment]").classList.toggle("todo", !moment);
  const checks = [...$("checks").children];
  const done = checks.filter((check) => !check.classList.contains("todo")).length;
  [...$("meter").children].forEach((part, index) => part.classList.toggle("todo", checks[index].classList.contains("todo")));
  $("ready").classList.toggle("is-ready", done === checks.length);
  setText("verdict-count", done === checks.length ? "All six checks done" : `Not ready yet: ${done} of 6 done`);
  setText("verdict", same ? "Ready to show" : moment ? "Practise the backup" : "Decide the one thing judges must see");
  $("proof").hidden = !same;
  $("next-step").hidden = same;
  setText("next-step", moment ? "The demo changed since the last time. Start a run, then press “It broke”." : "Write something a judge can check with their own eyes.");
  $("restore").disabled = same;
}

$("edit").hidden = false;
$("moment").addEventListener("input", drawReady);
$("restore").addEventListener("click", () => {
  $("moment").value = practised;
  drawReady();
  $("moment").focus();
});
drawReady();

// ---------- Small things ----------

// Browsers allow copying only on https pages and on this computer.
if (navigator.clipboard) {
  $("copy").hidden = false;
  $("copy").addEventListener("click", async () => {
    const commands = [...$("commands").querySelectorAll("code")].map((code) => code.textContent);
    try {
      await navigator.clipboard.writeText(commands.join("\n"));
      $("copied").textContent = "Copied";
    } catch {
      $("copied").textContent = "Your browser did not allow copying. Select the text and copy it.";
    }
  });
}
