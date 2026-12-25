// The first page of the website.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
  await p.evaluate("card.restoreContext()");
  await until(async () => !await p.visible("#still") && await p.visible("#stop"), "The still marble stays");
  await until(async () => await change() < 0.003, "The marbles do not look as before"); // With their light too.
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

page("on a phone, the buttons lead only to things that a phone can do", async (open) => {
  const p = await visit(open, () => { navigator.share = async ({ url }) => { window.shared = url; }; });
  const buttons = () => p.evaluate('[...document.querySelectorAll("a.button")].filter((button) => button.checkVisibility()).map((button) => button.textContent)');
  assert.deepEqual(await buttons(), ["Try the example", "Start a team", "What you need", "Start a team", "Install the app"]);
  await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await p.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await until(async () => (await buttons()).join() === "Try the example,What you need,Try the example,Send me the link", "A phone has other buttons");
  await p.click("#send");
  assert.equal(await p.evaluate("window.shared"), `${p.url}app/#start`);
  assert.equal(await p.evaluate("location.pathname"), "/");
});

page("without 3D or a graphics card the page has one still marble, and with less motion it has no button to stop", async (open) => {
  for (const init of [() => { HTMLCanvasElement.prototype.getContext = () => null; }, () => {
    const real = HTMLCanvasElement.prototype.getContext; // The browser says that the processor must do all the work.
    HTMLCanvasElement.prototype.getContext = function (kind, options) { return options?.failIfMajorPerformanceCaveat ? null : real.call(this, kind, options); };
  }, () => { WebGL2RenderingContext.prototype.getParameter = () => "ANGLE (Google, Vulkan (SwiftShader Device), SwiftShader driver)"; }]) {
    const p = await visit(open, init);
    await until(() => p.visible("#still"), "The still marble does not show");
    assert.equal(await p.visible("#stop"), false);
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

/** The words, names and buttons that the marble run goes behind, on the whole page. It looks at the real picture. */
const onTrack = async (y) => {
  const run = document.getElementById("run"), copy = document.createElement("canvas"), pen = copy.getContext("2d", { willReadFrequently: true });
  const words = [...document.querySelectorAll(".part .in :is(h1, h2, h3, p, a, b, button, .crew span, .need li, .tube)")].filter((part) => part.checkVisibility());
  const boxes = (part) => {
    if (part.matches(".button, button, .chat p, .tube")) return [part.getBoundingClientRect()];
    const text = document.createRange();
    text.selectNodeContents(part);
    return [...text.getClientRects()];
  };
  const found = new Set();
  [copy.width, copy.height] = [innerWidth, innerHeight];
  // A picture with 3D can only be read in the moment after it is drawn. The run draws first, because it listened first.
  await new Promise((done) => {
    addEventListener("scroll", () => requestAnimationFrame(() => {
      pen.clearRect(0, 0, copy.width, copy.height);
      pen.drawImage(run, 0, 0, copy.width, copy.height);
      done();
    }), { once: true });
    scrollTo({ top: y, behavior: "instant" });
  });
  const { data } = pen.getImageData(0, 0, copy.width, copy.height);
  for (const part of words) {
    let hits = 0;
    for (const { left, right, top, bottom } of boxes(part)) {
      for (let v = Math.max(0, Math.round(top)); v < Math.min(bottom, innerHeight); v += 2) for (let u = Math.max(0, Math.round(left)); u < Math.min(right, innerWidth); u += 2) {
        if (data[(v * copy.width + u) * 4 + 3] > 128) hits++; // The shadow is lighter than this.
      }
    }
    if (hits > 40) found.add(part.textContent.trim().slice(0, 40));
  }
  return [...found];
};

// One test for each size, with its own time: a computer without a graphics card needs more than a second for each picture.
for (const [width, height, people = 4] of [[1024, 768], [1280, 720], [1366, 640], [1440, 789], [1440, 900], [844, 390], [390, 844], [320, 640, 6]]) {
  page(`no words, names or buttons lie on the track at ${width}x${height} with ${people} friends`, async (open) => {
    const p = controls(await open(undefined, "about:blank"));
    await p.send("Page.bringToFront");
    await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await p.go(p.url);
    await until(() => p.evaluate('document.getElementById("stop").hasAttribute("aria-pressed")'), "The marble run did not start", 60_000);
    for (let i = 4; i < people; i++) await p.click("#more");
    await p.evaluate("new Promise((done) => setTimeout(done, 400))"); // The card is higher now, so the page builds the run once more.
    const end = await p.evaluate("document.documentElement.scrollHeight - innerHeight");
    for (let y = 1; y <= end; y = y < end ? Math.min(end, y + Math.round(height / 2)) : end + 1) {
      assert.deepEqual(await p.evaluate(`(${onTrack})(${y})`), [], `at ${y}`);
    }
  });
}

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
    const small = await p.evaluate('[...document.querySelectorAll("button, .button")].filter((button) => button.checkVisibility() && button.getBoundingClientRect().height < 43.5).map((button) => button.textContent || button.id)');
    assert.deepEqual(small, [], width);
    assert.ok(await p.evaluate('[...document.querySelectorAll("footer a")].every((link) => link.getBoundingClientRect().height >= 24)'), `A footer link is too small at ${width}`);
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
