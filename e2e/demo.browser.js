import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { scenario, until } from "./browser.js";
import { controls, delayedCopy } from "./controls.js";

scenario("typing a title keeps the timeline in place and editing the speaker updates it", async open => {
  const p = controls(await open());
  await p.fill('[id^="owner-"]', "Ana");
  await p.evaluate('window.firstBlock = document.querySelector("#timeline .block"); true');
  await p.fill("#name", "Garden");
  await p.fill('[id^="title-"]', "Open the map");
  assert.ok(await p.evaluate('window.firstBlock === document.querySelector("#timeline .block")'));
  await p.fill('[id^="owner-"]', "Jo");
  assert.equal(await p.evaluate('document.querySelector("#timeline b").title'), "Jo");
  await p.click("#add-step");
  assert.equal(await p.evaluate('document.querySelectorAll("#timeline .block").length'), 2);
});

scenario("plan, rehearse the backup by keyboard, get ready and change the demo", async open => {
  const p = controls(await open(() => {
    // Advance the practice clock without waiting for a real 30-second step.
    const now = performance.now.bind(performance);
    window.elapsed = 0;
    performance.now = () => now() + window.elapsed;
  }));
  await p.fill("#name", "Garden");
  await p.fill("#moment", "Show the dry soil alert");
  await p.fill('[id^="title-"]', "Disconnect the sensor");
  await p.fill('[id^="owner-"]', "Alex");
  await p.fill("#backup-trigger", "No alert");
  await p.fill("#backup-action", "Play the recording");
  await p.start();
  await p.key("p");
  await p.wait(/^Continue/i);
  assert.match(await p.evaluate('document.getElementById("stage-announce").textContent'), /Paused/);
  await p.key("p");
  assert.match(await p.evaluate('document.getElementById("stage-announce").textContent'), /clock is running/);
  assert.match(await p.text("#stage-trigger"), /when: No alert/);
  await p.key("b");
  assert.match(await p.text("body"), /Play the recording/);
  await p.evaluate("window.elapsed += 12000"); // A backup practice of a few seconds does not count.
  await p.finish();
  // The app asked for backup practice, so that is the answer it suggests.
  assert.equal(await p.evaluate('document.querySelector("[value=drill]").checked'), true);
  // The form says what each answer means for the checks.
  assert.match(await p.text("#finish-result"), /counts as backup practice\.$/);
  await p.click('[name="outcome"][value="worked"]');
  assert.match(await p.text("#finish-result"), /^Too short to count/);
  await p.click('[name="outcome"][value="broke"]');
  assert.match(await p.text("#finish-result"), /start again/);
  await p.click('[name="outcome"][value="drill"]');
  await p.save("Backup ready");
  for (const note of ["First", "Second"]) {
    assert.match(await p.text("#verdict"), /good run/i);
    await p.start();
    await p.evaluate("window.elapsed += 30000");
    await p.finish();
    assert.match(await p.text("#finish-result"), /^This is a good run, with 2:\d\d to spare/);
    await p.save(note);
    if (note === "First") assert.match(await p.evaluate('document.getElementById("checks").textContent'), /1 of 2 good runs/);
  }
  assert.match(await p.text("#verdict"), /^ready/i);
  // A ready demo without questions has one thing left: the judges' questions.
  await p.click("#fix");
  await p.click("#add-common-questions");
  assert.equal(await p.visible("#fix"), false);
  await p.click(/^Demo/i);
  await p.fill("#moment", "Show the watering history");
  assert.match(await p.text("#verdict"), /Practise the backup/i);
  await p.click(/^Practice/i);
  await p.wait("#runs");
  assert.match(await p.text("#runs"), /Second/);
});

/** A demo with one backup practice and two good runs. The clock jumps, so nobody waits for the steps. */
async function openReady(open) {
  const p = controls(await open(() => {
    const now = performance.now.bind(performance);
    window.elapsed = 0;
    performance.now = () => now() + window.elapsed;
  }));
  const texts = { "#name": "Garden", "#moment": "Show the dry soil alrt", '[id^="title-"]': "Disconnect the sensor", '[id^="owner-"]': "Alex", "#backup-trigger": "No alert", "#backup-action": "Play the recording" };
  for (const [field, text] of Object.entries(texts)) await p.fill(field, text);
  for (const isBackup of [true, false, false]) {
    await p.start();
    if (isBackup) await p.key("b");
    await p.evaluate("window.elapsed += 30000");
    await p.save("");
  }
  assert.match(await p.text("#verdict"), /^Ready/);
  return p;
}
const KEEP = /^Only fixed the wording\? Keep your earlier runs$/;

scenario("after a corrected word, the team can keep its runs by keyboard, and undo it", async open => {
  const p = await openReady(open);
  await p.fill("#moment", "Show the dry soil alert");
  assert.match(await p.text("#verdict"), /Practise the backup/);
  assert.match(await p.text("#start-hint"), /The demo changed/);
  await p.wait(KEEP);
  const focus = () => p.evaluate("document.activeElement.id || document.activeElement.innerText");
  const openWindow = async () => {
    await p.evaluate('document.querySelector("#keep-runs").focus()');
    await p.key("Enter");
    await p.wait("#keep-dialog");
  };
  await openWindow();
  assert.match(await p.text("#keep-dialog"), /Did you only fix the wording\? The demo must work the same way\.\s+The goal\s+Before\s+Show the dry soil alrt\s+Now\s+Show the dry soil alert\s/);
  // The first button is the one that changes nothing.
  assert.equal(await focus(), "No, practise again");
  await p.key("Enter");
  await until(async () => !await p.visible("#keep-dialog"), "The window stayed open");
  assert.match(await p.text("#verdict"), /Practise the backup/);
  assert.equal(await focus(), "keep-runs");
  await openWindow();
  await p.click(/^Keep my runs$/);
  await until(async () => /^Ready/.test(await p.text("#verdict")), "The runs did not count");
  assert.match(await p.text("#proof"), /^Last two good runs\s+0:3\d\s+0:3\d\s+Both runs kept\. Limit 3:00\.$/);
  assert.equal(await p.text("#message-text"), "Runs kept. You said that only the words changed.");
  assert.equal(await p.visible(KEEP), false);
  assert.equal(await focus(), "start-run");
  await p.click(/^Undo$/);
  assert.match(await p.text("#verdict"), /Practise the backup/);
  await p.wait(KEEP);
  await p.click(/^Undo$/);
  await p.go();
  assert.match(await p.text("#verdict"), /^Ready/);
  // Another person is more than another word.
  await p.fill('[id^="owner-"]', "Ben");
  assert.match(await p.text("#verdict"), /Practise the backup/);
  assert.equal(await p.visible(KEEP), false);
});

