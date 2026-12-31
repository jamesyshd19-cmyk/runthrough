// The practice run. The whole screen is the timer: its colour drains as the step's time runs out.
import { formatTime } from "../plan.js";
import { cueFor, goTo, markBroken, pause, readTimes, resume, startSession } from "../session.js";
import { checkReadiness, isFullRun } from "../readiness.js";
import { clearRunInProgress, loadRunInProgress, loadSettings, markRunSaved, planKey, saveRunInProgress, saveSettings } from "../storage.js";
import { $, ask, make, project } from "./dom.js";
import { app, beginRun, catchUp, keepFinishedRun, keepRunEdits, linkedHere, onPlanCopy, planForRun, readyToLeave, redrawAll, runSaveState, saveFinishedRun, say, storage, switchTo, tabStorage } from "./state.js";
import { marble } from "./marble.js";
import { colourOf, paint } from "./people.js";
import { lateSteps, overPlan, whatItMeans } from "./practice.js";
import { playCue, wakeSound } from "./sound.js";

let session = null;
let runId = "";             // Set at the start, so a copy of this tab cannot save the same run twice.
let presenter = "";
let soundOn = false;
let secondsLeft = 0;       // In the current step, at the last check. Used for the sounds.
let outcomeChosen = false; // The user picked an answer in the finish form.
let ticking = null;
let ticks = 0;
let wakeLock = null;
let afterRun = () => {};

const TICK_MS = 200;
const TICKS_BETWEEN_SAVES = 5; // So a reload loses one second at most.

/** Rounds up, so a run that is a moment over the limit never counts as in time. */
const wholeSeconds = (ms) => Math.ceil(Math.round(ms) / 1000);

const chosenOutcome = () => document.querySelector('[name="outcome"]:checked').value;

function selectOutcome(value) {
  document.querySelector(`[name="outcome"][value="${value}"]`).checked = true;
}

const isPaused = () => session.since === null;

// ---------- Start ----------

async function openStartForm() {
  // A new run uses this same slot, even if the user stops it before the first tick.
  if (!await offerLastRun({ beforeStart: true })) return;
  const lastNote = app.plan.runs.at(-1)?.note;
  $("last-fix").textContent = lastNote ? `After the last run, you wanted to fix: ${lastNote}` : "";
  $("last-fix").hidden = !lastNote;
  $("presenter").value = presenter;
  $("sound").checked = loadSettings(storage).sound;
  $("start-dialog").returnValue = "cancel";
  $("start-dialog").showModal();
}

function startRun() {
  presenter = $("presenter").value.trim();
  soundOn = $("sound").checked;
  saveSettings(storage, { ...loadSettings(storage), sound: soundOn });
  if (soundOn) wakeSound();
  runId = crypto.randomUUID();
  openStage(startSession(app.plan.steps.length, performance.now()));
}

function openStage(newSession, options) {
  session = newSession;
  beginRun(options);
  outcomeChosen = false;
  $("note").value = "";
  $("planner").inert = true;
  $("stage").hidden = false;
  document.documentElement.classList.add("is-running");
  runClock();
  showStep();
  $("next").focus({ preventScroll: true });
}

function runClock() {
  clearInterval(ticking);
  ticking = setInterval(tick, TICK_MS);
  keepScreenOn();
}

// ---------- A reload during a run ----------

let fromEarlierVersion = false;
let withoutRecovery = false;
const UNREAD_RUN = Symbol("paused run unavailable");

function rememberRun() {
  if (!session || withoutRecovery) return;
  const saved = saveRunInProgress(tabStorage, {
    ...planForRun(), runId, presenter, session: pause(session, performance.now()), savedAt: new Date().toISOString(),
    outcome: outcomeChosen ? chosenOutcome() : null, note: $("note").value,
  }, project);
  if (saved && fromEarlierVersion) fromEarlierVersion = !clearRunInProgress(tabStorage);
}

/** An older page did not record the folder. Let the user look for that run in Your plans. */
export function hasOlderRun() {
  const now = Date.now();
  return project && !loadRunInProgress(tabStorage, now, project, UNREAD_RUN) && loadRunInProgress(tabStorage, now);
}

// The first save and deletion can happen in either tab, even after Escape.
let pendingCopy = null;
let changedWhileUnreadable = null;
function watchFirstSave(last, scope) {
  const saveState = runSaveState(last);
  // Escape can reopen this question before the tab manages to save the flag.
  const same = pendingCopy?.scope === scope && pendingCopy.last.planId === last.planId && pendingCopy.last.runId === last.runId;
  if ((same && pendingCopy.saveState.savedBefore) || changedWhileUnreadable?.has(planKey(last.planId))) {
    saveState.savedBefore = true;
  }
  changedWhileUnreadable = null;
  pendingCopy = last.hadCopy === false ? { last, saveState, scope } : null;
  return saveState;
}

