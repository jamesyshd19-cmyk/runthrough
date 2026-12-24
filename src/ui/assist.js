// The dialog for help from the user's own AI. The app writes a prompt, and the user sends it.
// Then the user pastes the answer here. The app itself sends nothing.
import { LIMITS, PlanError } from "../plan.js";
import { CONNECT_COMMANDS, addQuestions, hasContent, makeFix, makePrompt, planFromDraft, questionsFromDraft, readAnswer } from "../assist.js";
import { openPlan } from "../storage.js";
import { $, make } from "./dom.js";
import { showPlan } from "./sharing.js";
import { app, onDraw, replaceWithUndo, storage } from "./state.js";
import { openView } from "./views.js";

const BLOCKED = "This browser blocked the copy. The text is selected. Copy it with Ctrl+C, ⌘C or the menu of your phone.";

const job = () => document.querySelector('[name="ai-job"]:checked').value;
const hasNotes = () => app.plan.steps.some((step) => step.notes.trim());
const count = (number, one) => `${number} ${one}${number === 1 ? "" : "s"}`;

// ---------- Copying ----------

/** A line under some buttons that says what happened. Screen readers read it. */
function addStatus(row) {
  const status = make("p", { className: "hint", role: "status" });
  row.after(status);
  return status;
}

/** `select` shows the text and selects it, for a browser that blocks the copy. */
async function copy(text, status, message, select) {
  status.textContent = "";
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = message;
  } catch {
    select();
    status.textContent = BLOCKED;
  }
}

function selectPrompt(text) {
  $("ai-see").open = true;
  $("ai-prompt").value = text;
  $("ai-prompt").focus();
  $("ai-prompt").select();
}

/** The choice between copy and paste, and an assistant that is connected. */
function drawWay() {
  const isConnect = document.querySelector('[name="ai-way"]:checked').value === "connect";
  $("ai-copy-way").hidden = isConnect;
  $("ai-connect-way").hidden = !isConnect;
}

function chooseWay(way) {
  document.querySelector(`[name="ai-way"][value="${way}"]`).checked = true;
  drawWay();
}

function connectCommand(name, message) {
  const code = $(`ai-command-${name}`);
  code.textContent = CONNECT_COMMANDS[name];
  const button = $(`ai-copy-${name}`);
  const status = addStatus(button.parentElement);
  button.addEventListener("click", () => copy(code.textContent, status, message, () => {
    getSelection().selectAllChildren(code);
  }));
}

// ---------- The prompt ----------

let promptStatus;
let fixStatus;
let prompt = "";
let planId = ""; // The plan that the description and the answer belong to.
let problem = ""; // The reason in the message that asks the AI for a repair.

function drawPrompt() {
  const chosen = job();
  $("ai-about-box").hidden = chosen !== "draft";
  $("ai-notes-box").hidden = !hasNotes();
  $("ai-step-answer").hidden = chosen === "review";
  $("ai-review-hint").hidden = chosen !== "review";
  $("ai-sends").hidden = !hasContent(app.plan);
  const old = prompt;
  prompt = makePrompt(chosen, app.plan, {
    about: $("ai-about").value,
    includeNotes: hasNotes() && $("ai-notes").checked,
  });
  if (old === prompt && prompt === $("ai-prompt").value) return;
  $("ai-prompt").value = prompt;
  promptStatus.textContent = ""; // The text on the clipboard is old now.
}

/** `canFix` is false if the AI cannot repair the problem. */
function showProblem(text, canFix = false) {
  problem = canFix ? text : "";
  $("ai-problem").textContent = text;
  $("ai-problem").hidden = !text;
  $("ai-copy-fix").hidden = !canFix;
  fixStatus.textContent = "";
}

/** Text about one project must not go into the prompt or the plan of another one. */
function forgetOtherPlan() {
  if (planId === app.plan.id) return;
  planId = app.plan.id;
  $("ai-about").value = "";
  $("ai-answer").value = "";
}

function openAssistant(chosen = null) {
  if (app.running) return;
  forgetOtherPlan();
  if (chosen) {
    chooseWay("copy");
    document.querySelector(`[name="ai-job"][value="${chosen}"]`).checked = true;
  }
  $("ai-notes").checked = false; // Notes are private, so the user chooses again each time.
  $("ai-prompt").value = "";
  drawPrompt();
  showProblem("");
  $("ai-dialog").showModal();
  $("ai-dialog").scrollTop = 0;
}

