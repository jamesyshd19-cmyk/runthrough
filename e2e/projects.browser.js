import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { PUBLIC_APP, fromLink } from "../src/share.js";
import { scenario, until } from "./browser.js";
import { controls, delayedCopy } from "./controls.js";

scenario("duplicate a plan, edit the copy and reopen the original", async open => {
  const p = controls(await open());
  await p.fill("#name", "Original project");
  await p.fill("#moment", "Measure rainfall");
  await p.click(/^Your plans$/i);
  await p.click(/duplicate/i);
  assert.equal(await p.value("#name"), "Original project copy");
  await p.fill("#moment", "Measure temperature");
  await p.click(/plans/i);
  await p.click(/^Open: Original project$/);
  assert.equal(await p.value("#moment"), "Measure rainfall");
  await p.go();
  assert.equal(await p.value("#name"), "Original project");
});

scenario("submission tasks and judge questions survive a reload", async open => {
  const p = controls(await open());
  await p.fill("#name", "Field trip");
  await p.click(/Submission/i);
  await p.click(/Add (an? )?item/i);
  await p.fill('[id^="item-"]', "Send the video");
  await p.click('#items input[type="checkbox"]');
  await p.click(/Questions/i);
  await p.click(/Add (a )?question/i);
  await p.fill('[id^="question-"]', "What does it cost?");
  await p.fill('[id^="answer-"]', "Five dollars");
  await p.click(/^Practise the questions$/i);
  assert.equal(await p.text("#quiz-question"), "What does it cost?");
  assert.equal(await p.text("#quiz-answer"), "");
  await p.click(/^Show the answer$/i);
  assert.equal(await p.text("#quiz-answer"), "Five dollars");
  await p.click("#quiz-close");
  await p.go();
  const { plan } = await p.download();
  assert.equal(plan.submission.items[0].text, "Send the video");
  assert.equal(plan.submission.items[0].done, true);
  assert.equal(plan.questions[0].text, "What does it cost?");
  assert.equal(plan.questions[0].answer, "Five dollars");
});

scenario("a late share link with notes cannot silently replace the link without them", async open => {
  const p = controls(await open(delayedCopy));
  await p.click(/example/i);
  await p.click(/^Share or save$/i);
  await p.click("#link-all");
  await p.click("#copy-link");
  await p.click("#link-all");
  await p.click("#copy-link");
  await p.evaluate("window.writes[1](true)");
  assert.match(await p.text("#message-text"), /Link copied/);
  assert.ok(fromLink(new URL(await p.evaluate("window.copied")).hash).steps.every(step => !step.notes));
  await p.evaluate("window.writes[0](true)");
  assert.match(await p.text("#copy-warning"), /clipboard may have changed/);
  assert.equal(await p.visible("#message"), false);
  assert.ok(fromLink(new URL(await p.evaluate("window.copied")).hash).steps.some(step => step.notes));
  await p.click("#close-copy-warning");
  assert.equal(await p.visible("#copy-warning"), false);
});

scenario("a late share link still warns after the notice expires and preserves a newer message", async open => {
  const p = controls(await open(delayedCopy));
  await p.click(/example/i);
  await p.click(/^Share or save$/i);
  await p.click("#link-all");
  await p.click("#copy-link");
  await p.click("#link-all");
  await p.click("#copy-link");
  await p.evaluate(`{
    const timeout = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => {
      if (ms !== 8000) return timeout(fn, ms, ...args);
      window.expire = () => fn(...args);
      window.setTimeout = timeout;
    };
    window.writes[1](true);
  }`);
  assert.match(await p.text("#message-text"), /Link copied/);
  await p.evaluate("window.expire()");
  assert.equal(await p.visible("#message"), false);
  await p.evaluate('window.writes[0](true)');
  assert.match(await p.text("#copy-warning"), /clipboard may have changed/);
  await p.click(/^Share or save$/i);
  await p.click("#link-all");
  await p.click("#copy-link");
  await p.click("#link-all");
  await p.click("#copy-link");
  await p.evaluate("window.writes[3](true)");
  assert.equal(await p.visible("#copy-warning"), false);
  await p.evaluate('document.getElementById("message-text").textContent = "The plan could not be saved."');
  await p.evaluate("window.writes[2](true)");
  assert.equal(await p.text("#message-text"), "The plan could not be saved.");
  assert.match(await p.text("#copy-warning"), /clipboard may have changed/);
  assert.equal(await p.evaluate("window.writes.length"), 4);
});

