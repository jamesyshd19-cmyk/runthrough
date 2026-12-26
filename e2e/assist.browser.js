import assert from "node:assert/strict";
import { AIS, connectLine } from "../src/ais.js";
import { scenario, until } from "./browser.js";
import { controls, delayedCopy } from "./controls.js";

// Keeps the test text off the system clipboard. It runs in the page.
const goodClipboard = () => Object.defineProperty(navigator, "clipboard", {
  value: { async writeText(text) { window.copied = text; } },
});
const blockedClipboard = () => Object.defineProperty(navigator, "clipboard", {
  value: { async writeText() { throw new Error("Blocked"); } },
});

const DRAFT = {
  runthrough: 1, name: "Bus Buddy", goal: "The phone says the number of the bus", timeLimitMinutes: 2,
  steps: [
    { title: "Point the phone at a bus", owner: "Omar", seconds: 60, notes: "Listen." },
    { title: "<b>Hold up</b> a second bus", owner: "Nia", seconds: 45 },
  ],
  backup: { when: "No sound for 10 seconds", then: "Nia plays the video" },
  questions: [{ text: "Does it work at night?", owner: "Omar" }],
};
const answerWith = (value) => `Here is the answer.\n\n\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\`\nGood luck!`;

function assistant(page) {
  const p = controls(page);
  const { evaluate, send } = page;
  const focus = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  return {
    ...p,
    isOpen: (id) => evaluate(`document.getElementById("${id}").open`),
    prompt: () => evaluate('document.getElementById("ai-prompt").value'),
    message: () => evaluate('document.getElementById("message-text").textContent'),
    /** One key event for each letter, like a person who types. */
    async type(selector, text) {
      await p.wait(selector);
      await focus(selector);
      for (const letter of text) {
        await send("Input.dispatchKeyEvent", { type: "keyDown", key: letter, text: letter });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: letter });
      }
    },
    /** Puts in the whole text at once, over the old text, as a paste does. */
    async paste(selector, text) {
      await p.wait(selector);
      await focus(selector);
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).select()`);
      await send("Input.insertText", { text });
    },
  };
}

scenario("a pasted draft opens as a new plan, and the old plan stays", async open => {
  const p = assistant(await open(goodClipboard));
  await p.type("#name", "Old plan");
  await p.type("#moment", "Rain fills the tank");
  await p.click("#ask-ai");
  await p.type("#ai-about", "A bus app. Nia talks.");
  const prompt = await p.prompt();
  assert.match(prompt, /<about>\nA bus app\. Nia talks\.\n<\/about>/);
  assert.match(prompt, /Rain fills the tank/);
  await p.click("#ai-copy");
  await until(() => p.evaluate('/Copied/.test(document.querySelector("#ai-step-prompt [role=status]").textContent)'), "It did not say that it copied");
  assert.equal(await p.evaluate("window.copied"), prompt);

  await p.paste("#ai-answer", answerWith(DRAFT));
  await p.click("#ai-use");
  assert.equal(await p.text("#shared-title"), "Open this draft?");
  const preview = await p.text("#shared-plan");
  assert.match(preview, /<b>Hold up<\/b> a second bus \(Nia,\u00a00:45\)/); // Text, not HTML.
  assert.match(preview, /The steps take 1:45\. The time limit is 2:00\./);

  // "Back" loses nothing.
  await p.click("#shared-close");
  assert.equal(await p.value("#ai-answer"), answerWith(DRAFT));
  assert.equal(await p.value("#name"), "Old plan");

  await p.click("#ai-use");
  await p.click("#shared-open");
  await until(async () => await p.value("#name") === "Bus Buddy", "The draft did not open");
  assert.equal(await p.isOpen("ai-dialog"), false);
  assert.match(await p.message(), /“Old plan” is in “Your plans”/);
  assert.equal(await p.evaluate('document.getElementById("ai-answer").value'), "");
  const { plan } = await p.download();
  assert.deepEqual(plan.runs, []);
  assert.equal(plan.limitSeconds, 120);
  await p.click(/^Your plans$/i);
  await p.click(/^Open: Old plan$/);
  assert.equal(await p.value("#moment"), "Rain fills the tank");
});

scenario("a wrong answer says why, keeps the text and can be repaired", async open => {
  const p = assistant(await open(goodClipboard));
  await p.click("#draft-ai");
  assert.equal(await p.evaluate(`document.querySelector('[name="ai-job"]:checked').value`), "draft");
  await p.click("#ai-use");
  assert.match(await p.text("#ai-problem"), /no answer yet/);
  assert.equal(await p.visible("#ai-copy-fix"), false);

  const wrong = answerWith({ ...DRAFT, steps: [DRAFT.steps[0], { owner: "Nia" }] });
  await p.paste("#ai-answer", wrong);
  assert.equal(await p.visible("#ai-problem"), false);
  await p.click("#ai-use");
  assert.equal(await p.text("#ai-problem"), 'Step 2 has no "title".');
  assert.equal(await p.value("#ai-answer"), wrong);
  await p.click("#ai-copy-fix");
  const message = await until(() => p.evaluate("window.copied"), "No message copied");
  assert.match(message, /Step 2 has no "title"\.[\s\S]*"timeLimitMinutes"/);

  // Escape closes the dialog. The pasted text is still there.
  await p.key("Escape");
  await until(async () => !await p.isOpen("ai-dialog"), "The dialog stayed open");
  await p.click("#ask-ai");
  assert.equal(await p.value("#ai-answer"), wrong);
  await p.paste("#ai-answer", answerWith(DRAFT));
  await p.click("#ai-use");
  await p.click("#shared-open");
  await until(async () => await p.value("#name") === "Bus Buddy", "The repaired draft did not open");
  assert.match(await p.message(), /^The draft is open\./); // The empty plan was never saved, so it is in no list.
});

scenario("questions join the present plan, without copies and with Undo", async open => {
  const p = assistant(await open(goodClipboard));
  await p.type("#name", "Field trip");
  await p.click(/^Questions/i);
  await p.click(/Add (a )?question/i);
  await p.type('[id^="question-"]', "Why now?");
  await p.type('[id^="answer-"]', "PRIVATE");
  await p.click("#questions-ai");
  const prompt = await p.prompt();
  assert.match(prompt, /Why now\?/);
  assert.doesNotMatch(prompt, /PRIVATE/);
  assert.equal(await p.visible("#ai-about"), false);

  await p.paste("#ai-answer", answerWith({ questions: [{ text: "why now" }, { text: "Who pays?", owner: "Nia" }] }));
  await p.click("#ai-use");
  const texts = () => p.evaluate(`[...document.querySelectorAll('[id^="question-"]')].map((box) => box.value)`);
  await until(async () => (await texts()).length === 2, "The question was not added");
  assert.deepEqual(await texts(), ["Why now?", "Who pays?"]);
  assert.match(await p.message(), /1 question added\..* 1 question was in your plan already/);
  assert.equal(await p.evaluate("location.hash"), "#questions");
  assert.equal(await p.evaluate("document.activeElement.id.startsWith('answer-')"), true);
  await p.click(/^Undo$/i);
  assert.deepEqual(await texts(), ["Why now?"]);
  assert.equal(await p.value('[id^="answer-"]'), "PRIVATE");

  // Only copies: nothing changes, and the text stays.
  await p.click("#questions-ai");
  await p.paste("#ai-answer", answerWith({ questions: ["Why now?"] }));
  await p.click("#ai-use");
  assert.match(await p.text("#ai-problem"), /in your plan already/);
  assert.equal(await p.visible("#ai-copy-fix"), false);
});

scenario("a late AI prompt cannot confirm removed notes or replace a newer answer", async open => {
  const p = assistant(await open(delayedCopy));
  await p.click(/example/i);
  if (await p.visible("#shared-open")) await p.click("#shared-open");
  await p.click("#ask-ai");
  await p.click("#ai-notes");
  await p.click("#ai-copy");
  await p.click("#ai-notes");
  await p.evaluate("window.writes[0](true)");
  assert.equal(await p.evaluate('document.querySelector("#ai-step-prompt [role=status]").textContent'), "");
  const prompt = await p.prompt();
  await p.paste("#ai-answer", '{"steps": [');
  await p.click("#ai-use");
  await p.click("#ai-copy-fix");
  await p.fill("#ai-answer", "A different answer");
  await p.evaluate("window.writes[1](false)");
  assert.equal(await p.prompt(), prompt);
  assert.equal(await p.evaluate("document.activeElement.id"), "ai-answer");
});

scenario("a late duplicate AI copy still warns after the preview changes", async open => {
  const p = assistant(await open(delayedCopy));
  await p.click(/example/i);
  if (await p.visible("#shared-open")) await p.click("#shared-open");
  await p.click("#ask-ai");
  await p.click("#ai-notes");
  await p.click("#ai-copy");
  await p.click("#ai-copy");
  await p.evaluate("window.writes[1](true)");
  await p.click("#ai-notes");
  await p.click("#ai-see summary");
  await p.evaluate('window.copied = document.getElementById("ai-prompt").value');
  assert.doesNotMatch(await p.evaluate("window.copied"), /Hold up the dead plant/);
  await p.evaluate("window.writes[0](true)");
  assert.match(await p.evaluate("window.copied"), /Hold up the dead plant/);
  assert.equal(await p.visible("#ai-dialog #copy-warning"), true);
  assert.equal(await p.evaluate("window.writes.length"), 2);
});

scenario("a late AI prompt warns inside the active dialog, even below the preview", async open => {
  const p = assistant(await open(delayedCopy));
  await p.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, deviceScaleFactor: 1, mobile: false });
  await p.click(/example/i);
  if (await p.visible("#shared-open")) await p.click("#shared-open");
  await p.click("#ask-ai");
  await p.click("#ai-notes");
  await p.click("#ai-copy");
  await p.click("#ai-notes");
  await p.click("#ai-see summary");
  await p.evaluate(`{
    const prompt = document.getElementById("ai-prompt");
    prompt.scrollIntoView();
    prompt.select();
    window.copied = prompt.value;
  }`);
  assert.doesNotMatch(await p.evaluate("window.copied"), /Hold up the dead plant/);
  await p.evaluate("window.writes[0](true)");
  assert.match(await p.evaluate("window.copied"), /Hold up the dead plant/);
  const inFront = () => p.evaluate(`(() => {
    const warning = document.getElementById("copy-warning");
    const rect = warning.getBoundingClientRect();
    return rect.width > 0 && warning.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  })()`);
  assert.equal(await inFront(), true);
  assert.equal(await p.evaluate("document.activeElement.id"), "ai-prompt");
  await p.key("Escape");
  await until(async () => !await p.isOpen("ai-dialog"), "The assistant stayed open");
  assert.equal(await inFront(), true);
  await p.click(/^Share or save$/i);
  await until(inFront, "The open share dialog covered the warning");
  await p.click("#close-copy-warning");
  assert.equal(await p.visible("#copy-warning"), false);
  assert.equal(await p.isOpen("share-dialog"), true);
});

scenario("a late AI prompt with notes warns after the assistant closes", async open => {
  const p = assistant(await open(delayedCopy));
  await p.click(/example/i);
  if (await p.visible("#shared-open")) await p.click("#shared-open");
  for (const [i, ok] of [true, false].entries()) {
    await p.click("#ask-ai");
    await p.click("#ai-notes");
    await p.click("#ai-copy");
    await p.click("#ai-notes");
    await p.click("#ai-copy");
    await p.evaluate(`window.writes[${2 * i + 1}](${ok})`);
    if (!ok) await p.evaluate('window.copied = document.getElementById("ai-prompt").value');
    assert.doesNotMatch(await p.evaluate("window.copied"), /Hold up the dead plant/);
    await p.key("Escape");
    await until(async () => !await p.isOpen("ai-dialog"), "The assistant stayed open");
    await p.evaluate(`window.writes[${2 * i}](true)`);
    assert.match(await p.evaluate("window.copied"), /Hold up the dead plant/);
    assert.equal(await p.visible("#copy-warning"), true);
    await p.click("#close-copy-warning");
  }
});

scenario("a late AI command cannot confirm a later visit to the assistant", async open => {
  const p = assistant(await open(delayedCopy));
  await p.click("#ask-ai");
  await p.click('[name="ai-way"][value="connect"]');
  await p.fill("#ai-connect-choice", "codex");
  await p.click("#ai-connect-copy");
  await p.key("Escape");
  await until(async () => !await p.isOpen("ai-dialog"), "The dialog stayed open");
  await p.click("#ask-ai");
  await p.evaluate("window.writes[0](true)");
  assert.equal(await p.evaluate('document.querySelector("#ai-connect [role=status]").textContent'), "");
});

scenario("speaker notes stay out of the prompt until the user adds them", async open => {
  const p = assistant(await open(goodClipboard));
  await p.click("#ask-ai");
  assert.equal(await p.visible("#ai-notes-box"), false);
  await p.key("Escape");
  await until(async () => !await p.isOpen("ai-dialog"), "The dialog stayed open");

  await p.click(/example/i);
  if (await p.visible("#shared-open")) await p.click("#shared-open");
  await p.click("#ask-ai");
  assert.equal(await p.visible("#ai-notes-box"), true);
  assert.doesNotMatch(await p.prompt(), /Hold up the dead plant/);
  await p.click("#ai-notes");
  assert.match(await p.prompt(), /Hold up the dead plant/);
  await p.click('[name="ai-job"][value="review"]');
  assert.match(await p.prompt(), /five weakest points/);
  assert.equal(await p.visible("#ai-answer"), false);
  assert.equal(await p.visible("#ai-review-hint"), true);
  await p.key("Escape");
  await until(async () => !await p.isOpen("ai-dialog"), "The dialog stayed open");
  await p.click("#ask-ai"); // The user chooses again each time.
  assert.doesNotMatch(await p.prompt(), /Hold up the dead plant/);
});

scenario("a browser that blocks the copy shows and selects the text", async open => {
  const p = assistant(await open(blockedClipboard));
  await p.click("#ask-ai");
  await p.click("#ai-copy");
  await until(() => p.evaluate('/blocked/.test(document.querySelector("#ai-step-prompt [role=status]").textContent)'), "It did not say that the copy was blocked");
  assert.equal(await p.isOpen("ai-see"), true);
  assert.equal(await p.evaluate(`(() => {
    const box = document.activeElement;
    return box.id === "ai-prompt" && box.selectionStart === 0 && box.selectionEnd === box.value.length && box.value.length > 100;
  })()`), true);

  await p.click('[name="ai-way"][value="connect"]');
  assert.equal(await p.visible("#ai-desktop"), true); // The first choice needs no terminal.
  assert.equal(await p.visible("#ai-connect-line"), false);
  for (const [at, [id, { program, name }]] of Object.entries(AIS).entries()) { // Claude Desktop is the first choice.
    await p.evaluate(`(() => { const box = document.getElementById("ai-connect-choice"); box.selectedIndex = ${at + 1}; box.dispatchEvent(new Event("change")); })()`);
    assert.equal(await p.visible("#ai-desktop"), false);
    await p.click("#ai-connect-copy");
    await until(async () => (await p.evaluate("getSelection().toString()")).trim() === connectLine(id).trim(), `The line for ${name} is not selected`);
    assert.match(await p.text("#ai-connect-line"), new RegExp(`^${program} mcp add .*-- npx --allow-git=root -y github:`));
  }
});

scenario("the AI dialog fits on a phone and does not open during a run", async open => {
  const p = assistant(await open(goodClipboard));
  await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await p.click(/example/i);
  if (await p.visible("#shared-open")) await p.click("#shared-open");
  await p.click("#ask-ai");
  await p.evaluate('document.querySelectorAll("#ai-dialog details").forEach((part) => { part.open = true; })');
  await p.paste("#ai-answer", "x".repeat(300));
  await p.click("#ai-use");
  assert.deepEqual(await p.evaluate(`(() => {
    const dialog = document.getElementById("ai-dialog");
    const edge = dialog.getBoundingClientRect();
    return {
      wide: dialog.scrollWidth > dialog.clientWidth + 1 || edge.left < 0 || edge.right > innerWidth,
      out: [...dialog.querySelectorAll("button, textarea, a, p")].filter((el) => el.checkVisibility()
        && (el.getBoundingClientRect().right > edge.right + 1 || el.getBoundingClientRect().left < edge.left - 1)).map((el) => el.id || el.textContent),
      small: [...dialog.querySelectorAll("button")].filter((el) => el.checkVisibility() && el.getBoundingClientRect().height < 43.5).map((el) => el.id || el.ariaLabel),
    };
  })()`), { wide: false, out: [], small: [] });
  await p.key("Escape");
  await until(async () => !await p.isOpen("ai-dialog"), "The dialog stayed open");

  await p.start();
  await p.evaluate('document.getElementById("ask-ai").click()');
  assert.equal(await p.isOpen("ai-dialog"), false);
});

scenario("a blocked copy never puts the repair message in place of the prompt", async open => {
  const p = assistant(await open(blockedClipboard));
  await p.click("#ask-ai");
  await p.paste("#ai-answer", '{"steps": [');
  await p.click("#ai-use");
  await p.click("#ai-copy-fix");
  await until(async () => /cannot use your last answer/.test(await p.prompt()), "The repair message is not there to copy");
  await p.click("#ai-copy");
  await until(async () => /Write our demo plan/.test(await p.prompt()), "The prompt did not come back");
});

scenario("the dialog says when the prompt holds the plan, and a question from the AI is not an error to repair", async open => {
  const p = assistant(await open(goodClipboard));
  await p.click("#ask-ai");
  assert.equal(await p.visible("#ai-sends"), false);
  await p.paste("#ai-answer", "What did you build, and who is on the team?");
  await p.click("#ai-use");
  assert.match(await p.text("#ai-problem"), /answer it there first/);
  assert.equal(await p.visible("#ai-copy-fix"), false);
  await p.click("#ai-dialog .close");
  await p.type("#moment", "A lamp turns on");
  await p.click("#ask-ai");
  assert.equal(await p.visible("#ai-sends"), true);
});

scenario("text about one project never goes into the prompt of another plan", async open => {
  const p = assistant(await open(goodClipboard));
  await p.type("#moment", "Plan A");
  await p.click("#ask-ai");
  await p.type("#ai-about", "Secret A");
  await p.paste("#ai-answer", answerWith(DRAFT));
  await p.click("#ai-dialog .close");
  await p.click("#ask-ai");
  assert.equal(await p.value("#ai-about"), "Secret A"); // The same plan keeps its text.
  await p.click("#ai-dialog .close");
  await p.click("#plans");
  await p.click("#new-plan");
  await p.click("#ask-ai");
  assert.equal(await p.value("#ai-about") + await p.value("#ai-answer"), "");
  assert.doesNotMatch(await p.prompt(), /Secret A|Plan A/);
});
