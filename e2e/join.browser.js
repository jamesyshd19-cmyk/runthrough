// The page behind the link of an invitation, as "npm run build" makes it and as the website gives it.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before } from "node:test";
import { pathToFileURL } from "node:url";
import { build } from "../scripts/build.mjs";
import { OTHER_AIS, invitation, joinCommand, joinPage } from "../src/invite.js";
import { scenario, until } from "./browser.js";
import { controls } from "./controls.js";

let folder;
before(async () => {
  folder = await mkdtemp(join(tmpdir(), "runthrough-site-"));
  await build(pathToFileURL(join(folder, "dist") + "/"));
});
after(() => rm(folder, { recursive: true, force: true, maxRetries: 4 }));

const types = { html: "text/html", css: "text/css", js: "text/javascript", png: "image/png", webp: "image/webp" };
const { headers: [{ headers }] } = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
const asked = [];

/** The files of the built website, with the same headers. Vercel sends "/join" to "/join/". */
async function website() {
  const server = createServer(async (request, response) => {
    asked.push(request.url);
    const path = request.url.split("?")[0];
    if (path === "/join") return response.writeHead(308, { Location: "/join/" }).end();
    const file = path.endsWith("/") ? `${path}index.html` : path;
    const body = await readFile(join(folder, "dist", file)).catch(() => null);
    for (const { key, value } of headers) response.setHeader(key, value);
    response.writeHead(body ? 200 : 404, { "Content-Type": `${types[file.split(".").at(-1)]}; charset=utf-8` }).end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}
const page = (name, run) => scenario(name, run, website);

const goodClipboard = () => {
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async (words) => { window.copied = words; } } });
};
const blockedClipboard = () => {
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw Error("Blocked"); } } });
};
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