scenario("a late share fallback never exposes a previous link in a reopened dialog", async open => {
  const p = controls(await open(delayedCopy));
  await p.click(/example/i);
  await p.click(/^Share or save$/i);
  await p.click("#link-all");
  await p.click("#copy-link");
  await p.key("Escape");
  await until(async () => !await p.visible("#share-dialog"), "The dialog stayed open");
  await p.click(/^Share or save$/i);
  await p.evaluate("window.writes[0](false)");
  assert.equal(await p.visible("#copy-text"), false);
  await p.click("#link-all");
  await p.click("#copy-link");
  await p.evaluate("window.writes[1](false)");
  assert.equal(await p.visible("#copy-text"), true);
  await p.click("#link-all");
  assert.equal(await p.visible("#copy-text"), false);
  assert.equal(await p.evaluate('document.getElementById("copy-text").value'), "");
});

scenario("a late share write warns someone who had to copy the new link by hand", async open => {
  const p = controls(await open(delayedCopy));
  await p.click(/example/i);
  await p.click(/^Share or save$/i);
  await p.click("#link-all");
  await p.click("#copy-link");
  await p.click("#link-all");
  await p.click("#copy-link");
  await p.evaluate("window.writes[1](false)");
  const selected = await p.value("#copy-text");
  assert.ok(fromLink(new URL(selected).hash).steps.every(step => !step.notes));
  await p.evaluate("window.writes[0](true)");
  assert.match(await p.text("#share-status"), /clipboard may have changed/);
  assert.equal(await p.value("#copy-text"), selected);
});

scenario("a late share link cannot silently replace a manual copy after the window closes", async open => {
  const p = controls(await open(delayedCopy));
  await p.click(/example/i);
  await p.click(/^Share or save$/i);
  await p.click("#link-all");
  await p.click("#copy-link");
  await p.click("#link-all");
  await p.click("#copy-link");
  await p.evaluate("window.writes[1](false)");
  const selected = await p.value("#copy-text");
  assert.ok(fromLink(new URL(selected).hash).steps.every(step => !step.notes));
  await p.evaluate('window.copied = document.getElementById("copy-text").value');
  await p.key("Escape");
  await until(async () => !await p.visible("#share-dialog"), "The dialog stayed open");
  await p.evaluate("window.writes[0](true)");
  assert.ok(fromLink(new URL(await p.evaluate("window.copied")).hash).steps.some(step => step.notes));
  assert.equal(await p.visible("#copy-warning"), true);
  await p.click(/^Share or save$/i);
  assert.match(await p.text("#share-dialog #copy-warning"), /clipboard may have changed/);
  await p.click("#copy-link");
  await p.evaluate("window.writes[2](true)");
  assert.equal(await p.visible("#copy-warning"), false);
  assert.equal(await p.evaluate("window.writes.length"), 3);
});

scenario("a late share link warns even after a different type of copy", async open => {
  const p = controls(await open(delayedCopy));
  await p.click(/example/i);
  await p.click(/^Share or save$/i);
  await p.click("#link-all");
  await p.click("#copy-link");
  await p.key("Escape");
  await until(async () => !await p.visible("#share-dialog"), "Share stayed open");
  await p.click("#ask-ai");
  await p.click("#ai-copy");
  await p.evaluate("window.writes[1](true)");
  await p.key("Escape");
  await until(async () => !await p.visible("#ai-dialog"), "The assistant stayed open");
  await p.evaluate("window.writes[0](true)");
  assert.equal(await p.visible("#copy-warning"), true);
  await p.click("#ask-ai");
  await p.click("#ai-copy");
  await p.evaluate("window.writes[2](true)");
  await p.key("Escape");
  await until(async () => !await p.visible("#ai-dialog"), "The assistant stayed open");
  assert.equal(await p.visible("#copy-warning"), false);
});

