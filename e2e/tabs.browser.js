import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { scenario, until } from "./browser.js";
import { controls } from "./controls.js";

async function pair(open, init) {
  const a = controls(await open(init));
  await a.click(/example/i);
  const { path, plan } = await a.download();
  const b = controls(await open());
  assert.equal(await b.value("#name"), plan.name);
  return { a, b, path, plan };
}

function stored(page, id) {
  const key = JSON.stringify("runthrough:plan:" + id);
  return page.evaluate(`JSON.parse(localStorage.getItem(${key}))`);
}

async function checkRuns({ a, b, plan }, notes) {
  await until(async () => {
    const saved = await stored(a, plan.id);
    const screens = await Promise.all([a, b].map(p => p.evaluate('document.querySelector("#runs").textContent')));
    return saved?.runs.length === notes.length && notes.every(note =>
      saved.runs.some(run => run.note === note) && screens.every(text => text?.includes(note)));
  }, "Expected each saved run in storage and both tabs: " + notes.join(", "));
}

scenario("saving or stopping a run keeps the other tab's edits", async open => {
  const tabs = await pair(open);
  const { a, b, plan } = tabs;
  await a.start();
  await b.fill('[id^="title-"]', "Changed during practice");
  await a.save("Original demo");
  await checkRuns(tabs, ["Original demo"]);
  assert.equal(await a.value('[id^="title-"]'), "Changed during practice");
  assert.equal((await stored(b, plan.id)).steps[0].title, "Changed during practice");
  await a.start();
  await b.fill('[id^="title-"]', "Another change");
  await a.click(/^Stop$/i);
  await a.click(/^Stop without saving/i);
  await until(async () => await a.value('[id^="title-"]') === "Another change", "Missing edit after Stop");
  await checkRuns(tabs, ["Original demo"]);
});

scenario("the selected run follows additions and deletions in another tab", async open => {
  const { a, b } = await pair(open);
  await a.click('.parts a[href="#practice"]');
  await b.seedRuns(11);
  await a.fill("#run-jump", "trial-6");
  await b.start();
  await b.save("New run");
  const count = () => a.evaluate('document.querySelector("#run-jump").length');
  await until(async () => await count() === 12, "New run missing from the list");
  assert.equal(await a.value("#run-jump"), "trial-6");
  await a.click("#go-to-run");
  const focused = () => a.evaluate('document.activeElement.closest(".run")?.querySelector("details").dataset.run');
  assert.equal(await focused(), "trial-6");
  await b.click('.parts a[href="#practice"]');
  await b.click("#runs .icon-delete");
  await b.click("#ask-other");
  await until(async () => await count() === 11, "Deleted run stayed in the list");
  assert.equal(await focused(), "trial-6");
  assert.equal(await a.value("#run-jump"), "trial-6");
  await b.click("#runs > li:nth-child(6) .icon-delete");
  await b.click("#ask-other");
  await until(async () => !await a.visible("#run-jump"), "The picker stayed open");
  assert.equal(await a.evaluate("document.activeElement.id"), "all-runs-heading");
});

scenario("opening an old file and undoing a step deletion keep practice history", async open => {
  const tabs = await pair(open);
  const { a, b, path, plan } = tabs;
  await a.start();
  await a.save("First run");
  await a.start();
  await b.fill("#name", "Edited");
  await b.upload(path);
  await until(async () => await b.value("#name") === plan.name, "Old file did not open");
  await a.save("Second run");
  await checkRuns(tabs, ["First run", "Second run"]);
  await a.click('[aria-label="Delete step 1"]');
  await until(async () => await b.value('[id^="title-"]') === plan.steps[1].title, "Deletion did not reach tab B");
  await b.start();
  await b.save("Shorter run");
  await checkRuns(tabs, ["First run", "Second run", "Shorter run"]);
  await a.click(/^Undo$/i);
  await until(async () => await b.value('[id^="title-"]') === plan.steps[0].title, "Undo did not reach tab B");
  await checkRuns(tabs, ["First run", "Second run", "Shorter run"]);
});

scenario("a reload during a run keeps what another tab saved, also after a file from a clock that is ahead", async open => {
  const tabs = await pair(open);
  const { a, b, plan } = tabs;
  const path = join(a.directory, "ahead.json");
  const steps = [{ ...plan.steps[0], owner: "Dee" }, ...plan.steps.slice(1)];
  await writeFile(path, JSON.stringify({ ...plan, steps, edited: { steps: Date.now() + 120_000 } }));
  await a.upload(path, { join: true });
  await until(async () => await b.value('[id^="owner-"]') === "Dee", "The file did not reach tab B");
  await a.start();
  await b.fill('[id^="title-"]', "Written during the run");
  await until(async () => (await stored(a, plan.id)).steps[0].title === "Written during the run", "The edit did not reach tab A");
  await a.go();
  await a.click(/^Continue the run$/i);
  await a.wait('[role="timer"]');
  await a.save("After the reload");
  await checkRuns(tabs, ["After the reload"]);
  for (const page of [a, b]) {
    assert.deepEqual([await page.value('[id^="title-"]'), await page.value('[id^="owner-"]')], ["Written during the run", "Dee"]);
  }
});

scenario("a run stays with its plan when another tab changes projects", async open => {
  const { a, b, plan } = await pair(open);
  await a.start();
  await b.click(/^Your plans$/i);
  await b.click(/New plan/i);
  await b.fill("#name", "Second project");
  const other = await b.evaluate('localStorage.getItem("runthrough:last")');
  assert.notEqual(other, plan.id);
  await a.save("Keep this here");
  assert.equal((await stored(a, plan.id)).runs[0].note, "Keep this here");
  assert.deepEqual((await stored(b, other)).runs, []);
  assert.equal(await b.value("#name"), "Second project");
  assert.equal(await a.value("#name"), plan.name);
});

// A fixed seed makes failures reproducible. Stay below the 50-run history limit.
scenario("random edits, imports and overlapping runs never lose a saved run", async open => {
  const tabs = await pair(open);
  const pages = [tabs.a, tabs.b];
  let seed = 7919;
  function pick(list) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return list[Math.floor(seed / 2 ** 32 * list.length)];
  }
  const notes = [];
  const running = [false, false];
  async function step(i, action) {
    const p = pages[i];
    if (action === "start") {
      await p.start();
      running[i] = true;
    } else if (action === "save") {
      const note = "run-" + notes.length + ".";
      await p.save(note);
      notes.push(note);
      running[i] = false;
    } else if (action === "stop") {
      await p.send("Page.bringToFront");
      await p.click(/^Stop$/i);
      await p.click(/^Stop without saving/i);
      await until(async () => !await p.visible('[role="timer"]'), "Stop did not exit");
      running[i] = false;
    } else if (action === "edit") {
      await p.fill("#name", "Demo " + seed);
    } else if (action === "delete" && await p.visible('[aria-label="Step 3"]')) {
      await p.click('[aria-label="Delete step 1"]');
    } else if (action === "undo" && await p.visible(/^Undo$/i)) {
      await p.click(/^Undo$/i);
    } else if (action === "import") {
      await p.upload(tabs.path);
    } else if (action === "reload") {
      await p.go();
    }
    await delay(40);
    // A practising tab defers updates until it leaves the stage.
    if (!running.includes(true)) await checkRuns(tabs, notes);
  }
  await step(0, "start");
  await step(1, "start");
  await step(0, "save");
  await step(1, "save");
  for (let n = 0; n < 48; n++) {
    const i = pick([0, 1]);
    const actions = running[i] ? ["save", "save", "stop"]
      : ["start", "start", "edit", "delete", "undo", "import", "reload"];
    await step(i, pick(actions));
  }
  for (const i of [0, 1]) if (running[i]) await step(i, "save");
  assert.ok(notes.length > 2);
});

scenario("clearing storage during a run leaves the demo available to save", async open => {
  const { a, b, plan } = await pair(open);
  await a.start();
  await b.evaluate("localStorage.clear()");
  await a.save("Recovered");
  assert.equal(await a.value("#name"), plan.name);
  assert.equal((await stored(a, plan.id)).runs[0].note, "Recovered");
  assert.match(await a.text("#message-text"), /deleted this plan/);
});

async function stopWithoutSaving(a) {
  await a.click(/^Stop$/);
  await a.click(/^Stop without saving$/);
  await until(async () => !await a.visible("#stage"), "Stop did not exit");
}

async function deleteDuringQuestion({ a, b, plan }) {
  await a.wait(/^Continue the run$/);
  await b.click("#plans");
  await b.click(/^Delete: /);
  await until(async () => await stored(a, plan.id) === null, "The other tab did not delete the plan");
  await a.send("Page.bringToFront");
}

async function deleteDuringRecovery(tabs) {
  const { a, plan } = tabs;
  await deleteDuringQuestion(tabs);
  await a.click(/^Continue the run$/);
  await a.wait(/^Continue$/);
  assert.equal(await stored(a, plan.id), null);
  await stopWithoutSaving(a);
  await a.wait("#message");
  assert.match(await a.text("#message-text"), /deleted this plan/);
  assert.equal(await stored(a, plan.id), null);
}

