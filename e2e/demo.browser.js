import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { scenario, until } from "./browser.js";
import { controls } from "./controls.js";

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
  await p.key("p");
  assert.match(await p.text("#stage-trigger"), /when: No alert/);
  await p.key("b");
  assert.match(await p.text("body"), /Play the recording/);
  await p.evaluate("window.elapsed += 12000"); // A backup practice of a few seconds does not count.
  await p.finish();
  // The app asked for backup practice, so that is the answer it suggests.
  assert.equal(await p.evaluate('document.querySelector("[value=drill]").checked'), true);
  await p.save("Backup ready");
  for (const note of ["First", "Second"]) {
    assert.match(await p.text("#verdict"), /good run/i);
    await p.start();
    await p.evaluate("window.elapsed += 30000");
    await p.save(note);
  }
  assert.match(await p.text("#verdict"), /^ready/i);
  await p.fill("#moment", "Show the watering history");
  assert.match(await p.text("#verdict"), /Practise the backup/i);
  await p.click(/^Practice/i);
  await p.wait("#runs");
  assert.match(await p.text("#runs"), /Second/);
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

scenario("phone, tablet and desktop layouts fit the screen", async open => {
  const p = controls(await open());
  await p.click(/example/i);
  for (const width of [320, 390, 768, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    const check = async () => assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width);
    for (const view of ["practice", "questions", "submission", "demo"]) {
      await p.click(`.views a[href="#${view}"]`);
      await p.wait("#view-" + view);
      await check();
    }
    await p.start();
    await check();
    await p.save("Layout check");
    await check();
  }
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
  assert.equal(await p.evaluate('sessionStorage.getItem("runthrough:run")'), null);
});