scenario("a share link opens a separate copy without runs or answers", async open => {
  const p = controls(await open(() => {
    // Keep the test link off the system clipboard.
    Object.defineProperty(navigator, "clipboard", {
      value: { async writeText(text) { window.copied = text; } },
    });
  }));
  await p.click(/example/i);
  await p.start();
  await p.save("Do not share");
  await p.click(/Questions/i);
  await p.fill('[id^="question-"]', "Who helped?");
  await p.fill('[id^="answer-"]', "Private answer");
  const { plan } = await p.download();
  await p.click(/^Share or save$/i);
  await p.click(/^Copy a link$/i);
  const small = await until(() => p.evaluate("window.copied"), "No link copied");
  assert.ok(small.startsWith(`${PUBLIC_APP}#plan=`)); // A page on this computer opens only here.
  assert.deepEqual(fromLink(new URL(small).hash).questions, []);
  await p.click(/^Share or save$/i);
  await p.click("#link-all");
  await p.click(/^Copy a link$/i);
  const link = (await until(() => p.evaluate(`window.copied !== ${JSON.stringify(small)} && window.copied`), "No link copied")).replace(PUBLIC_APP, p.url);
  const recipient = controls(await open(null, link));
  await recipient.click(/Open as|Open shared|Open this plan/i);
  await until(() => recipient.evaluate('location.hash === "#demo"'), "Share link was not cleared");
  const { plan: copy } = await recipient.download();
  assert.notEqual(copy.id, plan.id);
  assert.equal(copy.name, plan.name);
  assert.deepEqual(copy.runs, []);
  assert.equal(copy.questions[0].text, "Who helped?");
  assert.equal(copy.questions[0].answer, "");

  // Back closes the preview of a shared plan, and the address stays the page that is there.
  await recipient.click('.parts a[href="#questions"]');
  await recipient.evaluate(`location.hash = ${JSON.stringify(new URL(link).hash)}`);
  await until(() => recipient.visible("#shared-open"), "There was no preview");
  await recipient.evaluate("history.back()");
  await until(async () => !await recipient.visible("#shared-open"), "Back did not close the preview");
  assert.equal(await recipient.evaluate("location.hash"), "#questions");
});

scenario("a file from a teammate joins the newest edits of both", async open => {
  const p = controls(await open());
  await p.click(/example/i);
  const { path, plan } = await p.download();
  // The teammate changed the moment after us. We changed the backup.
  await p.fill("#backup-action", "Our newer backup");
  plan.moment = "From the teammate";
  plan.edited.moment = Date.now() + 1000;
  await writeFile(path, JSON.stringify(plan));
  await p.upload(path, { join: true });
  await until(async () => await p.value("#moment") === "From the teammate", "The file did not join");
  assert.equal(await p.value("#backup-action"), "Our newer backup");
  await p.click(/^Undo$/i);
  assert.equal(await p.value("#moment"), "A dry plant sends a message to its owner, and the owner waters it");
  assert.equal(await p.value("#backup-action"), "Our newer backup");
});

scenario("a plan that goes to a teammate and back never brings an old text back", async open => {
  // Two addresses have separate storage, like two laptops.
  const a = controls(await open());
  const b = controls(await open(undefined, a.url.replace("127.0.0.1", "localhost") + "#demo"));
  await a.click(/example/i);
  const first = await a.download();
  await b.upload(first.path);
  await until(async () => await b.value("#name") === first.plan.name, "B did not open the file");

  await a.fill("#moment", "Second text");
  const second = await a.download();
  await a.fill("#moment", "Third text"); // B never sees this text.

  await b.upload(second.path, { join: true });
  assert.equal(await b.value("#moment"), "Second text");
  await b.fill("#name", "Renamed in B");
  const back = await b.download();

  await a.upload(back.path, { join: true });
  await until(async () => await a.value("#name") === "Renamed in B", "A did not get the new name");
  assert.equal(await a.value("#moment"), "Third text");
});

scenario("the example link opens the example for a new visitor, and asks someone who has a plan", async open => {
  const p = controls(await open());
  const follow = () => p.evaluate('location.hash = "#example"');
  await follow();
  await until(async () => /^Plant Pal/.test(await p.value("#name")), "The example did not open");
  assert.equal(await p.evaluate("location.hash"), "#demo");
  await follow();
  await until(async () => await p.evaluate("location.hash") === "#demo", "The address did not change back");
  assert.equal(await p.visible("#shared-open"), false); // The same example is open already.
  await p.fill("#moment", "My own goal");
  await follow();
  await until(() => p.visible("#shared-open"), "The changed example has no preview");
  await p.click("#shared-close");
  await p.click("#plans");
  await p.click("#new-plan");
  await p.fill("#backup-action", "Show the video"); // Also only a backup is work of a person.
  await p.click("#example");
  await until(() => p.visible("#shared-open"), "The example took the place of a backup");
  await p.click("#shared-close");
  assert.equal(await p.value("#backup-action"), "Show the video");
  await p.fill("#moment", "A lamp turns on");
  await follow();
  await until(() => p.visible("#shared-open"), "There was no preview");
  await p.click("#shared-close");
  assert.equal(await p.value("#moment"), "A lamp turns on");

  // Back closes the preview, and the address is the page that is there.
  await p.click('.parts a[href="#questions"]');
  await follow();
  await until(() => p.visible("#shared-open"), "There was no preview");
  await p.evaluate("history.back()");
  await until(async () => !await p.visible("#shared-open"), "Back did not close the preview");
  assert.equal(await p.evaluate("location.hash"), "#questions");
});