scenario("continuing and stopping a run leaves a deleted plan off the list until an edit", async open => {
  const tabs = await pair(open);
  const { a, plan } = tabs;
  await a.start();
  await a.go();
  await deleteDuringRecovery(tabs);
  assert.equal(await a.evaluate('!dispatchEvent(new Event("beforeunload", { cancelable: true }))'), false);
  await a.fill("#name", "Keep this plan");
  assert.equal((await stored(a, plan.id)).name, "Keep this plan");
});

scenario("a second read failure cannot make an opened plan look new on Continue", async open => {
  const { a, b, plan } = await pair(open);
  await a.send("Page.addScriptToEvaluateOnNewDocument", { source: `{
    if (location.search === "?second") {
      const get = Storage.prototype.getItem;
      let count = 0;
      Storage.prototype.getItem = function (name) {
        if (name.startsWith("runthrough:plan:") && ++count === 2) {
          Storage.prototype.getItem = get;
          throw new DOMException("Blocked", "SecurityError");
        }
        return get.call(this, name);
      };
    }
  }` });
  await a.go(a.url + "?second#demo");
  assert.equal(await a.value("#name"), plan.name);
  await a.start();
  await b.click("#plans");
  await b.click(/^Delete: /);
  assert.equal(await stored(b, plan.id), null);
  await a.go();
  await a.click(/^Continue the run$/);
  await a.wait(/^Continue$/);
  assert.equal(await stored(a, plan.id), null);
  await stopWithoutSaving(a);
  assert.equal(await stored(a, plan.id), null);
});

scenario("a failed last-plan pointer cannot make Stop restore a deleted first save", async open => {
  const a = controls(await open());
  await a.evaluate(`{
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "runthrough:last") {
        Storage.prototype.setItem = set;
        throw new DOMException("Full", "QuotaExceededError");
      }
      return set.call(this, key, value);
    };
  }`);
  await a.fill('[id^="title-"]', "Open the garden");
  assert.equal(await a.evaluate('localStorage.getItem("runthrough:last")'), null);
  const id = await a.evaluate('Object.keys(localStorage).find(key => key.startsWith("runthrough:plan:")).slice("runthrough:plan:".length)');
  assert.equal((await stored(a, id)).steps[0].title, "Open the garden");
  await a.start();
  const b = controls(await open());
  await b.click("#plans");
  await b.click(/^Delete: /);
  assert.equal(await stored(b, id), null);
  await a.send("Page.bringToFront");
  await stopWithoutSaving(a);
  assert.equal(await stored(a, id), null);
});

async function reloadAsOlderRun(a) {
  await a.evaluate(`addEventListener("pagehide", () => {
    const key = Object.keys(sessionStorage).find(key => key.startsWith("runthrough:run:"));
    const { hadCopy, unsaved, ...older } = JSON.parse(sessionStorage.getItem(key));
    sessionStorage.setItem("runthrough:run", JSON.stringify(older));
    sessionStorage.removeItem(key);
    const project = key.slice("runthrough:run:".length);
    sessionStorage.removeItem("runthrough:tab:" + project);
    localStorage.removeItem("runthrough:last:" + project);
  })`);
  await a.go();
  assert.equal(await a.value("#name"), "");
  assert.equal(await a.visible("#ask-dialog"), false);
}

scenario("an older run opened from Your plans respects a deletion during the question", async open => {
  const tabs = await pair(open);
  const { a, plan } = tabs;
  await a.start();
  await reloadAsOlderRun(a);
  await a.click("#plans");
  await a.click("#older-run");
  await deleteDuringRecovery(tabs);
  assert.equal(await a.value("#name"), plan.name);
  assert.equal(await a.evaluate('!dispatchEvent(new Event("beforeunload", { cancelable: true }))'), false);
});

async function failNextPlanSave(a) {
  await a.evaluate(`{
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && key.startsWith("runthrough:plan:")) {
        Storage.prototype.setItem = set;
        throw new DOMException("Full", "QuotaExceededError");
      }
      return set.call(this, key, value);
    };
  }`);
}

async function startWithFailedEdit({ a, plan }) {
  await failNextPlanSave(a);
  await a.fill("#name", "Only in the run");
  assert.equal((await stored(a, plan.id)).name, plan.name);
  await a.start();
}

async function blockReads(page, kind, once = false) {
  await page.evaluate(kind === "run"
    ? 'window.blockedKey = Object.keys(sessionStorage).find(key => key.startsWith("runthrough:run:"))'
    : 'window.blockedKey = "runthrough:plan:" + localStorage.getItem("runthrough:last")');
  await page.evaluate(once ? "window.blockOnce = true" : "window.blockOnce = false");
  await page.evaluate(`{
    const get = Storage.prototype.getItem;
    window.blockedRead = false;
    window.restoreReads = () => { Storage.prototype.getItem = get; return window.blockedRead; };
    Storage.prototype.getItem = function (name) {
      if (name === window.blockedKey) {
        window.blockedRead = true;
        if (window.blockOnce) Storage.prototype.getItem = get;
        throw new DOMException("Blocked", "SecurityError");
      }
      return get.call(this, name);
    };
  }`);
  return async () => assert.equal(await page.evaluate("window.restoreReads()"), true, "No read was blocked for " + kind);
}

scenario("a blocked read when importing a file leaves the existing plan alone", async open => {
  const { a, b, path, plan } = await pair(open);
  await b.fill("#name", "A different version");
  const newer = await stored(b, plan.id);
  await a.click("#plans");
  await a.click("#new-plan");
  await until(async () => await a.value("#name") === "", "New plan did not open");
  await a.evaluate(`document.querySelector('input[type="file"]').addEventListener("change", () => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (key.startsWith("runthrough:plan:")) {
        Storage.prototype.getItem = get;
        window.missedRead = true;
        throw new DOMException("Blocked", "SecurityError");
      }
      return get.call(this, key);
    };
  }, { once: true, capture: true })`);
  await a.upload(path);
  assert.equal(await a.evaluate("window.missedRead"), true);
  assert.deepEqual(await stored(b, plan.id), newer);
  const id = await a.evaluate('localStorage.getItem("runthrough:last")');
  assert.notEqual(id, plan.id);
  assert.equal((await stored(a, id)).name, plan.name);
});

for (const file of [true, false]) {
  scenario(`an edit arriving during the ${file ? "file" : "older run"} question is checked before switching plans`, async open => {
    const { a, b, path } = await pair(open);
    if (file) {
      await a.fill("#name", "A newer version");
      await a.click("#plans");
      await a.click(/^Duplicate: /);
    } else {
      await a.start();
      await reloadAsOlderRun(a);
    }
    await a.fill("#name", "Other plan");
    const id = await a.evaluate('localStorage.getItem("runthrough:last")');
    await b.click("#plans");
    await b.click(/^Open: Other plan$/);
    await until(async () => await b.value("#name") === "Other plan", "The second tab did not open the other plan");
    if (file) await a.chooseFile(path);
    else {
      await a.send("Page.bringToFront");
      await a.click("#plans");
      await a.click("#older-run");
    }
    const proceed = file ? /^Join them$/ : /^Continue the run$/;
    await a.wait(proceed);
    const restore = await blockReads(a, "plan");
    await b.fill("#moment", "A late edit");
    await until(() => a.evaluate("window.blockedRead"), "The edit did not arrive during the question");
    await a.click(proceed);
    await until(async () => await a.visible(/^Stay here$/) || await a.visible("#stage")
      || await a.value("#name") !== "Other plan", "The question did not close");
    assert.equal(await a.visible(/^Stay here$/), true);
    await a.click(/^Stay here$/);
    assert.equal(await a.value("#name"), "Other plan");
    if (!file) assert.equal(await hasRun(a), true);
    await restore();
    await a.fill("#name", "Keep this plan");
    const saved = await stored(a, id);
    assert.deepEqual([saved.name, saved.moment], ["Keep this plan", "A late edit"]);
  });
}

scenario("resuming a run checks a late edit before restoring the same plan", async open => {
  const { a, b, plan } = await pair(open);
  await a.start();
  await a.go();
  await a.wait(/^Continue the run$/);
  const before = await stored(a, plan.id);
  const restore = await blockReads(a, "plan");
  await b.fill("#moment", "A late edit");
  await until(() => a.evaluate("window.blockedRead"), "The edit did not arrive");
  await b.go("about:blank");
  // Simulate an outstanding write replacing the only saved copy of that edit.
  await a.evaluate(`localStorage.setItem(window.blockedKey, ${JSON.stringify(JSON.stringify(before))})`);
  await restore();
  assert.equal((await stored(a, plan.id)).moment, before.moment);
  await a.send("Page.bringToFront");
  await a.click(/^Continue the run$/);
  await a.wait(/^Continue$/);
  await stopWithoutSaving(a);
  assert.equal((await stored(a, plan.id)).moment, "A late edit");
  assert.equal(await a.value("#moment"), "A late edit");
});

scenario("a blocked first read before leaving cannot restore a deleted plan", async open => {
  const tabs = await pair(open);
  const { a, b, plan } = tabs;
  await startWithFailedEdit(tabs);
  await b.click("#plans");
  await b.click(/^Delete: /);
  await a.send("Page.bringToFront");
  await stopWithoutSaving(a);
  assert.equal(await stored(a, plan.id), null);
  await a.click("#plans");
  const restore = await blockReads(a, "plan", true);
  await a.click("#new-plan");
  await restore();
  assert.equal(await stored(b, plan.id), null);
  await a.click(/^Stay here$/);
  assert.equal(await a.value("#name"), "Only in the run");
});