const text = (p, selector) => p.evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`);
const see = (p, selector, words) => until(async () => words.test(await text(p, selector)), `Expected ${words} in ${selector}`);

/** Opens the page with this text after the "#", on this kind of computer. A new "?" makes a real reload. */
let visits = 0;
async function visit(open, hash, { init = goodClipboard, agent = MAC } = {}) {
  const p = controls(await open(init, "about:blank"));
  await p.send("Emulation.setUserAgentOverride", { userAgent: agent });
  await p.go(`${p.url}join/?${++visits}${hash}`);
  return p;
}
const isIncomplete = async (p, why) => {
  assert.equal(await p.text("#title"), "This link is not complete", why);
  for (const id of ["#invited", "#steps", "#command", "#copy", "#accept", "#care", "#phone", "#show-all"]) assert.equal(await p.visible(id), false, `${why}: ${id}`);
  assert.equal(await text(p, "#command"), "", why);
  assert.equal(await p.visible("#repository"), true, why);
};

page("the link of an invitation shows the project, the question of trust and the steps in order", async (open) => {
  const link = new URL(joinPage("ana/plant-pal.v2"));
  assert.equal(link.pathname, "/join/");
  asked.length = 0;
  const p = await visit(open, link.hash);
  assert.equal(await p.text("#title"), "Join ana/plant-pal.v2");
  assert.match(await p.text("#lead"), /your own AI: Claude Code, Codex or a different one.*no AI of its own/s);
  assert.equal(await p.text("#invited"), "This link invites you to build plant-pal.v2. The owner on GitHub is ana.");
  assert.match(await p.text("#care"), /Do you know the person who sent you this link\?.*Continue only if you do/s);
  const links = await p.evaluate('["project", "accept"].map((id) => document.getElementById(id)).map(({ href, target, rel }) => [href, target, rel])');
  assert.deepEqual(links, [["https://github.com/ana/plant-pal.v2", "_blank", "noopener"], ["https://github.com/ana/plant-pal.v2/invitations", "_blank", "noopener"]]);
  assert.deepEqual(await p.evaluate('[...document.querySelectorAll("#steps h2")].map((title) => title.textContent)'), ["Step 1 Accept on GitHub", "Step 2 Get three programs", "Step 3 Run one command", "Step 4 Ask for your task"]);
  assert.equal(await p.text("#command"), joinCommand("ana/plant-pal.v2"));
  assert.equal(await p.text("#folder"), "plant-pal.v2");
  assert.equal(await p.evaluate(`document.querySelector(".programs tr:last-child a").href`), OTHER_AIS);
  assert.equal(await p.visible("#incomplete"), false);
  assert.equal(await p.visible("#phone"), false);
  // The title and the preview are the same for all teams, and the server never got the name.
  assert.equal(await p.evaluate("document.title"), "Join your hackathon team · Runthrough");
  assert.equal(await p.evaluate('document.querySelector("meta[name=robots]").content'), "noindex");
  assert.ok(asked.length > 3);
  assert.equal(asked.some((address) => /plant|ana/.test(address)), false, asked.join(" "));
  assert.equal(await p.evaluate("localStorage.length + sessionStorage.length"), 0);
});

page("a link without a good name never shows a command, and HTML in it stays out of the page", async (open) => {
  const p = await visit(open, "");
  await isIncomplete(p, "nothing after #");
  for (const hash of ["#", "#ana", "#ana/plant pal", "#ana/x;rm -rf ~", "#ana/$(ls)", "#ana/x%0Aevil", "#ana/x%26%26ls", "#%E0%A4%A", "#https://evil.example/ana/x", "#ana/<img src=x onerror=window.ran=1>", "#ana/%3Cimg%20src=x%20onerror=window.ran=1%3E"]) {
    await p.go(`${p.url}join/?${++visits}${hash}`);
    await isIncomplete(p, hash);
    assert.equal(await p.evaluate('Boolean(window.ran || document.querySelector("main img"))'), false, hash);
  }
});

page("a person can write the name, and the page follows the address", async (open) => {
  const p = await visit(open, "#broken");
  await p.click(/^Show the steps$/);
  assert.match(await p.text("#repository-problem"), /^Write the repository as owner\/name/);
  assert.deepEqual(await p.evaluate('[document.activeElement.id, document.activeElement.getAttribute("aria-invalid")]'), ["repository", "true"]);
  await p.fill("#repository", "https://github.com/ana/plant-pal");
  assert.equal(await text(p, "#repository-problem"), "");
  await p.key("Enter");
  await p.wait("#steps");
  assert.equal(await p.evaluate("location.hash"), "#ana/plant-pal");
  assert.equal(await p.text("#title"), "Join ana/plant-pal");
  assert.equal(await p.evaluate("document.activeElement.id"), "title");
  await p.click("#copy");
  await see(p, "#copy-status", /^Copied/);

  await p.evaluate('location.hash = "#ben%2Fgarden"'); // Some chats write "/" like this.
  await until(async () => await p.text("#title") === "Join ben/garden", "The page did not follow the address");
  assert.match(await p.text("#invited"), /build garden\. The owner on GitHub is ben\.$/);
  assert.equal(await p.text("#command"), joinCommand("ben/garden"));
  assert.equal(await p.evaluate('document.querySelector("#accept").href'), "https://github.com/ben/garden/invitations");
  assert.equal(await text(p, "#copy-status"), ""); // The text on the clipboard is old now.
  assert.notEqual(await p.evaluate('getComputedStyle(document.querySelector("#copy-status")).display'), "none"); // So a screen reader hears the next words.
  await p.evaluate('location.hash = "#ben"');
  await until(async () => await p.text("#title") === "This link is not complete", "The old project stayed");
  await isIncomplete(p, "changed to a bad name");
});

page("one button copies the command, and a blocked copy selects it", async (open) => {
  const p = await visit(open, "#ana/plant-pal");
  await p.click("#copy");
  await see(p, "#copy-status", /^Copied\. Now paste it in the terminal\.$/);
  assert.equal(await p.evaluate("window.copied"), joinCommand("ana/plant-pal"));
  assert.ok(invitation({ repository: "ana/plant-pal" }).endsWith(await p.evaluate("window.copied"))); // The message and the page agree.
  const other = await visit(open, "#ana/plant-pal", { init: blockedClipboard });
  await other.click("#copy");
  await see(other, "#copy-status", /blocked the copy.*selected/);
  assert.equal(await other.evaluate("getSelection().toString()"), joinCommand("ana/plant-pal"));
});

page("the words for the terminal and the programs fit the computer of the visitor, who can choose another one", async (open) => {
  const only = async (p, system) => assert.deepEqual(await p.evaluate('[...document.querySelectorAll("#steps [class^=for-]")].filter((words) => words.checkVisibility()).map((words) => `${words.closest("#steps > li").querySelector(".number").textContent}: ${words.className}`)'),
    [`Step 2: for-${system}`, `Step 2: for-${system}`, `Step 3: for-${system}`]); // How to open a terminal, how to get the programs, how to paste.
  for (const [agent, system] of [[MAC, "mac"], [WINDOWS, "windows"], [LINUX, "linux"]]) await only(await visit(open, "#ana/plant-pal", { agent }), system);
  const p = await visit(open, "#ana/plant-pal", { agent: WINDOWS });
  assert.match(await p.text(".for-windows"), /cmd.*Do not use PowerShell/s);
  assert.equal(await p.evaluate('Boolean(document.querySelector(".systems").compareDocumentPosition(document.querySelector(".programs")) & Node.DOCUMENT_POSITION_FOLLOWING)'), true); // First the terminal, then what to type in it.
  await p.click("#mac");
  await only(p, "mac");
  await p.evaluate('document.querySelector("#mac").focus()'); // The arrow keys work, as in every group of choices.
  await p.key("ArrowRight");
  await only(p, "windows");
});

page("a phone sends the link to a computer, and shows short steps", async (open) => {
  const share = () => { navigator.share = async (value) => { window.shared = value; }; };
  const p = await visit(open, "#ana/plant-pal", { agent: IPHONE, init: share });
  await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.match(await p.text("#phone"), /You need a computer to join/);
  assert.equal(await p.text("#send"), "Send me the link");
  assert.equal(await p.visible("#copy"), false); // The command does nothing on a phone.
  assert.equal(await p.visible("#accept"), true); // This step works there.
  await p.click("#send");
  assert.equal(await p.evaluate("window.shared.url"), joinPage("ana/plant-pal"));
  assert.equal(await text(p, "#send-status"), "");

  // A tablet or a wrong guess: all the steps are one press away.
  await p.click("#show-all");
  assert.equal(await p.visible("#copy"), true);
  assert.equal(await p.visible("#phone"), false);
  assert.match(await p.evaluate("document.activeElement.textContent"), /Get three programs/);

  // Without the menu of the phone, the same button copies the link. Without a clipboard, the link shows.
  const copying = await visit(open, "#ana/plant-pal", { agent: IPHONE, init: () => { delete Navigator.prototype.share; Object.defineProperty(navigator, "clipboard", { value: { writeText: async (words) => { window.copied = words; } } }); } });
  assert.equal(await copying.text("#send"), "Copy the link");
  assert.equal(await copying.visible("#send-link"), false);
  await copying.click("#send");
  await see(copying, "#send-status", /^Copied\. Send it to yourself/);
  assert.equal(await copying.evaluate("window.copied"), joinPage("ana/plant-pal"));
  const closed = await visit(open, "#ana/plant-pal", { agent: IPHONE, init: () => { navigator.share = async () => { throw new DOMException("Closed", "AbortError"); }; } });
  await closed.click("#send");
  assert.equal(await text(closed, "#send-status"), ""); // The person closed the menu. That is not a problem.
  const nothing = await visit(open, "#ana/plant-pal", { agent: IPHONE, init: () => { delete Navigator.prototype.share; Object.defineProperty(navigator, "clipboard", { value: undefined }); } });
  await nothing.click("#send");
  await see(nothing, "#send-status", /blocked the copy\. Hold your finger on the text and choose Copy/); // A phone has no Ctrl key.
  assert.equal(await nothing.evaluate("getSelection().toString()"), joinPage("ana/plant-pal"));
  // With all the steps open, it is still a phone.
  await nothing.click("#show-all");
  await nothing.click("#copy");
  await see(nothing, "#copy-status", /Hold your finger on the text/);
});

page("no width scrolls to the side, and each control is easy to press", async (open) => {
  const long = `${"a".repeat(39)}/${"plant-pal-".repeat(9)}x`;
  for (const [hash, agent] of [[`#${long}`, MAC], ["#ana/plant-pal", MAC], ["#ana", MAC], [`#${long}`, IPHONE]]) {
    const p = await visit(open, hash, { agent });
    await p.evaluate('document.querySelectorAll("details").forEach((part) => { part.open = true; })');
    for (const width of [320, 390, 768, 1440]) {
      await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
      assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width, `${hash} at ${width}`);
      // A link inside a sentence may be small. Everything else has 44 pixels.
      const small = await p.evaluate(`[...document.querySelectorAll("button, summary, input:not([type=radio]), .systems label, .button, .programs a, .project, header a")]
        .filter((control) => control.checkVisibility() && control.getBoundingClientRect().height < 44).map((control) => control.outerHTML)`);
      assert.deepEqual(small, [], `${hash} at ${width}`);
    }
  }
});

