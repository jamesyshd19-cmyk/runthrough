// The first page of the website.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { serve } from "../scripts/serve.mjs";
import { exampleTeam } from "../src/team-example.js";
import { strayFiles } from "../src/team.js";
import { scenario, until } from "./browser.js";
import { controls, delayedCopy } from "./controls.js";
import { website } from "./website.js";

const page = (name, run) => scenario(name, run, website);
const countPictures = () => {
  window.pictures = 0; // How many times the page drew something.
  const real = window.requestAnimationFrame;
  window.requestAnimationFrame = (run) => real((now) => { window.pictures++; run(now); });
};
/** How many pictures the page draws in a moment. */
const drawn = (p) => p.evaluate("new Promise((done) => { const before = window.pictures; setTimeout(() => done(window.pictures - before), 400); })");
const isRunning = (p) => until(() => p.evaluate('!document.getElementById("stop").hidden && document.getElementById("still").hasAttribute("hidden")'), "The marble run did not start");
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
  const isOff = (id) => p.evaluate(`document.getElementById("${id}").getAttribute("aria-disabled") === "true"`);
  assert.equal(await isOff("fewer"), true);
  await p.evaluate('document.getElementById("fewer").focus({ preventScroll: true })');
  await p.key("Enter"); // One more press changes nothing, and the keyboard keeps its place.
  assert.equal((await names()).length, 2);
  assert.equal(await p.evaluate("document.activeElement.id"), "fewer");
  for (let i = 0; i < 4; i++) await p.click("#more");
  assert.equal((await names()).length, 6);
  assert.deepEqual(await times(), Array(6).fill("30 min")); // The parts are fair for a large team too.
  assert.equal(await isOff("more"), true);
  // A slow computer stops the run by itself. After the first press, only the visitor decides.
  const isStopped = () => p.evaluate('document.getElementById("stop").getAttribute("aria-pressed") === "true"');
  await p.click("#stop");
  if (!await isStopped()) await p.click("#stop");
  assert.equal(await isStopped(), true);
  assert.ok(await drawn(p) <= 2, "The run still draws");
  const before = await p.evaluate("window.pictures");
  await p.click("#stop");
  await until(() => p.evaluate(`window.pictures > ${before + 4}`), "The run did not go on"); // A computer without a graphics card draws a few pictures in a second.
});

page("the marbles are there again after the graphics card was lost, also when they stand still", async (open) => {
  const p = await visit(open);
  await isRunning(p);
  const isStopped = () => p.evaluate('document.getElementById("stop").getAttribute("aria-pressed") === "true"');
  while (!await isStopped()) await p.click("#stop");
  const everyBend = hidden => p.evaluate(`[...document.querySelectorAll(".still-run")].every(bend => bend.hidden === ${hidden})`);
  assert.equal(await everyBend(true), true);
  const picture = async () => (await p.send("Page.captureScreenshot")).data;
  let before;
  await until(async () => before === (before = await picture()), "The marbles still move"); // The last picture can come late on a slow computer.
  /** How much of the page clearly looks different from before. The eyes can move a little with each picture. */
  const change = async () => p.evaluate(`(async () => {
    const [a, b] = await Promise.all(${JSON.stringify([before, await picture()])}.map(async (data) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (letter) => letter.charCodeAt())]));
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height).data;
    }));
    let count = 0;
    for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] + a[i + 1] + a[i + 2] - b[i] - b[i + 1] - b[i + 2]) > 36) count++;
    return count / (a.length / 4);
  })()`);
  await p.evaluate('window.card = document.getElementById("run").getContext("webgl2").getExtension("WEBGL_lose_context"); card.loseContext()');
  await until(async () => await change() > 0.01, "The marbles did not go away");
  await until(() => p.visible("#still"), "The still marble does not take their place"); // Not each graphics card comes back.
  assert.equal(await p.visible("#stop"), false);
  assert.equal(await everyBend(false), true);
  await p.evaluate("card.restoreContext()");
  await until(async () => !await p.visible("#still") && await p.visible("#stop"), "The still marble stays");
  assert.equal(await everyBend(true), true);
  await until(async () => await change() < 0.003, "The marbles do not look as before"); // With their light too.
});