scenario("the offer to keep the runs follows another tab, and its window closes", async open => {
  const a = await openReady(open);
  const b = controls(await open());
  await a.fill("#moment", "Show the dry soil alert");
  await b.wait(KEEP);
  await a.send("Page.bringToFront");
  await a.click(KEEP);
  await a.wait("#keep-dialog");
  await b.fill('[id^="title-"]', "Unplug the sensor");
  await until(async () => !await a.visible("#keep-dialog"), "The window kept the old words");
  await a.click(KEEP);
  assert.match(await a.text("#keep-words"), /alert[^]*Step 1[^]*Disconnect the sensor[^]*Unplug the sensor/);
  await b.fill("#backup-action", "Show pictures");
  await until(async () => !await a.visible("#keep-dialog") && !await a.visible(KEEP), "The offer stayed after a real change");
  await b.fill("#backup-action", "Play the recording");
  await b.send("Page.bringToFront"); // A window in a hidden tab does not say that it closed.
  await b.click(KEEP);
  await b.click(/^Keep my runs$/);
  await until(async () => /^Ready/.test(await a.text("#verdict")), "The decision did not reach the other tab");
  await b.click('.parts a[href="#practice"]');
  await b.wait("#compare-text");
  const source = await b.text("#compare-text");
  assert.match(source, /^The average uses the last 2 full runs that worked for this plan \(0:3\d and 0:3\d\)\./);
  assert.doesNotMatch(source, /since the last change/);
});

scenario("a run that broke after a few seconds is too short, and still ends the row of good runs", async open => {
  const p = controls(await open());
  await p.fill('[id^="title-"]', "Disconnect the sensor");
  await p.start();
  await p.key("b");
  await p.finish();
  await p.click('[name="outcome"][value="broke"]');
  assert.match(await p.text("#finish-result"), /^Too short to count: backup practice takes at least 10 seconds\. Your two good runs in a row start again\.$/);
});

scenario("an empty part says what it is for and has one strong button", async open => {
  const p = controls(await open());
  const strong = view => p.evaluate(`[...document.querySelectorAll("#view-${view} .primary")].filter(button => button.checkVisibility()).map(button => button.innerText)`);
  const firstOf = view => p.evaluate(`document.querySelector("#view-${view} .actions button").innerText`);
  const go = view => p.click(`.parts a[href="#${view}"]`);
  await go("practice");
  assert.match(await p.text("#view-practice"), /^How a run works[^]*out loud[^]*who speaks[^]*what to do next\.$/);
  assert.equal(await p.visible("#all-runs"), false);
  assert.deepEqual(await strong("practice"), []); // The page has its one strong button above.
  assert.deepEqual(await p.evaluate('[...document.querySelectorAll("#planner .primary")].filter(button => button.checkVisibility()).map(button => button.innerText)'), ["Write the goal"]);
  await go("questions");
  assert.match(await p.text("#questions-text"), /who answers/);
  assert.deepEqual(await strong("questions"), ["Add common questions"]);
  assert.equal(await firstOf("questions"), "Add common questions");
  // With questions on the list, to practise them is the strong button, and one new question comes first.
  await p.click(/^Add a question$/);
  await p.fill('[id^="question-"]:is(textarea)', "What does it cost?");
  assert.equal(await p.text("#questions-text"), "0 of 1 has an answer.");
  await p.fill('#questions-list [id^="answer-"]', "Five dollars");
  assert.equal(await p.text("#questions-text"), "1 of 1 has an answer.");
  assert.deepEqual(await strong("questions"), ["Practise the questions"]);
  assert.equal(await firstOf("questions"), "Add a question");
  await go("submission");
  assert.deepEqual(await strong("submission"), ["Add the usual items"]);
  await p.click(/^Add the usual items$/);
  assert.equal(await firstOf("submission"), "Add an item");
  assert.deepEqual(await strong("submission"), []);
});

scenario("a filled row is only its words, and each field keeps its name and its space on a small phone", async open => {
  const p = controls(await open());
  await p.click("#example");
  const boxes = () => p.evaluate(`[...document.querySelectorAll("#steps :is(input, textarea)")].filter(field => getComputedStyle(field).backgroundColor !== "rgba(0, 0, 0, 0)" && field !== document.activeElement).length`);
  await p.click("#add-step");
  await p.fill('#steps > li:last-child .step-title textarea', "Thank the judges");
  assert.equal(await boxes(), 1); // Only the owner of the new step is empty.
  assert.equal(await p.evaluate('document.querySelector("#steps > li:last-child .step-owner input").placeholder'), "Who");
  for (const width of [1440, 768, 390, 360, 320]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: width < 700 });
    // A label that only a screen reader gets still has a box. "display: none" would take the name away.
    assert.equal(await p.evaluate('[...document.querySelectorAll("#steps :is(input, textarea)")].every(field => field.labels[0]?.innerText.trim() && field.labels[0].checkVisibility())'), true, width);
    assert.deepEqual(await p.evaluate('[...document.querySelectorAll("#steps input")].filter(field => field.scrollWidth > field.clientWidth).map(field => field.value)'), [], width);
    assert.ok(await p.evaluate("document.scrollingElement.scrollWidth <= innerWidth"), width);
    assert.ok(await p.evaluate('document.querySelector(".parts").scrollWidth <= document.querySelector(".parts").clientWidth'), width);
    assert.ok(await p.evaluate('document.querySelector(".step-notes .link").offsetHeight >= 44'), width);
    if (width === 360 || width === 390) {
      assert.ok(await p.evaluate(`(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const owner = box(".step-owner input"), time = box(".step-seconds input");
        const link = box(".step-notes .link"), actions = box("#steps li:last-child .row-buttons");
        return owner.top === time.top && owner.right < time.left && link.right < actions.left;
      })()`), width);
    }
  }
});