for (const readable of [true, false]) {
  scenario(`Delete with unsaved changes protects another tab's edits when reads ${readable ? "recover" : "remain blocked"}`, async open => {
    const tabs = await pair(open);
    const { a, b, plan } = tabs;
    await startWithFailedEdit(tabs);
    await b.fill("#name", "Updated elsewhere");
    await b.fill("#moment", "Second tab only");
    const saved = await stored(b, plan.id);
    await b.go("about:blank");
    await a.send("Page.bringToFront");
    const restore = await blockReads(a, "plan");
    await stopWithoutSaving(a);
    await restore();
    await a.click("#plans");
    const release = readable ? null : await blockReads(a, "plan");
    await a.click(/^Delete: /);
    if (release) await release();
    if (await a.visible("#undo")) await a.click("#undo");
    assert.deepEqual(await stored(a, plan.id), saved);
    assert.equal(await a.value("#name"), "Only in the run");
    if (readable) {
      const id = await a.evaluate('localStorage.getItem("runthrough:last")');
      assert.notEqual(id, plan.id);
      assert.equal((await stored(a, id)).name, "Only in the run");
    } else assert.equal(await a.evaluate('!dispatchEvent(new Event("beforeunload", { cancelable: true }))'), true);
  });
}

scenario("Delete keeps the saved plan if it cannot read a copy for Undo", async open => {
  const { a, b, plan } = await pair(open);
  await a.click("#plans");
  const restore = await blockReads(a, "plan", true);
  await a.click(/^Delete: /);
  await restore();
  assert.equal((await stored(b, plan.id))?.name, plan.name);
  assert.match(await a.text("#message-text"), /could not delete/);
  assert.equal(await a.value("#name"), plan.name);
});

scenario("the last tab warns before discarding an edit it cannot check", async open => {
  const { a, b, plan } = await pair(open);
  const restore = await blockReads(b, "plan");
  await a.fill('[id^="owner-"]', "Dee");
  await until(() => b.evaluate("window.blockedRead"), "The other edit did not arrive");
  await a.go("about:blank");
  await b.send("Page.bringToFront");
  const warns = () => b.evaluate('!dispatchEvent(new Event("beforeunload", { cancelable: true }))');
  assert.equal(await warns(), true);
  await b.click("#plans");
  await b.click("#new-plan");
  await b.click(/^Stay here$/);
  assert.equal(await b.value("#name"), plan.name);
  await b.fill("#moment", "Only in this tab");
  await b.click("#plans");
  await b.click("#new-plan");
  await b.wait(/^Stay here$/);
  assert.match(await b.text("#ask-text"), /this tab or the other tab/);
  assert.equal(await b.evaluate("document.activeElement.id"), "ask-safe");
  await b.click(/^Stay here$/);
  await restore();
  await b.fill("#name", "After recovery");
  const saved = await stored(b, plan.id);
  assert.deepEqual([saved.name, saved.moment, saved.steps[0].owner], ["After recovery", "Only in this tab", "Dee"]);
  assert.equal(await warns(), false);
});

scenario("one blocked read at Stop cannot restore a plan deleted in another tab", async open => {
  const { a, b, plan } = await pair(open);
  await a.start();
  const restore = await blockReads(a, "plan", true);
  await b.click("#plans");
  await b.click(/^Delete: /);
  assert.equal(await stored(b, plan.id), null);
  await a.send("Page.bringToFront");
  await stopWithoutSaving(a);
  await restore();
  assert.equal(await stored(a, plan.id), null);
  assert.equal(await a.value("#name"), plan.name);
  await a.fill("#name", "Save after checking");
  assert.equal((await stored(a, plan.id)).name, "Save after checking");
});

for (const save of [false, true]) {
  scenario(`Undo after a blocked read keeps ${save ? "the completed run" : "the edit made after Stop"}`, async open => {
    const tabs = await pair(open);
    const { a, plan } = tabs;
    await startWithFailedEdit(tabs);
    const restore = await blockReads(a, "plan");
    if (save) {
      await a.finish();
      await a.fill("#note", "Final cue");
      await a.click(/^Save this run$/);
      await a.click(/^Save as another run$/);
      await until(async () => !await a.visible("#stage"), "The local result stayed in the form");
    } else {
      await stopWithoutSaving(a);
      await a.fill("#moment", "Keep this too");
    }
    await restore();
    await a.click("#plans");
    await a.click(/^Delete: /);
    assert.equal(await stored(a, plan.id), null);
    await a.click("#undo");
    await until(async () => await a.value("#name") === "Only in the run", "Undo did not keep the first edit");
    const copy = await stored(a, plan.id);
    if (save) assert.equal(copy.runs.at(-1)?.note, "Final cue");
    else assert.equal(copy.moment, "Keep this too");
  });
}

scenario("a recovered edit that failed to save stays protected after another tab deletes the old copy", async open => {
  const tabs = await pair(open);
  const { a, plan } = tabs;
  await startWithFailedEdit(tabs);
  await a.go();
  const run = await a.evaluate(`JSON.parse(sessionStorage.getItem(
    Object.keys(sessionStorage).find(key => key.startsWith("runthrough:run:"))
  ))`);
  assert.equal(run.hadCopy, true);
  assert.equal(run.unsaved, true);
  await deleteDuringRecovery(tabs);
  assert.equal(await a.evaluate('!dispatchEvent(new Event("beforeunload", { cancelable: true }))'), true);
  await a.click("#plans");
  await a.click("#new-plan");
  await a.click(/^Stay here$/);
  assert.equal(await a.value("#name"), "Only in the run");
  assert.equal(await stored(a, plan.id), null);
  await a.click("#plans");
  await a.click("#new-plan");
  await a.click(/^Leave without saving$/);
  await until(async () => await a.value("#name") === "", "The new plan did not open");
  assert.equal(await stored(a, plan.id), null);
});

const hasRun = page => page.evaluate('Object.keys(sessionStorage).some(key => key.startsWith("runthrough:run"))');

scenario("Escape keeps an interrupted run until Start asks about it again", async open => {
  const tabs = await pair(open);
  const { a, plan } = tabs;
  await startWithFailedEdit(tabs);
  await a.go();
  await a.wait(/^Continue the run$/);
  await a.key("Escape");
  await a.click("#start-run");
  await until(async () => await a.visible("#ask-dialog") || await a.visible("#start-dialog"), "Start did not respond");
  assert.equal(await a.visible("#start-dialog"), false);
  await a.key("Escape");
  assert.equal(await hasRun(a), true);
  await a.click("#start-run");
  await a.click(/^Continue the run$/);
  await stopWithoutSaving(a);
  assert.equal((await stored(a, plan.id)).name, "Only in the run");
  assert.equal(await hasRun(a), false);
});

scenario("practising without recovery leaves an unreadable interrupted run intact", async open => {
  const tabs = await pair(open);
  const { a, plan } = tabs;
  await startWithFailedEdit(tabs);
  await a.go();
  await a.wait(/^Continue the run$/);
  await a.key("Escape");
  // Read the raw value without getItem. Writes and removals still work.
  const raw = () => a.evaluate('Object.entries(sessionStorage).find(([key]) => key.startsWith("runthrough:run:"))?.[1]');
  const original = await raw();
  assert.equal(JSON.parse(original).plan.name, "Only in the run");
  const restore = await blockReads(a, "run");
  await a.click("#start-run");
  await a.wait(/^Go back$/);
  assert.equal(await a.evaluate("document.activeElement.id"), "ask-safe");
  assert.equal(await a.text("#ask-safe"), "Go back");
  await a.click(/^Go back$/);
  assert.equal(await a.visible("#start-dialog"), false);
  assert.equal(await a.value("#name"), plan.name);
  assert.equal(await raw(), original);
  await a.click("#start-run");
  await a.click(/^Practise without recovery$/);
  await a.wait("#presenter");
  await a.key("Enter");
  await a.click(/^Pause$/);
  await a.wait(/^Continue$/);
  assert.equal(await raw(), original);
  await a.evaluate('dispatchEvent(new Event("pagehide"))');
  assert.equal(await raw(), original);
  await stopWithoutSaving(a);
  assert.equal(await raw(), original);
  await restore();
  await a.click("#start-run");
  await a.wait(/^Continue the run$/);
  assert.match(await a.text("#ask-text"), /Only in the run/);
});

scenario("a new run leaves unlinked and other projects' runs alone", async open => {
  const tabs = await pair(open);
  const { a } = tabs;
  await startWithFailedEdit(tabs);
  await reloadAsOlderRun(a);
  const older = await a.evaluate('sessionStorage.getItem("runthrough:run")');
  assert.equal(JSON.parse(older).plan.name, "Only in the run");
  await a.evaluate('sessionStorage.setItem("runthrough:run:other", sessionStorage.getItem("runthrough:run"))');
  await a.click(/example/i);
  await a.start();
  await stopWithoutSaving(a);
  assert.equal(await a.evaluate('sessionStorage.getItem("runthrough:run")'), older);
  assert.equal(await a.evaluate('sessionStorage.getItem("runthrough:run:other")'), older);
});