page("the keyboard reaches every step in order, with a visible focus", async (open) => {
  const p = await visit(open, "#ana/plant-pal");
  await p.send("Page.bringToFront");
  const seen = [];
  for (let step = 0; step < 30; step++) {
    for (const type of ["keyDown", "keyUp"]) await p.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    const [name, isMarked] = await p.evaluate(`(() => {
      const now = document.activeElement, look = now.type === "radio" ? now.nextElementSibling : now;
      return [now.id || now.innerText?.trim().split("\\n")[0], getComputedStyle(look).outlineStyle !== "none"];
    })()`);
    if (!name || name === seen[0]) break; // The end of the page, or its start again.
    assert.ok(isMarked, name);
    seen.push(name);
  }
  const order = ["project", "accept", "mac", "copy"].map((id) => seen.indexOf(id));
  assert.ok(order.every((place, i) => place >= 0 && (!i || place > order[i - 1])), seen.join(", "));
});

page("the links of the website and of the page work with the address that ends with /", async (open) => {
  const p = await visit(open, "#ana/plant-pal");
  assert.equal(await p.evaluate('document.querySelector(".wordmark a").href'), p.url);
  await p.go(`${p.url}join#ana/plant-pal`); // The browser keeps the "#" when the server sends it to "/join/".
  assert.equal(await p.evaluate("location.pathname"), "/join/");
  assert.equal(await p.text("#title"), "Join ana/plant-pal");
  await p.go(p.url);
  assert.equal(await p.evaluate(`document.querySelector('.setup a[href="app/#start"]').href`), `${p.url}app/#start`);
});