scenario("open a downloaded file and treat markup in a file as text", async open => {
  const p = controls(await open());
  await p.click(/example/i);
  const { path, plan } = await p.download();
  assert.equal(plan.name, await p.value("#name"));
  await p.click(/^Your plans$/i);
  await p.click(/New plan/i);
  assert.equal(await p.value("#name"), "");
  await p.upload(path);
  await until(async () => await p.value("#name") === plan.name, "Downloaded plan did not open");
  const markup = '<img src=x onerror="window.ran=true">';
  plan.name = plan.steps[0].title = markup;
  const hostile = join(p.directory, "markup.json");
  await writeFile(hostile, JSON.stringify(plan));
  await p.upload(hostile);
  await until(async () => await p.value("#name") === markup, "Missing imported text");
  await p.start();
  assert.ok((await p.text("body")).includes(markup));
  assert.equal(await p.evaluate('Boolean(window.ran || document.querySelector("img[src=x]"))'), false);
});

scenario("blocked storage warns the user and still allows a file backup", async open => {
  const p = controls(await open(() => {
    Object.defineProperty(window, "localStorage", { get() { throw Error("blocked"); } });
  }));
  await p.fill("#name", "Offline");
  assert.match(await p.text("body"), /cannot save|not saved|could not save|storage/i);
  assert.equal((await p.download()).plan.name, "Offline");
});

scenario("with double text on a small phone a failed save leaves the goal and file backup in reach", async open => {
  const p = controls(await open(() => {
    Object.defineProperty(window, "localStorage", { get() { throw Error("blocked"); } });
  }, "about:blank"));
  await p.send("Page.setFontSizes", { fontSizes: { standard: 32 } });
  await p.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, deviceScaleFactor: 1, mobile: false });
  await p.go();
  await p.evaluate("document.fonts.ready.then(() => true)");
  await p.click("#example");
  await until(async () => /^Plant Pal/.test(await p.value("#name")), "The example did not open");
  await p.wait("#save-copy");
  assert.match(await p.text("#message-text"), /cannot save your plan/);
  const reachable = () => p.evaluate(`["#moment", "#save-copy", "#close-message"].every(selector => {
    const el = document.querySelector(selector);
    const { x, y, width, height } = el.getBoundingClientRect();
    return x >= 0 && x + width <= innerWidth && y >= 0 && y + height <= innerHeight &&
      [.1, .5, .9].every(t => el.contains(document.elementFromPoint(x + width / 2, y + height * t)));
  })`);
  await until(reachable, "The warning covers the example or its own actions");
  await p.fill("#moment", "The last seat is booked");
  await until(reachable, "The warning covers the edited goal or its own actions");
  await p.evaluate('document.getElementById("save-copy").focus()');
  const { plan } = await p.download({ fromWarning: true });
  assert.equal(plan.moment, "The last seat is booked");
  assert.equal(plan.name, await p.value("#name"));
  assert.equal(await p.evaluate("document.activeElement.id"), "close-message");
  assert.equal(await p.visible("#share-dialog"), false);
});

scenario("phone, tablet and desktop layouts fit the screen", async open => {
  const p = controls(await open());
  await p.click(/example/i);
  await p.fill("#limit", (await p.text("#timeline-text")).match(/^[\d:]+/)[0]); // No time is left, so the last step must still end inside the bar.
  await p.key("Tab");
  assert.match(await p.text("#timeline-text"), / 0:00 spare/);
  for (const width of [320, 390, 768, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    const check = async () => assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width);
    for (const view of ["practice", "questions", "submission", "demo"]) {
      await p.click(`.parts a[href="#${view}"]`);
      await p.wait("#view-" + view);
      await check();
    }
    assert.ok(await p.evaluate('(bar => bar.lastElementChild.getBoundingClientRect().right <= bar.getBoundingClientRect().right + 1)(document.querySelector("#timeline"))'), width);
    await p.start();
    await check();
    await p.save("Layout check");
    await check();
  }
});

/** As in Safari 17 or Firefox 140: the styles cannot let a field grow. */
const withoutGrowing = () => {
  const { supports } = CSS;
  CSS.supports = (...words) => !words.join().includes("field-sizing") && supports.apply(CSS, words);
  const styles = new CSSStyleSheet();
  styles.replaceSync(".grow { field-sizing: fixed !important; }");
  document.adoptedStyleSheets = [styles];
};
scenario("an older browser shows all words of a field too", async open => {
  const p = controls(await open(withoutGrowing));
  await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
  await p.click(/^See an example$/);
  const cut = () => p.evaluate('[...document.querySelectorAll("textarea.grow")].filter((field) => field.clientHeight && field.scrollHeight > field.clientHeight + 2).map((field) => field.id)');
  const high = () => p.evaluate('document.querySelector("#moment").offsetHeight');
  for (const view of ["demo", "questions", "submission", "demo"]) {
    await p.click(`.parts a[href="#${view}"]`);
    await p.wait("#view-" + view);
    assert.deepEqual(await cut(), [], view);
  }
  // On the big screen, the box for an answer is new each time, and it has its words already.
  await p.click('.parts a[href="#questions"]');
  await p.evaluate(`document.querySelectorAll('textarea[id^="answer-"]').forEach((box) => { box.value = "Each meal has its own number. ".repeat(12); box.dispatchEvent(new Event("input", { bubbles: true })); })`);
  for (const button of [/^Practise the questions$/i, /^Show the answer$/i, /^Change it$/i]) await p.click(button);
  await p.wait("#quiz-box");
  assert.deepEqual(await cut(), []);
  await p.click("#quiz-close");
  await p.click('.parts a[href="#demo"]');
  await p.wait("#view-demo");
  const before = await high();
  await p.fill("#moment", "Judges see how a friend takes the last meal. ".repeat(6));
  const long = await high();
  assert.deepEqual(await cut(), []);
  await p.fill("#moment", "One meal");
  assert.ok(long > before && await high() < before, `${before}, ${long}, ${await high()}`);
  await p.fill("#moment", "Judges see how a friend takes the last meal. ".repeat(3));
  await p.click('.parts a[href="#questions"]');
  await p.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 800, deviceScaleFactor: 1, mobile: true });
  await until(async () => (await cut()).length === 0, "A narrow page cuts the words");
  await p.click('.parts a[href="#demo"]'); // Nobody saw this field while the page became narrow.
  await until(async () => (await cut()).length === 0, "A narrow page cuts the words of a field that was not on the screen");
});

