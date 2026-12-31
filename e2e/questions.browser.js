// Judge questions: the list, and the full screen where the team practises the answers.
import assert from "node:assert/strict";
import { scenario, until } from "./browser.js";
import { controls } from "./controls.js";

const LIST = '#view-questions [id^="answer-"]';

async function phone(p) {
  await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
}

async function openQuestions(p) {
  await p.click('.parts a[href="#questions"]');
  await p.wait("#view-questions");
}

async function addQuestion(p, text) {
  await p.click(/^Add a question$/i);
  const id = await p.evaluate("document.activeElement.id");
  await p.fill("#" + id, text);
}

const focused = p => p.evaluate("document.activeElement.id");
const answers = p => p.evaluate(`[...document.querySelectorAll('${LIST}')].map(box => box.value)`);

/** Real key presses, one letter at a time, into the field that has the focus. */
async function type(p, text) {
  await p.send("Page.bringToFront");
  for (const letter of text) await p.send("Input.dispatchKeyEvent", { type: "char", text: letter });
}

async function showBox(p) {
  await p.click(/^Show the answer$/i);
  await until(async () => await focused(p) === "quiz-box", "The answer box does not have the focus");
}

scenario("the Questions link keeps a phone at the top of the page", async open => {
  const p = controls(await open());
  await phone(p);
  await openQuestions(p);
  for (let number = 1; number <= 6; number++) await addQuestion(p, `Question ${number}?`);
  assert.equal((await answers(p)).length, 6);
  await p.click('.views a[href="#demo"]');
  await p.wait("#view-demo");
  await p.evaluate("scrollTo(0, 0)");
  await openQuestions(p);
  // The browser scrolls to a target in the next frames.
  await p.evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 200))))");
  assert.ok(await p.evaluate("document.documentElement.scrollHeight > innerHeight + 100"), "The page must be long enough to scroll");
  assert.equal(await p.evaluate("scrollY"), 0);
});

scenario("on a narrow phone at double text size, tapping Who stays clear of Delete", async open => {
  const p = controls(await open(undefined, "about:blank"));
  await p.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, deviceScaleFactor: 1, mobile: true });
  await p.send("Page.setFontSizes", { fontSizes: { standard: 32 } });
  await p.go();
  await openQuestions(p);
  await addQuestion(p, "What does it cost?");
  const checkOwner = async selector => {
    await p.fill(selector, "Alex");
    const hits = await p.evaluate(`(() => {
      const input = document.querySelector("${selector}");
      input.scrollIntoView({ block: "center" });
      const { x, y, width, height } = input.getBoundingClientRect();
      return [.1, .5, .9].map(f => document.elementFromPoint(x + f * width, y + height / 2) === input);
    })()`);
    assert.deepEqual(hits, [true, true, true], selector);
  };
  await checkOwner(".question-owner input");
  const answer = "The receipt shows " + "A".repeat(160);
  await p.fill(LIST, answer);
  await p.click("#quiz-start");
  await p.click("#quiz-next");
  await p.click("#quiz-change button");
  await p.wait("#quiz-box");
  assert.equal(await p.value("#quiz-box"), answer);
  assert.ok(await p.evaluate(`["#quiz-dialog", ".quiz-main", "#quiz-box"].every(selector => {
    const field = document.querySelector(selector);
    return field.scrollWidth <= field.clientWidth + 1;
  })`));
  await p.key("Escape");
  await until(async () => !await p.visible("#quiz-dialog"), "The question stayed open");
  await p.click('.parts a[href="#submission"]');
  await p.click("#add-item");
  await checkOwner(".item-owner input");
});

scenario("an answer typed while practising is in the list and after a reload", async open => {
  const p = controls(await open());
  await openQuestions(p);
  await addQuestion(p, "What does it cost?");
  await addQuestion(p, "Who is it for?");
  await p.click(/^Practise the questions$/i);
  const written = {};
  for (const text of ["Five dollars", "Small farms"]) {
    const question = await p.text("#quiz-question");
    await showBox(p);
    await type(p, text);
    written[question] = text;
    assert.equal(await p.value("#quiz-box"), text);
    await p.click(/^(Next question|Start again)$/i);
  }
  const expected = [written["What does it cost?"], written["Who is it for?"]];
  // The answer now shows as text. "Change it" opens the same box.
  const again = written[await p.text("#quiz-question")];
  await p.click(/^Show the answer$/i);
  assert.equal(await p.text("#quiz-answer"), again);
  await p.click(/^Change it$/i);
  await type(p, "!");
  await p.click("#quiz-close");
  const final = expected.map(text => text === again ? text + "!" : text);
  assert.deepEqual(await answers(p), final);
  await p.go();
  assert.deepEqual(await answers(p), final);
});