function rememberFirstSave() {
  // Even while a different run has recovery turned off, a deletion still belongs to
  // the original plan. Only update its matching flag, never the saved rehearsal.
  if (changedWhileUnreadable?.size) {
    const last = loadRunInProgress(tabStorage, Date.now(), project, UNREAD_RUN);
    if (last === UNREAD_RUN) return;
    if (last) watchFirstSave(last, project);
    else changedWhileUnreadable = null;
  }
  if (!pendingCopy?.saveState.savedBefore) return;
  const { last, scope } = pendingCopy;
  if (markRunSaved(tabStorage, last, scope)) pendingCopy = null;
}

function noteFirstSave(key) {
  changedWhileUnreadable?.add(key);
  if (pendingCopy && key === planKey(pendingCopy.last.planId)) pendingCopy.saveState.savedBefore = true;
  rememberFirstSave(); // If this fails, retry on the next change or when the page closes.
}

// Escape hides the question before its close event. Finish handling it before Start asks again.
let lastOffer = Promise.resolve();
export function offerLastRun(options) {
  lastOffer = lastOffer.then(() => askAboutRun(options));
  return lastOffer;
}

/** Only return true when a new run can safely start. */
async function askAboutRun({ showOlder = false, beforeStart = false } = {}) {
  if (session) return false;
  const now = Date.now();
  const current = loadRunInProgress(tabStorage, now, project, UNREAD_RUN);
  withoutRecovery = false;
  if (current === UNREAD_RUN) {
    changedWhileUnreadable ??= new Set();
    if (!beforeStart) return false;
    withoutRecovery = await ask({
      title: "Practise without recovery?",
      text: "This tab cannot check for a paused run. The new run will not replace it. If you reload or close the page, you cannot resume the new run.",
      yes: "Practise without recovery",
      no: "Go back",
    }) === true;
    return withoutRecovery;
  }
  const last = current || (project && loadRunInProgress(tabStorage, now));
  if (!last || (!current && !showOlder && !linkedHere(last.planId))) {
    changedWhileUnreadable = null;
    return true;
  }
  const scope = current ? project : "";
  const saveState = watchFirstSave(last, scope);
  rememberFirstSave();
  const { total } = readTimes(last.session, 0);
  const question = {
    title: "Continue the run?",
    text: `The page closed during a practice run of “${last.plan.name || "Untitled plan"}”, at step ${last.session.index + 1}, after ${formatTime(total / 1000)}.`,
    yes: "Continue the run",
    no: "Throw it away",
    safeYes: true,
  };
  let goOn = await ask(question);
  while (goOn === false && saveState.unsavedBefore && !keepRunEdits(last)) {
    const discard = await ask({
      title: "Discard the run and plan changes?",
      text: "This run may hold the only copy of some plan changes. If you discard the run, you lose any changes saved only with it.",
      yes: "Discard run and changes",
      no: "Cancel",
    });
    if (discard) break;
    goOn = await ask(question);
  }
  if (goOn === false) {
    pendingCopy = null;
    return clearRunInProgress(tabStorage, scope);
  }
  // Restoring a paused run replaces even the current plan. Check edits received during the question.
  if (!goOn || !await readyToLeave()) return false;
  pendingCopy = null;
  fromEarlierVersion = !current;
  presenter = last.presenter;
  runId = last.runId || crypto.randomUUID();
  switchTo({ ...last.plan, id: last.planId }, "", saveState);
  soundOn = loadSettings(storage).sound;
  if (soundOn) wakeSound();
  openStage(last.session, { resumed: true }); // It is paused, so the team can get ready first.
  $("note").value = last.note;
  if (last.outcome) {
    selectOutcome(last.outcome);
    outcomeChosen = true;
  }
  $("pause").focus();
  return false;
}

async function keepScreenOn() {
  try {
    const lock = await navigator.wakeLock?.request("screen");
    const alreadyHeld = wakeLock && !wakeLock.released;
    if (!session || alreadyHeld) lock?.release();
    else wakeLock = lock;
  } catch {
    // The run still works if the browser refuses.
  }
}

// ---------- Drawing ----------

const secondsLeftNow = () =>
  app.plan.steps[session.index].seconds - readTimes(session, performance.now()).step / 1000;