page("“It broke” shows the backup in its place, and goes back", async (open) => {
  const p = await visit(open);
  const line = () => p.text("#line");
  const size = () => p.evaluate('[document.documentElement.scrollHeight, document.getElementById("broke").offsetWidth]');
  for (const width of [320, 390, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    const before = await size();
    assert.equal(await line(), "“This is our plant. It is dry.”");
    assert.equal(await p.text("#speaker"), "Chloe");
    await p.evaluate('document.getElementById("broke").focus()');
    await p.key("Enter");
    await until(async () => await line() === "Plan B: Ben plays the video.", "The backup does not show");
    assert.equal(await p.text("#speaker"), "Ben");
    assert.equal(await p.evaluate('document.querySelector("#speaker use").getAttribute("href")'), "#m-blue");
    assert.deepEqual(await size(), before, `The page or the button moves at ${width}`);
    assert.equal(await p.evaluate("document.activeElement.textContent"), "It works again");
    await p.key("Enter");
    await until(async () => await line() !== "Plan B: Ben plays the video.", "The first words do not come back");
    assert.equal(await p.text("#speaker"), "Chloe");
    assert.equal(await p.evaluate('document.querySelector("#speaker use").getAttribute("href")'), "#m-green");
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
  for (const path of ["", "join/", "app/"]) { // The picture that a chat shows next to a link.
    const [, picture] = (await (await fetch(p.url + path)).text()).match(/og:image" content="https:\/\/[^/]+\/([^"]+)"/);
    const answer = await fetch(p.url + picture);
    assert.deepEqual([answer.status, answer.headers.get("content-type")?.split(";")[0]], [200, "image/jpeg"], picture);
  }
  for (const path of ["", "join/", "404.html"]) { // "npm run build:site" puts the marbles and the styles into each page.
    const html = await (await fetch(p.url + path)).text(), drawings = [...html.matchAll(/<use href="#([^"]+)"/g)].map(([, name]) => name);
    assert.ok(drawings.includes("m-red"), path);
    for (const name of drawings) assert.ok(html.includes(`id="${name}"`), `${path}: ${name}`);
    assert.ok(!html.includes('rel="stylesheet"'), path);
    await p.go(p.url + path);
    assert.match(await p.evaluate("getComputedStyle(document.body).fontFamily"), /Figtree/, path); // The policy of the page allows its own styles.
    await until(() => p.evaluate("document.fonts.check('16px Figtree')"), `${path}: the typeface does not come`);
  }
  for (const link of links.filter((address) => address.includes("/blob/main/docs/") && address.includes("#"))) { // A title in the guide that changed breaks its link.
    const [, file, place] = link.match(/(docs\/[^#]+)#(.+)/);
    const titles = (await readFile(new URL(`../${file}`, import.meta.url), "utf8")).match(/^#+ .+/gm).map((title) => title.replace(/^#+ /, "").toLowerCase().replace(/[^\w\- ]/g, "").replaceAll(" ", "-"));
    assert.ok(titles.includes(place), link);
  }
  assert.ok(links.some((link) => link.endsWith("app/#start")) && links.some((link) => link.endsWith("app/#install")));
});

page("a phone can pause the track at the top and read the whole example with large text", async open => {
  const p = await visit(open);
  await p.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await isRunning(p);
  await p.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await p.click(".messages summary");
  await p.click("#broke");
  assert.ok(await p.visible(".chat"));
  assert.equal(await p.text("#speaker"), "Ben");
  for (const size of [16, 32]) {
    await p.send("Page.setFontSizes", { fontSizes: { standard: size } });
    for (const width of [320, 390]) {
      await p.send("Emulation.setDeviceMetricsOverride", { width, height: 568, deviceScaleFactor: 1, mobile: true });
      const check = await p.evaluate(`(() => {
        const pause = document.querySelector("#stop").getBoundingClientRect();
        const logo = document.querySelector(".wordmark").getBoundingClientRect();
        const clipped = [...document.querySelectorAll(".in button, .button, .plan, .crew li, .changes li, .conflict, .chat li, .review, .stage, .words")].filter(n =>
          n.checkVisibility() && (n.scrollWidth > n.clientWidth + 1 || n.getBoundingClientRect().right > innerWidth + 1));
        return [document.documentElement.scrollWidth, getComputedStyle(document.documentElement).fontSize,
          pause.bottom <= innerHeight && pause.left > logo.right, clipped.map(n => n.textContent.slice(0, 24))];
      })()`);
      assert.deepEqual(check, [width, size + "px", true, []]);
      const skip = await p.evaluate(`(() => {
        const link = document.querySelector(".skip");
        link.focus({ preventScroll: true });
        const { left, right, top } = link.getBoundingClientRect();
        const style = getComputedStyle(link), ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        link.blur();
        const bottom = link.getBoundingClientRect().bottom;
        return { left, right, top, ring, width: innerWidth, bottom };
      })()`);
      assert.ok(skip.left >= skip.ring && skip.top >= skip.ring && skip.right + skip.ring <= skip.width && skip.bottom <= 0,
        `The skip link must fit and then clear the header at ${width}px with ${size}px text: ${JSON.stringify(skip)}`);
    }
  }
});

page("on a phone, the buttons lead only to things that a phone can do", async (open) => {
  const p = await visit(open, () => { navigator.share = async ({ url }) => { window.shared = url; }; });
  const buttons = () => p.evaluate('[...document.querySelectorAll("a.button")].filter((button) => button.checkVisibility()).map((button) => button.textContent)');
  assert.deepEqual(await buttons(), ["Try the example", "Start a team", "What you need", "Start a team", "Install the app"]);
  await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await p.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await until(async () => (await buttons()).join() === "Try the example,What you need,Try the example,Send me the link", "A phone has other buttons");
  assert.equal(await p.visible('header a[href="#how"]'), true);
  await p.click("#send");
  assert.equal(await p.evaluate("window.shared"), `${p.url}app/#start`);
  assert.equal(await p.evaluate("location.pathname"), "/");
});

const observeStart = () => {
  const { getContext } = HTMLCanvasElement.prototype;
  HTMLCanvasElement.prototype.getContext = function (...args) {
    if (this.id === "run") window.triedMarbles = true;
    return getContext.apply(this, args);
  };
};

/** The still image is visible even before the page tries 3D. Check the fallback after that attempt. */
async function visitWithout3D(open, init, motion = "no-preference") {
  const p = controls(await open(init, "about:blank"));
  await p.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${observeStart})()` });
  await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: motion }] });
  await p.go(p.url);
  await until(() => p.evaluate("window.triedMarbles"), "The page did not try to start the marble run");
  // Reuse the exact module URL so this import waits for the same result.
  const result = await p.evaluate(`import(performance.getEntriesByType("resource")
    .find(({ name }) => new URL(name).pathname.endsWith("/run.js")).name)
    .then(() => "It runs", ({ message }) => message)`);
  assert.equal(result, "No 3D");
  assert.deepEqual([await p.visible("#still"), await p.visible("#stop"), await p.evaluate(track)], [true, false, "block"]);
  return p;
}

page("without 3D the page shows the drawn track, and with less motion it has no button to stop", async (open) => {
  for (const init of [() => { HTMLCanvasElement.prototype.getContext = () => null; }, () => {
    const real = HTMLCanvasElement.prototype.getContext; // The browser says that the processor must do all the work.
    HTMLCanvasElement.prototype.getContext = function (kind, options) { return options?.failIfMajorPerformanceCaveat ? null : real.call(this, kind, options); };
  }, () => { WebGL2RenderingContext.prototype.getParameter = () => "ANGLE (Google, Vulkan (SwiftShader Device), SwiftShader driver)"; }]) {
    await visitWithout3D(open, init);
  }
  const calm = controls(await open(countPictures, "about:blank"));
  await calm.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await calm.go(calm.url);
  await until(() => calm.evaluate('document.getElementById("stop").hasAttribute("aria-pressed")'), "The marble run did not start");
  assert.equal(await calm.visible("#stop"), false);
  await until(() => calm.evaluate("window.pictures > 1"), "The still picture did not come");
  await until(async () => await drawn(calm) === 0, "The run still draws");
  assert.equal(await calm.evaluate("window.pictures"), 2); // The words of the page, then one still picture, and no more work.
});

page("Plant Pal shows the same team, handoff and messages as the public board", async (open) => {
  const p = await visit(open);
  const team = exampleTeam(Date.now());
  assert.deepEqual(await p.evaluate('[...document.querySelectorAll(".crew b")].map(b => b.textContent)'), team.people.map(({ name, agent }) => name + "’s " + agent));
  const files = await p.evaluate('[...document.querySelectorAll(".changes li")].map(row => [row.querySelector("code").textContent, row.querySelector("span").textContent])');
  assert.equal(files.length, 2);
  const [[own, chloe], [other, ana]] = files;
  assert.equal(chloe, team.tasks.find(task => task.id === "T3").owner);
  assert.deepEqual(strayFiles(team, "T3", [own, other]), {
    taken: [{ file: other, id: "T2", owner: ana }], others: [], unplanned: [],
  });
  assert.equal(await p.visible(".chat"), false);
  await p.evaluate('document.querySelector(".messages summary").focus()');
  await p.key("Enter");
  await until(() => p.visible(".chat"), "The team messages did not open");
  assert.deepEqual(await p.evaluate('[...document.querySelectorAll(".chat p")].map(p => p.textContent)'), team.messages.map(({ from, to, text }) => from + " to " + to + " " + text));
  for (const width of [320, 390, 481, 961, 1440, 3440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    assert.deepEqual(await p.evaluate('[...document.querySelectorAll(".crew span")].filter(s => s.checkVisibility()).map(s => s.textContent)'), ["Working", "Waiting for Ana", "Working"], width);
    assert.deepEqual(await p.evaluate('[...document.querySelectorAll(".crew p, .chat p, .changes li")].filter(p => p.scrollWidth > p.clientWidth).map(p => p.textContent)'), [], `Long text at ${width}px`);
  }
  await p.evaluate('document.querySelector(".board a").focus()');
  await p.key("Enter");
  await until(() => p.evaluate('location.hash === "#build" && Boolean(document.querySelector("#open-T4"))').catch(() => false), "The Plant Pal board did not open");
  assert.equal(await p.evaluate("location.hash"), "#build");
  assert.match(await p.text("#team-progress"), /1 of 5 tasks done/);
  assert.match(await p.text("#open-T4"), /Waits for T2/);
});

page("a late invitation or command cannot speak for a new repository", async open => {
  const p = controls(await open(delayedCopy, "about:blank"));
  await p.go(`${p.url}app/#start`);
  await p.fill("#setup-repository", "ana/first");
  await p.click("#copy-invite");
  await p.click("#copy-join");
  await p.fill("#setup-repository", "ben/second");
  await p.evaluate("window.writes[0](false); window.writes[1](true)");
  assert.equal(await p.visible("#invite-copy"), false);
  assert.equal(await p.text("#invite-status"), "");
  assert.equal(await p.text("#join-status"), "");
  assert.match(await p.text("#setup-join"), /ben\/second$/);
  await p.click("#copy-invite-link");
  await p.fill("#setup-repository", "ana/first");
  await p.evaluate('document.getElementById("copy-invite-link").focus(); window.writes[2](false)');
  assert.equal(await p.visible("#invite-copy"), false);
  assert.equal(await p.text("#invite-status"), "");
});

page("changing projects clears a copied plan instruction but keeps the draft", async open => {
  const p = controls(await open(delayedCopy, "about:blank"));
  await p.go(`${p.url}app/#start`);
  await p.fill("#setup-repository", "ana/first");
  await p.click("#copy-join");
  await p.click(/^Write the plan now$/);
  await p.fill("#plan-text", "Measure soil moisture");
  await p.click("#copy-plan");
  await p.evaluate("window.writes[1](true)");
  await until(async () => (await p.text("#plan-status")).startsWith("Copied"), "The plan was not copied");
  await p.click(/^Write the plan now$/);
  await p.fill("#setup-repository", "ben/second");
  await p.evaluate("window.writes[0](true)");
  await p.click(/^Write the plan now$/);
  assert.match(await p.evaluate("window.copied"), /join ana\/first$/);
  assert.equal(await p.text("#plan-status"), "");
  assert.equal(await p.evaluate('document.getElementById("plan-text").value'), "Measure soil moisture");
});

page("the install command answers only for this visit, even on the same button", async open => {
  const p = controls(await open(delayedCopy, "about:blank"));
  await p.go(`${p.url}app/#install`);
  for (const ok of [true, false]) {
    await p.click("#copy-app");
    await p.key("Escape");
    await until(async () => !await p.visible("#app-dialog"), "The window did not close");
    await p.click("#get-app");
    await p.wait("#copy-app");
    await p.evaluate(`document.getElementById("copy-app").focus(); window.writes.at(-1)(${ok})`);
    assert.equal(await p.text("#app-status"), "");
    assert.equal(await p.evaluate("getSelection().toString()"), "");
  }
  await p.click("#copy-app");
  await p.evaluate("window.writes.at(-1)(true)");
  assert.equal(await p.text("#app-status"), "Copied.");
});

page("Get the app fits a 320 px phone with double text and keeps a blocked link in reach", async (open) => {
  const p = controls(await open(delayedCopy, "about:blank"));
  await p.send("Emulation.setUserAgentOverride", { userAgent: "iPhone" });
  await p.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, deviceScaleFactor: 1, mobile: true });
  await p.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  await p.go(`${p.url}app/#install`);
  await p.wait("#app-phone");
  await p.evaluate("document.fonts.ready.then(() => true)");
  assert.ok(await p.evaluate('(d => d.scrollWidth <= d.clientWidth)(document.getElementById("app-dialog"))'));
  assert.ok(await p.evaluate(`(() => {
    const close = document.querySelector("#app-dialog .close");
    const { x, y, width, height } = close.getBoundingClientRect();
    return close.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })()`), "The Close button is out of reach");
  await p.click("#send-app");
  await p.key("Escape");
  await until(async () => !await p.visible("#app-dialog"), "The window did not close");
  await p.click("#get-app");
  await p.wait("#app-phone");
  await p.evaluate("window.writes[0](false)");
  assert.equal(await p.text("#send-app-status"), "");
  assert.equal(await p.visible("#send-app-link"), false);
  await p.click("#send-app");
  await p.evaluate("window.writes[1](false)");
  await until(() => p.evaluate("getSelection().toString() === location.origin + location.pathname + '#install'"), "The link is not selected");
  assert.ok(await p.evaluate(`(() => {
    const link = document.querySelector("#send-app-link").getBoundingClientRect();
    const box = document.querySelector("#app-dialog").getBoundingClientRect();
    return link.top >= box.top && link.bottom <= box.bottom;
  })()`));
});

page("the app that the browser opens early starts only when the person opens it", async (open) => {
  const p = await visit(open, () => { Object.defineProperty(document, "prerendering", { get: () => !window.isOpen }); });
  await p.go(`${p.url}app/#demo`);
  const count = () => p.evaluate('document.getElementById("next-count").textContent');
  await p.evaluate("new Promise((done) => setTimeout(done, 300))");
  assert.equal(await count(), "");
  await p.evaluate('window.isOpen = true, document.dispatchEvent(new Event("prerenderingchange"))');
  await until(async () => /done/.test(await count()), "The app did not start");
});

page("with high contrast each button has a line, and on the dark part the focus is easy to see", async (open) => {
  const p = await visit(open);
  await isRunning(p);
  await p.send("Page.bringToFront");
  await p.evaluate('document.getElementById("broke").focus()');
  await p.key("Enter"); // The browser shows the focus after a key.
  assert.equal(await p.evaluate('getComputedStyle(document.getElementById("broke")).outlineColor'), "rgb(255, 200, 58)");
  await p.send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
  assert.deepEqual(await p.evaluate('[...document.querySelectorAll("button, .button")].filter((button) => button.checkVisibility() && getComputedStyle(button).borderTopStyle !== "solid").map((button) => button.id || button.textContent)'), []);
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
  for (const height of [640, 720]) { // A low laptop window shows the whole picture, without a little scroll.
    await p.send("Emulation.setDeviceMetricsOverride", { width: 1280, height, deviceScaleFactor: 1, mobile: false });
    assert.equal(await p.evaluate("document.documentElement.scrollHeight"), height);
  }
});

const resize = async (p, width, height) => {
  await p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  // The run is ready when its picture has the form of the window again.
  await until(() => p.evaluate(`(() => { const { width, height } = document.getElementById("run"); return innerWidth === ${width} && Math.abs(width / height - ${width / height}) < 0.01; })()`), `The run does not fit ${width}x${height}`);
};

page("on a wide screen, the words keep their width", async (open) => {
  const p = await visit(open);
  const lines = () => p.evaluate(`[...document.querySelectorAll(".words")].map((words) => {
    const title = words.querySelector("h2");
    return [words.offsetWidth > 500, Math.round(title.offsetHeight / parseFloat(getComputedStyle(title).lineHeight)) <= 3].join();
  })`);
  for (const width of [1440, 1536, 1920, 2560, 3440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    assert.deepEqual(await lines(), Array(4).fill("true,true"), width);
  }
});

page("the run keeps its form when only the height of the window changes", async (open) => {
  const p = await visit(open);
  await isRunning(p);
  await resize(p, 390, 740);
  await p.evaluate('document.body.style.height = document.body.offsetHeight + "px"'); // On a phone, the page stays as long as it is.
  await p.evaluate("new Promise((done) => setTimeout(done, 400))"); // This change can build the run once more. Wait for that one.
  await resize(p, 390, 844);
});

page("the page fits each screen", async (open) => {
  const p = await visit(open);
  for (const width of [320, 390, 768, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width);
    const small = await p.evaluate(`[...document.querySelectorAll("button, .button, header a, footer a")].filter(link =>
      link.checkVisibility() && link.getBoundingClientRect().height < 43.5
    ).map(link => link.textContent || link.id)`);
    assert.deepEqual(small, [], `A control is less than 44px tall at ${width}px`);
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

async function staysStill(open, places, ready, widths = [1440, 390]) {
  const p = controls(await open(countJumps, "about:blank"));
  await p.send("Page.bringToFront");
  for (const width of widths) {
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
  staysStill(open, [""], 'document.querySelectorAll(".task").length > 0', [1440, 390, 375, 320]), late(serve));

page("without JavaScript the app says what it needs", async (open) => {
  const p = controls(await open(undefined, "about:blank"));
  await p.send("Emulation.setScriptExecutionDisabled", { value: true });
  await p.go(`${p.url}app/`);
  assert.equal(await p.evaluate('document.querySelector("noscript p").checkVisibility({ visibilityProperty: true })'), true);
  assert.equal(await p.visible("#not-started"), false); // It has the same place, and it covered these words.
});

/** Goes to the end of the page. Then it gives the links of the last part that a press in the middle of a line does not reach. */
const covered = (p) => p.evaluate(`(() => {
  scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
  return [...document.querySelectorAll(".last a")].filter((link) => link.checkVisibility() && [...link.getClientRects()].some(({ left, top, width, height }) => {
    const y = top + height / 2;
    return y > 0 && y < innerHeight && !link.contains(document.elementFromPoint(left + width / 2, y));
  })).map((link) => link.textContent);
})()`);

page("nothing covers the last links of the page", async (open) => {
  const p = await visit(open);
  // The empty space over the footer covered them in a low window that is not much wider than a tablet.
  for (const [width, height] of [[961, 600], [1001, 640], [1121, 700], [1241, 768], [1440, 900], [390, 844]]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    assert.deepEqual(await covered(p), [], `${width}x${height}`);
  }
  await p.click('footer a[href="#top"]');
  await until(() => p.evaluate('location.hash === "#top" && scrollY === 0'), "The link in the footer did not return to the top");
});

page("on a phone turned sideways the example and requirements fit above the fold", async (open) => {
  const p = controls(await open(undefined, "about:blank"));
  await p.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await p.go(p.url);
  await p.evaluate("document.fonts.ready.then(() => true)");
  for (const [width, height] of [[568, 320], [640, 360], [667, 375], [812, 375], [844, 390], [932, 430]]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
    const links = await p.evaluate(`[...document.querySelectorAll(".hero .actions a")].filter(link => link.checkVisibility()).map(link => {
      const box = link.getBoundingClientRect();
      return [link.getAttribute("href"), box.bottom <= innerHeight && box.top >= 0 && box.left >= 0 && box.right <= innerWidth && box.height >= 44];
    })`);
    assert.deepEqual(links, [["app/", true], ["#need", true]], `${width}x${height}`);
  }
});

const track = 'getComputedStyle(document.querySelector("#how .still-run")).display';

page("without JavaScript the page shows the plan and a drawn track, and no button that does nothing", async (open) => {
  const p = await visit(open);
  const plan = () => p.evaluate('[...document.querySelectorAll("#split li")].map((row) => [row.className, row.querySelector("use").getAttribute("href"), row.textContent.replace(/\\s+/g, " ").trim()].join())');
  const real = await plan();
  await isRunning(p);
  assert.equal(await p.evaluate(track), "none"); // The run is there, so the drawing is not.
  await p.send("Emulation.setScriptExecutionDisabled", { value: true });
  await p.go(p.url);
  assert.deepEqual(await plan(), real); // The rows of index.html are the ones that site.js makes.
  assert.equal(real.length, 4);
  assert.equal(await p.evaluate(track), "block");
  assert.equal(await p.visible("#still"), true);
  assert.deepEqual(await p.evaluate('[...document.querySelectorAll("button")].filter((button) => button.checkVisibility()).map((button) => button.id)'), []);
  for (const width of [320, 390, 961, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width);
  }
});

page("without 3D the drawn track takes the place of the run, and the page keeps its length", async (open) => {
  const p = await visitWithout3D(open, () => { HTMLCanvasElement.prototype.getContext = () => null; });
  for (const [width, size] of [[320, 16], [320, 32], [390, 16], [480, 16], [1440, 16]]) {
    await p.send("Page.setFontSizes", { fontSizes: { standard: size } });
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    // Simulate the swap even on a computer without WebGL. The context-loss test checks the real swap.
    const high = (isHidden) => p.evaluate(`document.querySelectorAll("#still, .still-run").forEach(drawing =>
      drawing.toggleAttribute("hidden", ${isHidden})), [${track}, document.documentElement.scrollHeight]`);
    const [run, before] = await high(true), [drawn, after] = await high(false);
    assert.deepEqual([run, drawn], ["none", "block"]);
    assert.equal(after, before, width);
    assert.ok(await p.evaluate(`document.querySelector("#get .still-run").getBoundingClientRect().bottom <=
      document.querySelector("footer").getBoundingClientRect().top`), `The track crosses the footer at ${width}px with ${size}px text`);
  }
  assert.equal((await p.evaluate('document.querySelectorAll("#split li").length')), 4);
  await p.click("#more"); // The buttons of the plan do not need 3D.
  assert.equal((await p.evaluate('document.querySelectorAll("#split li").length')), 5);
});

page("opening the team messages keeps the focused control in place above the drawn track", async (open) => {
  const p = await visitWithout3D(open, () => { HTMLCanvasElement.prototype.getContext = () => null; }, "reduce");
  await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
  await p.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  await p.evaluate("document.fonts.ready.then(() => true)");
  await p.evaluate('document.querySelector(".messages summary").focus()');
  const position = () => p.evaluate(`new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => {
    const control = document.querySelector(".messages summary");
    done([control === document.activeElement, Math.round(control.getBoundingClientRect().top)]);
  })))`);
  const [focused, top] = await position();
  assert.ok(focused && top >= 0 && top < 800);
  for (const expanded of [true, false]) {
    await p.key("Enter");
    assert.equal(await p.visible(".chat"), expanded);
    const [keptFocus, after] = await position();
    assert.ok(keptFocus && Math.abs(after - top) <= 1, `The messages control moved from ${top} to ${after}`);
  }
});

page("without 3D the keyboard works, also with less motion, and the page does not take the focus", async (open) => {
  for (const motion of ["no-preference", "reduce"]) {
    const p = await visitWithout3D(open, () => { HTMLCanvasElement.prototype.getContext = () => null; }, motion);
    assert.equal(await p.evaluate("document.activeElement === document.body"), true, motion);
    const press = async (id) => {
      await p.evaluate(`document.getElementById("${id}").focus()`);
      await p.key("Enter");
      assert.equal(await p.evaluate("document.activeElement.id"), id, motion);
    };
    const friends = () => p.evaluate('document.querySelectorAll("#split li").length');
    await press("more");
    assert.equal(await friends(), 5);
    await press("fewer");
    assert.equal(await friends(), 4);
    await press("broke");
    assert.equal(await p.text("#line"), "Plan B: Ben plays the video.");
    assert.deepEqual([await p.visible("#still"), await p.visible("#stop")], [true, false], motion);
  }
});