scenario("Escape keeps the answer that was typed", async open => {
  const p = controls(await open());
  await openQuestions(p);
  await addQuestion(p, "What does it cost?");
  await p.click(/^Practise the questions$/i);
  await showBox(p);
  await type(p, "Five dollars");
  await p.key("Escape");
  await until(async () => !await p.visible("#quiz-dialog"), "Escape did not close the dialog");
  assert.deepEqual(await answers(p), ["Five dollars"]);
  await p.go();
  assert.deepEqual(await answers(p), ["Five dollars"]);
});

scenario("practising goes on when another tab edits or deletes the question", async open => {
  const a = controls(await open());
  await openQuestions(a);
  await addQuestion(a, "What does it cost?");
  const b = controls(await open());
  await openQuestions(b);
  await a.click(/^Practise the questions$/i);
  await showBox(a);
  await type(a, "Five");
  await until(async () => (await answers(b))[0] === "Five", "The answer did not reach tab B");
  await b.fill("#name", "Changed in tab B");
  await until(async () => await a.evaluate('document.querySelector("#name").value') === "Changed in tab B", "Edit did not reach tab A");
  await type(a, " dollars");
  await until(async () => (await answers(b))[0] === "Five dollars", "The rest of the answer did not reach tab B");
  await b.click('[aria-label="Delete question 1"]');
  await until(async () => (await answers(a)).length === 0, "Deletion did not reach tab A");
  await type(a, " each");
  assert.equal(await a.value("#quiz-box"), "Five dollars each");
  assert.match(await a.text("#quiz-answer"), /deleted in another tab/);
  await a.click(/^Start again$/i);
  await until(async () => !await a.visible("#quiz-dialog"), "The dialog stayed open with no questions");
});

scenario("practising never writes over a question or an answer from another tab", async open => {
  const a = controls(await open());
  await openQuestions(a);
  await addQuestion(a, "What does it cost?");
  const b = controls(await open());
  await openQuestions(b);
  await a.click(/^Practise the questions$/i);
  await showBox(a);
  await type(a, "Five");
  await until(async () => (await answers(b))[0] === "Five", "The answer did not reach tab B");
  await b.fill('[id^="question-"]', "Which country?");
  await b.fill('[id^="answer-"]', "Canada");
  await until(async () => (await answers(a))[0] === "Canada", "The edit did not reach tab A");
  await type(a, " dollars");
  assert.match(await a.text("#quiz-answer"), /Another tab changed/);
  assert.equal(await a.value("#quiz-box"), "Five dollars");
  await a.click("#quiz-close");
  await b.go();
  assert.deepEqual(await answers(b), ["Canada"]);
});

scenario("a question that another tab changes during practice shows its new text before the answer", async open => {
  const a = controls(await open());
  await openQuestions(a);
  await addQuestion(a, "Price?");
  const b = controls(await open());
  await openQuestions(b);
  await a.click(/^Practise the questions$/i);
  await b.fill('[id^="question-"]', "Country?");
  await until(() => a.evaluate('document.querySelector(\'#questions-list [id^="question-"]\').value === "Country?"'), "The edit did not reach tab A");
  assert.equal(await a.text("#quiz-question"), "Price?");
  await showBox(a);
  assert.equal(await a.text("#quiz-question"), "Country?");
  assert.match(await a.text("#quiz-answer"), /Another tab changed this question/);
  await type(a, "Canada");
  assert.deepEqual(await answers(a), ["Canada"]);
  // The same for "Change it".
  await a.click("#quiz-close");
  await a.click(/^Practise the questions$/i);
  await a.click(/^Show the answer$/i);
  await b.fill('[id^="question-"]', "Which city?");
  await until(() => a.evaluate('document.querySelector(\'#questions-list [id^="question-"]\').value === "Which city?"'), "The second edit did not reach tab A");
  await a.click(/^Change it$/i);
  assert.equal(await a.text("#quiz-question"), "Which city?");
});