function tick() {
  const before = secondsLeft;
  secondsLeft = secondsLeftNow();
  if (soundOn) playCue(cueFor(before, secondsLeft));
  if (before > 0 && secondsLeft <= 0) $("stage-announce").textContent = "Over time";
  drawClock();
  ticks += 1;
  if (ticks % TICKS_BETWEEN_SAVES === 0) rememberRun();
}

/** Draws only what changes with time. */
function drawClock() {
  const { limitSeconds, steps } = app.plan;
  const times = readTimes(session, performance.now());
  const step = steps[session.index];
  // Round up, so the clock shows 0:00 only when the time is really used up.
  const left = Math.ceil(step.seconds - times.step / 1000);
  // Show the same overrun as the saved run, even in the first second past the limit.
  const leftMs = limitSeconds * 1000 - Math.round(times.total);
  const totalLeft = Math.sign(leftMs) * wholeSeconds(Math.abs(leftMs));
  $("fill").style.transform = `scaleY(${Math.max(0, 1 - times.step / 1000 / step.seconds)})`;
  const timer = $("stage-time"), time = formatTime(left);
  // The minus sign and the extra minute digits need room beside the notes.
  if (timer.textContent.length !== time.length) timer.style.setProperty("--characters", time.length);
  if (timer.textContent !== time) timer.textContent = time;
  const total = totalLeft < 0 ? `${formatTime(-totalLeft)} over the limit` : `${formatTime(totalLeft)} left in total`;
  if ($("stage-total").textContent !== total) $("stage-total").textContent = total;
  $("stage-total").classList.toggle("over", totalLeft < 0);
  // Only the running clock changes colour at the end of a step.
  const isOver = left <= 0 && !isPaused();
  const isLast = session.index === steps.length - 1;
  $("stage").classList.toggle("is-over", isOver);
  const state = isPaused() ? "Paused" : !isOver ? "" : isLast ? "Over time. Finish." : "Over time. Move on.";
  if ($("stage-state").textContent !== state) $("stage-state").textContent = state;
  // An empty state line keeps its space, but there is nothing to read in it.
  const bottomOf = (id) => $(id).getBoundingClientRect().bottom;
  const textEnd = Math.max(bottomOf(state ? "stage-state" : "stage-time"), bottomOf("stage-side"));
  $("stage-more").hidden = textEnd < bottomOf("stage-main") + 8;
}

function drawStage() {
  const { steps } = app.plan;
  const step = steps[session.index];
  const next = steps[session.index + 1];
  paint($("stage"), step.owner);
  $("stage-face").replaceChildren(marble(colourOf(step.owner)));
  $("stage-count").textContent = `Step ${session.index + 1} of ${steps.length}`;
  $("stage-owner").textContent = step.owner || "No owner";
  $("stage-title").textContent = step.title;
  $("stage-notes-text").textContent = step.notes;
  $("stage-notes").hidden = !step.notes.trim();
  $("stage-notes-title").textContent = session.broke ? "What you planned to say" : "What to say";
  const trigger = app.plan.backup.trigger.trim();
  $("stage-trigger").textContent = `Use the backup when: ${trigger}`;
  $("stage-trigger").hidden = session.broke || !trigger;
  $("stage").classList.toggle("is-broken", session.broke);
  $("stage-backup").hidden = !session.broke;
  $("stage-backup-text").textContent = app.plan.backup.action.trim() || "You have no backup plan yet. Decide now, then write it down after this run.";
  $("stage-main").classList.toggle("has-side", session.broke || Boolean(step.notes.trim()));
  $("stage-next").textContent = next ? `Next: ${next.owner ? `${next.owner}, ` : ""}${next.title}` : "This is the last step";
  $("next").textContent = next ? "Next" : "Finish";
  $("back").disabled = session.index === 0;
  $("pause").textContent = isPaused() ? "Continue" : "Pause";
  $("broke").disabled = session.broke;
  drawClock();
}

/** The words of the step come first. With a very large zoom, the whole run scrolls. */
const toTop = () => { for (const id of ["stage", "stage-main"]) $(id).scrollTop = 0; };

/** Shows the step, and reads it out for people who use a screen reader. */
function showStep() {
  secondsLeft = secondsLeftNow();
  drawStage();
  toTop();
  const step = app.plan.steps[session.index];
  $("stage-announce").textContent = `${isPaused() ? "Paused. " : ""}Step ${session.index + 1}. ${step.owner || "No owner"}. ${step.title}. ${step.seconds} seconds.`;
}

// ---------- Controls ----------