scenario("the example leaves the time limit and first edit in reach on a phone", async open => {
  const p = controls(await open());
  await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
  await p.click(/^See an example$/);
  await until(async () => /^Plant Pal/.test(await p.value("#name")), "The example did not open");
  assert.equal(await p.visible("#message"), false, "The example covers part of the editor");
  assert.match(await p.text("#moment-hint"), /example/i);
  assert.equal(await p.visible("#example"), false, "The open example still offers itself");
  const controlsInView = () => p.evaluate(`(async () => {
    await document.fonts.ready;
    scrollTo({ top: 0, behavior: "instant" });
    return ["#limit", ".step-title textarea"].map(selector => {
      const field = document.querySelector(selector);
      const { x, y, width, height } = field.getBoundingClientRect();
      return y >= 0 && y + height <= innerHeight && document.elementFromPoint(x + width / 2, y + height / 2) === field;
    });
  })()`);
  assert.deepEqual(await controlsInView(), [true, true]);
  assert.deepEqual(await p.evaluate(`[...document.querySelectorAll("#timeline .block")].map(block =>
    [...block.children].map(item => item.innerText))`), [["Ana", "0:30"], ["Ben", "1:00"], ["Chloe", "0:45"], ["Ana", "0:25"]]);
  assert.ok(await p.evaluate(`[...document.querySelectorAll("#timeline span")].every(time =>
    time.getBoundingClientRect().width > 0 && time.scrollWidth <= time.clientWidth + 1)`));
  await p.click("#plans");
  await p.click("#new-plan");
  await until(async () => await p.value("#name") === "", "A different plan did not open");
  assert.doesNotMatch(await p.text("#moment-hint"), /example/i);
});

scenario("an example opened from a preview keeps the original plan and leaves the editor clear", async open => {
  const p = controls(await open());
  await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
  await p.fill("#name", "Garden");
  await p.fill("#moment", "Water the tomatoes");
  await p.click("#example");
  await p.click("#shared-open");
  await until(async () => /^Plant Pal/.test(await p.value("#name")), "The confirmed example did not open");
  assert.equal(await p.visible("#message"), false);
  assert.match(await p.text("#moment-hint"), /Your plans/);
  await p.click("#plans");
  await p.click(/^Open: Garden$/);
  await until(async () => await p.value("#moment") === "Water the tomatoes", "The original goal was lost");
  assert.doesNotMatch(await p.text("#moment-hint"), /example/i);
});

scenario("the example hint leaves Undo for a deleted plan and a failed save visible", async open => {
  const p = controls(await open());
  await p.fill("#name", "Garden");
  await p.click("#plans");
  await p.click(/^Delete: Garden$/);
  await p.click(/^See an example$/);
  await until(async () => /^Plant Pal/.test(await p.value("#name")), "The example did not open");
  assert.match(await p.text("#message-text"), /Garden.*deleted/);
  await p.click("#undo");
  assert.equal(await p.value("#name"), "Garden");

  const blocked = controls(await open(() => {
    Object.defineProperty(window, "localStorage", { get() { throw Error("blocked"); } });
  }));
  await blocked.click(/^See an example$/);
  await until(async () => /^Plant Pal/.test(await blocked.value("#name")), "The example did not open without storage");
  assert.match(await blocked.text("#message-text"), /cannot save your plan/);
});

scenario("on a phone, a message does not cover the button at the end of the page", async open => {
  const p = controls(await open());
  await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
  await p.click(/^See an example$/);
  await p.click('[aria-label="Delete step 1"]');
  await p.wait("#undo");
  assert.match(await p.text("#message-text"), /Step 1 deleted/);
  const [button, message] = await p.evaluate(`(() => {
    document.querySelector("#get-app").focus();
    scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
    return ["#get-app", "#message"].map((name) => document.querySelector(name).getBoundingClientRect().toJSON());
  })()`);
  assert.ok(button.bottom <= message.top, `The button ends at ${button.bottom}, and the message starts at ${message.top}`);
});

scenario("the longest step and an overrun keep the clock on one line beside the script", async open => {
  const p = controls(await open(() => {
    window.elapsed = 0;
    performance.now = () => window.elapsed;
  }));
  await p.click(/^See an example$/);
  await p.fill(".step-seconds input", "900");
  await p.start();
  for (const [elapsed, time] of [[0, "15:00"], [1561000, "-11:01"]]) {
    await p.evaluate(`window.elapsed = ${elapsed}`);
    await until(async () => await p.text("#stage-time") === time, `Expected ${time}`);
    for (const [width, height] of [[390, 844], [667, 375], [1024, 768]]) {
      await p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 700 });
      const fits = await p.evaluate(`(async () => {
        await document.fonts.ready;
        const timer = document.getElementById("stage-time");
        const text = document.createRange();
        text.selectNodeContents(timer);
        const main = document.getElementById("stage-main");
        const box = timer.getBoundingClientRect();
        const visible = main.getBoundingClientRect();
        return text.getClientRects().length === 1 && timer.scrollWidth <= timer.clientWidth + 1
          && box.bottom <= visible.bottom + 1 && box.top >= visible.top - 1 && main.scrollWidth <= main.clientWidth + 1;
      })()`);
      assert.ok(fits, `${time} on a ${width} by ${height} screen`);
    }
  }
});

scenario("with a very large zoom, each step still starts with its words, and the buttons are below", async open => {
  const p = controls(await open());
  await p.click(/example/i);
  for (const [width, height] of [[320, 256], [427, 220]]) { // A laptop at 300 to 400 %.
    await p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await p.start();
    const isOnScreen = id => p.evaluate(`(({ top, bottom }) => top >= 0 && bottom <= innerHeight)(document.querySelector("${id}").getBoundingClientRect())`);
    for (const press of [/^Next$/, /^It broke$/]) {
      assert.equal(await isOnScreen("#stage-owner"), true, `${width} ${press}`);
      await p.evaluate('document.querySelector("#next").scrollIntoView({ block: "end" })');
      assert.equal(await isOnScreen("#next"), true, `${width} ${press}`);
      await p.click(press);
    }
    assert.equal(await isOnScreen("#stage-owner"), true, `${width} backup`);
    await p.save("Zoom");
  }
});