async function interruptFirstSave(open) {
  const a = controls(await open());
  await failNextPlanSave(a);
  await a.fill('[id^="title-"]', "Keep this on screen");
  const { path, plan } = await a.download();
  assert.equal(await stored(a, plan.id), null);
  await a.start();
  return { a, path, plan };
}

async function continueWithoutRestoring(a, plan) {
  await a.click(/^Continue the run$/);
  await a.wait(/^Continue$/);
  assert.equal(await stored(a, plan.id), null);
  await stopWithoutSaving(a);
  assert.equal(await stored(a, plan.id), null);
  assert.equal(await a.value('[id^="title-"]'), "Keep this on screen");
  assert.equal(await a.evaluate('!dispatchEvent(new Event("beforeunload", { cancelable: true }))'), true);
}

function pausedRunEntry(page) {
  return page.evaluate('Object.entries(sessionStorage).find(([key]) => key.startsWith("runthrough:run:"))');
}

// Chrome gives a duplicate tab a copy of the original tab's paused run.
async function duplicatePausedRun(a, b) {
  const paused = await pausedRunEntry(a);
  await b.evaluate(`sessionStorage.setItem(...${JSON.stringify(paused)})`);
  await b.go();
  return JSON.parse(paused[1]);
}

async function pausedPair(open, { stayPaused = false } = {}) {
  const tabs = await pair(open);
  const { a, b } = tabs;
  await a.start();
  await a.click(/^Pause$/);
  await a.go();
  const { runId } = await duplicatePausedRun(a, b);
  assert.ok(runId);
  for (const page of [a, b]) {
    await page.send("Page.bringToFront");
    await page.click(/^Continue the run$/);
    if (stayPaused) await page.wait(/^Continue$/);
    else await page.click(/^Continue$/);
  }
  return { ...tabs, runId };
}

scenario("a duplicate tab needs consent to save different notes for the same paused run", async open => {
  const tabs = await pausedPair(open);
  const { a, b, plan, runId } = tabs;
  await a.save("Show the graph");
  const { runs } = await stored(a, plan.id);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].id, runId);
  assert.equal(runs[0].note, "Show the graph");

  await b.finish();
  await b.fill("#note", "Explain the scale");
  await b.click(/^Save this run$/);
  await until(async () => await b.visible(/^Back to notes$/) || !await b.visible("#stage"), "Save did not respond");
  assert.equal(await b.visible(/^Back to notes$/), true, "The second save must offer a return to the notes");
  assert.equal(await b.visible(/^Save as another run$/), true, "The second save must ask before adding a run");
  assert.deepEqual((await stored(b, plan.id)).runs, runs);
  await b.click(/^Back to notes$/);
  await b.wait("#note");
  assert.equal(await b.evaluate("document.activeElement.id"), "note");
  assert.equal(await b.value("#note"), "Explain the scale");
  assert.deepEqual((await stored(b, plan.id)).runs, runs);

  await b.click(/^Save this run$/);
  await b.click(/^Save as another run$/);
  await checkRuns(tabs, ["Show the graph", "Explain the scale"]);
  const [first, second] = (await stored(b, plan.id)).runs;
  assert.deepEqual(first, runs[0]);
  assert.ok(second.id);
  assert.notEqual(second.id, runId);
});

async function saveGraphSeparately(tabs, runId, restoreReads) {
  const { a, b, plan } = tabs;
  const { runs } = await stored(b, plan.id);
  assert.deepEqual(runs.map(run => [run.id, run.note]), [[runId, "Graph B"]]);
  await a.click(/^Save this run$/);
  await until(async () => await a.visible(/^Back to notes$/) || !await a.visible("#stage"), "Save did not respond");
  assert.equal(await a.visible(/^Back to notes$/), true);
  assert.equal(await a.visible(/^Save as another run$/), true);
  if (restoreReads) await restoreReads(); // The conflict check itself must have attempted the read.
  assert.deepEqual((await stored(b, plan.id)).runs, runs);
  assert.equal(JSON.parse((await pausedRunEntry(a))[1]).note, "Graph A");
  await a.click(/^Save as another run$/);
  await checkRuns(tabs, ["Graph B", "Graph A"]);
  const [first, second] = (await stored(b, plan.id)).runs;
  assert.deepEqual(first, runs[0]);
  assert.ok(second.id);
  assert.notEqual(second.id, runId);
}

scenario("a failed save keeps the notes when a duplicate tab saves the paused run", async open => {
  const tabs = await pausedPair(open);
  const { a, b, plan, runId } = tabs;
  await a.finish();
  await a.fill("#note", "Graph A");
  await failNextPlanSave(a);
  await a.click(/^Save this run$/);
  await until(async () => await a.visible("#note") || !await a.visible("#stage"), "Save did not respond");
  assert.equal(await a.value("#note"), "Graph A");
  assert.match(await a.text("#finish-dialog"), /cannot save|could not save|not saved|try again/i);
  assert.equal(JSON.parse((await pausedRunEntry(a))[1]).note, "Graph A");
  assert.deepEqual((await stored(b, plan.id)).runs, []);

  await a.evaluate(`addEventListener("storage", event => {
    if (event.key === ${JSON.stringify("runthrough:plan:" + plan.id)} && event.newValue?.includes("Graph B")) window.sawGraph = true;
  })`);
  await b.save("Graph B");
  await a.send("Page.bringToFront");
  await until(() => a.evaluate("window.sawGraph"), "The duplicate tab's save did not reach the notes form");
  assert.equal(await a.value("#note"), "Graph A");
  await saveGraphSeparately(tabs, runId);
  await a.fill("#name", "Edited after retry");
  await a.go();
  assert.equal(await a.value("#name"), "Edited after retry");
  await checkRuns(tabs, ["Graph B", "Graph A"]);
});

scenario("a failed save can stay in this tab for export while the duplicate saves its own result", async open => {
  const tabs = await pausedPair(open);
  const { a, b, plan, runId } = tabs;
  await a.finish();
  await a.fill("#note", "Check the scale");
  await failNextPlanSave(a);
  await a.click(/^Save this run$/);
  await a.wait(/^Keep in this tab$/);
  assert.equal(await a.evaluate("document.activeElement.id"), "note");
  await a.click(/^Keep in this tab$/);
  await until(async () => !await a.visible("#stage"), "The local result stayed in the form");
  assert.match(await a.text("#message-text"), /cannot save your plan/);
  assert.equal(await a.evaluate('!dispatchEvent(new Event("beforeunload", { cancelable: true }))'), true);
  const exported = (await a.download()).plan;
  assert.deepEqual(exported.runs.map(run => run.note), ["Check the scale"]);
  assert.notEqual(exported.runs[0].id, runId);
  assert.deepEqual((await stored(b, plan.id)).runs, []);
  await b.save("Graph B");
  await checkRuns(tabs, ["Graph B", "Check the scale"]);
});

async function missedDuplicateSave(open) {
  const tabs = await pair(open, () => {
    addEventListener("storage", event => event.stopImmediatePropagation(), true);
  });
  const { a, b } = tabs;
  await a.start();
  await a.click(/^Pause$/);
  const { runId } = await duplicatePausedRun(a, b);
  await b.send("Page.bringToFront");
  await b.click(/^Continue the run$/);
  await b.click(/^Continue$/);
  await b.save("Graph B");

  await a.send("Page.bringToFront");
  await a.click(/^Continue$/);
  await a.finish();
  await a.fill("#note", "Graph A");
  return { ...tabs, runId };
}

scenario("the live original asks before saving when it missed the duplicate and one read fails", async open => {
  const tabs = await missedDuplicateSave(open);
  await saveGraphSeparately(tabs, tabs.runId, await blockReads(tabs.a, "plan", true));
});

scenario("the live original keeps its notes when it missed the duplicate and both reads fail", async open => {
  const tabs = await missedDuplicateSave(open);
  const { a, b, plan, runId } = tabs;
  const restore = await blockReads(a, "plan");
  await a.click(/^Save this run$/);
  await until(async () => await a.visible(/^Back to notes$/) || !await a.visible("#stage"), "Save did not respond");
  assert.equal(await a.text("#ask-title"), "This browser cannot check the saved runs");
  await a.click(/^Back to notes$/);
  await a.wait("#note");
  assert.equal(await a.value("#note"), "Graph A");
  assert.equal(JSON.parse((await pausedRunEntry(a))[1]).note, "Graph A");
  assert.deepEqual((await stored(b, plan.id)).runs.map(run => run.note), ["Graph B"]);
  await restore();
  await saveGraphSeparately(tabs, runId);
});

async function editNameAndReadCopy(writer, reader, id, name) {
  await writer.fill("#name", name);
  // The writing tab must save at once. The other tab can still see the previous copy.
  const written = await stored(writer, id);
  assert.equal(written.name, name);
  const copy = await until(async () => {
    const saved = await stored(reader, id);
    return saved?.name === name && saved;
  }, "The new plan name did not reach the other tab");
  assert.deepEqual(copy.runs, written.runs);
  return copy;
}

