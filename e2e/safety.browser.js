// Each case here lost work or gave a wrong "ready" once.
import assert from "node:assert/strict";
import { scenario, until } from "./browser.js";
import { controls } from "./controls.js";

scenario("undo puts back a step and keeps what another tab wrote", async open => {
  const a = controls(await open());
  await a.click(/example/i);
  const first = await a.value('[id^="title-"]');
  const b = controls(await open());
  await a.click('[aria-label="Delete step 1"]');
  await until(async () => await b.value('[id^="title-"]') !== first, "Deletion did not reach tab B");
  await b.fill("#moment", "Written in tab B");
  await until(async () => await a.value("#moment") === "Written in tab B", "Edit did not reach tab A");
  await a.click(/^Undo$/i);
  assert.equal(await a.value('[id^="title-"]'), first);
  assert.equal(await a.value("#moment"), "Written in tab B");
});

scenario("undo goes away when another tab changed the same part", async open => {
  const a = controls(await open());
  await a.click(/example/i);
  const b = controls(await open());
  await a.click('[aria-label="Delete step 1"]');
  await b.go();
  await b.fill('[id^="title-"]', "Rewritten in tab B");
  await until(async () => await a.value('[id^="title-"]') === "Rewritten in tab B", "Edit did not reach tab A");
  assert.equal(await a.visible(/^Undo$/i), false);
});

scenario("a plan that cannot be saved does not close without a question", async open => {
  const p = controls(await open());
  await p.fill("#moment", "Saved");
  await p.evaluate('Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); }');
  await p.fill("#moment", "Not saved");
  await p.click(/^Your plans$/i);
  await p.click(/New plan/i);
  await p.click(/^Stay here$/i);
  assert.equal(await p.value("#moment"), "Not saved");
  await p.click(/^Your plans$/i);
  await p.click(/New plan/i);
  await p.click(/^Leave without saving$/i);
  await until(async () => await p.value("#moment") === "", "The new plan did not open");
});

scenario("the backup instructions are still there after a reload", async open => {
  const p = controls(await open());
  await p.click(/example/i);
  const action = await p.value("#backup-action");
  await p.start();
  await p.click(/^It broke$/i);
  assert.equal(await p.text("#stage-backup-text"), action);
  await p.go();
  await p.click(/^Continue the run$/i);
  await p.wait("#stage-backup-text");
  assert.equal(await p.text("#stage-backup-text"), action);
});

scenario("a run that ends just after the limit is not in time", async open => {
  const p = controls(await open(() => {
    window.elapsed = 0;
    performance.now = () => window.elapsed;
  }));
  await p.click(/example/i);
  await p.start();
  await p.evaluate("window.elapsed += 180100"); // The limit is 3 minutes.
  await p.save("A moment late");
  await p.click(/^Practice/i);
  assert.match(await p.text("#runs"), /3:01/);
  assert.match(await p.text("#runs"), /over the limit/);
});

// Both pages write before either of them can hear from the other.
scenario("edits to different parts in two tabs at the same moment both stay", async open => {
  const a = controls(await open());
  await a.click(/example/i);
  const b = controls(await open());
  for (let round = 0; round < 8; round++) {
    await Promise.all([a.fill("#name", "Name " + round), b.fill("#moment", "Moment " + round)]);
    await until(async () => {
      const values = await Promise.all([a, b].flatMap(p => [p.value("#name"), p.value("#moment")]));
      return values.join() === [1, 2].map(() => `Name ${round},Moment ${round}`).join();
    }, "An edit disappeared in round " + round);
  }
  await a.go();
  assert.deepEqual([await a.value("#name"), await a.value("#moment")], ["Name 7", "Moment 7"]);
});

scenario("text that could not be saved stays when another tab saves", async open => {
  const a = controls(await open());
  await a.click(/example/i);
  const b = controls(await open());
  await a.evaluate(`{
    window.realSet = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  }`);
  await a.fill("#moment", "Not saved yet");
  await b.fill("#name", "Short");
  await until(async () => await a.value("#name") === "Short", "Tab A did not hear from tab B");
  assert.equal(await a.value("#moment"), "Not saved yet");
  await a.evaluate("Storage.prototype.setItem = window.realSet");
  await a.fill("#backup-trigger", "There is space again");
  await until(async () => await b.value("#moment") === "Not saved yet", "The kept text was not saved later");
});

