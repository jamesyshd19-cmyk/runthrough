// The Questions part: what judges may ask, who answers, and a way to practise.
import { LIMITS, createQuestion } from "../plan.js";
import { COMMON_QUESTIONS, addMissing } from "../starters.js";
import { $, field, lineBox, make, makeButton, orderAddButtons } from "./dom.js";
import { app, changed, onDraw, replacePlan, replaceWithUndo } from "./state.js";
import { paint, rowPainter } from "./people.js";
import { fitFields } from "./grow.js";

const written = () => app.plan.questions.filter((question) => question.text.trim());

/** On a wide screen this line replaces the labels of the first line. A screen reader still reads the labels. */
const questionHead = make("div", { className: "step-head question-head", "aria-hidden": "true" }, [
  make("span", { text: "Question" }), make("span", { text: "Who answers" }),
]);

function drawQuestions() {
  const { questions } = app.plan;
  $("questions-list").replaceChildren(...questions.map(drawQuestion));
  const full = questions.length >= LIMITS.questions;
  $("add-question").disabled = full;
  $("add-question").textContent = full ? `${LIMITS.questions} questions is the most` : "Add a question";
}

function drawResults() {
  const { questions } = app.plan;
  const paintRow = rowPainter();
  document.querySelectorAll("#questions-list > li").forEach((row, index) => paintRow(row, questions[index].owner));
  const filled = written();
  const answered = filled.filter((question) => question.answer.trim()).length;
  $("questions-text").textContent = !filled.length ? "Decide who answers each one, and what they say. Then practise with your team."
    : `${answered} of ${filled.length} ${filled.length === 1 ? "has" : "have"} an answer.`;
  questionHead.hidden = questions.length === 0;
  $("questions-count").textContent = filled.length || "";
  $("quiz-start").hidden = filled.length === 0;
  orderAddButtons($("add-common-questions"), $("add-question"), questions.length === 0);
  $("add-common-questions").hidden = addCommon().length === questions.length;
}

function drawQuestion(question, index) {
  const number = index + 1;
  const text = lineBox({ id: `question-${question.id}`, value: question.text, maxLength: LIMITS.longText, placeholder: "Question" });
  const owner = make("input", {
    id: `answerer-${question.id}`, value: question.owner, maxLength: LIMITS.shortText, autocomplete: "off", list: "people", placeholder: "Who",
  });
  const answer = make("textarea", {
    id: `answer-${question.id}`, className: "grow", rows: 1, value: question.answer, maxLength: LIMITS.longText, placeholder: "Answer",
  });
  text.addEventListener("input", () => { question.text = text.value; changed(); });
  owner.addEventListener("input", () => { question.owner = owner.value; changed(); });
  answer.addEventListener("input", () => { question.answer = answer.value; changed(); });
  return make("li", {}, [
    make("div", { className: "row question", role: "group", "aria-label": `Question ${number}` }, [
      make("span", { className: "tile", text: number, "aria-hidden": "true" }),
      field("question-text", "Question", text),
      field("question-owner", "Who", owner),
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

// These are ids, not questions, because another tab can replace the plan at any time.
let toAsk = [];     // Questions still to come, in random order.
let current = null;
let asking = "";    // The text of the question on the screen.
let isAnswered = false;
let asked = 0;

const DELETED = "This question was deleted in another tab.";
const findQuestion = (id) => app.plan.questions.find((question) => question.id === id);

function shuffled(list) {
  const result = [...list];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(Math.random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function askNext() {
  toAsk = toAsk.filter(findQuestion);
  if (toAsk.length === 0) {
    toAsk = shuffled(written().map((question) => question.id));
    asked = 0;
  }
  if (toAsk.length === 0) { // Another tab deleted them all.
    $("quiz-dialog").close();
    return;
  }
  current = toAsk.pop();
  isAnswered = false;
  asked += 1;
  const { owner, text } = findQuestion(current);
  paint($("quiz-dialog"), owner);
  $("quiz-count").textContent = `Question ${asked} of ${asked + toAsk.length}`;
  $("quiz-owner").textContent = owner.trim() ? `${owner.trim()} answers` : "Anyone answers";
  asking = text;
  $("quiz-question").textContent = text;
  $("quiz-answer").replaceChildren();
  $("quiz-hint").hidden = false;
  $("quiz-change").hidden = true;
  $("quiz-next").textContent = "Show the answer";
}

function showAnswer() {
  isAnswered = true;
  $("quiz-hint").hidden = true;
  $("quiz-next").textContent = toAsk.length ? "Next question" : "Start again";
  const question = findQuestion(current);
  const news = showNewText(question);
  if (question && !question.answer.trim()) {
    writeAnswer(news || "No answer yet. Decide now, then write it here.");
    return;
  }
  $("quiz-answer").replaceChildren(make("p", { text: question ? question.answer.trim() : DELETED }));
  $("quiz-change").hidden = !question;
}

/** Another tab can change the question on the screen. Then show the new one, so an answer never goes to the wrong question. */
function showNewText(question) {
  if (!question || question.text === asking) return "";
  asking = question.text;
  $("quiz-question").textContent = asking;
  return "Another tab changed this question. This is the new one.";
}

/** Shows a box for the answer. It saves each letter, so no button and no key can lose the text. */
function writeAnswer(text = "") {
  const id = current;
  const { answer = "" } = findQuestion(id) ?? {};
  let saved = answer; // What this box saved last. If the plan has something else, another tab wrote it.
  const note = make("p", { text });
  const box = make("textarea", {
    id: "quiz-box", className: "grow stage-backup", rows: 2, value: answer, maxLength: LIMITS.longText,
  });
  box.addEventListener("input", () => {
    const question = findQuestion(id);
    if (!question || question.text !== asking || question.answer !== saved) {
      note.textContent = `${question ? "Another tab changed this question or its answer." : DELETED} This text is not saved. Copy it if you need it.`;
      return;
    }
    question.answer = box.value;
    saved = box.value;
    const inList = $(`answer-${id}`); // The same field in the list, behind this screen.
    if (inList) inList.value = box.value;
    changed();
  });
  $("quiz-answer").replaceChildren(note, field("", "Write your answer", box));
  fitFields();
  $("quiz-change").hidden = true;
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
}

export function connectQuestions() {
  $("questions-list").before(questionHead);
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

  $("quiz-answer").after(make("div", { id: "quiz-change", hidden: true }, [
    makeButton("Change it", () => writeAnswer(showNewText(findQuestion(current))), { className: "link" }),
  ]));
  $("quiz-start").addEventListener("click", () => {
    toAsk = [];
    askNext();
    $("quiz-dialog").showModal();
    $("quiz-next").focus();
  });
  $("quiz-next").addEventListener("click", () => {
    if (!isAnswered) {
      showAnswer();
    } else {
      askNext();
      // Screen readers read the new question. Tab then goes to the button.
      $("quiz-question").focus();
    }
  });
  $("quiz-close").addEventListener("click", () => $("quiz-dialog").close());
}