scenario("an identical finish counts once even if the duplicate cannot write the plan", async open => {
  // Advance both copies while paused so every step has exactly the same time.
  const tabs = await pausedPair(open, { stayPaused: true });
  const { a, b, plan, runId } = tabs;
  await a.save("Graph");
  const { runs } = await stored(a, plan.id);
  assert.deepEqual(runs.map(run => [run.id, run.note]), [[runId, "Graph"]]);
  await b.finish();
  await b.fill("#note", "Graph");
  await b.evaluate("window.originalSetItem = Storage.prototype.setItem");
  await failNextPlanSave(b);
  await b.click(/^Save this run$/);
  await until(async () => !await b.visible("#stage") || await b.visible(/^Keep in this tab$/), "Save did not respond");
  // A browser that skips the redundant write still has the failure armed.
  await b.evaluate("Storage.prototype.setItem = window.originalSetItem");
  if (await b.visible(/^Keep in this tab$/)) await b.click(/^Keep in this tab$/);
  await until(async () => !await b.visible("#stage"), "The duplicate stayed in the form");
  assert.deepEqual((await b.download()).plan.runs, runs);
  const saved = await editNameAndReadCopy(b, a, plan.id, "Edited after finishing");
  assert.deepEqual(saved.runs, runs);
});

async function keepAfterFailedSave(a, note) {
  await a.finish();
  await a.fill("#note", note);
  await failNextPlanSave(a);
  await a.click(/^Save this run$/);
  await a.click(/^Keep in this tab$/);
  await until(async () => !await a.visible("#stage"), "The kept result stayed in the form");
  return (await a.download()).plan.runs;
}

const resultContent = ({ note, presenter, outcome, seconds, steps, fingerprint }) =>
  ({ note, presenter, outcome, seconds, steps, fingerprint });

for (const editFirst of [false, true]) {
  scenario(`keeping a failed save${editFirst ? " and saving an edit" : ""} before the duplicate finishes counts the same run once`, async open => {
    const tabs = await pausedPair(open, { stayPaused: true });
    const { a, b, plan } = tabs;
    const note = "Same graph";
    const kept = await keepAfterFailedSave(a, note);
    assert.deepEqual(kept.map(run => run.note), [note]);
    assert.deepEqual((await stored(b, plan.id)).runs, []);

    if (editFirst) {
      const saved = await editNameAndReadCopy(a, b, plan.id, "Edited before the duplicate finished");
      assert.deepEqual(saved.runs.map(resultContent), kept.map(resultContent));
    }
    await b.save(note);

    async function checkOneRun() {
      await checkRuns(tabs, [note]);
      for (const page of [a, b]) {
        assert.equal(await page.evaluate('document.querySelector("#runs").childElementCount'), 1);
        assert.deepEqual((await page.download()).plan.runs.map(resultContent), kept.map(resultContent));
      }
      assert.deepEqual((await stored(a, plan.id)).runs.map(resultContent), kept.map(resultContent));
    }
    await checkOneRun();
    await editNameAndReadCopy(a, b, plan.id, "Edited after both finished");
    await checkOneRun();
  });
}

async function watchSavedRun(a, plan, runId) {
  await a.evaluate(`addEventListener("storage", event => {
    if (event.key !== ${JSON.stringify("runthrough:plan:" + plan.id)} || !event.newValue) return;
    const { runs, deletedRuns } = JSON.parse(event.newValue);
    if (runs.some(run => run.id === ${JSON.stringify(runId)})) window.sawSave = true;
    if (deletedRuns.includes(${JSON.stringify(runId)})) window.sawDeletion = true;
  })`);
}

async function deleteDuringSave(open, reads) {
  const { a, b, plan, runId } = await pausedPair(open, { stayPaused: true });
  const [kept] = await keepAfterFailedSave(a, "Same graph");
  await watchSavedRun(a, plan, runId);
  await a.click('.parts a[href="#practice"]');
  await a.click(/^Delete the run from /);
  await a.wait(/^Delete the run$/);
  const restore = reads === "normal" ? null : await blockReads(a, "plan");
  await b.save("Same graph");
  await until(() => a.evaluate("window.sawSave"), "The result did not arrive during the question");
  const saved = await stored(b, plan.id);
  assert.deepEqual(saved.runs.map(run => run.id), [runId]);
  assert.deepEqual(resultContent(saved.runs[0]), resultContent(kept));
  await a.send("Page.bringToFront");
  if (reads === "recover") await restore();
  await a.click(/^Delete the run$/);
  await until(async () => !await a.visible("#ask-dialog"), "The question stayed open");
  if (reads === "blocked") {
    await until(async () => (await a.text("#message-text"))?.includes("not deleted"), "No message about the blocked deletion");
    assert.deepEqual((await stored(b, plan.id)).runs, saved.runs);
    await restore();
    await a.click(/^Delete the run from /);
    await a.click(/^Delete the run$/);
  }
  await until(async () => await a.text("#message-text") === "Run deleted.", "The deletion was not confirmed");
  assert.deepEqual((await stored(a, plan.id)).runs, []);
  await until(async () => await b.evaluate('!document.querySelector("#runs").childElementCount'), "The other tab kept the run");
  await a.go();
  assert.deepEqual((await a.download()).plan.runs, []);
}

scenario("confirming a deletion removes the same result saved during the question", open => deleteDuringSave(open, "normal"));
scenario("confirming a deletion checks the result that arrived while reads were blocked", open => deleteDuringSave(open, "recover"));
scenario("confirming a deletion with storage still blocked keeps the run for retry", open => deleteDuringSave(open, "blocked"));

scenario("confirming a deletion leaves a plan deleted by another tab off the list", async open => {
  const { a, b, plan } = await pair(open);
  await a.start();
  await a.save("Original demo");
  await a.click('.parts a[href="#practice"]');
  await a.click(/^Delete the run from /);
  await a.wait(/^Delete the run$/);
  await b.click("#plans");
  await b.click(/^Delete: /);
  await until(async () => await stored(a, plan.id) === null, "The other tab did not delete the plan");
  await a.send("Page.bringToFront");
  await a.click(/^Delete the run$/);
  await until(async () => !await a.visible("#ask-dialog"), "The question stayed open");
  await until(async () => (await a.text("#message-text")).includes("run was not deleted"), "A missing plan needs an explanation");
  assert.equal(await stored(a, plan.id), null);
  assert.deepEqual((await a.download()).plan.runs.map(run => run.note), ["Original demo"]);
});

scenario("confirming a deletion works in memory when this browser has no storage", async open => {
  const a = controls(await open(() => {
    Object.defineProperty(window, "localStorage", { get() { throw Error("blocked"); } });
  }));
  await a.click(/example/i);
  await a.start();
  await a.finish();
  await a.fill("#note", "Only here");
  await a.click(/^Save this run$/);
  await a.click(/^Save as another run$/);
  await until(async () => !await a.visible("#stage"), "The local result stayed in the form");
  await a.click('.parts a[href="#practice"]');
  await a.click(/^Delete the run from /);
  await a.click(/^Delete the run$/);
  await until(async () => await a.evaluate('!document.querySelector("#runs").childElementCount'), "The run stayed on screen");
  assert.deepEqual((await a.download()).plan.runs, []);
});

scenario("deleting the only saved copy after both tabs kept the run clears both plans", async open => {
  const { a, b, plan } = await pausedPair(open, { stayPaused: true });
  const [first] = await keepAfterFailedSave(a, "Same graph");
  const [second] = await keepAfterFailedSave(b, "Same graph");
  assert.notEqual(first.id, second.id);
  assert.deepEqual(resultContent(first), resultContent(second));
  await a.start();
  await watchSavedRun(a, plan, second.id);
  await b.send("Page.bringToFront");
  await b.fill("#name", "Newer plan");
  await until(() => a.evaluate("window.sawSave"), "The saved copy did not arrive");
  await b.click('.parts a[href="#practice"]');
  await b.click(/^Delete the run from /);
  await b.click(/^Delete the run$/);
  await until(() => a.evaluate("window.sawDeletion"), "The deletion did not arrive");
  await a.send("Page.bringToFront");
  await stopWithoutSaving(a);
  const id = await a.evaluate('localStorage.getItem("runthrough:last")');
  assert.notEqual(id, plan.id);
  const original = await stored(a, plan.id);
  const separate = await stored(a, id);
  assert.deepEqual([original.name, original.runs], ["Newer plan", []]);
  assert.deepEqual([separate.name, separate.runs], [plan.name, []]);
});