function changeStep(by) {
  const now = performance.now();
  if (by > 0 && session.index === app.plan.steps.length - 1) {
    session = pause(session, now);
    askWhatHappened();
    return;
  }
  const hadFocus = document.activeElement === $("back");
  session = goTo(session, session.index + by, now);
  showStep();
  if (hadFocus && $("back").disabled) $("next").focus({ preventScroll: true });
}

function togglePause() {
  const now = performance.now();
  session = isPaused() ? resume(session, now) : pause(session, now);
  drawStage();
  $("stage-announce").textContent = isPaused() ? "Paused. The clock is stopped." : "The clock is running.";
  rememberRun();
}

function useBackup() {
  if (session.broke) return;
  session = markBroken(session);
  outcomeChosen = false;
  drawStage();
  $("stage-announce").textContent = `Use the backup. ${$("stage-backup-text").textContent}`;
  toTop();
  $("next").focus({ preventScroll: true });
}

async function stopRun() {
  session = pause(session, performance.now());
  drawStage();
  const sure = await ask({
    title: "Stop this run?", text: "The run is paused. If you stop now, it is not saved.", yes: "Stop without saving", no: "Go back to the run",
  });
  if (sure) leaveWithoutSaving();
}

/** Uses the whole display. Some phones do not allow it, and the run works the same without it. */
async function toggleFullScreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    // The run already covers the page.
  }
}

// ---------- The end ----------

function askWhatHappened() {
  clearInterval(ticking);
  drawStage();
  const { steps, limitSeconds } = app.plan;
  const times = readTimes(session, performance.now());
  $("finish-title").textContent = `That took ${formatTime(wholeSeconds(times.total))} of ${formatTime(limitSeconds)}`;
  $("finish-steps").replaceChildren(...steps.map((step, index) => {
    const actual = Math.round(times.steps[index] / 1000);
    return make("tr", {}, [
      make("th", { scope: "row", text: `${index + 1}. ${step.title}` }),
      make("td", { text: formatTime(step.seconds) }),
      make("td", { text: formatTime(actual), className: overPlan(step.seconds, actual) }),
    ]);
  }));
  // Suggest an answer, but keep the user's own answer if they came back to this form.
  if (!outcomeChosen) {
    // If the next thing to do is to practise the backup, the team probably pressed "It broke" for that.
    const isDrill = checkReadiness(app.plan).checks.find((check) => !check.ok)?.id === "drill";
    selectOutcome(!session.broke ? "worked" : isDrill ? "drill" : "broke");
  }
  drawResult();
  rememberRun();
  openFinishForm();
}

/** It depends on the answer, so this also runs when the answer changes. */
function drawResult() {
  const run = describeRun();
  const { text, colour } = whatItMeans(app.plan, run);
  $("finish-result").textContent = text;
  $("finish-result").className = `finish-result ${colour}`;
  const late = lateSteps(run.steps);
  $("finish-late").hidden = !late;
  $("finish-late").textContent = late;
}

function openFinishForm(failed = false) {
  $("finish-problem").hidden = $("finish-local").hidden = !failed;
  $("finish-dialog").returnValue = "back";
  $("finish-dialog").showModal();
  document.querySelector('[name="outcome"]:checked').focus();
}

async function finishFormClosed() {
  const choice = $("finish-dialog").returnValue;
  if (choice === "save") {
    await saveRun();
  } else if (choice === "local" && !$("finish-local").hidden) {
    await saveRun(true);
  } else if (choice === "discard") {
    // A full run takes minutes to do again, so ask before it goes.
    const sure = !isFullRun(app.plan, describeRun()) || await ask({
      title: "Throw this run away?", text: "It was a full run. You cannot get it back.", yes: "Throw it away", no: "Go back",
    });
    if (sure) leaveWithoutSaving();
    else openFinishForm();
  } else {
    // Escape closes the form. Go back to the paused run, so nothing is lost by accident.
    runClock();
    drawStage();
    $("next").focus({ preventScroll: true });
  }
}

/** The run as it goes into the plan. */
function describeRun() {
  const times = readTimes(session, performance.now());
  return {
    id: runId,
    at: new Date().toISOString(),
    presenter,
    outcome: chosenOutcome(),
    seconds: wholeSeconds(times.total),
    steps: app.plan.steps.map((step, index) => ({
      title: step.title.trim(), owner: step.owner.trim(), planned: step.seconds, actual: Math.round(times.steps[index] / 1000),
    })),
    note: $("note").value.trim(),
  };
}

