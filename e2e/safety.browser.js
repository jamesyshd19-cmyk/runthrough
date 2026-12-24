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

scenario("a saved file is enough to leave a plan that cannot be saved", async open => {
  const p = controls(await open(() => {
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  }));
  await p.fill("#moment", "Only in a file");
  const { plan } = await p.download();
  assert.equal(plan.moment, "Only in a file");
  await p.click(/^Your plans$/i);
  await p.click(/New plan/i);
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