page("without JavaScript, the page still says how to join", async (open) => {
  const p = controls(await open(undefined, "about:blank"));
  await p.send("Emulation.setScriptExecutionDisabled", { value: true });
  await p.go(`${p.url}join/#ana/plant-pal`);
  const { root } = await p.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await p.send("DOM.querySelector", { nodeId: root.nodeId, selector: "noscript" });
  const { model } = await p.send("DOM.getBoxModel", { nodeId }); // It fails if the text does not show.
  assert.ok(model.height > 20);
  const { outerHTML } = await p.send("DOM.getOuterHTML", { nodeId });
  assert.match(outerHTML, /needs JavaScript/);
  assert.doesNotMatch(outerHTML, /npx/); // The rule of the app cannot look at the name here, so there is no command.
});

page("a copy that ends after the link changed does not count for the new project", async (open) => {
  const p = await visit(open, "#ana/plant-pal", { init: () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: (words) => new Promise((done) => { window.copied = words; window.finish = done; }) } });
  } });
  await p.click("#copy");
  await until(() => p.evaluate("Boolean(window.finish)"), "The page did not copy");
  await p.evaluate('location.hash = "#ben/other"');
  await see(p, "#title", /ben\/other/);
  await p.evaluate("window.finish()");
  await see(p, "#copy-status", /project changed.*Copy it again/);
});