scenario("the scroll hint leaves the backup clear and the finish note scrolls fully into view", async open => {
  const p = controls(await open());
  const size = (width, height) => p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await p.click(/example/i);
  await p.fill("#backup-action", "Show the photo of the reading. ".repeat(10));
  await size(512, 288);
  await p.start();
  await p.key("b");
  await p.key("p");
  await p.wait("#stage-more");
  const box = id => p.evaluate(`document.getElementById("${id}").getBoundingClientRect().toJSON()`);
  assert.ok((await box("stage-main")).bottom <= (await box("stage-more")).top, "The hint covers the backup");
  await size(320, 568);
  await p.finish();
  await p.evaluate('document.querySelector("#note").focus()');
  const [note, dialog] = await Promise.all([box("note"), box("finish-dialog")]);
  assert.ok(note.top >= dialog.top && note.bottom <= dialog.bottom, "The note is partly outside the dialog");
});

scenario("a reload during practice offers to continue on the same step", async open => {
  const p = controls(await open());
  await p.click(/example/i);
  await p.start();
  await p.key("ArrowRight");
  const title = await p.text("#stage-title");
  await p.go();
  await p.click(/^Continue the run$/i);
  await p.wait(/^Continue$/i);
  assert.equal(await p.text("#stage-title"), title);
  await p.save("Resumed");
  assert.equal(await p.evaluate('Object.keys(sessionStorage).some(key => key.startsWith("runthrough:run"))'), false);
});

scenario("an interrupted run from before project keys stays available through Your plans", async open => {
  const p = controls(await open());
  await p.click(/example/i);
  await p.fill("#name", "Old pitch");
  await p.start();
  await p.key("ArrowRight");
  const title = await p.text("#stage-title");
  await p.evaluate(`addEventListener("pagehide", () => {
    const key = Object.keys(sessionStorage).find(key => key.startsWith("runthrough:run:"));
    sessionStorage.setItem("runthrough:run", sessionStorage.getItem(key));
    sessionStorage.removeItem(key);
    localStorage.clear();
  })`);
  await p.go();
  assert.equal(await p.visible("#ask-dialog"), false);
  assert.doesNotMatch(await p.text("body"), /Old pitch/);
  await p.click("#plans");
  await p.click("#older-run");
  await p.click(/^Continue the run$/);
  await p.wait(/^Continue$/);
  assert.equal(await p.text("#stage-title"), title);
  await p.save("Recovered");
  assert.equal(await p.evaluate('sessionStorage.getItem("runthrough:run")'), null);
});

scenario("a reload and Stop still protect the only copy when storage is blocked", async open => {
  const p = controls(await open(() => {
    Object.defineProperty(window, "localStorage", { get() { throw Error("blocked"); } });
  }));
  await p.fill("#name", "Lamp");
  await p.fill('[id^="title-"]', "Switch it on");
  await p.fill('[id^="owner-"]', "Ana");
  await p.click(".step-notes button");
  await p.fill(".step-notes textarea", "Connect the battery first");
  await p.start();
  await p.go();
  await p.click(/^Continue the run$/);
  await p.click(/^Stop$/);
  await p.click(/^Stop without saving$/);
  await p.wait("#message");
  assert.match(await p.text("#message-text"), /cannot save your plan/);
  assert.equal(await p.value(".step-notes textarea"), "Connect the battery first");
  assert.equal(await p.evaluate('!dispatchEvent(new Event("beforeunload", { cancelable: true }))'), true);
  await p.click("#plans");
  await p.click("#new-plan");
  await p.click(/^Stay here$/);
  assert.equal(await p.value("#name"), "Lamp");
});

scenario("times read as people write them, and a wrong time says why", async open => {
  const p = controls(await open());
  const leave = () => p.evaluate("document.activeElement.blur()");
  const write = async (selector, text) => {
    await p.fill(selector, text);
    await leave();
  };
  const SECONDS = '[id^="seconds-"]';
  await write("#limit", "2:30");
  assert.equal(await p.value("#limit"), "2:30");
  await write(SECONDS, "1:20");
  assert.equal(await p.value(SECONDS), "80");
  assert.match(await p.text("#timeline-text"), /1:20 planned of 2:30/);
  await write("#limit", "90");
  assert.equal(await p.value("#limit"), "60");
  await until(() => p.visible("#message"), "There was no message");
  assert.match(await p.text("#message-text"), /from 0:30 to 60:00/);
  await write("#limit", "soon");
  assert.equal(await p.value("#limit"), "60");
  assert.match(await p.text("#message-text"), /“soon” is not a time/);
});

scenario("a demo over the limit goes to the first step that ends late", async open => {
  const p = controls(await open());
  await p.fill("#limit", "1");
  await p.click("#add-step");
  await p.click("#add-step");
  const times = await p.evaluate('[...document.querySelectorAll(".step-seconds input")].map(input => input.id)');
  assert.equal(await p.text("#review-time"), "Review step 3"); // Steps one and two fit exactly.
  await p.click("#review-time");
  assert.equal(await p.evaluate("document.activeElement.id"), times[2]);
  await p.fill("#" + times[0], "45");
  await p.evaluate("document.activeElement.blur()");
  await p.click("#review-time");
  assert.equal(await p.evaluate("document.activeElement.id"), times[1]);
  await p.fill("#limit", "2");
  await p.evaluate("document.activeElement.blur()");
  assert.equal(await p.visible("#review-time"), false);
});

scenario("moving a step keeps it visible, then Delete offers Undo without editing another title", async open => {
  const p = controls(await open());
  await p.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, deviceScaleFactor: 1, mobile: true });
  await p.click(/example/i);
  const titles = () => p.evaluate('[...document.querySelectorAll(".step-title textarea")].map(field => field.value)');
  const before = await titles();
  await p.click('[aria-label="Move step 1 down"]');
  assert.equal(await p.evaluate("document.activeElement.closest('.step').getAttribute('aria-label')"), "Step 2");
  assert.equal(await p.evaluate("((r) => r.top >= 0 && r.bottom <= innerHeight)(document.activeElement.getBoundingClientRect())"), true);
  const moved = await p.evaluate('document.querySelector("#steps li:nth-child(2) .step-title textarea").id');
  await p.click('[aria-label="Delete step 2"]');
  assert.equal(await p.evaluate("document.activeElement.id"), "undo");
  await p.key("x");
  assert.equal(await p.visible("#undo"), true);
  await p.key("Enter");
  assert.deepEqual(await titles(), [before[1], before[0], ...before.slice(2)]);
  assert.equal(await p.evaluate("document.activeElement.id"), moved);
});

