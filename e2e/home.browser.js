// The first page of the website.
import assert from "node:assert/strict";
import { serve } from "../scripts/serve.mjs";
import { exampleTeam } from "../src/team-example.js";
import { scenario, until } from "./browser.js";
import { controls } from "./controls.js";
import { website } from "./website.js";

const page = (name, run) => scenario(name, run, website);
const countPictures = () => {
  window.pictures = 0; // How many times the page drew something.
  const real = window.requestAnimationFrame;
  window.requestAnimationFrame = (run) => real((now) => { window.pictures++; run(now); });
};
/** How many pictures the page draws in a moment. */
const drawn = (p) => p.evaluate("new Promise((done) => { const before = window.pictures; setTimeout(() => done(window.pictures - before), 400); })");
const isRunning = (p) => until(() => p.evaluate('!document.getElementById("stop").hidden'), "The marble run did not start");
async function visit(open, init = countPictures) {
  const p = controls(await open(init, "about:blank"));
  await p.go(p.url);
  return p;
}

page("a visitor changes the size of the team and stops the marbles", async (open) => {
  const p = await visit(open);
  await isRunning(p);
  const names = () => p.evaluate('[...document.querySelectorAll("#split b")].map((name) => name.textContent)');
  const times = () => p.evaluate('[...document.querySelectorAll("#split i")].map((time) => time.textContent)');
  assert.deepEqual(await names(), ["Ana", "Ben", "Chloe", "Dev"]);
  assert.deepEqual(await times(), Array(4).fill("45 min"));
  await p.click("#fewer");
  assert.deepEqual(await times(), Array(3).fill("60 min"));
  await p.click("#fewer");
  assert.deepEqual(await times(), Array(2).fill("90 min"));
  assert.equal(await p.evaluate('document.getElementById("fewer").disabled'), true);
  for (let i = 0; i < 4; i++) await p.click("#more");
  assert.equal((await names()).length, 6);
  assert.equal(await p.evaluate('document.getElementById("more").disabled'), true);
  await p.click("#stop");
  assert.equal(await p.evaluate('document.getElementById("stop").getAttribute("aria-pressed")'), "true");
  assert.ok(await drawn(p) <= 2, "The run still draws");
  const before = await p.evaluate("window.pictures");
  await p.click("#stop");
  await until(() => p.evaluate(`window.pictures > ${before + 4}`), "The run did not go on"); // A computer without a graphics card draws a few pictures in a second.
});