scenario("undo after a plan was deleted joins the runs of both copies", async open => {
  const a = controls(await open());
  await a.click(/example/i);
  const b = controls(await open());
  await a.start();
  await b.start();
  await b.save("Run in B");
  await b.click(/^Your plans$/i);
  await b.click(/^Delete: /);
  await a.save("Run in A");
  await b.click(/^Undo$/i);
  await b.click(/^Practice/i);
  await until(async () => /Run in A/.test(await b.text("#runs")) && /Run in B/.test(await b.text("#runs")), "A run disappeared");
});

scenario("the answer and the note in the finish form survive a reload", async open => {
  const p = controls(await open());
  await p.click(/example/i);
  await p.start();
  await p.finish();
  await p.click('[value="broke"]');
  await p.fill("#note", "Charge the phone");
  await p.go();
  await p.click(/^Continue the run$/i);
  await p.wait('[role="timer"]');
  await p.finish();
  assert.equal(await p.value("#note"), "Charge the phone");
  assert.equal(await p.evaluate('document.querySelector("[value=broke]").checked'), true);
});

// The other tests fill in whole texts. People type one letter at a time, and stop at spaces.
async function type(page, text) {
  await page.send("Page.bringToFront");
  for (const letter of text) await page.send("Input.insertText", { text: letter });
}

scenario("typed sentences keep every space, also while another tab saves", async open => {
  const a = controls(await open());
  await a.fill('[id^="title-"]', "First step");
  const b = controls(await open());
  const sentence = "Show the last meal now";
  for (const field of ["#name", "#moment", "#backup-trigger", '[id^="title-"]', '[id^="owner-"]']) {
    await a.fill(field, "");
    await type(a, sentence);
    assert.equal(await a.value(field), sentence, field);
  }
  await a.fill("#moment", "");
  await type(a, "Show the ");
  await b.evaluate(`{
    const field = document.querySelector("#backup-action");
    field.value = "From tab B";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }`);
  await type(a, "last meal");
  assert.equal(await a.value("#moment"), "Show the last meal");
  await a.evaluate("document.activeElement.blur()");
  await until(async () => await a.value("#backup-action") === "From tab B", "Tab A did not catch up");
  await until(async () => await b.value("#moment") === "Show the last meal", "Tab B did not get the text");
  await a.go();
  assert.deepEqual([await a.value("#moment"), await a.value("#backup-action")], ["Show the last meal", "From tab B"]);
});

scenario("a number that is half typed stays when another tab saves", async open => {
  const a = controls(await open());
  await a.click(/example/i);
  const b = controls(await open());
  await a.evaluate(`{
    const field = document.querySelector('[id^="seconds-"]');
    field.focus();
    field.select();
  }`);
  await type(a, "1");
  await b.evaluate(`{
    const field = document.querySelector("#moment");
    field.value = "From tab B";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }`);
  await type(a, "20");
  assert.equal(await a.value('[id^="seconds-"]'), "120");
  await a.evaluate("document.activeElement.blur()");
  await until(async () => await a.value("#moment") === "From tab B", "Tab A did not catch up");
  assert.equal(await a.value('[id^="seconds-"]'), "120");
});

scenario("typing in one field keeps what another tab wrote in the field next to it", async open => {
  const a = controls(await open());
  await a.click(/example/i);
  const b = controls(await open());
  const write = (selector, text) => b.evaluate(`{
    const field = document.querySelector('${selector}');
    field.value = "${text}";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }`);
  for (const [ours, theirs] of [["#backup-action", "#backup-trigger"], ['[id^="title-"]', '[id^="owner-"]']]) {
    await a.evaluate(`document.querySelector('${ours}').focus()`);
    await type(a, "one ");
    await write(theirs, "Theirs");
    await type(a, "two ");
    await type(a, "three");
    assert.match(await a.value(ours), /one two three/);
    await a.evaluate("document.activeElement.blur()");
    for (const page of [a, b]) {
      await until(async () => await page.value(theirs) === "Theirs" && /one two three/.test(await page.value(ours)), "An edit disappeared: " + theirs);
    }
  }
});