scenario("closing a step deletion by keyboard returns to the next title or the previous one at the end", async open => {
  const p = controls(await open());
  await p.click("#add-step");
  await p.click("#add-step");
  const [first, , last] = await p.evaluate('[...document.querySelectorAll(".step-title textarea")].map(field => field.id)');
  for (const expected of [last, first]) {
    await p.evaluate(`document.querySelector('[aria-label="Delete step 2"]').focus()`);
    await p.key("Enter");
    assert.equal(await p.evaluate("document.activeElement.id"), "undo");
    await p.key("Tab");
    assert.equal(await p.evaluate("document.activeElement.id"), "close-message");
    await p.key("Enter");
    assert.equal(await p.visible("#message"), false);
    assert.equal(await p.evaluate("document.activeElement.id"), expected);
  }
});

scenario("closing a step deletion by keyboard in Practice returns focus to the workspace", async open => {
  const p = controls(await open());
  await p.click("#add-step");
  await p.click('[aria-label="Delete step 1"]');
  await p.click(/^Practice/i);
  await p.wait("#view-practice");
  await p.evaluate('document.getElementById("undo").focus()');
  await p.key("Tab");
  assert.equal(await p.evaluate("document.activeElement.id"), "close-message");
  await p.key("Enter");
  assert.equal(await p.visible("#message"), false);
  assert.equal(await p.evaluate("document.activeElement.id"), "workspace");
});

for (const movedAway of [false, true]) {
  scenario(`a step deletion notice expires and ${movedAway ? "leaves focus elsewhere" : "returns focus to the next title"}`, async open => {
    const p = controls(await open());
    await p.click("#add-step");
    const next = await p.evaluate("document.activeElement.id");
    await p.click('[aria-label="Delete step 1"]');
    // Undo stays until another edit replaces it with a timed message.
    await p.evaluate(`{
      const later = window.setTimeout;
      window.setTimeout = (fn, ms, ...args) => {
        if (ms !== 8000) return later(fn, ms, ...args);
        window.expire = () => fn(...args);
        window.setTimeout = later;
      };
    }`);
    const other = controls(await open());
    await other.fill(".step-title textarea", "Edited elsewhere");
    await until(() => p.evaluate('document.getElementById("undo").hidden'), "Undo stayed after the other edit");
    assert.equal(await p.evaluate("document.activeElement.id"), "close-message");
    if (movedAway) await p.evaluate('document.getElementById("moment").focus()');
    await p.evaluate("window.expire()");
    assert.equal(await p.visible("#message"), false);
    assert.equal(await p.evaluate("document.activeElement.id"), movedAway ? "moment" : next);
  });
}

scenario("Share or save fits at 200% text with Print focused and when copying is blocked", async open => {
  const p = controls(await open(delayedCopy));
  await p.evaluate('window.print = () => { throw Error("Unexpected print"); }');
  await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await p.send("Page.setFontSizes", { fontSizes: { standard: 32 } });
  await p.fill("#name", "Garden");
  const overflow = () => p.evaluate(`[...document.querySelectorAll("#share-dialog, #share-dialog :is(li, label, button, .print-options, .hint, #copy-fallback, textarea)")]
    .filter(el => el.checkVisibility() && el.scrollWidth > el.clientWidth)
    .map(el => el.id || el.innerText)`);
  for (const [width, height] of [[320, 568], [390, 844], [1440, 900]]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await p.click("#share");
    await p.evaluate("document.fonts.ready.then(() => true)");
    assert.equal(await p.evaluate('getComputedStyle(document.querySelector("#print")).fontSize'), "32px");
    for (const id of ["copy-link", "link-all", "copy", "print-notes", "print"]) {
      await p.key("Tab");
      assert.equal(await p.evaluate("document.activeElement.id"), id, width);
      if (id !== "print-notes" && id !== "print") continue;
      assert.deepEqual(await overflow(), [], width + " " + id);
      assert.ok(await p.evaluate(`(() => {
        const dialog = document.querySelector("#share-dialog");
        const box = dialog.getBoundingClientRect();
        const rect = document.activeElement.getBoundingClientRect();
        const style = getComputedStyle(document.activeElement);
        const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        return ring > 0 && dialog.scrollLeft === 0 && rect.left - ring >= box.left && rect.right + ring <= box.right
          && rect.top - ring >= box.top && rect.bottom + ring <= box.bottom;
      })()`), width + " " + id + " focus ring");
    }
    await p.click("#copy-link");
    await p.evaluate("window.writes.shift()(false)");
    await p.wait("#copy-text");
    assert.deepEqual(await overflow(), [], width + " copy fallback");
    await p.key("Escape");
    await until(async () => !await p.visible("#share-dialog"), "Share stayed open");
  }
});