// Serialize the check and the write in browsers with Web Locks. Never wait for
// someone to answer a question while holding a lock that another tab needs.
async function withPlanLock(action) {
  let started = false;
  try {
    if (navigator.locks) return await navigator.locks.request("runthrough:finish:" + app.plan.id, () => {
      started = true;
      return action();
    });
  } catch (error) {
    if (started) throw error; // Never repeat a write that already started.
  }
  return action(); // Web Locks may be unavailable even when local storage works.
}

async function saveRun(keepHere = false) {
  const run = describeRun();
  rememberRun();
  $("stage").inert = true;
  try {
    const finish = keepHere ? keepFinishedRun : saveFinishedRun;
    let result = await withPlanLock(() => finish(run));
    const title = {
      different: "Another tab saved a different result",
      deleted: "This run was deleted",
      unknown: "This browser cannot check the saved runs",
    }[result];
    if (title) {
      const saveAnother = await ask({
        title, text: "Keep these times and notes as a separate run? It will count as another rehearsal.",
        yes: keepHere ? "Keep as another run" : "Save as another run", no: "Back to notes",
      });
      if (!saveAnother) {
        openFinishForm(keepHere);
        $("note").focus();
        return;
      }
      const separate = { ...run, id: crypto.randomUUID() };
      result = await withPlanLock(() => finish(separate, { another: true }));
      if (result === "local") result = keepFinishedRun(separate, { another: true });
    }
    if (result) {
      openFinishForm(true);
      $("note").focus();
      return;
    }
    leaveStage();
    afterRun();
  } finally {
    $("stage").inert = false;
  }
}

function leaveWithoutSaving() {
  leaveStage();
  say(""); // Clear "Run saved." from an earlier run, because this run was not saved.
  redrawAll();
  catchUp();
  afterRun();
}

function leaveStage() {
  clearInterval(ticking);
  wakeLock?.release();
  wakeLock = null;
  session = null;
  if (!withoutRecovery) clearRunInProgress(tabStorage, project);
  withoutRecovery = false;
  if (fromEarlierVersion) clearRunInProgress(tabStorage);
  fromEarlierVersion = false;
  app.running = false;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $("stage").hidden = true;
  $("planner").inert = false;
  document.documentElement.classList.remove("is-running");
  $("start-run").focus();
}

// ---------- Connecting ----------

const goBack = () => { if (session.index > 0) changeStep(-1); };

const KEYS = {
  ArrowRight: () => changeStep(1),
  ArrowLeft: goBack,
  // Clickers for slides send these two.
  PageDown: () => changeStep(1),
  PageUp: goBack,
  p: togglePause,
  b: useBackup,
  f: toggleFullScreen,
};

function pressKey(event) {
  if (!session || $("stage").inert || document.querySelector("dialog[open]") || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
  const action = KEYS[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (!action) return;
  event.preventDefault();
  action();
}

/** `onEnd` runs after every practice run, when the plan is back on the screen. */
export function connectStage({ onEnd }) {
  afterRun = onEnd;
  onPlanCopy(noteFirstSave);
  window.addEventListener("pagehide", rememberFirstSave);
  $("start-run").addEventListener("click", openStartForm);
  $("start-dialog").addEventListener("close", () => {
    if ($("start-dialog").returnValue === "start") startRun();
    else withoutRecovery = false;
  });
  $("finish-dialog").addEventListener("close", finishFormClosed);
  document.querySelectorAll('[name="outcome"]').forEach((option) => {
    option.addEventListener("change", () => { outcomeChosen = true; drawResult(); rememberRun(); });
  });
  $("note").addEventListener("change", rememberRun);
  $("note").addEventListener("focus", event => event.target.scrollIntoView({ block: "nearest" }));

  $("next").addEventListener("click", () => changeStep(1));
  $("back").addEventListener("click", goBack);
  $("pause").addEventListener("click", togglePause);
  $("broke").addEventListener("click", useBackup);
  $("stop").addEventListener("click", stopRun);
  $("full-screen").addEventListener("click", toggleFullScreen);
  $("full-screen").hidden = !document.fullscreenEnabled;
  document.addEventListener("fullscreenchange", () => {
    $("full-screen").textContent = document.fullscreenElement ? "Leave full screen" : "Full screen";
  });
  document.addEventListener("keydown", pressKey);

  // Browsers release the wake lock when the tab is hidden, so ask again when it comes back.
  document.addEventListener("visibilitychange", () => {
    if (session && document.visibilityState === "visible") keepScreenOn();
  });
  window.addEventListener("pagehide", rememberRun);
  window.addEventListener("beforeunload", (event) => {
    if (session) event.preventDefault();
  });
}
