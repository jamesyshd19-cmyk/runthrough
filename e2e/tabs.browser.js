import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { scenario, until } from "./browser.js";
import { controls } from "./controls.js";

async function pair(open) {
  const a = controls(await open());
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

scenario("continuing and stopping a run leaves a deleted plan off the list until an edit", async open => {
  const { a, b, plan } = await pair(open);
  await a.start();
  await a.go();
  await a.wait(/^Continue the run$/);
  await b.click("#plans");
  await b.click(/^Delete: /);
  await until(async () => await stored(a, plan.id) === null, "The other tab did not delete the plan");
  await a.click(/^Continue the run$/);
  await a.wait(/^Continue$/);
  assert.equal(await stored(a, plan.id), null);
  await a.click(/^Stop$/);
  await a.click(/^Stop without saving$/);
  await a.wait("#message");
  assert.match(await a.text("#message-text"), /deleted this plan/);
  assert.equal(await stored(a, plan.id), null);
  await a.fill("#name", "Keep this plan");
  assert.equal((await stored(a, plan.id)).name, "Keep this plan");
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