page("“It broke” shows the backup in its place, and goes back", async (open) => {
  const p = await visit(open);
  const line = () => p.text("#line"), high = () => p.evaluate("document.documentElement.scrollHeight");
  for (const width of [320, 390, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    const before = await high();
    assert.equal(await line(), "“This is our plant. It is dry.”");
    await p.evaluate('document.getElementById("broke").focus()');
    await p.key("Enter");
    await until(async () => await line() === "Plan B: Ben plays the video.", "The backup does not show");
    assert.equal(await high(), before, `The page jumps at ${width}`);
    assert.equal(await p.evaluate("document.activeElement.textContent"), "It works again");
    await p.key("Enter");
    await until(async () => await line() !== "Plan B: Ben plays the video.", "The first words do not come back");
  }
  assert.equal(await p.evaluate('document.getElementById("line").getAttribute("aria-live")'), "polite");
  assert.equal(await p.evaluate("location.pathname"), "/");
});

page("every link of the page goes to a place that is there", async (open) => {
  const p = await visit(open);
  const links = await p.evaluate('[...new Set([...document.querySelectorAll("a")].map((link) => link.href))]');
  for (const link of links.filter((address) => address.startsWith(p.url))) {
    const { hash } = new URL(link);
    assert.equal((await fetch(link)).status, 200, link);
    if (new URL(link).pathname === "/" && hash) assert.equal(await p.evaluate(`Boolean(document.querySelector(${JSON.stringify(hash)}))`), true, link);
  }
  for (const path of ["", "join/"]) { // The picture that a chat shows next to a link.
    const [, picture] = (await (await fetch(p.url + path)).text()).match(/og:image" content="https:\/\/[^/]+\/([^"]+)"/);
    const answer = await fetch(p.url + picture);
    assert.deepEqual([answer.status, answer.headers.get("content-type")?.split(";")[0]], [200, "image/jpeg"], picture);
  }
  for (const path of ["", "join/", "404.html"]) { // "npm run build" puts the marbles into each page.
    const html = await (await fetch(p.url + path)).text(), drawings = [...html.matchAll(/<use href="#([^"]+)"/g)].map(([, name]) => name);
    assert.ok(drawings.includes("m-red"), path);
    for (const name of drawings) assert.ok(html.includes(`id="${name}"`), `${path}: ${name}`);
  }
  assert.ok(links.some((link) => link.endsWith("app/#start")) && links.some((link) => link.endsWith("app/#install")));
});

page("without 3D the page has one still marble, and with less motion it has no button to stop", async (open) => {
  const p = await visit(open, () => { HTMLCanvasElement.prototype.getContext = () => null; });
  await until(() => p.visible("#still"), "The still marble does not show");
  assert.equal(await p.visible("#stop"), false);
  assert.equal(await p.evaluate('performance.getEntriesByType("resource").some(({ name }) => name.endsWith("three.js"))'), false);
  const calm = controls(await open(countPictures, "about:blank"));
  await calm.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await calm.go(calm.url);
  await until(() => calm.evaluate('document.getElementById("stop").hasAttribute("aria-pressed")'), "The marble run did not start");
  assert.equal(await calm.visible("#stop"), false);
  await until(async () => await drawn(calm) === 0, "The run still draws");
  assert.equal(await calm.evaluate("window.pictures"), 1); // One still picture, and no more work.
});

page("the page for a wrong address works at any depth, and goes to the start", async (open) => {
  const p = await visit(open);
  await p.go(`${p.url}404.html`);
  assert.equal(await p.text("h1"), "Off the track.");
  const addresses = await p.evaluate('[...document.querySelectorAll("a, link")].map((part) => part.getAttribute("href"))');
  for (const address of addresses) {
    assert.match(address, /^\//); // From the root, because the host shows this page at "/a/deep/address" too.
    assert.equal((await fetch(new URL(address, p.url))).status, 200, address);
  }
  assert.equal(await p.evaluate('document.querySelector("main .button").href'), p.url);
  for (const width of [320, 390, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width);
  }
});

page("the page fits each screen", async (open) => {
  const p = await visit(open);
  for (const width of [320, 390, 768, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width);
    const small = await p.evaluate('[...document.querySelectorAll("button, .button")].filter((button) => button.checkVisibility() && button.getBoundingClientRect().height < 43.5).map((button) => button.textContent || button.id)');
    assert.deepEqual(small, [], width);
    // On a phone, the button to stop has its own place in the first part, so it covers no words.
    if (await p.visible("#stop")) assert.equal(await p.evaluate('getComputedStyle(document.getElementById("stop")).position'), width < 800 ? "absolute" : "fixed", width);
  }
});

/** The same server, but the scripts and the board of the team come late. So the browser draws the page before they are here, as on a slow computer. */
const late = (start) => async () => {
  const { server, url } = await start(), [answer] = server.listeners("request");
  const board = { ok: true, me: "Ana", repository: "team/garden", team: exampleTeam(Date.now()), merged: ["T1"], waits: {}, next: "T2" };
  server.removeAllListeners("request").on("request", (request, response) => {
    if (request.url === "/api/team") setTimeout(() => response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(board)), 500);
    else setTimeout(answer, request.url.endsWith(".js") ? 100 : 0, request, response);
  });
  return { server, url };
};

/** How far the page jumped until now. Without the space that styles.css keeps free, it was more than 0.4. */
const countJumps = () => {
  window.jumps = 0;
  new PerformanceObserver((list) => list.getEntries().forEach(({ value }) => { window.jumps += value; })).observe({ type: "layout-shift", buffered: true });
};

async function staysStill(open, places, ready) {
  const p = controls(await open(countJumps, "about:blank"));
  await p.send("Page.bringToFront");
  for (const width of [1440, 390]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: false });
    for (const place of places) {
      await p.go("about:blank"); // Only another "#" does not load the page again.
      await p.go(p.url + place);
      await until(() => p.evaluate(ready), `${place} did not start`);
      await p.evaluate("new Promise((done) => setTimeout(done, 200))"); // The browser counts a jump after it draws it.
      const jumps = await p.evaluate("window.jumps");
      assert.ok(jumps < 0.05, `${place || "The page of a team"} jumps at ${width} pixels: ${jumps.toFixed(3)}`);
    }
  }
}

scenario("the app does not jump when its scripts come late", (open) =>
  staysStill(open, ["app/", "app/#demo", "app/#questions", "app/#submission"], '!document.getElementById("not-started")'), late(website));

scenario("the page of a team does not jump when its board comes late", (open) =>
  staysStill(open, [""], 'document.querySelectorAll(".task").length > 0'), late(serve));

page("without JavaScript the app says what it needs", async (open) => {
  const p = controls(await open(undefined, "about:blank"));
  await p.send("Emulation.setScriptExecutionDisabled", { value: true });
  await p.go(`${p.url}app/`);
  assert.equal(await p.evaluate('document.querySelector("noscript p").checkVisibility({ visibilityProperty: true })'), true);
  assert.equal(await p.visible("#not-started"), false); // It has the same place, and it covered these words.
});