scenario("two tabs with a full list of steps lose no text and no move", async open => {
  const a = controls(await open());
  await a.click(/example/i);
  const count = page => page.evaluate('document.querySelectorAll("#steps > li").length');
  while (await count(a) < 12) await a.click(/^Add a step$/i);
  const b = controls(await open());

  // A types in the first step while B deletes it and adds another one.
  await a.evaluate(`document.querySelector('[id^="title-"]').focus()`);
  await type(a, "Mine ");
  // Without this text, B cannot delete the step: the app keeps an edit that B did not see, so the list stays full.
  await until(() => b.evaluate(`/Mine/.test(document.querySelector('[id^="title-"]').value)`), "Tab B does not show the text from tab A");
  await b.click(/^Delete step 1$/);
  await b.click(/^Add a step$/i);
  await type(a, "again ");
  await a.evaluate("document.activeElement.blur()");
  // Tab A still shows the space after "again". The saved text, and so tab B, has none.
  const titles = page => page.evaluate(`[...document.querySelectorAll('[id^="title-"]')].map(field => field.value.trim())`);
  for (const page of [a, b]) {
    await until(async () => await count(page) === 13 && (await titles(page)).some(title => /Mine again/.test(title)), "A step disappeared");
  }

  // A moves a step before it shows what B wrote.
  const [first, second] = await titles(a);
  await a.evaluate(`document.querySelector('[id^="title-"]').focus()`);
  await b.evaluate(`{
    const field = document.querySelector('[id^="owner-"]');
    field.value = "Dee";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }`);
  await a.evaluate(`document.querySelector('#steps [id^="down-"]').click()`);
  for (const page of [a, b]) {
    const owner = () => page.evaluate(`document.querySelectorAll('[id^="owner-"]')[1].value`);
    await until(async () => (await titles(page))[0] === second && (await titles(page))[1] === first, "The move disappeared");
    await page.evaluate("document.activeElement.blur()");
    await until(async () => await owner() === "Dee", "The new owner disappeared");
  }
});

scenario("a time that is not finished does not change the plan", async open => {
  const p = controls(await open());
  const write = async (text) => {
    await p.evaluate(`{ const field = document.querySelector("#limit"); field.focus(); field.select(); }`);
    await type(p, text);
    await p.evaluate("document.activeElement.blur()");
    return p.value("#limit");
  };
  await p.fill("#moment", "A lamp turns on");
  assert.equal(await write("2:"), "3");
  assert.equal(await write("2:30"), "2:30");
  assert.equal(await write("4:x"), "2:30");
  await p.go();
  assert.equal(await p.value("#limit"), "2:30");
});

scenario("a half typed time never takes the place of a time from another tab", async open => {
  const a = controls(await open());
  await a.fill("#moment", "A lamp turns on");
  const b = controls(await open());
  await a.evaluate(`{ const field = document.querySelector("#limit"); field.focus(); field.select(); }`);
  await type(a, "2");
  await b.fill("#limit", "5");
  await type(a, ":");
  await a.evaluate("document.activeElement.blur()");
  await until(async () => await a.value("#limit") === "5", "Tab A does not show the time from tab B");
  await b.go();
  assert.equal(await b.value("#limit"), "5");
  // A reload does not lose a time that is complete.
  await a.evaluate(`{ const field = document.querySelector("#limit"); field.focus(); field.select(); }`);
  await type(a, "4:30");
  await a.go();
  assert.equal(await a.value("#limit"), "4:30");
});

scenario("typing a time hides Undo, and printing uses the new time", async open => {
  const p = controls(await open());
  await p.click(/example/i);
  await p.click('[aria-label="Delete step 2"]');
  await p.wait("#undo");
  const start = () => p.evaluate(`{ const field = document.querySelector("#limit"); field.focus(); field.select(); }`);
  await start();
  await type(p, "4");
  assert.equal(await p.visible("#undo"), false);
  await type(p, ":30");
  await p.evaluate('window.dispatchEvent(new Event("beforeprint"))');
  assert.match(await p.evaluate('document.querySelector("#print-sheet").textContent'), /4:30/);
});
