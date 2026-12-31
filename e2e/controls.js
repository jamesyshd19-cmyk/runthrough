import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir, rename } from "node:fs/promises";
import { join as joinPath } from "node:path";
import { until } from "./browser.js";

// Complete test copies in any order without touching the system clipboard.
export const delayedCopy = () => {
  delete Navigator.prototype.share;
  window.writes = [];
  Object.defineProperty(navigator, "clipboard", { value: { writeText: text => new Promise((resolve, reject) => {
    window.writes.push(ok => {
      if (ok) { window.copied = text; resolve(); }
      else reject(Error("Blocked"));
    });
  }) } });
};

// This function runs in the page. Use the control name, or a selector for repeated fields.
function find(selector, name) {
  return [...document.querySelectorAll(selector)].find(el => {
    const label = el.getAttribute("aria-label") || el.labels?.[0]?.innerText || el.innerText;
    return el.checkVisibility() && (!name || name.test(label.trim()));
  });
}

export function controls(page) {
  const { evaluate, send, key } = page;
  const element = target => target instanceof RegExp
    ? `(${find})('button, [role="button"], summary, :is(.views, .parts) a', ${target})`
    : `(${find})(${JSON.stringify(target)})`;
  const visible = target => evaluate(`Boolean(${element(target)})`);
  const wait = target => until(() => visible(target), "Expected to see " + target);
  const text = target => evaluate(`${element(target)}?.innerText`);
  const value = target => evaluate(`${element(target)}?.value`);
  async function click(target) {
    await wait(target);
    await evaluate(`{
      const control = ${element(target)};
      if (control.disabled) throw Error("Disabled: " + control.innerText);
      control.click();
    }`);
  }
  async function fill(target, value) {
    await wait(target);
    await evaluate(`{
      const field = ${element(target)};
      field.focus();
      field.value = ${JSON.stringify(value)};
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
    }`);
  }
  async function chooseFile(path) {
    await send("Page.bringToFront"); // A dialog in a hidden tab does not close.
    await click(/^Your plans$/i);
    await evaluate('document.querySelector("#message-text").textContent = ""');
    const { root } = await send("DOM.getDocument");
    const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: 'input[type="file"]' });
    await send("DOM.setFileInputFiles", { nodeId, files: [path] });
  }
  async function upload(path, { join = false } = {}) {
    await chooseFile(path);
    // The app asks what to do if it has another version of the same plan.
    const isOpen = () => evaluate(`/^(Opened the file|The two copies are joined|That file is not)/.test(document.querySelector("#message-text").textContent)`);
    await until(async () => await visible(/^Use the file$/) || await isOpen(), "The file did not open");
    if (await visible(/^Use the file$/)) await click(join ? /^Join them$/ : /^Use the file$/);
    await until(isOpen, "The file did not open after the question");
  }
  async function download() {
    await page.saveDownloadsHere();
    await click(/^Share or save$/i);
    await click(/^Save (a )?file$/i);
    return until(async () => {
      const file = (await readdir(page.directory)).find(name => name.endsWith(".json") && !name.startsWith("saved-"));
      if (!file) return null;
      const path = joinPath(page.directory, file);
      let plan;
      try {
        plan = JSON.parse(await readFile(path, "utf8"));
      } catch {
        return null; // The browser is still writing it.
      }
      // The browser writes the next download over this one, so give it another name.
      const saved = joinPath(page.directory, `saved-${randomUUID()}.json`);
      await rename(path, saved);
      return { path: saved, plan };
    }, "Missing JSON download");
  }
  async function start() {
    await send("Page.bringToFront");
    await click(/Start a run/i);
    await wait("#presenter");
    await key("Enter");
    await wait('[role="timer"]');
  }
  async function finish() {
    await send("Page.bringToFront");
    for (let step = 0; step <= 12; step++) {
      if (await visible("#note")) return;
      await key("ArrowRight");
    }
    assert.fail("The last step did not open the run summary");
  }
  async function save(note) {
    await finish();
    await fill("#note", note);
    await click(/Save this run/i);
    await until(async () => !await visible('[role="timer"]'), "Run summary stayed open");
  }
  // Same minute and elapsed time, so a time alone cannot identify the run.
  async function seedRuns(count) {
    await evaluate(`(async () => {
      const { app, replacePlan } = await import("./src/ui/state.js");
      const { addRun } = await import("./src/plan.js");
      let plan = { ...app.plan, runs: [] };
      const steps = plan.steps.map(({ title, owner, seconds }) => ({ title, owner, planned: seconds, actual: seconds }));
      const seconds = steps.reduce((sum, step) => sum + step.actual, 0);
      for (let i = 1; i <= ${count}; i++) {
        const at = new Date(Date.UTC(2025, 0, 1, 10, 0, i)).toISOString();
        plan = addRun(plan, { id: "trial-" + i, at, seconds, steps, outcome: "worked", note: "Take " + i + "." });
      }
      replacePlan(plan);
    })()`);
  }
  return { ...page, visible, wait, text, value, click, fill, chooseFile, upload, download, start, finish, save, seedRuns };
}