async function deleteIdenticalCopy(open, { reload, blocked = false }) {
  const { a, b, plan, runId } = await pausedPair(open, { stayPaused: true });
  const [kept] = await keepAfterFailedSave(a, "Same graph");
  assert.equal(kept.keptFrom, runId);
  assert.notEqual(kept.id, runId);
  assert.deepEqual((await stored(b, plan.id)).runs, []);
  await a.start(); // The practising tab defers drawing the saved result.
  await watchSavedRun(a, plan, runId);
  const restore = blocked ? await blockReads(a, "plan") : null;
  if (reload && !blocked) await failNextPlanSave(a);
  await b.save("Same graph");
  await until(() => a.evaluate("window.sawSave"), "The saved result did not reach the first tab");
  const { runs } = await stored(b, plan.id);
  assert.deepEqual(runs.map(run => run.id), [runId]);
  assert.deepEqual(resultContent(runs[0]), resultContent(kept));
  await b.click('.parts a[href="#practice"]');
  await b.click(/^Delete the run from /);
  if (reload && !blocked) await failNextPlanSave(a);
  await b.click(/^Delete the run$/);
  await until(() => a.evaluate("window.sawDeletion"), "The deletion did not reach the first tab");
  assert.equal(await a.visible("#stage"), true);
  const saved = await stored(b, plan.id);
  assert.deepEqual(saved.runs, []);
  assert.equal(saved.deletedRuns.includes(kept.id), !reload && !blocked);

  await a.send("Page.bringToFront");
  if (restore) await restore();
  if (reload) {
    await a.go();
    await a.click(/^Continue the run$/);
    await a.wait(/^Continue$/);
  }
  await stopWithoutSaving(a);
  await a.fill("#name", "After rehearsal");
  await until(() => b.evaluate('document.querySelector("#name").value === "After rehearsal"'), "The last edit did not reach the second tab");
  for (const page of [a, b]) {
    assert.equal(await page.evaluate('document.querySelector("#runs").childElementCount'), 0);
  }
  await a.go();
  assert.equal(await a.value("#name"), "After rehearsal");
  assert.deepEqual((await a.download()).plan.runs, []);
}

scenario("a deleted rehearsal stays gone when the first tab still shows an identical kept copy",
  open => deleteIdenticalCopy(open, { reload: false }));
scenario("a deleted rehearsal stays gone after a reload when only the recovery copy can save",
  open => deleteIdenticalCopy(open, { reload: true }));
scenario("a deleted rehearsal stays gone after a reload when reads failed for the save and deletion",
  open => deleteIdenticalCopy(open, { reload: true, blocked: true }));

for (const deleted of [false, true]) {
  scenario(`keeping a failed save asks before adding a run after another tab ${deleted ? "deleted it" : "saved different notes"}`, async open => {
    const tabs = await pausedPair(open, { stayPaused: true });
    const { a, b, plan, runId } = tabs;
    await a.finish();
    await a.fill("#note", "Graph A");
    await failNextPlanSave(a);
    await a.click(/^Save this run$/);
    await a.wait(/^Keep in this tab$/);

    const note = deleted ? "Graph A" : "Graph B";
    await b.save(note);
    const { runs } = await stored(b, plan.id);
    assert.deepEqual(runs.map(run => [run.id, run.note]), [[runId, note]]);
    if (deleted) {
      await b.click('.parts a[href="#practice"]');
      await b.click(/^Delete the run from /);
      await b.click(/^Delete the run$/);
      await until(async () => (await stored(b, plan.id)).deletedRuns.includes(runId), "The run was not deleted");
    }

    await a.send("Page.bringToFront");
    await a.click(/^Keep in this tab$/);
    await until(async () => await a.visible(/^Back to notes$/) || !await a.visible("#stage"), "Keep did not respond");
    assert.equal(await a.visible(/^Keep as another run$/), true);
    assert.match(await a.text("#ask-title"), deleted ? /deleted/i : /different/i);
    await a.click(/^Back to notes$/);
    await a.wait("#note");
    assert.equal(await a.value("#note"), "Graph A");
    await a.wait(/^Keep in this tab$/);
    assert.deepEqual((await stored(b, plan.id)).runs, deleted ? [] : runs);

    await a.click(/^Keep in this tab$/);
    await a.click(/^Keep as another run$/);
    await until(async () => !await a.visible("#stage"), "The separate result stayed in the form");
    await a.fill("#name", "Edited after keeping a separate run");
    await checkRuns(tabs, deleted ? ["Graph A"] : ["Graph B", "Graph A"]);
    const saved = await stored(b, plan.id);
    assert.equal(saved.name, "Edited after keeping a separate run");
    const kept = saved.runs.find(run => run.note === "Graph A");
    assert.ok(kept.id);
    assert.notEqual(kept.id, runId);
    if (deleted) assert.ok(saved.deletedRuns.includes(runId));
    else assert.deepEqual(saved.runs.find(run => run.id === runId), runs[0]);
  });
}

scenario("a matching result from another tab during a failed save still counts once", async open => {
  const tabs = await pausedPair(open, { stayPaused: true });
  const { a, b, plan, runId } = tabs;
  await a.finish();
  await a.fill("#note", "Same graph");
  await failNextPlanSave(a);
  await a.click(/^Save this run$/);
  await a.wait(/^Keep in this tab$/);
  await b.save("Same graph");
  const { runs } = await stored(b, plan.id);
  assert.deepEqual(runs.map(run => [run.id, run.note]), [[runId, "Same graph"]]);
  await a.send("Page.bringToFront");
  await a.click(/^Keep in this tab$/);
  await until(async () => !await a.visible("#stage"), "The matching result stayed in the form");
  assert.match(await a.text("#message-text"), /another tab saved this run/i);
  assert.deepEqual((await a.download()).plan.runs, runs);
  await a.fill("#name", "After the other tab saved");
  assert.deepEqual((await stored(b, plan.id)).runs, runs);
});

scenario("simultaneous saves of a duplicated rehearsal keep one result and ask about the other", async open => {
  const tabs = await pausedPair(open);
  const { a, b, plan, runId } = tabs;
  await a.finish();
  await a.fill("#note", "Show the graph");
  await b.finish();
  await b.fill("#note", "Explain the scale");
  // Queue both saves behind the same lock. Chrome can defer a hidden tab's dialog close event.
  const lock = JSON.stringify("runthrough:finish:" + plan.id);
  await b.evaluate(`void navigator.locks.request(${lock}, () => new Promise(resolve => { window.unlock = resolve; }))`);
  await until(() => b.evaluate("typeof window.unlock === 'function'"), "Missing test lock");
  for (const [i, page] of [a, b].entries()) {
    await page.send("Page.bringToFront");
    await page.click(/^Save this run$/);
    await until(() => page.evaluate(`navigator.locks.query().then(q => q.pending.filter(l => l.name === ${lock}).length === ${i + 1})`),
      "Save did not wait for the preceding write");
  }
  await b.evaluate("window.unlock()");
  const other = await until(async () => {
    for (const page of [a, b]) if (await page.visible(/^Save as another run$/)) return page;
  }, "The second tab did not ask before saving");
  const { runs } = await stored(other, plan.id);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].id, runId);
  await other.send("Page.bringToFront");
  await other.click(/^Save as another run$/);
  await checkRuns(tabs, ["Show the graph", "Explain the scale"]);
});

for (const kept of [false, true]) {
  scenario("a duplicate tab asks before saving a rehearsal deleted in the other tab" +
    (kept ? " after keeping a failed save" : ""), async open => {
    const { a, b, plan, runId } = await pausedPair(open, { stayPaused: kept });
    const note = "Check the graph";
    if (kept) {
      await a.finish();
      await a.fill("#note", note);
      await failNextPlanSave(a);
      await a.click(/^Save this run$/);
      await a.wait(/^Keep in this tab$/);
      await a.click(/^Keep in this tab$/);
      await until(async () => !await a.visible("#stage"), "The kept result stayed in the form");
      assert.deepEqual((await stored(b, plan.id)).runs, []);
      await a.fill("#name", "Saved before deleting the kept result");
    } else {
      await a.save(note);
    }
    const saved = await stored(a, plan.id);
    assert.deepEqual(saved.runs.map(run => run.note), [note]);
    const deletedId = saved.runs[0].id;
    assert.ok(deletedId);
    if (!kept) assert.equal(deletedId, runId);
    await a.click('.parts a[href="#practice"]');
    await a.click(/^Delete the run from /);
    await a.click(/^Delete the run$/);
    await until(async () => (await stored(a, plan.id)).deletedRuns.includes(deletedId), "The run was not deleted");
    await b.finish();
    await b.fill("#note", note);
    await b.click(/^Save this run$/);
    await b.wait(/^Back to notes$/);
    assert.match(await b.text("#ask-title"), /deleted/);
    assert.deepEqual((await stored(b, plan.id)).runs, []);
    await b.click(/^Save as another run$/);
    await until(async () => !await b.visible("#stage"), "The second save did not finish");
    const { runs, deletedRuns } = await stored(b, plan.id);
    assert.deepEqual(runs.map(run => run.note), [note]);
    assert.notEqual(runs[0].id, deletedId);
    assert.ok(deletedRuns.includes(deletedId));
  });
}

scenario("a blocked check of a resumed run keeps the notes until a retry", async open => {
  const { a, plan } = await pair(open);
  await a.start();
  await a.click(/^Pause$/);
  await a.go();
  await a.click(/^Continue the run$/);
  await a.click(/^Continue$/);
  await a.finish();
  await a.fill("#note", "Check the graph");
  const restore = await blockReads(a, "plan");
  await a.click(/^Save this run$/);
  await a.wait(/^Back to notes$/);
  await restore();
  await a.key("Escape");
  await a.wait("#note");
  assert.equal(await a.value("#note"), "Check the graph");
  assert.equal((await stored(a, plan.id)).runs.length, 0);
  await a.click(/^Save this run$/);
  await until(async () => !await a.visible("#stage"), "The retry did not finish");
  assert.deepEqual((await stored(a, plan.id)).runs.map(run => run.note), ["Check the graph"]);
});