scenario("the print choice counts for each plan in this tab and never changes the notes", async open => {
  const p = controls(await open(() => {
    window.print = () => window.dispatchEvent(new Event("beforeprint"));
  }));
  const direct = () => p.evaluate('window.dispatchEvent(new Event("beforeprint"))'); // The print command of the browser.
  const notes = () => p.evaluate('[...document.querySelectorAll("#print-sheet tbody p")].map(el => el.textContent)');
  await p.fill("#name", "Garden");
  await p.fill("#backup-action", "Replay");
  await p.click(".step-notes button");
  await p.fill(".step-notes textarea", "First cue");
  await p.click('.parts a[href="#questions"]');
  await p.click("#add-question");
  await p.fill('[id^="question-"]', "Power?");
  await p.fill('[id^="answer-"]', "Solar");
  await p.click("#add-question");
  await p.fill('#questions-list > li:last-child [id^="question-"]', "   ");
  await p.fill('#questions-list > li:last-child [id^="answer-"]', "Unattached answer");
  await p.click('.parts a[href="#demo"]');
  await direct();
  assert.deepEqual(await notes(), ["First cue"]);

  await p.click("#share");
  assert.equal(await p.evaluate('document.querySelector("#print-notes").checked'), true);
  assert.equal(await p.evaluate('document.querySelector("#print-notes").labels[0].textContent.trim()'), "Print speaker notes");
  assert.deepEqual(await p.evaluate('[...document.querySelectorAll("#print, #print-notes")].map(el => el.getAttribute("aria-describedby"))'),
    ["print-notes-hint", "print-notes-hint"]);
  assert.match(await p.text("#print-notes-hint"), /all plans in this tab.*Reloading turns notes back on.*Answers to written questions always print/);
  await p.evaluate('document.querySelector("#copy").focus()');
  await p.key("Tab");
  assert.equal(await p.evaluate("document.activeElement.id"), "print-notes");
  await p.key(" ");
  await p.key("Tab");
  assert.equal(await p.evaluate("document.activeElement.id"), "print");
  await p.key("Enter");
  assert.deepEqual(await notes(), []);
  const sheet = await p.evaluate('document.querySelector("#print-sheet").textContent');
  assert.match(sheet, /Garden.*Replay.*Power\?.*Solar/);
  assert.doesNotMatch(sheet, /Unattached answer/);
  assert.equal(await p.value(".step-notes textarea"), "First cue");

  await p.click("#plans");
  await p.click("#new-plan");
  await p.click(".step-notes button");
  await p.fill(".step-notes textarea", "Second cue");
  await direct();
  assert.deepEqual(await notes(), []);
  await p.click("#share");
  await p.click("#print-notes");
  await p.click("#print");
  assert.deepEqual(await notes(), ["Second cue"]);

  await p.click("#share");
  await p.click("#print-notes");
  await p.go();
  await direct();
  assert.deepEqual(await notes(), ["Second cue"]);
});

scenario("paper keeps line breaks and long words, and spaces count as empty", async open => {
  const p = controls(await open());
  const draw = () => p.evaluate('window.dispatchEvent(new Event("beforeprint"))');
  const height = selector => p.evaluate(`document.querySelector("#print-sheet ${selector}").getBoundingClientRect().height`);
  await p.fill("#moment", " \n ");
  await p.fill("#backup-action", " \n ");
  await p.click(".step-notes button");
  await p.fill(".step-notes textarea", " \n ");
  await draw();
  assert.equal(await p.evaluate('document.querySelectorAll("#print-sheet tbody p").length'), 0);
  assert.match(await p.evaluate('document.querySelector("#print-sheet").textContent'), /Judges must see: not decided yet.*Then: not decided yet/);

  await p.send("Emulation.setEmulatedMedia", { media: "print" });
  const paragraphs = ["tbody p", ".print-moment", ".print-backup p:last-child"];
  const write = async text => {
    await p.send("Emulation.setEmulatedMedia", { media: "" });
    for (const field of [".step-notes textarea", "#moment", "#backup-action"]) await p.fill(field, text);
    await draw();
    await p.send("Emulation.setEmulatedMedia", { media: "print" });
  };
  await write("One");
  const single = [];
  for (const place of paragraphs) single.push(await height(place));
  await write("One\nTwo\nThree");
  for (const [index, place] of paragraphs.entries()) assert.ok(await height(place) > 2.5 * single[index], place);
  await write("https://demo.example/" + "a".repeat(370));
  assert.equal(await p.evaluate('document.documentElement.scrollWidth <= innerWidth'), true, "A long word leaves the paper");
});

scenario("speaker notes announce the limit once per crossing below 50 characters", async open => {
  const p = controls(await open());
  await p.click(".step-notes button");
  const field = ".step-notes textarea";
  const counter = ".step-notes .hint";
  const status = '.step-notes [role="status"]';
  const limit = await p.evaluate('document.querySelector(".step-notes textarea").maxLength');
  const leave = n => p.fill(field, "a".repeat(limit - n));
  await leave(50);
  assert.equal(await p.visible(counter), false);
  await leave(49);
  assert.equal(await p.text(counter), "49 characters left");
  assert.equal(await p.text(status), "Fewer than 50 characters left");
  await leave(1);
  assert.equal(await p.text(counter), "1 character left");
  assert.equal(await p.text(status), "Fewer than 50 characters left");
  await leave(0);
  assert.equal(await p.text(counter), "0 characters left");
  await leave(50);
  assert.equal(await p.text(status), "");
  await leave(30);
  assert.equal(await p.text(status), "Fewer than 50 characters left");
});

scenario("a screen reader hears the limit of the speaker notes one time, and not at each letter", async open => {
  const p = controls(await open());
  await p.click(".step-notes button");
  const heard = await p.evaluate(`(async () => {
    const field = document.querySelector(".step-notes textarea"), status = document.querySelector('.step-notes [role="status"]'), heard = [];
    new MutationObserver(() => heard.push(status.textContent)).observe(status, { childList: true, characterData: true, subtree: true });
    for (let left = 60; left >= 0; left -= 1) {
      field.value = "a".repeat(field.maxLength - left);
      field.dispatchEvent(new Event("input", { bubbles: true }));
      await null; // Now the observer knows this change.
    }
    return heard;
  })()`);
  assert.deepEqual(heard, ["Fewer than 50 characters left"]);
  // A screen reader can also read the description of a field again when it changes.
  assert.equal(await p.evaluate('document.querySelector(".step-notes textarea").hasAttribute("aria-describedby")'), false);
});

scenario("the clock and backup result agree just over the limit, even after editing the plan", async open => {
  const p = controls(await open(() => {
    window.elapsed = 0;
    performance.now = () => window.elapsed;
  }));
  await p.fill("#name", "Dry soil");
  await p.fill("#moment", "Turn on a lamp");
  await p.fill('[id^="title-"]', "Disconnect the sensor");
  await p.fill('[id^="owner-"]', "Sam");
  await p.fill("#backup-trigger", "No signal");
  await p.fill("#backup-action", "Open the photo");
  await p.fill("#limit", "1");
  await p.evaluate("document.activeElement.blur()");
  await p.start();
  await p.key("b");
  await p.evaluate("window.elapsed = 60500");
  await until(async () => await p.text("#stage-total") === "0:01 over the limit", "The live clock missed the first second over");
  await p.finish();
  await p.click('[name="outcome"][value="drill"]');
  assert.match(await p.text("#finish-result"), /backup practice.*0:01 over the limit/);
  assert.equal(await p.visible("#finish-result.good"), false);
  assert.equal(await p.text("#finish-late"), "Step 1 ran over by 0:31.");
  await p.click('[name="outcome"][value="broke"]');
  assert.match(await p.text("#finish-result"), /start again.*0:01 over the limit/);
  await p.save("Try the switch earlier.");
  await p.fill("#limit", "3");
  await p.evaluate("document.activeElement.blur()");
  await p.click('.parts a[href="#practice"]');
  await p.wait("#runs");
  assert.match(await p.text("#runs"), /0:01 over the limit/);
  assert.match(await p.text("#runs"), /Step 1 ran over by 0:31/);
});

