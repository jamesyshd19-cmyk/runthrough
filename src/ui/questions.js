// The Questions part: what judges may ask, who answers, and a way to practise.
import { LIMITS, createQuestion } from "../plan.js";
import { COMMON_QUESTIONS, addMissing } from "../starters.js";
import { $, field, lineBox, make, makeButton } from "./dom.js";
import { app, changed, onDraw, replacePlan, replaceWithUndo } from "./state.js";
import { paint } from "./people.js";

const written = () => app.plan.questions.filter((question) => question.text.trim());

function drawQuestions() {
  const { questions } = app.plan;
  $("questions").replaceChildren(...questions.map(drawQuestion));
  const full = questions.length >= LIMITS.questions;
  $("add-question").disabled = full;
  $("add-question").textContent = full ? `${LIMITS.questions} questions is the most` : "Add a question";
}

function drawResults() {
  const { questions } = app.plan;
  document.querySelectorAll("#questions > li").forEach((row, index) => paint(row, questions[index].owner));
  $("no-questions").hidden = questions.length > 0;
  $("questions-count").textContent = written().length || "";
  $("quiz-start").hidden = written().length === 0;
  $("add-common-questions").classList.toggle("primary", questions.length === 0);
  $("add-common-questions").hidden = addCommon().length === questions.length;
}

function drawQuestion(question, index) {
  const number = index + 1;
  const text = lineBox({ id: `question-${question.id}`, value: question.text, maxLength: LIMITS.longText });
  const owner = make("input", {
    id: `answerer-${question.id}`, value: question.owner, maxLength: LIMITS.shortText, autocomplete: "off", list: "people",
  });
  const answer = make("textarea", {
    id: `answer-${question.id}`, className: "grow", rows: 1, value: question.answer, maxLength: LIMITS.longText,
  });
  text.addEventListener("input", () => { question.text = text.value; changed(); });
  owner.addEventListener("input", () => { question.owner = owner.value; changed(); });
  answer.addEventListener("input", () => { question.answer = answer.value; changed(); });
  return make("li", {}, [
    make("div", { className: "row question", role: "group", "aria-label": `Question ${number}` }, [
      make("span", { className: "tile", text: number, "aria-hidden": "true" }),
      field("question-text", "Question", text),
      field("question-owner", "Who answers", owner),
      make("div", { className: "row-buttons" }, [
        makeButton("", () => deleteQuestion(index), { className: "icon icon-delete", "aria-label": `Delete question ${number}` }),
      ]),
      field("question-answer", "Answer", answer),
    ]),
  ]);
}

function deleteQuestion(index) {
  const questions = app.plan.questions.filter((_, other) => other !== index);
  replaceWithUndo({ ...app.plan, questions }, `Question ${index + 1} deleted.`);
  const next = questions[Math.min(index, questions.length - 1)];
  $(next ? `question-${next.id}` : "add-question").focus();
}

const addCommon = () =>
  addMissing(app.plan.questions, COMMON_QUESTIONS, createQuestion, LIMITS.questions);

// ---------- Practising the questions ----------

let toAsk = [];     // Questions still to come, in random order.
let current = null;
let asked = 0;

function shuffled(list) {
  const result = [...list];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function askNext() {
  if (toAsk.length === 0) {
    toAsk = shuffled(written());
    asked = 0;
  }
  current = toAsk.pop();
  asked += 1;
  paint($("quiz-dialog"), current.owner);
  $("quiz-count").textContent = `Question ${asked} of ${asked + toAsk.length}`;
  $("quiz-owner").textContent = current.owner.trim() ? `${current.owner.trim()} answers` : "Anyone answers";
  $("quiz-question").textContent = current.text;
  $("quiz-answer").replaceChildren();
  $("quiz-next").textContent = "Show the answer";
}

function showAnswer() {
  $("quiz-answer").replaceChildren(make("p", {
    text: current.answer.trim() || "No answer written yet. Decide now, then write it down.",
  }));
  $("quiz-next").textContent = toAsk.length ? "Next question" : "Start again";
  current = null;
}

export function connectQuestions() {
  onDraw({ full: drawQuestions, results: drawResults });

  $("add-question").addEventListener("click", () => {
    const question = createQuestion();
    replacePlan({ ...app.plan, questions: [...app.plan.questions, question] });
    $(`question-${question.id}`).focus();
  });
  $("add-common-questions").addEventListener("click", () => {
    const first = app.plan.questions.length;
    replacePlan({ ...app.plan, questions: addCommon() }, "Common questions added. Write an answer for each one.");
    $(`answer-${app.plan.questions[first].id}`).focus();
  });

  $("quiz-start").addEventListener("click", () => {
    toAsk = [];
    askNext();
    $("quiz-dialog").showModal();
    $("quiz-next").focus();
  });
  $("quiz-next").addEventListener("click", () => {
    if (current) {
      showAnswer();
    } else {
      askNext();
      // Screen readers read the new question. Tab then goes to the button.
      $("quiz-question").focus();
    }
  });
  $("quiz-close").addEventListener("click", () => $("quiz-dialog").close());
}