// ---------- The answer ----------

function finish({ keepAnswer = false } = {}) {
  if (!keepAnswer) $("ai-answer").value = "";
  $("ai-dialog").close();
}

function useDraft() {
  const plan = planFromDraft(readAnswer($("ai-answer").value, "steps"));
  const oldName = app.plan.name.trim() || "Untitled plan";
  const isKept = openPlan(storage, app.plan.id).plan !== null;
  const extra = !isKept && hasContent(app.plan) ? " But it is not saved in this browser, so save it as a file first if you need it."
    : hasContent(app.plan) ? " Your practice runs, answers and submission list stay with your old plan." : "";
  showPlan(plan, {
    title: "Open this draft?",
    hint: `It becomes a new plan. The plan that you have now does not change.${extra} An AI can be wrong, so check the names and the times.`,
    open: "Open the draft",
    close: "Back",
    message: isKept ? `The draft is open. Your old plan “${oldName}” is in “Your plans”.` : "The draft is open. Change what is not right.",
    onOpen: () => {
      $("ai-about").value = ""; // It is in the new plan now.
      finish();
      openView("demo");
    },
  });
}

function useQuestions() {
  const questions = questionsFromDraft(readAnswer($("ai-answer").value, "questions"));
  const { plan, added, known, left } = addQuestions(app.plan, questions);
  if (added === 0) {
    showProblem(left > 0
      ? `Your plan has ${app.plan.questions.length} questions. The most is ${LIMITS.questions}, so delete one first.`
      : "All these questions are in your plan already.");
    return;
  }
  const first = plan.questions[app.plan.questions.length];
  finish({ keepAnswer: left > 0 }); // The user can make room and try again.
  replaceWithUndo(plan, [
    `${count(added, "question")} added. Write your own answers.`,
    ...(known ? [`${count(known, "question")} ${known === 1 ? "was" : "were"} in your plan already.`] : []),
    ...(left ? [`${count(left, "question")} did not fit.`] : []),
  ].join(" "));
  openView("questions", `answer-${first.id}`);
}

function useAnswer() {
  if (app.running) return;
  showProblem("");
  try {
    if (job() === "questions") useQuestions();
    else useDraft();
  } catch (error) {
    if (!(error instanceof PlanError)) throw error;
    showProblem(error.message, error.canFix !== false);
    $("ai-answer").focus();
  }
}

export function connectAssistant() {
  promptStatus = addStatus($("ai-copy").parentElement);
  fixStatus = addStatus($("ai-use").parentElement);
  connectCommand("claude", "Copied. Paste it into a terminal.");
  connectCommand("codex", "Copied. Paste it into a terminal.");
  connectCommand("ask", "Copied. Change the words between [ and ].");
  document.querySelectorAll('[name="ai-way"]').forEach((choice) => choice.addEventListener("change", drawWay));
  drawWay(); // Some browsers remember the choice after a reload.

  $("ask-ai").addEventListener("click", () => openAssistant());
  $("draft-ai").addEventListener("click", () => openAssistant("draft"));
  $("questions-ai").addEventListener("click", () => openAssistant("questions"));

  document.querySelectorAll('[name="ai-job"]').forEach((choice) => choice.addEventListener("change", () => {
    drawPrompt();
    showProblem("");
  }));
  $("ai-about").addEventListener("input", drawPrompt);
  $("ai-notes").addEventListener("change", drawPrompt);
  $("ai-answer").addEventListener("input", () => showProblem(""));

  $("ai-copy").addEventListener("click", () => {
    const next = job() === "review" ? "Paste it into your AI, and read the answer there."
      : "Paste it into your AI. Then copy the whole answer and paste it below.";
    copy(prompt, promptStatus, `Copied. ${next}`, () => selectPrompt(prompt));
  });
  $("ai-copy-fix").addEventListener("click", () => {
    const text = makeFix(job(), problem, app.plan);
    copy(text, fixStatus, "Copied. Send it to your AI, then paste the new answer here.", () => selectPrompt(text));
  });
  $("ai-use").addEventListener("click", useAnswer);

  // Another tab can change the plan while the dialog is open.
  onDraw({ results: () => {
    if (!$("ai-dialog").open) return;
    forgetOtherPlan();
    drawPrompt();
  } });
}