scenario("the advice after a run looks at the whole time too", async open => {
  const p = controls(await open());
  await p.click(/^See an example$/);
  await p.click('.parts a[href="#practice"]');
  const compare = (limit, planned, ...runs) => p.evaluate(`(async () => {
    const [{ app, replacePlan }, { addRun, createStep }] = await Promise.all([import("./src/ui/state.js"), import("./src/plan.js")]);
    const runs = ${JSON.stringify(runs)}.map(run => Array.isArray(run) ? { actual: run } : run);
    const title = runs.map(run => run.actual).join(); // New words, so that the runs before do not count.
    let plan = { ...app.plan, limitSeconds: ${limit}, runs: [], steps: runs[0].actual.map((_, index) => createStep({ title: title + " part " + index, owner: "Ana", seconds: ${planned} })) };
    for (const { actual, outcome = "worked" } of runs) {
      const steps = plan.steps.map(({ id, title, seconds }, index) => ({ id, title, planned: seconds, actual: actual[index] }));
      plan = addRun(plan, { at: new Date().toISOString(), seconds: actual.reduce((sum, seconds) => sum + seconds), steps, outcome, note: "" });
    }
    replacePlan(plan);
    return document.querySelector("#lesson").textContent;
  })()`);
  const advice = (planned, ...runs) => compare(180, planned, ...runs);
  // Each step is only a little late, and together they are too long.
  assert.equal(await advice(35, [39, 39, 38, 39, 39]), "The demo is 0:14 over the limit. Shorten the demo.");
  assert.equal(await advice(40, [30, 42, 43, 43, 43]), "The demo is 0:21 over the limit. Shorten the demo.");
  assert.equal(await advice(35, [36, 36, 36, 36, 36]), "Every step is close to its planned time."); // Exactly the limit.
  assert.equal(await advice(36, [35, 36, 35, 36, 38], [36, 35, 36, 35, 38]), "Every step is close to its planned time."); // Both runs too, although the rounded averages of the steps are 182 seconds.
  // The full runs average 142.5 seconds, rounded to 143. The rounded step averages add up to 145.
  assert.equal(await advice(30, [25, 30, 30, 30, 30], [24, 29, 29, 29, 29]),
    "No step takes too long. You finish 0:07 earlier than planned.");
  assert.match(await p.text("#compare-text"), /\(2:25 and 2:20\)/);
  assert.equal(await advice(36, [38, 38, 38, 38, 38], [36, 36, 36, 36, 36]), "The average is 0:05 over the limit. The last full run that worked took 3:00, within the limit.");
  assert.equal(await advice(35, [50, 35, 35, 35, 35]), "The demo is 0:10 over the limit. Step 1 took 0:15 longer than planned. Try shortening step 1 first.");
  assert.equal(await advice(35, [47, 30, 30, 30, 30]), "Step 1 took 0:12 longer than planned. The demo fits the limit.");
  assert.equal(await advice(35, [36, 36, 36, 36, 36]), "Every step is close to its planned time.");
  assert.equal(await p.visible("#use-actual-box"), false); // Rounding all five up to 40 would exceed the limit.
  assert.match(await advice(35, [30, 30, 30, 30, 30], [38, 38, 38, 38, 38]), /The last full run that worked took 3:10, 0:10 over the limit/);

  // The newest run in history can tell the opposite story from the newest run in the average.
  assert.equal(await compare(60, 50, [85], [45], { actual: [70], outcome: "broke" }),
    "The average is 0:05 over the limit. Step 1 took 0:15 longer than planned. The last full run that worked took 0:45, within the limit.");
  assert.match(await p.text("#compare-text"), /^The average uses the last 2 full runs that worked for this plan \(1:25 and 0:45\)\./);
  assert.equal(await p.text("#runs .run-time"), "1:10");
  assert.equal(await p.text("#runs .run-outcome"), "It broke, backup used, 0:10 over the limit");
  // Only the last two full runs count. Ignore a short run, a skipped step and a backup drill.
  assert.match(await compare(60, 25, [50, 50], [20, 25], [35, 35], [10, 10], [25, 2], { actual: [25, 25], outcome: "drill" }),
    /The last full run that worked took 1:10, 0:10 over the limit/);
  assert.match(await p.text("#compare-text"), /\(0:45 and 1:10\)/);
  await compare(60, 50, [45], [20]);
  assert.match(await p.text("#compare-text"), /^From the only full run that worked for this plan \(0:45\)\./);

  // The backup drill is the latest run in history, but it is not one of the two good runs.
  await compare(60, 50, [40], [45], { actual: [70], outcome: "drill" });
  assert.match(await p.text("#proof"), /^Last two good runs\s+0:40\s+0:45\s+Both fit the 1:00 limit\.$/);
  assert.equal(await p.text("#runs .run-time"), "1:10");
  assert.equal(await p.text("#runs .run-outcome"), "Backup practice, 0:10 over the limit");
});

scenario("a long link in the backup makes the page no wider", async open => {
  const p = controls(await open());
  await p.click(/^See an example$/);
  await p.fill("#backup-trigger", "The wifi is down");
  await p.fill("#backup-action", "Play the video https://drive.google.com/file/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789/view?usp=sharing");
  for (const width of [768, 820, 1024, 1280]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    const [page, first, second] = await p.evaluate('[document.documentElement.scrollWidth, ...["#backup-trigger", "#backup-action"].map((field) => document.querySelector(field).offsetWidth)]');
    assert.equal(page, width);
    assert.ok(Math.abs(first - second) <= 1, `${width}: ${first} and ${second}`);
  }
});