for (const duplicate of [true, false]) {
  scenario(`a first save and deletion in ${duplicate ? "a duplicate tab" : "a file import"} while Continue is open stay deleted`, async open => {
    const { a, path, plan } = await interruptFirstSave(open);
    await a.go();
    await a.wait(/^Continue the run$/);
    assert.equal(await stored(a, plan.id), null);
    const b = controls(await open());
    const restore = duplicate ? null : await blockReads(a, "run", true);
    if (duplicate) {
      const paused = await duplicatePausedRun(a, b);
      assert.equal(paused.hadCopy, false);
      await b.click(/^Continue the run$/);
      await b.wait(/^Continue$/);
      await stopWithoutSaving(b);
    } else {
      await b.upload(path);
      await until(() => a.evaluate("window.blockedRead"), "The first save did not reach the recovery question");
      await restore(); // The first attempt to record the save failed. The deletion must retry it.
    }
    assert.equal((await stored(b, plan.id)).steps[0].title, "Keep this on screen");
    await b.click("#plans");
    await b.click(/^Delete: /);
    assert.equal(await stored(b, plan.id), null);
    await a.send("Page.bringToFront");
    if (!duplicate) {
      await a.go(); // A second reload must not forget the deletion.
      await a.wait(/^Continue the run$/);
    }
    await continueWithoutRestoring(a, plan);
  });
}

async function importAndDelete(page, path, plan) {
  assert.equal(await stored(page, plan.id), null);
  await page.upload(path);
  assert.equal((await stored(page, plan.id)).steps[0].title, "Keep this on screen");
  await page.click("#plans");
  await page.click(/^Delete: Untitled plan$/);
  assert.equal(await stored(page, plan.id), null);
}

async function switchProjectAndDelete(open, blocked) {
  const { a, path, plan } = await interruptFirstSave(open);
  await a.click(/^Pause$/);
  // Give the next page a different project key before its modules run. Its team has no board yet.
  const { identifier } = await a.send("Page.addScriptToEvaluateOnNewDocument", { source: `{
    document.addEventListener("readystatechange", () => {
      document.querySelector('meta[name="runthrough-team"]').content = "beta";
    }, { once: true });
    const real = window.fetch;
    window.fetch = (path, options) => String(path).startsWith("/api/team")
      ? Promise.resolve(Response.json({ ok: true, team: null, me: "", repository: "", folder: "beta" }))
      : real(path, options);
  }` });
  await a.go();
  await a.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  assert.equal(await a.evaluate(`document.querySelector('meta[name="runthrough-team"]').content`), "beta");
  assert.equal(await a.visible("#ask-dialog"), false);
  const paused = JSON.parse((await pausedRunEntry(a))[1]);
  assert.equal(paused.planId, plan.id);
  assert.equal(paused.hadCopy, false);
  const restore = blocked ? await blockReads(a, "run", true) : null;
  await importAndDelete(a, path, plan);
  if (restore) await restore();
  await a.go();
  await continueWithoutRestoring(a, plan);
}

scenario("Continue respects a file imported and deleted in another project on the same port",
  open => switchProjectAndDelete(open, false));
scenario("Continue respects a deletion in another project after one blocked read of the paused run",
  open => switchProjectAndDelete(open, true));

for (const cancel of [false, true]) {
  scenario("Continue respects a file imported and deleted in the same tab after " + (cancel ? "cancelling Start" : "Escape"), async open => {
    const { a, path, plan } = await interruptFirstSave(open);
    await a.go();
    await a.wait(/^Continue the run$/);
    await a.key("Escape");
    await until(async () => !await a.visible("#ask-dialog"), "Escape did not close the recovery question");
    if (cancel) {
      await a.fill("#name", "Another plan");
      await a.fill('[id^="title-"]', "A different demo");
      const restore = await blockReads(a, "run");
      await a.click("#start-run");
      await a.click(/^Practise without recovery$/);
      await a.wait("#presenter");
      await a.key("Escape");
      await restore();
    }
    await importAndDelete(a, path, plan);
    await a.go();
    await continueWithoutRestoring(a, plan);
  });
}

scenario("Continue respects a file imported and deleted in another tab after a blocked startup read", async open => {
  const { a, path, plan } = await interruptFirstSave(open);
  const { identifier } = await a.send("Page.addScriptToEvaluateOnNewDocument", { source: `{
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (this === sessionStorage && key.startsWith("runthrough:run:")) {
        Storage.prototype.getItem = get;
        window.blockedRead = true;
        throw new DOMException("Blocked", "SecurityError");
      }
      return get.call(this, key);
    };
  }` });
  await a.go();
  await a.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  assert.equal(await a.evaluate("window.blockedRead"), true);
  assert.equal(await a.visible("#ask-dialog"), false);
  assert.equal(await hasRun(a), true);
  await a.evaluate(`addEventListener("storage", event => {
    if (event.key === ${JSON.stringify("runthrough:plan:" + plan.id)} && event.newValue === null) window.sawDeletion = true;
  })`);
  await importAndDelete(controls(await open()), path, plan);
  await a.send("Page.bringToFront");
  await until(() => a.evaluate("window.sawDeletion"), "The original tab did not receive the deletion");
  await a.go();
  await continueWithoutRestoring(a, plan);
});

scenario("a run without recovery cannot undo a deletion or replace the paused rehearsal", async open => {
  const { a, path, plan } = await interruptFirstSave(open);
  await a.go();
  await a.wait(/^Continue the run$/);
  await a.key("Escape");
  await a.fill("#name", "Another plan");
  await a.fill('[id^="title-"]', "A different demo");
  const paused = () => a.evaluate('JSON.parse(Object.entries(sessionStorage).find(([key]) => key.startsWith("runthrough:run:"))[1])');
  const original = await paused();
  const restore = await blockReads(a, "run");
  await a.click("#start-run");
  await a.click(/^Practise without recovery$/);
  await a.wait("#presenter");
  await a.key("Enter");
  await a.wait(/^Pause$/);
  await restore();
  await importAndDelete(controls(await open()), path, plan);
  await a.send("Page.bringToFront");
  await a.go();
  await a.wait(/^Continue the run$/);
  assert.deepEqual(await paused(), { ...original, hadCopy: true });
  await continueWithoutRestoring(a, plan);
});

scenario("a failed first save can retry when the interrupted run continues", async open => {
  const a = controls(await open());
  await failNextPlanSave(a);
  await a.fill('[id^="title-"]', "Turn on the light");
  await a.start();
  await a.go();
  await a.click(/^Continue the run$/);
  await a.wait(/^Continue$/);
  const id = await a.evaluate('localStorage.getItem("runthrough:last")');
  assert.equal((await stored(a, id)).steps[0].title, "Turn on the light");
  await stopWithoutSaving(a);
  assert.equal(await a.evaluate('!dispatchEvent(new Event("beforeunload", { cancelable: true }))'), false);
  const b = controls(await open()); // The new tab has no session copy to rely on.
  assert.equal(await b.value('[id^="title-"]'), "Turn on the light");
});

scenario("an older run with a plan already missing waits for an edit to restore it", async open => {
  const tabs = await pair(open);
  const { a, b, plan } = tabs;
  await startWithFailedEdit(tabs);
  await reloadAsOlderRun(a);
  await b.click("#plans");
  await b.click(/^Delete: /);
  await until(async () => !await stored(a, plan.id), "The other tab did not delete the plan");
  await a.send("Page.bringToFront");
  await a.click("#plans");
  await a.click("#older-run");
  await a.click(/^Continue the run$/);
  await a.wait(/^Continue$/);
  assert.equal(await stored(a, plan.id), null);
  await stopWithoutSaving(a);
  assert.equal(await stored(a, plan.id), null);
  assert.equal(await a.value("#name"), "Only in the run");
  assert.equal(await a.evaluate('!dispatchEvent(new Event("beforeunload", { cancelable: true }))'), true);
  await a.fill("#name", "Keep this recovered plan");
  assert.equal((await stored(a, plan.id)).name, "Keep this recovered plan");
});

for (const reload of [false, true]) for (const save of [false, true]) {
  scenario(`${save ? "saving" : "stopping"} a ${reload ? "recovered" : "live"} run keeps a conflicting failed edit in a separate plan`, async open => {
    const tabs = await pair(open);
    const { a, b, plan } = tabs;
    await startWithFailedEdit(tabs);
    if (reload) {
      await a.go();
      await a.wait(/^Continue the run$/);
    }
    const newer = await editNameAndReadCopy(b, a, plan.id, "Newer text");
    await a.send("Page.bringToFront");
    if (reload) await a.click(/^Continue the run$/);
    if (save) {
      if (reload) {
        await a.wait(/^Continue$/);
        await a.go(); // A second interruption must still remember the failed edit.
        await a.click(/^Continue the run$/);
        await a.wait(/^Continue$/); // Wait for the dialog's close event before sending timer keys.
      }
      await a.save("Keep this practice");
    } else {
      await stopWithoutSaving(a);
    }
    assert.deepEqual(await stored(a, plan.id), newer);
    assert.equal(await a.value("#name"), "Only in the run");
    const copy = await a.evaluate('localStorage.getItem("runthrough:last")');
    assert.notEqual(copy, plan.id);
    assert.deepEqual((await stored(a, copy)).runs.map(run => run.note), save ? ["Keep this practice"] : []);
    assert.match(await a.text("#message-text"), /separate plan/);
    await a.go();
    assert.equal(await a.value("#name"), "Only in the run");
    assert.deepEqual(await stored(a, plan.id), newer);
  });
}

for (const edit of [false, true]) {
  scenario(`${edit ? "editing a step" : "opening a new plan"} after a blocked read at Stop keeps both plans`, async open => {
    const tabs = await pair(open);
    const { a, b, plan } = tabs;
    await startWithFailedEdit(tabs);
    await b.fill("#name", "Newer text");
    const newer = await stored(b, plan.id);
    assert.equal(newer.name, "Newer text");
    await a.send("Page.bringToFront");
    const restore = await blockReads(a, "plan");
    await stopWithoutSaving(a);
    assert.equal(await a.value("#name"), "Only in the run");
    await restore();
    if (edit) {
      await a.fill('[id^="title-"]', "Edited after Stop");
    } else {
      await a.click("#plans");
      await a.click("#new-plan");
      await until(async () => await a.value("#name") === "", "The new plan did not open");
    }
    assert.deepEqual(await stored(b, plan.id), newer);
    const copy = await a.evaluate('localStorage.getItem("runthrough:last")');
    assert.notEqual(copy, plan.id);
    const saved = await stored(a, copy);
    assert.equal(saved.name, "Only in the run");
    assert.equal(saved.steps[0].title, edit ? "Edited after Stop" : plan.steps[0].title);
  });
}

scenario("undoing a deletion after Stop keeps the recovered edit and the restored plan", async open => {
  const tabs = await pair(open);
  const { a, b, plan } = tabs;
  await startWithFailedEdit(tabs);
  await a.go();
  await a.wait(/^Continue the run$/);
  const newer = await editNameAndReadCopy(b, a, plan.id, "Newer text");
  await deleteDuringRecovery(tabs);
  assert.equal(await a.value("#name"), "Only in the run");
  await b.send("Page.bringToFront");
  await b.click(/^Undo$/i);
  await until(async () => (await stored(a, plan.id))?.name === "Newer text", "Undo did not restore the other tab");
  await a.send("Page.bringToFront");
  await until(async () => await a.value("#name") !== "Only in the run" || /separate plan/.test(await a.text("#message-text")), "The restored plan did not reach the first tab");
  assert.equal(await a.value("#name"), "Only in the run");
  const copy = await a.evaluate('localStorage.getItem("runthrough:last")');
  assert.notEqual(copy, plan.id);
  assert.equal((await stored(a, copy)).name, "Only in the run");
  assert.deepEqual(await stored(a, plan.id), newer);
  await a.go();
  assert.equal(await a.value("#name"), "Only in the run");
});

scenario("throwing away the run keeps a failed edit to the open plan", async open => {
  const tabs = await pair(open);
  const { a, plan } = tabs;
  await startWithFailedEdit(tabs);
  await a.go();
  await a.click(/^Throw it away$/);
  await until(async () => !await hasRun(a), "The run was not discarded");
  assert.equal(await a.value("#name"), "Only in the run");
  const saved = await stored(a, plan.id);
  assert.equal(saved.name, "Only in the run");
  assert.deepEqual(saved.runs, []);
  await a.go();
  assert.equal(await a.value("#name"), "Only in the run");
  assert.equal(await a.visible("#ask-dialog"), false);
});

scenario("throwing away the run asks if the plan still cannot be saved", async open => {
  const tabs = await pair(open);
  const { a, plan } = tabs;
  await startWithFailedEdit(tabs);
  await a.go();
  await failNextPlanSave(a);
  await a.click(/^Throw it away$/);
  await a.click(/^Cancel$/);
  await a.wait(/^Continue the run$/);
  assert.equal(await hasRun(a), true);
  assert.equal((await stored(a, plan.id)).name, plan.name);
  await a.click(/^Throw it away$/);
  await until(async () => !await hasRun(a), "Discard did not retry the save");
  assert.equal((await stored(a, plan.id)).name, "Only in the run");
});

scenario("throwing away the only copy asks first and never brings back a deleted plan", async open => {
  const tabs = await pair(open);
  const { a, plan } = tabs;
  await startWithFailedEdit(tabs);
  await a.go();
  await deleteDuringQuestion(tabs);
  await a.click(/^Throw it away$/);
  await until(async () => await a.visible(/^Cancel$/) || !await hasRun(a), "No decision about the edit");
  assert.equal(await hasRun(a), true);
  assert.match(await a.text("#ask-text"), /plan changes/);
  assert.equal(await a.evaluate("document.activeElement.id"), "ask-safe");
  assert.equal(await a.text("#ask-safe"), "Cancel");
  await a.click(/^Cancel$/);
  await a.wait(/^Continue the run$/);
  assert.equal(await hasRun(a), true);
  assert.equal(await stored(a, plan.id), null);
  await a.click(/^Throw it away$/);
  await a.click(/^Discard run and changes$/);
  await until(async () => !await hasRun(a), "The confirmed discard did not finish");
  assert.equal(await stored(a, plan.id), null);
});

scenario("throwing away a run cannot replace newer text with a failed edit", async open => {
  const tabs = await pair(open);
  const { a, b, plan } = tabs;
  await startWithFailedEdit(tabs);
  await a.go();
  await a.wait(/^Continue the run$/);
  await b.fill("#name", "Newer text");
  await a.send("Page.bringToFront");
  await a.click(/^Throw it away$/);
  await a.wait(/^Discard run and changes$/);
  await a.key("Escape");
  await a.wait(/^Continue the run$/);
  assert.equal(await hasRun(a), true);
  assert.equal((await stored(a, plan.id)).name, "Newer text");
});

scenario("throwing away an older run asks before discarding possible changes to another plan", async open => {
  const tabs = await pair(open);
  const { a, plan } = tabs;
  await startWithFailedEdit(tabs);
  await reloadAsOlderRun(a);
  await a.fill("#name", "Other plan");
  await a.click("#plans");
  await a.click("#older-run");
  await a.click(/^Throw it away$/);
  await a.wait(/^Discard run and changes$/);
  assert.match(await a.text("#ask-text"), /may hold the only copy/);
  await a.click(/^Cancel$/);
  await a.wait(/^Continue the run$/);
  assert.equal(await hasRun(a), true);
  assert.equal(await a.value("#name"), "Other plan");
  assert.equal((await stored(a, plan.id)).name, plan.name);
});

scenario("Undo for a deleted plan asks before leaving an unsaved edit from an older run", async open => {
  const tabs = await pair(open);
  const { a, plan } = tabs;
  await startWithFailedEdit(tabs);
  await reloadAsOlderRun(a);
  await a.fill("#name", "Plan A");
  const id = await a.evaluate('localStorage.getItem("runthrough:last")');
  assert.notEqual(id, plan.id);
  await a.click("#plans");
  await a.click(/^Delete: Plan A$/);
  assert.equal(await stored(a, id), null);
  await a.click("#plans");
  await a.click("#older-run");
  await deleteDuringRecovery(tabs);
  assert.equal(await a.value("#name"), "Only in the run");
  await a.click("#undo");
  await until(async () => await a.visible(/^Stay here$/) || await a.value("#name") === "Plan A", "Undo did not respond");
  assert.equal(await a.value("#name"), "Only in the run");
  await a.click(/^Stay here$/);
  await until(async () => !await a.visible("#ask-dialog"), "Stay here did not close the question");
  assert.equal(await stored(a, id), null);
  assert.equal(await stored(a, plan.id), null);
  assert.equal(await a.evaluate('!dispatchEvent(new Event("beforeunload", { cancelable: true }))'), true);
  await a.click("#undo");
  await a.click(/^Leave without saving$/);
  await until(async () => await a.value("#name") === "Plan A", "Undo did not reopen Plan A");
  assert.equal((await stored(a, id)).name, "Plan A");
  assert.equal(await stored(a, plan.id), null);
});

// Both tabs type at the same time, in different fields. Some are in the same part of the plan, such as one step. A simple list of what must survive is enough.
scenario("random edits in two tabs all survive, on the screens and after a reload", async open => {
  const { a, b } = await pair(open);
  const parts = ["#name", "#moment", "#backup-trigger", "#backup-action", '[id^="title-"]', '[id^="owner-"]', "#limit"];
  const expected = {};
  let seed = 4242;
  const random = count => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * count);
  };
  const values = page => page.evaluate(`${JSON.stringify(parts)}.map(part => document.querySelector(part).value)`);
  const isShown = shown => parts.every((part, i) => !(part in expected) || shown[i] === expected[part]);
  for (let round = 0; round < 40; round++) {
    const one = random(parts.length);
    const two = (one + 1 + random(parts.length - 1)) % parts.length;
    for (const i of [one, two]) expected[parts[i]] = parts[i] === "#limit" ? String(1 + random(9)) : `Text ${round}.${i}`;
    await Promise.all([a.fill(parts[one], expected[parts[one]]), b.fill(parts[two], expected[parts[two]])]);
    await until(async () => isShown(await values(a)) && isShown(await values(b)), "An edit disappeared in round " + round);
  }
  await b.go();
  assert.ok(isShown(await values(b)), "An edit was not saved");
});
