import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { join as joinPath } from "node:path";
import { createPlan } from "../src/plan.js";
import { toFile } from "../src/share.js";
import { checkName, checkTaskChoice, emptyTeam, finish, hand, join, leave, nextTask, reopen, release, removeTask, say, seenTask, setDue, setPlan, start, waitsFor } from "../src/team.js";
import { invitation, joinCommand, joinPage } from "../src/invite.js";
import { examplePlan } from "../src/starters.js";
import { exampleTeam } from "../src/team-example.js";
import { scenario, until } from "./browser.js";
import { controls, delayedCopy } from "./controls.js";

const root = new URL("../", import.meta.url);

/** The page as the server on a person's computer gives it, and /api/team with the real rules but without Git. `website` gives the public page. */
function teamServer({ team = null, me = "", merged = [], pushed, empty = false, website = false, repository = "team/garden", folder = "garden", address = "", personal = false } = {}) {
  const state = { team, me, merged, pushed, empty, repository, folder, problem: "", gets: 0, posts: [], work: { isMine: false, isThere: true, isSafe: true, here: "", commands: [] } };
  const actions = {
    join: ({ name, agent, again }) => { checkName(state.team ?? emptyTeam(), name, { before: state.me, again }); state.team = join(state.team ?? emptyTeam("Garden"), { name, agent }); state.me = name; },
    say: (values) => { state.team = say(state.team, { from: state.me, ...values }, Date.now()); },
    hand: ({ task, to, note, stopped }) => { state.team = hand([task].flat().filter(id => stopped === true || [stopped].flat().includes(id)).reduce((team, id) => release(team, id, note), state.team), task, to, [], note); },
    release: ({ task, note }) => { state.team = release(state.team, task, note); },
    reopen: ({ task, note }) => { state.team = reopen(state.team, task, note); },
    remove: ({ task }) => { state.team = removeTask(state.team, task); },
    due: ({ at, seenDue }) => { state.team = setDue(state.team, at, Date.now(), seenDue); },
  };
  const answer = () => state.problem ? { ok: false, problem: state.problem, code: state.code } : {
    ok: true, me: state.me, repository: state.repository, folder: state.folder, team: state.team, merged: state.merged, pushed: state.pushed, empty: state.empty, isPublic: state.isPublic, checkedAt: Date.now(),
    waits: Object.fromEntries((state.team?.tasks ?? []).map(task => [task.id, waitsFor(state.team, task)]).filter(([, needs]) => needs.length)),
    next: state.me ? nextTask(state.team, state.me)?.id ?? "" : "",
  };
  async function serve() {
    const server = createServer(async (request, response) => {
      const path = request.url.split("?")[0];
      const send = (type, body) => response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" }).end(body);
      if (path === "/api/work") {
        await state.holdWork;
        return send("application/json", JSON.stringify(state.work instanceof Error ? { ok: false, problem: state.work.message } : { ok: true, ...state.work }));
      }
      if (path === "/api/team") {
        if (request.method === "GET") {
          state.gets++;
          const asked = request.headers["x-runthrough-project"];
          if (state.version && asked !== "on" && asked !== "on." + state.version) {
            return send("application/json", JSON.stringify({ ok: false, code: "VERSION_CHANGED", problem: "Reopen with the team's release." }));
          }
          state.isNow = request.url.endsWith("?now");
          state.checkId = request.headers["x-runthrough-check"];
          await state.holdLook;
          return send("application/json", JSON.stringify({ ...answer(), confirmed: state.confirmed, missing: state.missing, serverId: state.serverId }));
        }
        let text = "";
        for await (const part of request) text += part;
        const body = JSON.parse(text);
        state.posts.push({ body, header: request.headers["x-runthrough"], type: request.headers["content-type"] });
        (state.ids ??= []).push(request.headers["x-runthrough-action"]);
        await state.hold;
        try {
          if (state.problem) throw Error(state.problem);
          if (!["say", "due"].includes(body.do)) checkTaskChoice(state.team, state.me, body);
          actions[body.do](body);
        } catch (error) {
          return send("application/json", JSON.stringify({ ok: false, problem: error.message, code: error.code }));
        }
        if (state.afterSave) return send("application/json", JSON.stringify(state.afterSave()));
        return send("application/json", JSON.stringify(answer()));
      }
      const type = { css: "text/css", js: "text/javascript", svg: "image/svg+xml", woff2: "font/woff2", png: "image/png", webmanifest: "application/manifest+json" }[path.split(".").at(-1)];
      if (path !== "/") return send(type, await readFile(new URL("." + path, root)));
      const file = await readFile(new URL("index.html", root), "utf8");
      send("text/html", website ? file : file.replace("img-src", "connect-src 'self'; img-src")
        .replace("</title>", `</title>\n  <meta name="runthrough-team" content="${state.project ?? "on"}">`
          + (state.version ? `<meta name="runthrough-version" content="${state.version}">` : "")
          + (address ? `<meta name="runthrough-address" content="${address}">` : "") + (personal ? '<meta name="runthrough-personal" content="true">' : "")));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return { server, url: `http://127.0.0.1:${server.address().port}/` };
  }
  return { state, serve };
}

const markup = '<img src=x onerror="window.ran=true">';
const text = (p, selector) => p.evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`);
const people = p => p.evaluate('[...document.querySelectorAll(".person h3")].map(name => name.textContent.trim())');
const task = async (p, id) => (await p.evaluate('[...document.querySelectorAll(".task")].map(task => task.textContent)')).find(words => words.startsWith(id));
const see = (p, selector, words) => until(async () => words.test(await p.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`)), `Expected ${words} in ${selector}`);
const goodClipboard = () => {
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async words => { window.copied = words; } } });
};

/** Every request of the page goes through `fetch`. The website may not send one. */
const watchFetch = () => {
  window.requests = 0;
  const real = window.fetch;
  window.fetch = (...values) => { window.requests++; return real(...values); };
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async words => { window.copied = words; } } });
};

const website = teamServer({ website: true });
scenario("the public website opens on an example team, asks no server and shows the setup", async open => {
  const p = controls(await open(watchFetch));
  await p.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 800, deviceScaleFactor: 1, mobile: false }); // The task of Ana is in the left column.
  await p.go(p.url);
  await p.wait("#team-build");
  assert.equal(await p.text("#team-context"), "Example · Ana’s view");
  assert.equal(await p.text("#team-verdict"), "Ana is building the dry soil alert");
  assert.match(await p.text("#team-hint"), /^Ben needs her alert before he can connect the sensor/);
  assert.equal(await p.evaluate("document.title"), "Build · Plant Pal (example) · Runthrough");
  assert.equal(await p.evaluate('document.querySelector("#wordmark a").href'), p.url); // One folder up. This test has the page at the top.
  assert.deepEqual(await people(p), ["Ana You", "Ben", "Chloe"]);
  assert.match(await p.text("#team-progress"), /1 of 5 tasks done/);
  assert.equal(await p.evaluate('document.querySelector("#team-meter").position'), .2);
  assert.equal(await p.visible("#team-check"), false);
  assert.match(await task(p, "T1"), /Done and merged/);
  assert.match(await task(p, "T2"), /Working for 1 h 10 min/);
  assert.match(await task(p, "T4"), /Waits for T2/);
  assert.equal(await p.visible("#say-form"), false);
  await p.click("#open-T2"); // A visitor can read a task, and change nothing.
  assert.match(await p.text("#task-facts"), /^Done when\s*A value under 20 sends one message to a phone\./);
  assert.equal(await p.visible("#task-form"), false);
  await p.key("Escape");
  await p.click('.views a[href="#plan"]');
  assert.match(await p.text("#plan-people"), /Ana You.*2 tasks, (1 done, )?1 h 45 min.*Ben.*Chloe.*1 task, 1 h 30 min/s);
  await p.click("#team-use");
  assert.equal(await p.visible("#setup-ai"), false); // The join command connects the AI.
  assert.equal(await p.visible("#plan-text"), false); // What comes later is there, but closed.
  await p.click(/^Write the plan now$/);
  await p.fill("#plan-text", "Build a garden app");
  await p.click("#copy-plan");
  await see(p, "#plan-status", /^Copied\. Paste it into your AI, in the folder of your project\. If it is not open yet, start it in a new terminal window\. It shows you the division before it saves it\.$/);
  assert.match(await p.evaluate("window.copied"), /Divide it for the team with Runthrough\.\nLook at the team first\. Give each person[^]*\nBuild a garden app\n/);
  assert.doesNotMatch(await p.evaluate("window.copied"), /Ana|Chloe/); // The people of the example are not the visitor's team.
  assert.equal(await p.evaluate('JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes("garden app")'), false);
  await p.click(/^Open the board of your team$/);
  await p.click("#copy-board");
  await until(() => p.evaluate('window.copied === "npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough open plant-pal"'), "The command for the board was not copied");
  await p.key("Escape");
  await p.click('.views a[href="#demo"]');
  assert.equal(await p.visible("#verdict"), true);
  assert.equal(await p.visible("#team-verdict"), false);
  assert.equal(await p.evaluate("window.requests"), 0);
  assert.equal(website.state.gets, 0);
}, website.serve);

scenario("the addresses of the other parts, and of the example demo, work as before", async open => {
  const p = controls(await open());
  for (const view of ["demo", "practice", "questions", "submission", "plan", "build"]) {
    await p.go(`${p.url}?${view}#${view}`);
    assert.equal(await p.visible(`#view-${view}`), true, view);
  }
  await p.go(`${p.url}?example#example`);
  await until(() => p.evaluate('document.querySelector("#moment").value !== ""'), "The example demo did not open");
  assert.equal(await p.visible("#view-demo"), true);
  assert.equal(await p.visible("#view-build"), false);
});

scenario("Back returns from the example demo to Build and the skip link keeps the address", async open => {
  const p = controls(await open(watchFetch));
  await p.go(p.url);
  await p.wait("#team-build");
  await p.key("Tab");
  assert.equal(await p.evaluate("document.activeElement.id"), "skip");
  const steps = await p.evaluate("history.length");
  await p.key("Enter");
  await until(() => p.evaluate('document.activeElement.id === "workspace"'), "The keyboard did not reach the workspace");
  assert.deepEqual(await p.evaluate("[location.hash, history.length]"), ["", steps]);
  await p.key("Tab");
  assert.equal(await p.evaluate('document.activeElement.closest("main")?.id'), "workspace");

  await p.evaluate('location.hash = "#example"');
  await until(() => p.evaluate('location.hash === "#demo"'), "The demo did not replace its link");
  await p.wait("#view-demo");
  await p.evaluate("history.back()");
  await p.wait("#view-build");
  assert.deepEqual(await p.evaluate('[location.hash, document.querySelector(".views a[aria-current]").hash]'), ["", "#build"]);
  await p.evaluate("history.forward()");
  await p.wait("#view-demo");
  assert.equal(await p.evaluate("window.requests"), 0);
}, teamServer({ website: true }).serve);

const starting = teamServer({ website: true });
scenario("the address #start opens the setup on the website, and reload and Back behave well", async open => {
  const p = controls(await open(watchFetch));
  const hash = () => p.evaluate("location.hash");
  const closed = message => until(async () => !await p.visible("#setup-dialog"), message);
  await p.go(`${p.url}?a#demo`);
  await p.go(`${p.url}?b#start`);
  await p.wait("#setup-dialog");
  assert.equal(await p.evaluate('Boolean(document.activeElement.closest("#setup-dialog"))'), true, "The keyboard is not in the setup"); // The browser takes the focus away when an element has the address as its id.
  assert.equal(await p.visible("#view-build"), true);
  assert.equal(await p.evaluate(`document.querySelector('.views a[aria-current]').hash`), "#build");
  assert.match(await p.text("#setup-dialog"), /^Use it with your team\s+Each person needs a computer and their own AI that can work in its files, for example Claude Code or Codex\..*The team behind this window is only an example\./s);
  assert.deepEqual(await p.evaluate('[...document.querySelectorAll("#setup-dialog h3")].filter(title => title.checkVisibility()).map(title => title.textContent)'),
    ["Choose your project on GitHub", "Join your own team", "Send the invitation to your team", "Build when everyone has joined"]);
  assert.equal(await p.evaluate(`[...document.querySelectorAll('#setup-dialog a[href^="http"]')].every(link => link.target === "_blank" && link.rel === "noopener")`), true);

  await p.evaluate("location.reload()"); // Not closed yet, so it opens again.
  await until(() => p.evaluate("performance.getEntriesByType('navigation')[0].type === 'reload'").catch(() => false), "The page did not reload");
  await p.wait("#setup-dialog");

  const steps = await p.evaluate("history.length");
  await p.key("Escape");
  await closed("Escape did not close the setup");
  await until(async () => await hash() === "#build", "The address kept #start");
  assert.equal(await p.evaluate("history.length"), steps); // Back leaves the page, and does not open the setup again.
  assert.equal(await p.evaluate("document.activeElement.id"), "team-use");
  await p.go(await p.evaluate("location.href.replace('?b', '?c')"));
  assert.equal(await p.visible("#setup-dialog"), false);

  // Inside the page: Back closes the setup and shows the part from before.
  await p.click('.views a[href="#demo"]');
  await p.evaluate('location.hash = "#start"');
  await p.wait("#setup-dialog");
  await p.evaluate("history.back()");
  await closed("Back did not close the setup");
  assert.equal(await p.visible("#view-demo"), true);
  assert.equal(await hash(), "#demo");
  await p.go(`${p.url}?d#nothing`); // An address that nobody knows still shows the demo.
  assert.equal(await p.visible("#view-demo"), true);
  assert.equal(await p.visible("#setup-dialog"), false);

  // From the window of the app to this one: each window clears only its own address.
  await p.go(`${p.url}?e#install`);
  await p.wait("#app-dialog");
  await p.click("#app-first a");
  await p.wait("#setup-dialog");
  await p.evaluate("new Promise(done => setTimeout(done, 100))"); // The window from before says later that it closed.
  assert.equal(await hash(), "#start");
  assert.equal(await p.visible("#app-dialog"), false);
  await p.evaluate("window.old = true; location.reload()");
  await until(() => p.evaluate("!window.old").catch(() => false), "The page did not reload");
  await p.wait("#setup-dialog");
  await p.evaluate("history.back()");
  await p.wait("#app-dialog");
  await closed("Back did not close the setup");
  assert.equal(await hash(), "#install");
  await p.key("Escape");
  await until(async () => await hash() === "#build", "The address kept #install");
  assert.equal(await p.evaluate("window.requests"), 0);
}, starting.serve);

const getting = teamServer({ website: true });
scenario("the address #install shows how to get the app, and closing it shows the board", async open => {
  const p = controls(await open(watchFetch));
  await p.go(`${p.url}?a#install`);
  await p.wait("#app-dialog");
  assert.match(await p.text("#app-folder-tip"), /Replace plant-pal/);
  assert.equal(await p.text("#app-command"), "npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough app plant-pal");
  await p.click("#copy-app");
  await until(() => p.evaluate('window.copied === "npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough app plant-pal"'), "The command was not copied");
  await p.key("Escape");
  await until(async () => await p.evaluate("location.hash") === "#build", "The address kept #install");
  assert.equal(await p.visible("#view-build"), true);
  await p.click("#get-app");
  assert.equal(await p.visible("#app-dialog"), true);
  assert.equal(await p.evaluate("window.requests"), 0);
}, getting.serve);

scenario("#start tells the example folder apart from a real repository named plant-pal", async open => {
  const p = controls(await open(goodClipboard));
  await p.go(`${p.url}?a#start`);
  await p.click(/^Open the board of your team$/);
  const command = "npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough";
  for (const [repository, name] of [["", ""], ["maya/plant-pal", "plant-pal"], ["maya/", ""], ["maya/garden", "garden"]]) {
    await p.fill("#setup-repository", repository);
    for (const tip of [await p.text("#board-folder-tip"), await text(p, "#app-folder-tip")]) {
      assert.match(tip, name ? /different name/ : /Replace plant-pal/);
      if (name) assert.doesNotMatch(tip, /example/i);
    }
    assert.equal(await p.text("#setup-board"), `${command} open ${name || "plant-pal"}`);
    assert.equal(await text(p, "#app-command"), `${command} app ${name || "plant-pal"}`);
  }
  await p.click("#copy-board");
  await until(async () => await p.evaluate("window.copied") === `${command} open garden`, "The board command was not copied");
  await p.key("Escape");
  await p.click("#get-app");
  await p.click("#copy-app");
  await until(async () => await p.evaluate("window.copied") === `${command} app garden`, "The app command was not copied");
}, getting.serve);

const going = teamServer({ website: true });
scenario("the example goes on in the demo, and never replaces what the visitor wrote", async open => {
  const p = controls(await open(watchFetch));
  await p.go(`${p.url}?a#practice`);
  assert.equal(await p.evaluate("document.title"), "Practice · Runthrough");
  assert.equal(await p.text("#verdict"), "See Ana’s team practise");
  assert.equal(await p.text("#start-hint"), `Their demo has ${examplePlan().steps.length} steps, a person for each one, and a backup if it breaks.`);
  assert.equal(await p.evaluate('JSON.stringify({ ...localStorage }).includes("Plant Pal")'), false); // Nothing opens without a press.
  for (const [view, isThere] of [["questions", false], ["build", false], ["demo", true]]) {
    await p.click(`${view === "questions" ? ".parts" : ".views"} a[href="#${view}"]`);
    assert.equal(await p.visible("#show-example"), isThere, view);
  }
  assert.equal(await p.visible("#example"), false); // One button is enough.
  await p.click('.parts a[href="#practice"]');
  await p.click(/^Write my own goal$/);
  assert.deepEqual(await p.evaluate('[location.hash, document.activeElement.id]'), ["#demo", "moment"]);
  await p.fill("#moment", "A lamp turns on");
  assert.equal(await p.visible("#show-example"), false);
  assert.doesNotMatch(await p.text("#verdict"), /Ana/);
  await p.click("#example");
  await p.click("#shared-close"); // A plan with text gets a preview first.
  assert.equal(await p.value("#moment"), "A lamp turns on");

  await p.click("#plans");
  await p.click("#new-plan");
  await p.click('.parts a[href="#practice"]');
  await p.click(/^Show the Plant Pal demo$/);
  await until(() => p.evaluate('document.title === "Practice · Plant Pal (example) · Runthrough"'), "The example did not open");
  assert.equal(await p.visible("#show-example"), false);
  assert.equal(await p.evaluate("document.activeElement.id"), "runs-heading");
  assert.equal(await p.evaluate('JSON.stringify({ ...localStorage }).includes("A lamp turns on")'), true); // The visitor's plan is still there.
  assert.equal(await p.evaluate("window.requests"), 0);
}, going.serve);

const pocket = teamServer({ website: true });
scenario("at double text size a narrow phone can still reach each view and its fields", async open => {
  const p = controls(await open(undefined, "about:blank"));
  await p.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  for (const width of [320, 390]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: false });
    for (const part of ["build", "plan", "demo", "questions", "submission"]) {
      await p.go(`${p.url}?${width}-${part}#${part}`);
      await p.wait("#view-" + part);
      await p.evaluate("document.fonts.ready.then(() => true)");
      assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width, `${part} at ${width}px`);
      assert.ok(await p.evaluate(`[...document.querySelectorAll(".views a, .parts a")].every(link => {
        if (!link.checkVisibility()) return true;
        const box = link.getBoundingClientRect();
        return box.width > 0 && box.left >= 0 && box.right <= innerWidth && link.scrollWidth <= link.clientWidth + 1;
      })`), `Navigation at ${width}px in ${part}`);
    }
  }
}, teamServer({ website: true }).serve);

scenario("on a phone, the website explains the example before the task of Ana", async open => {
  const p = controls(await open());
  await p.go(p.url);
  for (const width of [320, 390, 768, 1024, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width);
    assert.match(await p.text("#team-context"), /^Example · Ana/);
    assert.match(await p.text("#team-hint"), /^Ben needs her alert/);
    assert.ok(await p.evaluate('document.querySelector("#team-hint").getBoundingClientRect().top < 400'), `Example at ${width}px`);
    if (width < 960) assert.ok(await p.evaluate('Math.min(...["height", "width"].map(dim => document.querySelector("#wordmark a").getBoundingClientRect()[dim]))') >= 44, `Home link at ${width}px`);
  }
}, pocket.serve);

const empty = teamServer();
scenario("a new team: join, see the steps, then the plan arrives", async open => {
  const p = controls(await open(goodClipboard));
  await p.go(p.url);
  await see(p, "#team-verdict", /Join the team/);
  assert.equal(await p.evaluate("document.title"), "Plan · garden · Runthrough"); // Without tasks there is nothing to build.
  assert.equal(await p.evaluate('Boolean(document.querySelector("#wordmark a"))'), false); // There is no website next to this page.
  assert.equal(await p.visible("#team-build"), false);
  assert.equal(await p.visible("#team-use"), false);
  // Before you join, the later steps only say what they are for.
  for (const id of ["#start-connect", "#plan-text", "#plan-fold"]) assert.equal(await p.visible(id), false, id);
  await p.fill("#join-name", "Everyone");
  await p.click(/^Join the team$/);
  await see(p, "#join-problem", /Use another name/);
  await p.fill("#join-name", "Maya");
  await p.fill("#join-agent", "Codex");
  await p.click(/^Join the team$/);
  await see(p, "#team-joined", /Maya \(you\), with Codex/);
  assert.equal(await p.visible("#join-form"), false);
  assert.equal(await p.text("#step-join-title"), "You are in the team as Maya");
  for (const [id, isThere] of [["#start-connect", true], ["#plan-fold", true], ["#plan-text", false], ["#copy-invite", false]]) assert.equal(await p.visible(id), isThere, id);
  const filled = () => p.evaluate('[...document.querySelectorAll("#plan-work .primary")].filter(button => button.checkVisibility()).map(button => button.id)');
  assert.deepEqual(await filled(), []); // One main button at the top: first the friends, then the plan.
  assert.deepEqual(empty.state.posts.at(-1), { body: { do: "join", name: "Maya", agent: "Codex" }, header: "1", type: "application/json" });

  // Build without a plan shows the empty lanes.
  await p.click(/^Build$/);
  await see(p, "#team-people", /Maya[^]*No task yet/);
  assert.equal(await p.visible("#team-start"), false);
  await p.fill("#say-text", "I can bring a sensor."); // A team talks before there is a plan.
  await p.click(/^Send$/);
  await see(p, "#messages", /I can bring a sensor\./);
  await p.evaluate("history.back()"); // The address without a name: Plan now, and Build when the tasks arrive.
  await p.wait("#team-start");

  // The plan: the page gives one text for the AI, and a plan with HTML stays text.
  await p.click("#team-act"); // Maya is alone, so the first thing is the invitation.
  await see(p, "#team-copied", /^Copied/);
  await p.evaluate("window.copied = undefined");
  await p.click("#plan-fold summary"); // A person alone can still write the plan.
  assert.equal(await p.evaluate('document.querySelector("#plan-public").textContent'), ""); // A screen reader reads it with the field, also when it is hidden.
  empty.state.isPublic = true;
  await p.click("#team-check");
  await p.wait("#plan-public"); // Before the plan is there, a person hears who can read it.
  await see(p, "#team-footer", /is public\. Everyone on the internet can read the plan/);
  await p.fill("#plan-text", "x".repeat(20_001));
  await p.click("#copy-plan");
  await see(p, "#plan-problem", /20,001 letters. The most is 20,000/);
  assert.equal(await p.evaluate("window.copied"), undefined);
  const plan = `# Garden\n${markup}\n--- the end`;
  await p.fill("#plan-text", plan);
  assert.equal(await text(p, "#plan-problem"), "");
  empty.state.team = join(empty.state.team, { name: "Ben", agent: "Codex" });
  await p.click("#team-check"); // A check that brings news does not touch the text or the cursor.
  await see(p, "#team-joined", /Ben/);
  assert.equal(empty.state.isNow, true); // A person who asks gets no old answer about merges.
  assert.deepEqual(await filled(), ["copy-plan"]);
  assert.equal(await p.value("#plan-text"), plan);
  assert.equal(await p.evaluate("document.activeElement.id"), "plan-text");
  await p.click("#copy-plan");
  await see(p, "#plan-status", /^Copied\. Paste it into/);
  assert.equal(await p.evaluate("window.copied"), `Here is our plan. Divide it for the team with Runthrough.
Look at the team first. Give each person one or two tasks and about the same time.

--- Our plan starts here ---
${plan}
--- Our plan ends here ---`);
  assert.equal(empty.state.posts.length, 3); // The two tries to join, and the message. The plan is not sent.
  assert.equal(await p.evaluate('JSON.stringify({ ...localStorage }).includes("Garden")'), false); // Only this tab keeps the draft.
  assert.equal(await p.visible("#plan-fold summary"), false); // With friends the field stays open, so the button at the top always finds it.
  await p.click("#team-act");
  assert.equal(await p.evaluate("document.activeElement.id"), "plan-text");
  await p.evaluate('document.querySelector("#plan-text").blur()');

  empty.state.team = setPlan(empty.state.team, { goal: "Water the plant", tasks: [{ title: "Read the sensor", files: ["sensor/"], done: "A value prints." }] });
  await p.click("#team-check");
  await p.wait("#team-plan");
  assert.equal(await p.value("#plan-text"), plan);
  assert.equal(await p.evaluate('JSON.stringify({ ...sessionStorage }).includes("Garden")'), true);
  await p.click('.views a[href="#build"]');
  await p.wait("#team-build");
  await see(p, "#messages", /I can bring a sensor\./); // The plan keeps the messages.
  assert.match(await task(p, "T1"), /No task blockers/);
  await p.click("#open-T1"); // The lane has the title and the state. The rest is one step away.
  assert.match(await p.text("#task-facts"), /^Done when\s*A value prints\.\s*Files\s*sensor\/$/);
  await p.key("Escape");
  assert.match(await p.text("#team-verdict"), /^Next: Read the sensor$/);
  await p.click("#team-act");
  await until(() => p.evaluate('window.copied === "Do my next Runthrough task."'), "The words were not copied");

  // Before the start, another plan is possible. The text is still there.
  await p.click('.views a[href="#plan"]');
  await p.wait("#plan-text");
  assert.equal(await p.value("#plan-text"), plan);
  assert.equal(await p.evaluate('Boolean(window.ran || document.querySelector(".desk img"))'), false);
  // A teammate starts: the person who is writing keeps the text, but cannot copy it.
  const planned = empty.state.team;
  empty.state.team = start(planned, "Maya", "T1", Date.now());
  await p.click("#team-check");
  await see(p, "#plan-note", /Work has started/);
  assert.equal(await p.value("#plan-text"), plan);
  assert.equal(await p.evaluate('document.querySelector("#copy-plan").disabled'), true);
  // Replacing a plan is possible once work stops, even with a finished task on the board.
  const active = empty.state.team;
  empty.state.team = finish(active, "Maya", "T1", { note: "Readings work", changed: ["sensor/read.py"] }, Date.now());
  await p.click("#team-check");
  await see(p, "#plan-note", /No tasks are in progress/);
  assert.equal(await p.evaluate('document.querySelector("#copy-plan").disabled'), false);
  assert.equal(await p.value("#plan-text"), plan);
  empty.state.team = active;
  await p.click("#team-check");
  await see(p, "#plan-note", /Work has started/);
  await p.fill("#plan-text", "");
  await p.click("#team-check");
  assert.equal(await p.evaluate("document.activeElement.id"), "plan-text");
  await p.evaluate('document.querySelector("#team-check").focus()');
  await p.click("#team-check");
  await until(async () => !await p.visible("#plan-fold"), "A new plan was still offered");
  empty.state.team = planned;
  await p.click("#team-check");
  await p.wait("#plan-fold");

  // The address of the website's setup shows only the board here, and the demo has no bar of the website.
  await p.evaluate('location.hash = "#start"');
  await until(async () => await p.evaluate("location.hash") === "#build", "The address kept #start");
  assert.equal(await p.visible("#setup-dialog"), false);
  assert.equal(await p.visible("#team-build"), true);
  assert.equal(await p.evaluate('document.querySelector("#show-example").hidden'), true);

  // The demo is empty, so it starts with this team. That takes nothing away, so there is no “Undo”. Without a plan, a button does the same.
  await p.click('.views a[href="#demo"]');
  assert.equal(await p.value("#moment"), "Water the plant");
  assert.equal(await p.visible("#team-demo"), false);
  assert.equal(await p.visible("#undo"), false);
  await p.click("#plans");
  await p.click(/^Delete: /);
  await p.key("Escape");
  await p.click("#team-to-demo");
  assert.equal(await p.value("#moment"), "Water the plant");
  assert.equal(await p.value('[id^="owner-"]'), "Maya");

  // Only the first visit fills it. A deleted plan stays away, and its “Undo” brings it back.
  await p.fill("#moment", "Our own goal");
  await p.click("#plans");
  await p.click(/^Delete: /);
  await p.key("Escape");
  await p.click('.views a[href="#build"]');
  await p.click('.views a[href="#demo"]');
  assert.equal(await p.value("#moment"), "");
  await p.click("#undo");
  assert.equal(await p.value("#moment"), "Our own goal");

  // A demo with only a time or an answer is not empty.
  await p.click("#plans");
  await p.click("#new-plan");
  assert.equal(await p.visible("#team-demo"), true);
  await p.fill("#limit", "5");
  await p.key("Tab");
  await until(async () => !await p.visible("#team-demo"), "A demo with its own time was called empty");

  // A page that opens on Demo gets the team a moment later, and then the empty demo starts with it too.
  await p.evaluate("localStorage.clear(); sessionStorage.clear()");
  await p.go(`${p.url}?later#demo`);
  await until(async () => await p.value("#moment") === "Water the plant", "The demo did not start with the team");
  assert.equal(await p.visible("#team-demo"), false);
}, empty.serve);

const unchecked = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("Build clears merge advice when the main branch can no longer be checked", async open => {
  const { state } = unchecked;
  state.team.tasks = state.team.tasks.map(item => ({ ...item, state: "done", finishedAt: 1, branch: "", commit: "" }));
  state.merged = undefined; // Omit the field, unlike a successful check that found no merges.
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#team-build");
  assert.equal(await p.text("#team-verdict"), "All tasks are done");
  assert.equal(await p.text("#team-act"), "Go to the demo");
  assert.equal(await p.visible("#team-merge"), false);
  assert.match(await task(p, "T1"), /Done, no code/);

  Object.assign(state.team.tasks[0], { branch: "t1-soil", commit: "a".repeat(40) });
  state.merged = [];
  await p.click("#team-check");
  await see(p, "#team-verdict", /^Merge 1 branch$/);
  assert.equal(await p.text("#team-act"), "Open T1 on GitHub");
  assert.equal(await p.visible("#merge-T1"), true);
  assert.match(await task(p, "T1"), /Done, waiting for merge/);

  state.merged = undefined;
  await p.click("#team-check");
  await see(p, "#open-T1", /merge status unknown/);
  assert.match(await task(p, "T2"), /Done, no code/);
  assert.equal(await p.visible("#team-merge"), false);
  assert.equal(await p.evaluate('document.querySelectorAll("#merge-list a").length'), 0);
  assert.equal(await p.text("#team-verdict"), "Can’t confirm merge status");
  assert.doesNotMatch(await p.text("#team-hint"), /one person merges|git fetch/i);
  assert.equal(await p.text("#team-act"), "Check again");
}, unchecked.serve);

const busy = teamServer({ team: exampleTeam(Date.now()), me: "Chloe", merged: ["T1"] });
scenario("the board has your row first, and only a person can hand over or put back a task", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#team-build");
  assert.deepEqual(await people(p), ["Chloe You", "Ana", "Ben"]);
  assert.equal(await p.visible("#plan-fold"), false); // Work has started, so there is no new plan.
  // The team marble looks at the mouse, but not for people who want less motion.
  const eyes = () => p.evaluate('getComputedStyle(document.querySelector("#team-face .pupils")).transform');
  await p.evaluate('dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", clientX: 0, clientY: 0 }))');
  await until(async () => await eyes() !== "none", "The marble does not look");
  await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  assert.equal(await eyes(), "none");
  const rolling = () => p.evaluate('document.querySelectorAll("#team-tube .rolls-in").length');
  assert.equal(await rolling(), 0); // This work was in the main branch before.
  await p.click("#open-T4");
  assert.equal(await p.visible("#task-change-title"), false); // Not your task, so nothing is folded.
  await p.fill("#task-to", "Chloe");
  await p.click(/^Give it$/);
  await until(() => busy.state.team.tasks[3].owner === "Chloe", "The task was not given");
  await until(async () => !await p.visible("#task-dialog"), "The dialog stayed open");
  await until(() => p.evaluate('document.querySelector(".person .tasks").children.length === 2'), "The board did not change");
  await p.click("#open-T3");
  assert.equal(await p.visible("#task-form"), false); // Your own work goes well, so you see only the task.
  assert.match(await p.text("#task-facts"), /^Done when/);
  await p.click(/^My AI stopped, or change the task$/);
  await p.fill("#task-note", "Lunch");
  await p.click(/^Put it back$/);
  await until(async () => /No task blockers/.test(await task(p, "T3")), "The task was not put back");
  await p.click("#open-T3");
  assert.match(await p.text("#task-facts"), /Note\s*Lunch/);
  await p.key("Escape");
  await p.click("#open-T5");
  await p.click(/^Remove the task$/);
  await p.click(/^Remove it$/);
  await until(async () => !await task(p, "T5"), "The task was not removed");
  assert.match(await p.text("#team-progress"), /1 of 4 tasks done/);
  // People often find a fault only after the merge.
  await p.click("#open-T1");
  await p.fill("#task-note", "The value is wrong");
  const postCount = busy.state.posts.length;
  await p.key("Enter");
  await p.evaluate('document.querySelector("#task-form").requestSubmit(document.querySelector("#task-give"))');
  assert.equal(await p.visible("#task-dialog"), true);
  assert.equal(busy.state.posts.length, postCount); // A hidden first button must never reopen finished work.
  await p.click(/^Open it again$/);
  await until(async () => /No task blockers/.test(await task(p, "T1")), "The merged task did not open again");

  // The end: the page says how to get the finished project.
  busy.state.team.tasks = busy.state.team.tasks.map((item) => ({ ...item, state: "done", finishedAt: 1, commit: "abc1234", branch: item.branch || "t4-connect-the-sensor-to-the-server" }));
  busy.state.merged = ["T1", "T2", "T3"];
  await p.click("#team-check");
  await see(p, "#team-verdict", /^Merge 1 branch$/);
  assert.match(await task(p, "T4"), /Done, waiting for merge/);
  await p.evaluate('window.opened = ""; document.querySelector("#merge-list a").addEventListener("click", (event) => { event.preventDefault(); window.opened = event.currentTarget.href; })');
  await p.click(/^Open T\d on GitHub$/);
  assert.match(await p.evaluate("window.opened"), /compare\/t4-connect/);
  assert.match(await p.text("#merge-list"), /T4|Connect the sensor to the server/);
  assert.equal(await p.evaluate('document.querySelector("#merge-list a").href'), "https://github.com/team/garden/compare/t4-connect-the-sensor-to-the-server?expand=1");
  busy.state.merged = ["T1", "T2", "T3", "T4"];
  await p.click("#team-check");
  await see(p, "#team-verdict", /Everything is in the main branch/);
  assert.match(await task(p, "T4"), /Done and merged/);
  assert.equal(await rolling(), 1); // Only the new one.
  assert.match(await p.text("#team-hint"), /git fetch origin && git -c checkout\.defaultRemote=origin switch --no-overwrite-ignore main && git merge --ff-only --no-overwrite-ignore origin\/main/);
  // The demo was never planned, so it starts with the goal and one step for each person.
  await p.click(/^Go to the demo$/);
  await until(async () => (await p.evaluate("[...document.querySelectorAll('[id^=title-]')].length")) === busy.state.team.people.length, "The demo has no steps for the team");
}, busy.serve);

const hostile = teamServer({ me: "Ana" });
hostile.state.team = join(join(emptyTeam(markup), { name: "Ana", agent: markup }), { name: markup, agent: "Codex" });
hostile.state.team = setPlan(hostile.state.team, { goal: markup, tasks: [
  { title: markup, owner: "Ana", files: ["a/"], done: markup },
  { title: "Two", owner: markup, files: ["<b>b"], done: "x", needs: ["T1"] },
] });
hostile.state.team = finish(start(hostile.state.team, "Ana", "T1", 1), "Ana", "T1", { note: markup }, 2);
scenario("text of the team stays text, a message arrives, and a typed one is not lost", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#say-form");
  await p.fill("#say-text", markup);
  await p.evaluate('document.querySelector("#say-to").selectedIndex = 2');
  await p.click("#team-check"); // A check in the middle of writing changes nothing in the form.
  await until(() => hostile.state.gets > 1, "There was no second check");
  assert.equal(await p.value("#say-text"), markup);
  await p.click(/^Send$/);
  await see(p, "#say-status", /Sent/);
  assert.equal(await p.value("#say-text"), "");
  assert.deepEqual(hostile.state.posts.at(-1).body, { do: "say", reviewedBy: "Ana", to: markup, text: markup });
  assert.equal(await text(p, ".message-words"), markup);
  await p.fill("#say-text", "How far is t2? T1 is ready."); // The first name of a task in the text is enough.
  await p.click(/^Send$/);
  await see(p, "#say-status", /about T2/);
  assert.equal(hostile.state.posts.at(-1).body.task, "T2");

  // A decision goes to everyone, and the next message is an ordinary one again.
  await p.evaluate('document.querySelector("#say-to").selectedIndex = 1');
  await p.fill("#say-text", "Prices are in cents.");
  await p.click(/^Send$/);
  await see(p, "#say-status", /Each AI sees this decision/);
  assert.doesNotMatch(await p.text("#say-status"), /draft/);
  assert.deepEqual(hostile.state.posts.at(-1).body, { do: "say", reviewedBy: "Ana", text: "Prices are in cents.", decision: true });
  assert.equal(await text(p, "#messages .decision"), "Decision");
  assert.equal(await p.value("#say-to"), "");

  // While a slow decision goes out, the person chooses somebody and writes on. That message must not go to everyone.
  let release;
  hostile.state.hold = new Promise((done) => { release = done; });
  await p.evaluate('document.querySelector("#say-to").selectedIndex = 1');
  await p.fill("#say-text", "We use metric units.");
  const sent = hostile.state.posts.length;
  await p.click(/^Send$/);
  await until(() => hostile.state.posts.length > sent, "The page did not send the decision");
  await p.evaluate('document.querySelector("#say-to").selectedIndex = 2');
  await p.fill("#say-text", "Only for you");
  hostile.state.hold = null;
  release();
  await see(p, "#say-status", /Each AI sees this decision/);
  await p.evaluate('document.querySelector("#say-text").dispatchEvent(new Event("change", { bubbles: true }))');
  assert.match(await p.text("#say-status"), /earlier decision.*Each AI sees this decision.*draft has not been sent\.$/i);
  assert.deepEqual([await p.value("#say-to"), await p.value("#say-text")], [markup, "Only for you"]);
  // And the other way: a decision that the person writes while a slow message goes out stays a decision.
  hostile.state.hold = new Promise((done) => { release = done; });
  await p.click(/^Send$/);
  await until(() => hostile.state.posts.length > sent + 1, "The page did not send the message");
  await p.evaluate('document.querySelector("#say-to").selectedIndex = 1');
  await p.fill("#say-text", "Prices are in euros.");
  release();
  await see(p, "#say-status", /earlier message.*draft has not been sent/i);
  // And a second decision that the person writes while the first one goes out.
  hostile.state.hold = new Promise((done) => { release = done; });
  await p.click(/^Send$/);
  await until(() => hostile.state.posts.length > sent + 2, "The page did not send the decision");
  await p.fill("#say-text", "The colour is blue.");
  hostile.state.hold = null;
  release();
  await see(p, "#say-status", /Each AI sees this decision/);
  await p.click(/^Send$/);
  await until(() => hostile.state.posts.length > sent + 3, "The page did not send the second decision");
  assert.deepEqual(hostile.state.posts.slice(-2).map(({ body }) => body), ["Prices are in euros.", "The colour is blue."].map((text) => ({ do: "say", reviewedBy: "Ana", text, decision: true })));
  await until(async () => await p.value("#say-text") === "", "The words stayed");
  await p.fill("#say-text", "");
  await p.evaluate('document.querySelector("#say-to").selectedIndex = 0');

  hostile.state.team = say(hostile.state.team, { from: markup, to: "Ana", text: "Newest", task: "T1" }, Date.now());
  await p.click("#team-check");
  await see(p, ".message-words", /^Newest$/); // The newest comes first.
  assert.equal(await p.evaluate('document.querySelectorAll("#messages .new").length'), 1);
  assert.equal(await p.evaluate('Boolean(window.ran || document.querySelector(".band img, .desk img, #view-build b b"))'), false);
}, hostile.serve);

const weak = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("a failed check keeps the last board and says so, and the page asks again by itself", async open => {
  const p = controls(await open(() => {
    // 15 seconds become 0.3, so the test does not wait.
    const later = window.setTimeout;
    window.setTimeout = (run, wait, ...more) => later(run, wait === 15000 ? 300 : wait, ...more);
  }));
  await p.go(p.url);
  await p.wait("#team-build");
  weak.state.problem = "GitHub does not answer.";
  await see(p, "#team-problem", /last check failed.*GitHub does not answer/);
  assert.equal((await people(p)).length, 3);
  await see(p, "#team-checked", /^Refresh failed · Last update \d+ s ago/);
  weak.state.problem = "";
  weak.state.team = say(weak.state.team, { from: "Ben", text: "I am back" }, Date.now());
  await see(p, ".message-words", /I am back/);
  assert.equal(await p.visible("#team-problem"), false);
}, weak.serve);

scenario("the project and manual check fit on screen, with the exact time of the last check", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#team-build");
  await see(p, "#team-checked", /Checked/);
  for (const [width, height] of [[320, 568], [390, 844], [667, 375], [900, 650], [1100, 720], [1440, 900]]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    const fits = await p.evaluate(`["#team-name", "#team-checked", "#team-check"].every(id => {
      const { top, right, bottom, left, width, height } = document.querySelector(id).getBoundingClientRect();
      return top >= 0 && left >= 0 && bottom <= innerHeight && right <= innerWidth && (id !== "#team-check" || (width >= 44 && height >= 44));
    })`);
    assert.equal(fits, true, `${width} by ${height}`);
  }
  assert.ok(await p.evaluate('document.querySelector("#team-checked").title.startsWith("Last successful check")'));
}, teamServer({ team: exampleTeam(Date.now()), me: "Ana" }).serve);

const stale = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("a saved message with a failed refresh keeps the board and checks again without sending twice", async open => {
  stale.state.team.tasks.find(task => task.id === "T1").commit = "a".repeat(40);
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#team-build");
  assert.equal(await p.visible("#team-merge"), true);
  const before = stale.state.gets, name = await p.text("#team-name");
  stale.state.afterSave = () => {
    stale.state.problem = "GitHub did not answer.";
    return { ok: true, saved: true, stale: true, problem: "Saved. The board could not refresh." };
  };
  await p.fill("#say-text", "The demo is ready.");
  await p.click(/^Send$/);
  await see(p, "#say-status", /^Sent/);
  await see(p, "#team-problem", /saved.*GitHub did not answer/i);
  await see(p, "#team-checked", /^Refresh failed · Last update \d+ s ago/);
  assert.doesNotMatch(await p.text("#team-context"), /In progress|Next task|Ready to start/);
  assert.ok(stale.state.gets > before && stale.state.isNow);
  assert.equal(await p.value("#say-text"), "");
  assert.equal(await p.visible("#say-problem"), false);
  assert.equal(await p.text("#team-name"), name);
  assert.equal((await people(p)).length, 3);
  assert.equal(await p.visible("#team-merge"), false);
  stale.state.problem = "";
  await p.click("#team-check");
  await see(p, "#messages", /The demo is ready/);
  await see(p, "#team-checked", /^Checked/);
  assert.equal(await p.visible("#team-problem"), false);
  assert.equal(await p.visible("#team-merge"), true);
  assert.equal(stale.state.posts.length, 1);
}, stale.serve);

const sending = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("each click has its own number and one form cannot send twice at the same time", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#say-text");
  let release;
  sending.state.hold = new Promise(done => { release = done; });
  await p.fill("#say-text", "Ready");
  await p.fill("#say-to", "Ben");
  await p.evaluate('const form = document.querySelector("#say-form"); form.requestSubmit(); form.requestSubmit()');
  await until(() => sending.state.posts.length > 0, "No message");
  await p.fill("#say-to", "");
  release();
  await see(p, "#say-status", /^Sent/);
  assert.equal(sending.state.posts.length, 1);
  assert.equal(sending.state.posts[0].body.to, "Ben");
  assert.match(await p.text("#say-status"), /earlier message.*draft has not been sent/i);
  // A change of receiver alone is a new draft. It must keep the words too.
  assert.equal(await p.value("#say-to"), "");
  assert.equal(await p.value("#say-text"), "Ready");
  await p.click(/^Send$/);
  await until(async () => await p.value("#say-text") === "", "Second message not sent");
  assert.equal(await p.text("#say-status"), "Sent.");
  await p.fill("#say-text", "Next draft");
  assert.equal(await text(p, "#say-status"), "");
  assert.equal(sending.state.posts.length, 2);
  for (const id of sending.state.ids) assert.match(id, /^[a-f0-9-]{36}$/);
  assert.notEqual(sending.state.ids[0], sending.state.ids[1]);
}, sending.serve);

for (const kind of ["say", "due"]) {
  const resend = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
  scenario(`a check changes the writer while the ${kind} resend question is open`, async open => {
    const p = controls(await open(() => {
      const real = window.fetch;
      window.writes = 0;
      window.fetch = (path, options) => {
        if (options?.method === "POST" && ++window.writes === 1) {
          return Promise.resolve(Response.json({ ok: false, code: "MAYBE_SAVED", problem: "The connection stopped." }));
        }
        return real(path, options);
      };
    }, "about:blank"));
    await p.go(p.url);
    await p.wait("#say-text");
    const submit = kind === "say" ? /^Send$/ : "#due-form button[type=submit]";
    if (kind === "say") {
      await p.fill("#say-to", "Ben");
      await p.fill("#say-text", "Can you check the sensor?");
    } else {
      await p.click('.views a[href="#plan"]');
      await p.click("#due-title");
      await p.fill("#team-due", new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 11) + "12:00");
    }
    await p.click(submit);
    await p.wait(`#${kind}-problem`);
    await p.click(submit);
    await p.wait("#ask-dialog");
    // The dialog makes Check now inert. A background check can still change the writer.
    await p.evaluate('document.querySelector("#ask-dialog").addEventListener("close", () => { window.answered = true; }, { once: true })');
    resend.state.me = "Chloe";
    await p.evaluate('window.dispatchEvent(new Event("online"))');
    await see(p, "#team-context", /^Chloe/);
    await p.evaluate('document.querySelector("#ask-dialog[open] #ask-other")?.click()');
    // ask() resolves on the close event, after the button click.
    await until(() => p.evaluate('window.answered || document.querySelector("#ask-other").disabled'), "Resend stayed available");
    assert.equal(await p.evaluate("window.writes"), 1, "The new writer sent the old change");
    assert.equal(resend.state.posts.length, 0);
  }, resend.serve);
}

const renamedReader = teamServer({ team: join(exampleTeam(Date.now()), { name: "Lou" }), me: "Ana" });
scenario("a different spelling of a former teammate's name needs a new choice", async open => {
  const p = controls(await open(undefined, "about:blank"));
  await p.go(p.url);
  await p.fill("#say-to", "Lou");
  await p.fill("#say-text", "Can you check the page?");
  const draft = async () => [await p.value("#say-to"), await p.value("#say-text")];
  const { state } = renamedReader;
  state.team = leave(state.team, "Lou");
  await p.click("#team-check");
  await until(async () => !(await people(p)).includes("Lou"), "Lou stayed on the board");
  assert.equal(await p.value("#say-to"), "Lou");
  state.team = join(state.team, { name: "LOU" });
  await p.click("#team-check");
  await until(async () => (await people(p)).includes("LOU"), "LOU did not join");
  assert.deepEqual(await draft(), ["Lou", "Can you check the page?"]);
  await p.click(/^Send$/);
  await see(p, "#say-problem", /Lou is not in the team/);
  assert.equal(state.posts.length, 0);
  assert.deepEqual(await draft(), ["Lou", "Can you check the page?"]);
  await p.fill("#say-to", "LOU");
  await p.click(/^Send$/);
  await until(async () => await p.value("#say-text") === "", "The new choice did not send");
  assert.deepEqual(state.posts.map(({ body }) => body.to), ["LOU"]);
}, renamedReader.serve);

const writingToChloe = teamServer({ team: exampleTeam(Date.now()), me: "Ben" });
scenario("Write to Ana keeps a draft addressed to Chloe", async open => {
  const p = controls(await open(undefined, "about:blank"));
  await p.go(p.url);
  await p.fill("#say-to", "Chloe");
  await p.fill("#say-text", "How does the page look?");
  await p.click(/^Write to Ana$/);
  const draft = async () => [await p.value("#say-to"), await p.value("#say-text")];
  assert.deepEqual(await draft(), ["Chloe", "How does the page look?"]);
  await p.go(p.url + "?draft");
  await p.wait("#say-text");
  assert.deepEqual(await draft(), ["Chloe", "How does the page look?"]);
  assert.equal(writingToChloe.state.posts.length, 0);
}, writingToChloe.serve);

for (const to of ["", "Chloe"]) {
  const restored = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
  scenario(`the recipient after the same board returns can change from ${to || "Everyone"} to Ben`, async open => {
    const p = controls(await open(undefined, "about:blank"));
    await p.go(p.url);
    await p.wait("#say-to");
    if (to) await p.fill("#say-to", to);
    const { state } = restored;
    const team = state.team;
    state.team = null;
    state.me = "";
    await p.click("#team-check");
    await see(p, "#team-verdict", /Join the team/);
    state.team = team;
    state.me = "Ana";
    await p.click("#team-check");
    await p.wait("#say-to");
    assert.equal(await p.value("#say-to"), to);
    await p.fill("#say-to", "Ben");
    await p.fill("#say-text", "Can you check this step?");
    await p.click(/^Send$/);
    await until(() => state.posts.length > 0, "The message did not send");
    assert.deepEqual(state.posts.map(({ body }) => [body.reviewedBy, body.to]), [["Ana", "Ben"]]);
  }, restored.serve);
}

const missingRecipient = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("a saved message without a recipient requires a choice after reload", async open => {
  const p = controls(await open(undefined, "about:blank"));
  await p.go(p.url);
  await p.wait("#say-text");
  await p.evaluate('sessionStorage.setItem("runthrough:draft:on:message:Ana", JSON.stringify({ text: "For Ben only." }))');
  await p.go(p.url + "?reload");
  await p.wait("#say-text");
  assert.equal(await p.value("#say-text"), "For Ben only.");
  assert.equal(await p.value("#say-to"), "-choose");
  await p.click(/^Send$/);
  await see(p, "#say-problem", /Choose who should get this message/i);
  assert.equal(missingRecipient.state.posts.length, 0);
}, missingRecipient.serve);

const unreadMessage = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("a failed message read protects the saved record when the next write would work", async open => {
  const p = controls(await open(() => {
    if (location.search !== "?failure") return;
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (name) {
      if (name !== "runthrough:draft:on:message:Ana") return read.call(this, name);
      Storage.prototype.getItem = read;
      throw Error("Temporary read failure");
    };
  }, "about:blank"));
  await p.go(p.url);
  await p.fill("#say-to", "Ben");
  await p.fill("#say-text", "Keep the original.");
  const raw = await p.evaluate('sessionStorage.getItem("runthrough:draft:on:message:Ana")');
  assert.equal(JSON.parse(raw).text, "Keep the original.");
  await p.go(p.url + "?failure");
  await see(p, "#say-storage", /could not read.*before.*reload/i);
  assert.equal(await p.value("#say-text"), "");
  await p.fill("#say-text", "New words.");
  assert.equal(await p.evaluate('sessionStorage.getItem("runthrough:draft:on:message:Ana")'), raw);
}, unreadMessage.serve);

const switchedWriter = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("a check changes the writer without giving the new writer the old message", async open => {
  const p = controls(await open(undefined, "about:blank"));
  await p.go(p.url);
  await p.fill("#say-to", "Ben");
  await p.fill("#say-text", "Can you test the sensor?");
  const draft = async () => [await p.value("#say-text"), await p.value("#say-to")];
  switchedWriter.state.me = "Chloe";
  await p.click("#team-check");
  await see(p, "#team-context", /^Chloe/);
  assert.deepEqual(await draft(), ["", ""]);
  switchedWriter.state.me = "Ana";
  await p.click("#team-check");
  await see(p, "#team-context", /^Ana/);
  assert.deepEqual(await draft(), ["Can you test the sensor?", "Ben"]);
  assert.equal(switchedWriter.state.posts.length, 0);
}, switchedWriter.serve);

const lost = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("a lost answer triggers only a read, and only a matching receipt clears an unchanged draft", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#say-text");
  await p.fill("#say-to", "Ben");
  await p.fill("#say-text", "Please test the sensor.");
  lost.state.afterSave = () => null; // Git accepted the words. No usable answer came back.
  await p.click(/^Send$/);
  await see(p, "#say-problem", /may already|might already/i);
  await see(p, "#messages", /Please test the sensor/);
  assert.equal(lost.state.isNow, true);
  const [id] = lost.state.ids;
  assert.equal(lost.state.checkId, id);
  // Even identical words on the board are not proof.
  assert.equal(await p.value("#say-text"), "Please test the sensor.");
  await p.send("Page.reload");
  await until(() => lost.state.gets >= 3, "No check after reload");
  await p.wait("#say-text");
  await see(p, "#say-problem", /may already|might already/i);
  assert.equal(await p.value("#say-to"), "Ben");
  assert.equal(lost.state.checkId, id);
  lost.state.confirmed = "another action";
  await p.click("#team-check");
  await see(p, "#team-checked", /ago/);
  assert.equal(await p.value("#say-text"), "Please test the sensor.");
  lost.state.confirmed = id;
  await p.click("#team-check");
  await see(p, "#say-status", /^Sent/);
  assert.equal(await p.value("#say-text"), "");
  assert.equal(await p.visible("#say-problem"), false);
  assert.equal(lost.state.posts.length, 1);
}, lost.serve);

async function loseReplies(p, state, words) {
  state.afterSave = () => null;
  for (const message of words) {
    await p.fill("#say-text", message);
    await p.click(/^Send$/);
    await p.wait("#say-problem");
    await see(p, "#team-checked", /^Checked/); // The automatic read finished without a receipt.
  }
  assert.equal(new Set(state.ids).size, words.length);
}

async function confirmSend(p, state, id) {
  state.confirmed = id;
  // The page checks one number per read. The other number can come up first.
  for (let attempt = 0; attempt < 2; attempt++) {
    await p.click("#team-check");
    await see(p, "#team-checked", /^Checked/);
    if (state.checkId === id) return;
  }
  assert.fail("The page did not check the pending send");
}

for (const first of ["older", "newer"]) {
  const receipts = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
  scenario(`two pending sends survive reload and settle with the ${first} receipt first`, async open => {
    const p = controls(await open(undefined, "about:blank"));
    const { state } = receipts;
    await p.go(p.url);
    await loseReplies(p, state, ["Bring the sensor.", "Bring the case."]);
    const [older, newer] = state.ids;
    await p.go(p.url + "?reload");
    await p.wait("#say-pending");
    await see(p, "#say-waiting", /Two messages/);
    await see(p, "#team-checked", /^Checked/);
    await confirmSend(p, state, first === "older" ? older : newer);
    assert.match(await p.text("#say-waiting"), /One message/);
    assert.equal(await p.value("#say-text"), first === "older" ? "Bring the case." : "");
    if (first === "older") {
      const status = await p.text("#say-status");
      assert.match(status, /(?:this|current) draft[^.]*unconfirmed/i);
      assert.doesNotMatch(status, /has not been sent|earlier (?:message|send)[^.]*unconfirmed/i);
      assert.match(await p.text("#say-problem"), /This change may already be saved/);
    } else {
      assert.match(await p.text("#say-problem"), /earlier message may already be saved/i);
      assert.doesNotMatch(await p.text("#say-problem"), /This change may already be saved/i);
    }
    await confirmSend(p, state, first === "older" ? newer : older);
    assert.equal(await p.value("#say-text"), "");
    assert.equal(await p.visible("#say-pending"), false);
    assert.equal(await p.visible("#say-problem"), false);
    assert.equal(state.posts.length, 2);
  }, receipts.serve);
}

const overflow = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("a third pending send leaves a warning until dismissal even after both receipts arrive", async open => {
  const p = controls(await open(undefined, "about:blank"));
  const { state } = overflow;
  await p.go(p.url);
  await loseReplies(p, state, ["One sensor.", "Two sensors.", "Three sensors."]);
  const [, second, third] = state.ids;
  await confirmSend(p, state, third);
  assert.equal(await p.value("#say-text"), "");
  await confirmSend(p, state, second);
  await see(p, "#say-status", /Sent the earlier message/);
  assert.match(await p.text("#say-waiting"), /earlier sends.*unconfirmed/);
  await p.fill("#say-text", "Keep this draft.");
  await p.go(p.url + "?warning");
  await p.click("#say-dismiss");
  assert.equal(await p.visible("#say-pending"), false);
  await p.go(p.url + "?dismissed");
  await p.wait("#say-text");
  assert.equal(await p.value("#say-text"), "Keep this draft.");
  assert.equal(await p.visible("#say-pending"), false);
  assert.equal(state.posts.length, 3);
}, overflow.serve);

// Hold only the message response. Other forms can still save and return a newer board.
function delayMessageReply() {
  const real = window.fetch;
  window.fetch = async (path, options) => {
    const response = await real(path, options);
    if (options?.method === "POST" && JSON.parse(options.body).do === "say") {
      await new Promise(resolve => { window.releaseMessage = resolve; });
    }
    return response;
  };
}

const retyped = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("retyping identical words before a late reply preserves the new draft", async open => {
  const p = controls(await open(delayMessageReply, "about:blank"));
  await p.go(p.url);
  await p.fill("#say-text", "Ready to demo?");
  await p.click(/^Send$/);
  await until(() => p.evaluate("!!window.releaseMessage"), "No message response to hold");
  await p.fill("#say-text", "");
  await p.fill("#say-text", "Ready to demo?");
  await p.evaluate("window.releaseMessage()");
  await see(p, "#say-status", /earlier message.*draft has not been sent/i);
  assert.equal(await p.value("#say-text"), "Ready to demo?");
  assert.equal(retyped.state.posts.length, 1);
}, retyped.serve);

const replaced = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("replacing selected text with identical words in one input preserves the draft after a late reply", async open => {
  const p = controls(await open(delayMessageReply, "about:blank"));
  await p.go(p.url);
  const words = "Ready to demo?";
  await p.fill("#say-text", words);
  await p.click(/^Send$/);
  await until(() => p.evaluate("!!window.releaseMessage"), "No message response to hold");
  await p.evaluate(`{
    const field = document.querySelector("#say-text");
    field.focus();
    field.select();
    window.inputs = 0;
    field.addEventListener("input", () => window.inputs++);
  }`);
  await p.send("Input.insertText", { text: words });
  assert.equal(await p.evaluate("window.inputs"), 1);
  await p.evaluate("window.releaseMessage()");
  await see(p, "#say-status", /^Sent/);
  assert.equal(await p.value("#say-text"), words);
  assert.match(await p.text("#say-status"), /earlier message.*draft has not been sent/i);
  assert.equal(replaced.state.posts.length, 1);
}, replaced.serve);

async function missingFirstSend(open, state) {
  state.serverId = "office";
  const p = controls(await open(() => {
    const real = window.fetch;
    window.fetch = (path, options) => {
      if (options?.method !== "POST" || window.deliverFirst) return real(path, options);
      window.firstId = options.headers["X-Runthrough-Action"];
      window.deliverFirst = () => real(path, options).then(response => response.json());
      return Promise.reject(Error("No reply"));
    };
  }, "about:blank"));
  await p.go(p.url);
  const words = "Can you test it?";
  await p.fill("#say-to", "Ben");
  await p.fill("#say-text", words);
  await p.click(/^Send$/);
  await see(p, "#say-problem", /may already/);
  await see(p, "#team-checked", /^Checked/);
  const first = state.missing = await p.evaluate("window.firstId");
  assert.ok(first);
  state.team = say(state.team, { from: "Ben", text: "Back online." }, Date.now());
  await p.click("#team-check");
  await see(p, "#messages", /Back online/);
  assert.equal(state.checkId, first);
  return { p, first, words };
}

const lateFirst = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("retyping after a missing receipt sends a confirmed new copy even if the first request arrives late", async open => {
  const { state } = lateFirst;
  const { p, first, words } = await missingFirstSend(open, state);
  await p.fill("#say-text", "A different draft.");
  assert.match(await p.text("#say-problem"), /earlier message/i);
  await p.fill("#say-text", words);
  await p.click(/^Send$/);
  await p.wait("#ask-dialog");
  assert.equal(state.posts.length, 0);
  assert.equal(await p.text("#ask-other"), "Send new copy");
  await p.click("#ask-other");
  await see(p, "#say-status", /^Sent/);
  const [second] = state.ids;
  assert.ok(second);
  assert.notEqual(second, first);
  await p.evaluate("window.deliverFirst()");
  assert.deepEqual(state.ids, [second, first]);
  assert.deepEqual(state.posts[1].body, state.posts[0].body);
}, lateFirst.serve);

const newCopy = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("retyping a pending message on the same server requires confirmation and a new receipt", async open => {
  const { state } = newCopy;
  state.serverId = "office";
  const p = controls(await open(undefined, "about:blank"));
  await p.go(p.url);
  const words = "Is the sensor ready?";
  await p.fill("#say-text", words);
  let release;
  state.holdLook = new Promise(done => { release = done; });
  state.afterSave = () => null; // Both writes succeed, but neither POST returns a usable answer.
  try {
    await p.click(/^Send$/);
    await p.wait("#say-problem");
    const [first] = state.ids;
    state.confirmed = first;
    await until(() => state.checkId === first, "The first receipt check did not start");
    await p.fill("#say-text", "Different words.");
    await p.fill("#say-text", words);
    await p.click(/^Send$/);
    await p.wait("#ask-dialog");
    assert.match(await p.text("#ask-dialog"), /(?:new|second|another) copy/i);
    assert.equal(await p.evaluate("document.activeElement.id"), "ask-safe");
    await p.evaluate('document.querySelector("#ask-dialog").addEventListener("close", () => { window.keptDraft = true; }, { once: true })');
    await p.click("#ask-safe");
    await until(() => p.evaluate("window.keptDraft"), "The question did not close");
    assert.equal(await p.value("#say-text"), words);
    await p.click(/^Send$/);
    await p.wait("#ask-dialog");
    assert.deepEqual(state.ids, [first]);
    await p.click("#ask-other");
    await until(() => state.ids.length === 2, "No new copy was sent");
    assert.ok(state.ids[1]);
    assert.notEqual(state.ids[1], first);
    assert.deepEqual(state.posts[1].body, state.posts[0].body);
    await p.wait("#say-problem");
  } finally {
    release();
  }
  await see(p, "#team-checked", /^Checked/);
  assert.equal(await p.value("#say-text"), words, "The first receipt cleared the new copy");
  assert.doesNotMatch(await text(p, "#say-status"), /^Sent\./);
  await confirmSend(p, state, state.ids[1]);
  assert.equal(await p.value("#say-text"), "");
  assert.equal(state.posts.length, 2);
}, newCopy.serve);

const refusedRetry = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("a refused resend after a missing receipt keeps the earlier warning", async open => {
  const { state } = refusedRetry;
  state.serverId = "office";
  const p = controls(await open(() => {
    const real = window.fetch;
    window.fetch = (path, options) => {
      if (options?.method !== "POST" || window.firstId) return real(path, options);
      window.firstId = options.headers["X-Runthrough-Action"];
      return Promise.reject(Error("No reply"));
    };
  }, "about:blank"));
  await p.go(p.url);
  await p.fill("#say-text", "Is the demo ready?");
  await p.click(/^Send$/);
  await p.wait("#say-problem");
  await see(p, "#team-checked", /^Checked/);
  state.missing = await p.evaluate("window.firstId");
  await p.click("#team-check");
  await see(p, "#team-checked", /^Checked/);
  await p.click(/^Send$/);
  await p.wait("#ask-dialog");
  state.problem = "The board is busy.";
  await p.click("#ask-other");
  await see(p, "#say-problem", /board is busy.*earlier message.*unconfirmed/i);
  assert.deepEqual(state.ids, [state.missing]);
  assert.match(await p.text("#say-waiting"), /earlier sends.*unconfirmed/);
  assert.equal(await p.value("#say-text"), "Is the demo ready?");
}, refusedRetry.serve);

const newerWriter = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("a newer deadline response changes the writer before the message reply arrives", async open => {
  const p = controls(await open(delayMessageReply, "about:blank"));
  await p.go(p.url);
  await p.fill("#say-text", "Ready to demo?");
  await p.click(/^Send$/);
  await until(() => p.evaluate("!!window.releaseMessage"), "No message response to hold");
  await p.click('.views a[href="#plan"]');
  await p.click("#due-title");
  await p.fill("#team-due", new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 11) + "12:00");
  newerWriter.state.me = "Chloe";
  await p.click("#due-form button[type=submit]");
  await see(p, "#team-context", /^Chloe/);
  await p.click('.views a[href="#build"]');
  assert.equal(await p.value("#say-text"), "");
  await p.fill("#say-text", "Ready to demo?"); // Chloe writes the same words independently.
  await p.evaluate("window.releaseMessage()");
  await p.wait("#say-form button[type=submit]:enabled");
  await see(p, "#team-checked", /^Checked/);
  assert.match(await p.text("#team-context"), /^Chloe/);
  assert.equal(await p.value("#say-text"), "Ready to demo?");
  assert.equal(await text(p, "#say-status"), "");
  assert.equal(await p.visible("#say-pending"), false);
  assert.deepEqual(newerWriter.state.posts.map(({ body }) => body.do), ["say", "due"]);
}, newerWriter.serve);

const unknown = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("after a restart an uncertain message needs a decision before it goes out again", async open => {
  const p = controls(await open());
  unknown.state.serverId = "first";
  await p.go(p.url);
  await p.wait("#say-text");
  await p.fill("#say-text", "Is T5 ready?");
  unknown.state.afterSave = () => {
    unknown.state.afterSave = null;
    unknown.state.serverId = "second";
    unknown.state.team = removeTask(unknown.state.team, "T5"); // The words stay, but the automatic link to the task changes.
    return null;
  };
  await p.click(/^Send$/);
  await see(p, "#say-problem", /may already|might already/i);
  await see(p, "#messages", /Is T5 ready/);
  assert.equal(unknown.state.posts[0].body.task, "T5");
  assert.equal(await p.visible("#open-T5"), false);
  await p.click(/^Send$/);
  await until(async () => p.visible("#ask-dialog"), "The task was removed, but the draft is still the same", 2500);
  assert.equal(await p.evaluate("document.activeElement.id"), "ask-safe");
  await p.click("#ask-safe");
  assert.equal(unknown.state.posts.length, 1);
  assert.equal(await p.value("#say-text"), "Is T5 ready?");
  await p.click(/^Send$/);
  await p.click("#ask-other");
  await see(p, "#say-status", /^Sent/);
  assert.equal(unknown.state.posts.length, 2);
  assert.equal(unknown.state.posts[1].body.task, undefined);
  assert.notEqual(unknown.state.ids[0], unknown.state.ids[1]);
}, unknown.serve);

const relink = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("a retry checks the original message number and task even if the plan has changed", async open => {
  relink.state.serverId = "same";
  const p = controls(await open(() => {
    const real = window.fetch;
    window.fetch = (path, options) => {
      if (options.headers["X-Runthrough-Retry"]) {
        window.retry = [options.headers["X-Runthrough-Action"], JSON.parse(options.body).task];
        return real(path); // A receipt gives the latest board without another write.
      }
      return real(path, options);
    };
  }));
  await p.go(p.url);
  await p.wait("#say-text");
  await p.fill("#say-text", "Is T5 ready?");
  relink.state.afterSave = () => {
    relink.state.afterSave = null;
    relink.state.team = removeTask(relink.state.team, "T5");
    return null;
  };
  await p.click(/^Send$/);
  await see(p, "#messages", /Is T5 ready/);
  await p.click(/^Send$/);
  await until(async () => p.evaluate("!!window.retry"), "The page lost the original request", 2500);
  assert.deepEqual(await p.evaluate("window.retry"), [relink.state.ids[0], "T5"]);
  assert.equal(relink.state.posts.length, 1);
}, relink.serve);

const missed = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("an unedited retry after a missing receipt keeps the original message number", async open => {
  const { p, first } = await missingFirstSend(open, missed.state);
  await p.click(/^Send$/);
  await p.wait("#ask-dialog");
  assert.equal(missed.state.posts.length, 0);
  await p.click("#ask-other");
  await see(p, "#say-status", /^Sent/);
  assert.equal(missed.state.posts.length, 1);
  assert.equal(missed.state.posts[0].body.to, "Ben");
  assert.equal(missed.state.ids[0], first); // A very late first request still belongs to this click.
}, missed.serve);

const edited = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("a lost reply identifies the earlier send even when the draft changed before the failure", async open => {
  const p = controls(await open(() => {
    const real = window.fetch;
    window.fetch = (path, options) => {
      if (options.method !== "POST" || window.dropFirst) return real(path, options);
      window.firstId = options.headers["X-Runthrough-Action"];
      return new Promise((_, reject) => { window.dropFirst = () => reject(Error("No reply")); });
    };
  }));
  await p.go(p.url);
  await p.wait("#say-text");
  await p.fill("#say-text", "Bring the sensor.");
  await p.click(/^Send$/);
  await until(() => p.evaluate("!!window.dropFirst"), "First message never left the page");
  await p.fill("#say-to", "Ben");
  await p.fill("#say-text", "Bring the case.");
  edited.state.missing = await p.evaluate("window.firstId");
  await p.evaluate("window.dropFirst()");
  await see(p, "#say-problem", /earlier message.*draft has not been sent/i);
  await until(() => edited.state.checkId === edited.state.missing, "No check for the earlier message");
  assert.equal(edited.state.posts.length, 0);
  assert.equal(await p.value("#say-text"), "Bring the case.");
  // Refusing the new request does not settle the earlier one.
  edited.state.problem = "The board is busy.";
  await p.click(/^Send$/);
  await see(p, "#say-problem", /The board is busy.*earlier message.*unconfirmed/i);
  edited.state.problem = "";
  await p.fill("#say-to", "");
  await p.fill("#say-text", "Bring the sensor.");
  await p.click(/^Send$/);
  await p.wait("#ask-dialog");
  await p.click(/^Go back$/);
  assert.equal(edited.state.posts.length, 1);
  await p.fill("#say-to", "Ben");
  await p.fill("#say-text", "Bring the case.");
  await p.click(/^Send$/);
  await see(p, "#say-status", /^Sent.*earlier message.*unconfirmed/i);
  assert.deepEqual(edited.state.posts.map(({ body }) => [body.to, body.text]), [["Ben", "Bring the case."], ["Ben", "Bring the case."]]);
  assert.equal(edited.state.team.messages.filter(({ text }) => text === "Bring the case.").length, 1);
  assert.notEqual(edited.state.ids[0], edited.state.missing);
  assert.equal(await p.value("#say-text"), "");
}, edited.serve);

const back = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("reconnecting and returning to a stale board check the team without waiting for the timer", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#say-text");
  await p.fill("#say-text", "Keep my place.");
  await p.evaluate('document.querySelector("#say-text").setSelectionRange(3, 6)');
  for (const event of ["online", "focus"]) {
    back.state.problem = "No connection.";
    await p.click("#team-check");
    await see(p, "#team-problem", /No connection/);
    const before = back.state.gets;
    back.state.problem = "";
    await p.evaluate(`window.dispatchEvent(new Event("${event}"))`);
    await until(() => back.state.gets > before && back.state.isNow, `No fresh board after ${event}`, 3500);
    await until(async () => !await p.visible("#team-problem"), "The old problem stayed");
    assert.equal(await p.value("#say-text"), "Keep my place.");
    assert.deepEqual(await p.evaluate('(() => { const field = document.querySelector("#say-text"); return [field.selectionStart, field.selectionEnd]; })()'), [3, 6]);
  }
  assert.equal(back.state.posts.length, 0);
}, back.serve);

const closed = teamServer({ team: exampleTeam(Date.now()), me: "Ana" });
scenario("a refused handoff still reaches a person who closed the task while it was saving", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#open-T5");
  await p.click("#open-T5");
  await p.fill("#task-to", "Chloe");
  let release;
  closed.state.hold = new Promise(done => { release = done; });
  await p.click("#task-give");
  await until(() => closed.state.posts.length === 1, "No handoff");
  await p.key("Escape");
  const before = closed.state.gets;
  await p.evaluate('document.dispatchEvent(new Event("visibilitychange"))');
  await p.fill("#say-text", "Keep typing");
  closed.state.team = hand(closed.state.team, "T5", "Ben");
  release();
  await until(async () => p.evaluate('document.body.innerText.includes("T5 changed")'), "The refusal disappeared with the dialog", 3000);
  await until(() => closed.state.gets > before && closed.state.isNow, "The page forgot to check on return", 3000);
  assert.equal(await p.value("#say-text"), "Keep typing");
  assert.equal(await p.evaluate("document.activeElement.id"), "say-text");
  // Handing over a different task must not clear the first refusal.
  await p.click("#open-T4");
  await p.fill("#task-to", "Chloe");
  await p.click("#task-give");
  await until(async () => !await p.visible("#task-dialog"), "The other task did not move");
  assert.equal(await p.evaluate('document.body.innerText.includes("T5 changed")'), true);
  await p.click("#open-T5");
  await see(p, "#task-problem", /T5 changed/);
  assert.equal(closed.state.posts.length, 2);
}, closed.serve);

const newReader = teamServer({ team: join(exampleTeam(Date.now()), { name: "Dan", agent: "Codex" }), me: "Ben" });
scenario("a teammate leaving during a handoff does not give the work or the note to somebody else", async open => {
  const p = controls(await open());
  const { state } = newReader;
  await p.go(p.url);
  await p.click("#open-T2");
  assert.equal(await p.value("#task-to"), "");
  await p.fill("#task-to", "Dan");
  assert.equal(await p.text("#task-target"), "Give T2 to Dan");
  await p.fill("#task-note", "Check the sensor first.");
  state.team = join(leave(state.team, "Dan"), { name: "DAN", agent: "Codex" });
  await p.click("#task-give"); // Dan left while the page still listed him.
  await see(p, "#task-problem", /Dan is no longer available/);
  const recipient = () => p.evaluate('["aria-invalid", "aria-describedby"].map(name => document.querySelector("#task-to").getAttribute(name))');
  assert.deepEqual(await recipient(), ["true", "task-problem"]); // Before the person tries again, too.
  assert.equal(await p.visible("#task-target"), false);
  assert.equal(await p.value("#task-to"), "");
  assert.equal(await p.value("#task-note"), "Check the sensor first.");
  await p.click("#task-give");
  assert.equal(await p.evaluate("document.activeElement.id"), "task-to");
  assert.equal(state.posts.length, 1);
  assert.equal(state.team.tasks[1].owner, "Ana");

  await p.fill("#task-to", "Chloe");
  assert.deepEqual(await recipient(), [null, "task-target"]);
  state.afterSave = () => null; // The board got the handoff. The reply did not reach the page.
  await p.click("#task-give");
  await see(p, "#task-problem", /T2 changed hands. Chloe has it now/);
  assert.equal(await p.visible("#task-give"), false);
  assert.equal(await p.value("#task-to"), "");
  await p.click("#task-review");
  assert.equal(await p.evaluate("document.activeElement.id"), "task-title");
  assert.equal(await p.evaluate('document.querySelector("#task-dialog").scrollTop'), 0);
  assert.equal(await p.value("#task-note"), "Check the sensor first.");
  await p.click("#task-give");
  assert.equal(state.posts.length, 2);
  assert.equal(state.team.tasks[1].owner, "Chloe");
  assert.equal(state.team.tasks[1].note, "Check the sensor first.");
}, newReader.serve);

const changing = teamServer({ team: exampleTeam(Date.now()), me: "Ben" });
scenario("the work changed during a question, so the old answer cannot stop it", async open => {
  const p = controls(await open());
  const { state } = changing;
  state.work = { ...state.work, isMine: true, isSafe: false };
  await p.go(p.url);
  await p.click("#open-T3");
  await p.fill("#task-to", "Ana");
  await p.fill("#task-note", "Save your files.");
  await p.evaluate('document.querySelector("#task-give").focus()');
  await p.click("#task-give");
  await p.wait("#ask-dialog");
  state.team = start(release(state.team, "T3"), "Chloe", "T3", Date.now());
  await p.evaluate('document.querySelector("#team-check").click()');
  await see(p, "#task-problem", /T3 changed/);
  // Look at nothing before the question has closed. A look makes the browser drop the hidden button sooner than it does for a person.
  await p.evaluate(`new Promise(done => {
    document.querySelector("#ask-dialog").addEventListener("close", () => setTimeout(done), { once: true });
    document.querySelector("#ask-other").click();
  })`);
  await p.wait("#task-review");
  await until(() => p.evaluate('document.activeElement.id === "task-review"'), "The question gave the keyboard back to a hidden button");
  assert.equal(state.posts.length, 0);
  assert.equal(state.team.tasks[2].state, "doing");
  await p.click("#task-review");
  assert.equal(await p.value("#task-to"), "Ana");
  assert.equal(await p.text("#task-target"), "Give T3 to Ana");

  state.team = removeTask(release(state.team, "T3"), "T3");
  await p.evaluate('document.querySelector("#team-check").click()');
  await see(p, "#task-problem", /no longer on the board/);
  assert.equal(await p.visible("#task-review"), false);
  assert.equal(await p.visible("#task-note"), true);
  assert.equal(await p.value("#task-note"), "Save your files.");
  assert.equal(await p.evaluate('document.querySelector("#task-note").readOnly'), true);
  assert.equal(state.posts.length, 0);
}, changing.serve);

for (const [view, prefix] of [["build", "open"], ["plan", "plan"]]) {
  const moving = teamServer({ team: exampleTeam(Date.now()), me: "Ben" });
  scenario(`in ${view}, the keyboard follows the task after a save and its neighbour after removal`, async open => {
    const p = controls(await open(undefined, "about:blank"));
    const { state } = moving;
    await p.go(p.url + "#" + view);
    const openTask = async id => {
      await p.wait(`#${prefix}-${id}`);
      await p.evaluate(`document.querySelector("#${prefix}-${id}").focus()`);
      await p.key("Enter");
      await p.wait("#task-dialog");
    };
    const back = id => until(() => p.evaluate(`document.activeElement.id === "${prefix}-${id}"`), `No keyboard on ${prefix}-${id}`);
    await openTask("T5");
    await p.fill("#task-to", "Chloe");
    await p.click("#task-give");
    await until(() => state.team.tasks[4].owner === "Chloe", "No transfer");
    await back("T5");

    await openTask("T5");
    state.team = removeTask(state.team, "T5");
    await p.evaluate('document.querySelector("#team-check").click()');
    await see(p, "#task-title", /T5 was removed/);
    await p.key("Escape");
    await back("T3"); // The other task of Chloe.

    await p.evaluate(`document.querySelector("#${prefix}-T4").focus()`);
    state.team = removeTask(state.team, "T4");
    await p.evaluate('document.querySelector("#team-check").click()');
    await back("T1"); // A change without the task window.
  }, moving.serve);
}

for (const reopen of [false, true]) {
  const late = teamServer({ team: exampleTeam(Date.now()), me: "Ben" });
  scenario(`a slow handoff keeps later edits ${reopen ? "in a new visit to the same task" : "in the open window"}`, async open => {
    const p = controls(await open());
    const { state } = late;
    await p.go(p.url);
    await p.click("#open-T2");
    await p.fill("#task-to", "Chloe");
    await p.fill("#task-note", "Please take this one.");
    let resume;
    state.hold = new Promise(done => { resume = done; });
    await p.click("#task-give");
    await until(() => state.posts.length === 1, "No handoff");
    if (reopen) {
      await p.key("Escape");
      await p.click("#open-T2");
    }
    await p.fill("#task-note", "Keep this new note.");
    resume();
    await see(p, "#task-problem", /Chloe has it now/);
    assert.equal(await p.visible("#task-dialog"), true);
    assert.equal(await p.value("#task-note"), "Keep this new note.");
    assert.equal(await p.evaluate("document.activeElement.id"), "task-note");
    assert.equal(await p.visible("#task-saved"), !reopen);
    assert.equal(state.team.tasks[1].note, "Please take this one.");
    assert.equal(state.posts.length, 1);
  }, late.serve);
}

const slow = teamServer();
scenario("a check during a slow save does not hide the answer of the save", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await see(p, "#team-verdict", /Join the team/);
  let release;
  slow.state.hold = new Promise(done => { release = done; });
  await p.evaluate('window.addEventListener("unhandledrejection", () => { window.failed = true; })');
  await p.fill("#join-name", "Maya");
  await p.fill("#join-agent", "Codex");
  await p.click(/^Join the team$/);
  await until(() => slow.state.posts.length === 1, "The page did not send the name");
  // The person looks at another window and comes back. An answer of now would be from before the save.
  const gets = slow.state.gets;
  await p.evaluate('document.dispatchEvent(new Event("visibilitychange"))');
  await p.evaluate("new Promise(done => setTimeout(done, 200))");
  assert.equal(await p.evaluate('document.querySelector("#team-check").disabled'), true);
  release();
  await see(p, "#team-joined", /Maya \(you\), with Codex/);
  assert.equal(slow.state.gets, gets);
  assert.equal(await p.evaluate('document.querySelector("#team-check").disabled'), false);
  assert.equal(await p.evaluate("Boolean(window.failed)"), false);

  // A person who asks during a check gets a fresh one after it, for example just after a merge.
  const more = slow.state.gets;
  let answer;
  slow.state.holdLook = new Promise(done => { answer = done; });
  await p.click("#team-check");
  await until(() => slow.state.gets === more + 1, "The page did not ask");
  await p.click("#team-check");
  answer();
  await until(() => slow.state.gets === more + 2 && slow.state.isNow, "The page did not ask again");
  await see(p, "#team-checked", /ago/);

  // The same, when a message is still on its way at the end of the first check.
  const last = slow.state.gets;
  slow.state.holdLook = new Promise(done => { answer = done; });
  slow.state.hold = new Promise(done => { release = done; });
  await p.click("#team-check");
  await until(() => slow.state.gets === last + 1, "The page did not ask");
  await p.click("#team-check");
  await p.click(/^Build$/);
  await p.fill("#say-text", "I am here.");
  await p.click(/^Send$/);
  await until(() => slow.state.posts.length === 2, "The page did not send the message");
  slow.state.isNow = false;
  answer();
  await p.evaluate("new Promise(done => setTimeout(done, 200))");
  assert.equal(slow.state.gets, last + 1);
  slow.state.holdLook = new Promise(done => { answer = done; });
  release();
  await until(() => slow.state.gets === last + 2 && slow.state.isNow, "The page forgot the question");
  await see(p, "#messages", /I am here\./); // The board has the message before the next answer comes.
  answer();
}, slow.serve);

const eight = teamServer({ me: "Person 1" });
eight.state.team = Array.from({ length: 8 }, (_, n) => n + 1).reduce((team, n) => join(team, { name: `Person ${n}`, agent: "Claude Code" }), emptyTeam("Big"));
eight.state.team = setPlan(eight.state.team, { goal: "G".repeat(200), tasks: Array.from({ length: 40 }, (_, n) => ({ title: `Task${"x".repeat(100)}`, files: [`folder${n}/${"y".repeat(80)}`], done: "z".repeat(200) })) });
scenario("the Build page fits phones, tablets and desktops, with long words and eight people", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#team-build");
  for (const width of [320, 390, 768, 961, 1024, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width);
    assert.equal(await p.evaluate(`[...document.querySelectorAll(".task-title")].filter(title =>
      title.clientWidth > 100 && title.scrollWidth <= title.clientWidth + 1 && title.scrollHeight <= title.clientHeight + 1
    ).length`), 40, `Task names have room at ${width}px`);
  }
  // Hover used to put the title of a blue task on a background almost the same colour.
  const point = await p.evaluate(`(() => {
    const button = document.querySelector('.person[data-owner="1"] .task button');
    button.scrollIntoView({ block: "center", behavior: "instant" });
    const box = button.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  })()`);
  await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  await p.wait('.person[data-owner="1"] .task button:hover');
  await p.evaluate('Promise.all(document.querySelector(".task button:hover").getAnimations().map(a => a.finished))');
  const [paper, title, state] = await p.evaluate(`(() => {
    const b = document.querySelector(".task button:hover");
    return [getComputedStyle(b).backgroundColor, ...[".task-title", ".task-state"].map(s => getComputedStyle(b.querySelector(s)).color)];
  })()`);
  const light = rgb => {
    assert.match(rgb, /^rgb\(/); // The paper must be opaque over every person's colour.
    const [r, g, b] = rgb.match(/\d+/g).map(n => n / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
    return .2126 * r + .7152 * g + .0722 * b + .05;
  };
  for (const ink of [title, state]) assert.ok(light(paper) / light(ink) >= 4.5, `${ink} on ${paper}`);
  await p.click('.views a[href="#demo"]'); // One step for each person, and still in the time.
  assert.match(await p.text("#timeline-text"), /^2:40 planned of 3:00/);
}, eight.serve);

const alone = teamServer({ team: join(emptyTeam("Garden"), { name: "Maya", agent: "Codex" }), me: "Maya" });
scenario("a teammate's plan arrives while a person writes one, and a blocked copy still gives the text", async open => {
  const p = controls(await open(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw Error("Blocked"); } } });
  }));
  await p.go(p.url);
  await p.wait("#plan-fold");
  await p.click("#plan-fold summary");
  await p.fill("#plan-text", "word ".repeat(3000));
  for (const width of [320, 390, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width);
    if (width < 960) assert.ok(await p.evaluate('document.querySelector("#copy-plan").offsetHeight') >= 44);
  }
  await p.fill("#plan-text", "My plan");
  await p.click("#copy-plan");
  await see(p, "#plan-status", /blocked the copy/);
  assert.match(await p.evaluate("getSelection().toString()"), /^Here is our plan[^]*\nMy plan\n/);

  await p.evaluate('document.querySelector("#plan-text").focus(); document.querySelector("#plan-text").setSelectionRange(2, 2)');
  alone.state.team = setPlan(alone.state.team, { goal: "Water the plant", tasks: [{ title: "Read the sensor", files: ["sensor/"], done: "A value prints." }] });
  await p.click("#team-check");
  await p.wait("#team-plan"); // The page does not go to Build while somebody writes.
  assert.equal(await p.visible("#plan-text"), true);
  assert.deepEqual(await p.evaluate('[document.activeElement.id, document.activeElement.selectionStart, document.activeElement.value]'), ["plan-text", 2, "My plan"]);
  await p.go(`${p.url}?again#plan`); // Nobody copied it, so the draft is still there.
  await p.wait("#plan-text");
  assert.equal(await p.value("#plan-text"), "My plan");

  // A teammate can give a different plan even after we copied ours.
  await p.fill("#plan-text", "Another plan");
  await p.evaluate("navigator.clipboard.writeText = async words => { window.copied = words; }");
  await p.click("#copy-plan");
  await until(() => p.evaluate("Boolean(window.copied)"), "Nothing was copied");
  const draft = async () => {
    const { gets } = alone.state;
    await p.click("#team-check");
    await until(() => alone.state.gets > gets, "The page did not check");
    return await p.evaluate("Object.values(sessionStorage).includes('Another plan')");
  };
  assert.equal(await draft(), true);
  alone.state.team = setPlan(alone.state.team, { tasks: [{ title: "Read two sensors", files: ["sensor/"], done: "Two values print." }] });
  await p.click("#team-check");
  await see(p, "#plan-people", /Read two sensors/);
  assert.equal(await draft(), true);
  await p.go(`${p.url}?restored#plan`);
  await p.wait("#plan-text");
  assert.equal(await p.value("#plan-text"), "Another plan");
  await p.click("#discard-plan");
  await p.click("#ask-safe");
  assert.equal(await p.value("#plan-text"), "Another plan");
  await p.click("#discard-plan");
  await p.click("#ask-other");
  await until(async () => await p.value("#plan-text") === "", "The draft stayed");
  assert.equal(await draft(), false);
  assert.equal(alone.state.team.tasks[0].title, "Read two sensors");
}, alone.serve);

const planning = () => join(join(emptyTeam("Garden"), { name: "Maya" }), { name: "Ben" });
const newFriend = teamServer({ team: join(emptyTeam("Garden"), { name: "Maya" }), me: "Maya" });
scenario("the Plan field takes focus when its summary goes away and shows the manual copy on a phone", async open => {
  const p = controls(await open(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw Error("Blocked"); } } });
  }));
  await p.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, deviceScaleFactor: 1, mobile: true });
  await p.go(p.url + "?phone#plan");
  await p.wait("#plan-summary");
  await p.evaluate('document.querySelector("#plan-summary").focus()');
  newFriend.state.team = planning();
  await p.click("#team-check");
  await p.wait("#plan-text");
  assert.equal(await p.evaluate("document.activeElement.id"), "plan-text");
  await p.fill("#plan-text", "Read a sensor. ".repeat(60));
  await p.evaluate('document.querySelector("#copy-plan").focus()');
  await p.key("Enter");
  await p.wait("#plan-copy");
  assert.equal(await p.evaluate("document.activeElement.id"), "plan-copy");
  assert.ok(await p.evaluate("document.activeElement.getBoundingClientRect().bottom <= innerHeight + 1"));
  assert.equal(await p.evaluate("getSelection().toString()"), await p.value("#plan-copy"));
}, newFriend.serve);

const writers = teamServer({ team: planning(), me: "Maya" });
scenario("a plan draft stays with its writer and a change of name stops typing in that field", async open => {
  const p = controls(await open(() => {
    sessionStorage.setItem("runthrough:draft:on:plan-text", "A draft without a name");
  }));
  await p.go(p.url + "?draft#plan");
  await p.wait("#plan-text");
  assert.equal(await p.value("#plan-text"), "");
  await p.fill("#plan-text", "My hand sketch");
  await see(p, "#plan-storage", /saved in this tab/i);
  writers.state.me = "Ben";
  await p.click("#team-check");
  await see(p, "#step-join-title", /as Ben/);
  assert.equal(await p.value("#plan-text"), "");
  assert.equal(await p.evaluate("document.activeElement.id"), "team-verdict");
  assert.equal(await p.visible("#discard-plan"), false);
  await p.fill("#plan-text", "A circuit");
  writers.state.me = "Maya";
  await p.click("#team-check");
  await see(p, "#step-join-title", /as Maya/);
  assert.equal(await p.value("#plan-text"), "My hand sketch");
  assert.equal(await p.evaluate('sessionStorage.getItem("runthrough:draft:on:plan-text")'), "A draft without a name");
  assert.equal(writers.state.posts.length, 0);
}, writers.serve);

const quota = teamServer({ team: planning(), me: "Maya" });
scenario("a plan draft in memory still warns its writer after a change of name", async open => {
  const p = controls(await open(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.includes(":plan-text:")) throw Error("Storage is full");
      save.call(this, key, value);
    };
  }));
  await p.go(p.url + "?draft#plan");
  await p.fill("#plan-text", "Leave the leaves alone");
  await see(p, "#plan-storage", /reload will lose/);
  quota.state.me = "Ben";
  await p.click("#team-check");
  await see(p, "#step-join-title", /as Ben/);
  assert.equal(await p.value("#plan-text"), "");
  assert.equal(await text(p, "#plan-storage"), "");
  quota.state.me = "Maya";
  await p.click("#team-check");
  await see(p, "#plan-storage", /reload will lose/);
  assert.equal(await p.value("#plan-text"), "Leave the leaves alone");
  assert.equal(quota.state.posts.length, 0);
}, quota.serve);

const unreadDraft = teamServer({ team: planning(), me: "Maya" });
scenario("a failed read protects a saved plan draft even when the next write would work", async open => {
  const p = controls(await open(() => {
    const key = "runthrough:draft:on:plan-text:Maya";
    if (location.search !== "?failure") return;
    window.failedReads = 0;
    sessionStorage.setItem(key, "My saved sketch");
    const read = Storage.prototype.getItem;
    Storage.prototype.getItem = function (name) {
      if (name === key && !window.readAgain) {
        window.failedReads++;
        throw Error("Temporary read failure");
      }
      return read.call(this, name);
    };
  }));
  await p.go(p.url + "?failure#plan");
  await p.wait("#plan-text");
  assert.equal(await p.evaluate("window.failedReads"), 1);
  assert.equal(await p.value("#plan-text"), "");
  await p.fill("#plan-text", "New notes");
  await p.evaluate("window.readAgain = true");
  const saved = () => p.evaluate('sessionStorage.getItem("runthrough:draft:on:plan-text:Maya")');
  assert.equal(await saved(), "My saved sketch");
  await see(p, "#plan-storage", /could not read.*before.*reload/i);
  unreadDraft.state.me = "Ben";
  await p.click("#team-check");
  await see(p, "#step-join-title", /as Ben/);
  assert.equal(await p.value("#plan-text"), "");
  unreadDraft.state.me = "Maya";
  await p.click("#team-check");
  await see(p, "#step-join-title", /as Maya/);
  assert.equal(await p.value("#plan-text"), "New notes");
  await p.click("#discard-plan");
  await p.click("#ask-other");
  await until(async () => await p.value("#plan-text") === "", "The new notes stayed");
  assert.equal(await saved(), "My saved sketch");
  await p.go(p.url + "?restored#plan");
  await p.wait("#plan-text");
  assert.equal(await p.value("#plan-text"), "My saved sketch");
  assert.equal(unreadDraft.state.posts.length, 0);
}, unreadDraft.serve);

const failedDiscard = teamServer({ team: planning(), me: "Maya" });
scenario("a failed discard keeps its warning after a teammate starts work", async open => {
  const p = controls(await open(() => {
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      if (key.includes(":plan-text:")) throw Error("Cannot clear storage");
      remove.call(this, key);
    };
  }));
  await p.go(p.url + "?discard#plan");
  await p.fill("#plan-text", "One sensor");
  const team = setPlan(failedDiscard.state.team, { tasks: [{ title: "Test", files: ["soil/"], done: "One value prints." }] });
  failedDiscard.state.team = start(team, team.tasks[0].owner, team.tasks[0].id, Date.now());
  await p.click("#team-check");
  await p.wait("#team-plan");
  await p.click("#discard-plan");
  await p.click("#ask-other");
  await see(p, "#plan-storage", /could not clear/);
  await p.evaluate('document.querySelector("#team-check").focus()');
  failedDiscard.state.team = { ...failedDiscard.state.team, goal: "A new goal" };
  await p.click("#team-check");
  await see(p, "#plan-goal", /A new goal/);
  assert.equal(await p.visible("#plan-storage"), true);
  assert.equal(await p.evaluate('document.querySelector("#copy-plan").disabled'), true);
}, failedDiscard.serve);

const delayedPlan = teamServer({ team: planning(), me: "Maya" });
scenario("a delayed copy respects new typing, a backward selection and a teammate's new plan", async open => {
  const p = controls(await open(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => new Promise((resolve, reject) => {
      window.endCopy = (ok) => { delete window.endCopy; ok ? resolve() : reject(Error("Blocked")); };
    }) } });
  }));
  await p.go(p.url + "?draft#plan");
  await p.fill("#plan-text", "My first sketch");
  await p.click("#copy-plan");
  await p.fill("#plan-text", "Use two sensors");
  await p.evaluate('document.querySelector("#plan-text").setSelectionRange(4, 7, "backward")');
  const selection = () => p.evaluate("[document.activeElement.id, document.activeElement.selectionStart, document.activeElement.selectionEnd, document.activeElement.selectionDirection]");
  await p.evaluate("window.endCopy(false)");
  assert.equal(await p.visible("#plan-copy"), false);
  assert.equal(await text(p, "#plan-status"), "");
  assert.deepEqual(await selection(), ["plan-text", 4, 7, "backward"]);
  await p.click("#copy-plan");
  delayedPlan.state.team = setPlan(delayedPlan.state.team, { tasks: [{ title: "Read one sensor", files: ["soil/"], done: "One value prints." }] });
  await p.click("#team-check");
  await p.wait("#team-plan");
  await p.evaluate("window.endCopy(true)");
  await see(p, "#plan-status", /Copied your earlier draft.*current team plan/);
  assert.deepEqual(await selection(), ["plan-text", 4, 7, "backward"]);
  assert.equal(await p.value("#plan-text"), "Use two sensors");
  assert.equal(delayedPlan.state.posts.length, 0);
}, delayedPlan.serve);

const late = teamServer({ team: exampleTeam(Date.now()) });
scenario("a friend who comes after the start joins on Build, and a text for a new plan never disappears", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#team-build");
  await p.fill("#join-name", "Dev"); // The form is above the lanes.
  await p.click(/^Join the team$/);
  await until(async () => (await people(p)).includes("Dev You"), "Dev is not on the board");
  assert.equal(await p.visible("#join-form"), false);

  // Nobody has started. Dev writes a new plan, looks at another field, and then a teammate starts.
  late.state.team = { ...late.state.team, tasks: late.state.team.tasks.map((task) => ({ ...task, state: "todo", startedAt: 0, finishedAt: 0 })) };
  await p.click("#team-check");
  await p.click('.views a[href="#plan"]');
  await p.wait("#plan-fold");
  await p.click("#plan-fold summary");
  await p.fill("#plan-text", "A better plan");
  await p.click("#plan-fold summary"); // Closed, and the keyboard is somewhere else.
  late.state.team = start(late.state.team, "Ana", "T2", Date.now());
  await p.click("#team-check");
  await until(() => p.evaluate('document.querySelector("#copy-plan").disabled'), "The page did not see the start");
  assert.equal(await p.visible("#plan-fold"), true);
  await p.click("#plan-fold summary");
  assert.equal(await p.value("#plan-text"), "A better plan");
}, late.serve);

const typing = teamServer({ team: join(emptyTeam("Garden"), { name: "Ana", agent: "Codex" }) });
scenario("a plan that arrives while a person types their name takes nothing away", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.fill("#join-name", "Ma");
  await p.evaluate('document.querySelector("#join-name").focus(); document.querySelector("#join-name").setSelectionRange(1, 1)');
  typing.state.team = setPlan(typing.state.team, { goal: "Water the plant", tasks: [{ title: "Read the sensor", files: ["sensor/"], done: "A value prints." }] });
  await p.evaluate('document.querySelector("#team-check").click()');
  await p.wait("#team-build");
  assert.deepEqual(await p.evaluate('[document.activeElement.id, document.activeElement.value, document.activeElement.selectionStart, document.activeElement.checkVisibility()]'), ["join-name", "Ma", 1, true]);
  await p.click('.views a[href="#plan"]'); // Joining works there too, and the keyboard gets a place that shows.
  await p.fill("#join-name", "Maya");
  await p.click(/^Join the team$/);
  await until(() => p.evaluate('document.activeElement.id === "team-verdict"'), "The keyboard lost its place");
}, typing.serve);

const taken = teamServer({ team: join(emptyTeam("Garden"), { name: "Ana", agent: "Claude Code" }) });
scenario("a name in use is refused, and only the extra button makes a person the same one", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.fill("#join-name", "Ana");
  await p.fill("#join-agent", "Codex");
  await p.click(/^Join the team$/);
  await see(p, "#join-problem", /^Ana is in the team already\. .*for example Ana B\.$/);
  await p.wait("#join-again");
  assert.equal(await p.text("#join-again"), "I am Ana, on another computer");
  // The keyboard is in the name with the text selected, so a second Enter or a new name confirms nothing.
  await until(() => p.evaluate('document.activeElement.id === "join-name"'), "The name did not get the focus");
  assert.deepEqual(await p.evaluate('[getSelection().toString(), document.activeElement.getAttribute("aria-invalid"), document.activeElement.getAttribute("aria-describedby")]'), ["Ana", "true", "join-problem"]);
  await p.key("Enter");
  await until(() => taken.state.posts.length === 2, "Enter did not send the form");
  assert.equal(taken.state.posts.some(({ body }) => "again" in body), false);
  assert.deepEqual(taken.state.team.people, [{ name: "Ana", agent: "Claude Code" }]);
  for (const width of [320, 390, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width);
  }
  // A second try that fails for another reason shows that reason, and not the button.
  await until(() => p.evaluate('!document.querySelector("#join-again").disabled'), "The second answer did not arrive");
  taken.state.problem = "GitHub cannot be reached.";
  await p.click(/^Join the team$/);
  await until(async () => await p.text("#join-problem") === "GitHub cannot be reached.", "The new reason did not show");
  assert.equal(await p.visible("#join-again"), false);
  taken.state.problem = "";
  await p.click(/^Join the team$/);
  await p.wait("#join-again");
  // Another name: the button for the first one goes away.
  await until(() => p.evaluate('!document.querySelector("#join-again").disabled'), "The second answer did not arrive");
  await p.fill("#join-name", "Ana B");
  assert.equal(await p.visible("#join-again"), false);
  assert.equal(await p.visible("#join-problem"), false);
  await p.fill("#join-name", "Ana");
  await p.click(/^Join the team$/);
  await p.click("#join-again");
  await see(p, "#team-joined", /Ana \(you\), with Codex/);
  assert.deepEqual(taken.state.posts.at(-1).body, { do: "join", name: "Ana", agent: "Codex", again: true });
  assert.equal(await p.evaluate("document.activeElement.id"), "team-verdict");
}, taken.serve);

const single = teamServer({ team: join(emptyTeam("Garden"), { name: "Ana", agent: "Codex" }), me: "Ana", empty: true });
scenario("a team of one and a repository without files hear it early, and a late friend sees how to get a task", async open => {
  const p = controls(await open(goodClipboard));
  await p.go(p.url);
  await p.wait("#team-empty");
  assert.match(await p.text("#team-empty"), /no files yet\. One person adds a README on GitHub, or pushes a first commit/);
  assert.match(await text(p, "#plan-note"), /others are not here yet\. You can plan now.*new division/);
  assert.match(await p.text("#team-hint"), /others are not here yet/);
  await p.click("#team-act");
  await until(async () => /^Ana invites you to build team\/garden/.test(await p.evaluate("window.copied")), "The invitation was not copied");
  assert.match(await p.text("#team-copied"), /^Copied/);
  assert.equal(await p.evaluate('document.querySelector("#copy-plan").disabled'), false);

  single.state.team = setPlan(single.state.team, { goal: "Water the plant", tasks: ["a", "b"].map(file => ({ title: file, files: [file + "/"], done: "It runs." })) });
  await p.click("#team-check");
  await see(p, "#team-alone", /every task is yours.*new division/);
  assert.equal(await p.visible("#team-empty"), true);
  await see(p, "#team-context", /T1 · Next task/);
  await see(p, "#team-hint", /first commit/);
  await see(p, "#team-act", /Check again/);
  await p.click(/^Build$/);
  single.state.problem = "GitHub does not answer.";
  await p.click("#team-act");
  await see(p, "#team-problem", /last check failed/);
  await see(p, "#team-act", /Check again/);
  assert.doesNotMatch(await p.text("#team-context"), /Next task|Ready to start/);
  assert.match(await task(p, "T1"), /No task blockers/);
  await p.click("#open-T1");
  await see(p, "#task-about", /last check.*No task blockers.*Check the board again/);
  assert.doesNotMatch(await p.text("#task-about"), /Nobody works on it now/);
  await p.key("Escape");
  single.state.problem = "";
  single.state.empty = false;
  await p.click("#team-check");
  await see(p, "#team-act", /Do my next task/);
  assert.equal(await p.visible("#team-empty"), false);

  single.state.team = join(start(single.state.team, "Ana", "T1", Date.now()), { name: "Ben", agent: "Codex" });
  await p.click("#team-check");
  await see(p, ".person:last-child .no-tasks", /To give Ben one, open a task that nobody started/);
  assert.equal(await p.visible("#team-alone"), false);
  single.state.me = "Ben";
  await p.click("#team-check");
  await see(p, "#team-verdict", /You have no task yet/);
  assert.match(await p.text("#team-hint"), /Nobody works on “[^”]+” now\. Ana can open it here and give it to you/);
  assert.equal(await text(p, ".person .no-tasks"), "No task yet.");
}, single.serve);

const sizes = async (p, look) => {
  for (const width of [320, 390, 768, 1024, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width);
    await look?.(width);
  }
};
const blockedClipboard = () => {
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw Error("Blocked"); } } });
};
/** "Ben asleep": the face of each person, and how many marbles are in the main branch. */
const faces = p => p.evaluate('[...document.querySelectorAll(".person")].map(row => `${row.querySelector("h3").textContent.trim()} ${row.querySelector(".marble").classList[1].slice(3)}`)');
const inMain = p => p.evaluate('document.querySelectorAll("#team-tube .marble").length');

const visitor = teamServer({ website: true });
scenario("a long release stays inside the setup and app dialogs on a small phone", async open => {
  const p = controls(await open(goodClipboard));
  const tag = "v" + "1".repeat(18) + "." + "2".repeat(18) + "." + "3".repeat(16);
  await p.send("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, deviceScaleFactor: 1, mobile: false });
  await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await p.go(`${p.url}?narrow#start`);
  await p.wait("#setup-dialog");
  await p.fill("#setup-repository", "maya/garden");
  await p.evaluate('document.querySelector("#setup-repository").focus()');
  await p.key("Tab");
  assert.equal(await p.evaluate("document.activeElement.id"), "setup-release");
  await p.fill("#setup-release", tag);
  const fits = () => p.evaluate('document.querySelector("dialog[open]").scrollWidth <= document.querySelector("dialog[open]").clientWidth + 1');
  assert.ok(await fits(), "Setup scrolls sideways");
  assert.ok((await p.text("#setup-join")).includes("#" + tag));
  await p.key("Escape");
  await p.click("#get-app");
  assert.ok(await fits(), "App dialog scrolls sideways");
  assert.ok((await p.text("#app-command")).includes("#" + tag));
}, visitor.serve);

scenario("a website release choice updates every copy and a bad tag clears the old commands", async open => {
  const p = controls(await open(goodClipboard));
  await p.go(`${p.url}?choice#start`);
  await p.wait("#setup-dialog");
  await p.fill("#setup-repository", "maya/garden");
  assert.match(await p.text("#setup-release-note"), /unpinned/i);
  const tag = "v1.2.3-beta.4", spec = "github:jamesyshd19-cmyk/runthrough#" + tag;
  const prefix = "npx --allow-git=root -y " + spec;
  const link = "https://runthrough-app.vercel.app/join/#maya/garden?version=" + tag;
  await p.fill("#setup-release", tag);
  assert.equal(await p.evaluate('document.getElementById("setup-steps").href'), link);
  for (const [button, expected] of [["#copy-join", prefix + " join maya/garden"], ["#copy-invite-link", link], ["#copy-invite", invitation({ repository: "maya/garden", address: spec })]]) {
    await p.click(button);
    assert.equal(await p.evaluate("window.copied"), expected);
  }
  await p.click(/^Open the board of your team$/);
  await p.click("#copy-board");
  assert.equal(await p.evaluate("window.copied"), prefix + " open garden");
  assert.equal(await text(p, "#app-command"), prefix + " app garden");
  await p.fill("#setup-release", "v1.2.3 & whoami");
  assert.match(await p.text("#setup-release-note"), /exact.*release/i);
  for (const id of ["setup-join", "app-command", "setup-board", "setup-ai-line"]) assert.equal(await text(p, "#" + id), "", id);
  assert.equal(await p.visible("#setup-steps"), false);
  for (const id of ["copy-join", "copy-board", "copy-invite", "copy-invite-link", "copy-app"]) assert.ok(await p.evaluate(`document.getElementById("${id}").disabled`), id);
  await p.fill("#setup-release", "");
  assert.equal(await p.text("#setup-join"), joinCommand("maya/garden"));
  await p.fill("#setup-release", tag);
  await p.key("Escape");
  await p.click("#get-app");
  await p.click("#copy-app");
  assert.equal(await p.evaluate("window.copied"), prefix + " app garden");
}, visitor.serve);

const pinnedTeam = teamServer({ team: join(emptyTeam("Garden"), { name: "Maya", agent: "Codex" }), me: "Maya", folder: "'my copy'", address: "github:jamesyshd19-cmyk/runthrough#v0.5.0-alpha.2" });
scenario("a local release reaches the board, invitation, app and manual AI settings", async open => {
  const p = controls(await open(goodClipboard));
  await p.go(p.url);
  await p.wait("#invite-actions");
  const prefix = "npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough#v0.5.0-alpha.2";
  assert.match(await p.text("#invite-note"), /v0\.5\.0-alpha\.2/);
  await p.click("#team-act");
  assert.ok((await p.evaluate("window.copied")).endsWith(prefix + " join team/garden"));
  await p.click("#copy-invite-link");
  assert.equal(await p.evaluate("window.copied"), "https://runthrough-app.vercel.app/join/#team/garden?version=v0.5.0-alpha.2");
  await p.click("#start-connect");
  assert.equal(await p.visible("#setup-release"), false);
  assert.equal(await p.text("#setup-run"), prefix + " open 'my copy'");
  assert.equal(await text(p, "#app-command"), prefix + " app 'my copy'");
  await p.click("#setup-ai-copy");
  assert.equal(await p.evaluate("window.copied"), "codex mcp add runthrough -- " + prefix);
}, pinnedTeam.serve);

for (const reason of ["changed settings", "a different server version"]) {
  const { state, serve } = teamServer({ team: pinnedTeam.state.team, me: "Maya", address: "github:jamesyshd19-cmyk/runthrough#v0.5.0-alpha.2" });
  state.version = "aaa";
  scenario("an open board stops offering the old release after " + reason, async open => {
    const p = controls(await open(goodClipboard));
    await p.go(p.url);
    await p.wait("#invite-actions");
    await p.click("#start-connect");
    assert.match(await p.text("#setup-ai-line"), /#v0\.5\.0-alpha\.2/);
    if (reason === "changed settings") {
      state.problem = "Reopen with the team's release.";
      state.code = "VERSION_CHANGED";
    } else state.version = "bbb";
    await p.evaluate('document.getElementById("team-check").click()');
    await see(p, "#team-problem", /reopen/i);
    assert.equal(await p.visible("#setup-ai-copy"), false);
    for (const id of ["setup-ai-line", "setup-run", "setup-board", "app-command"]) assert.equal(await text(p, "#" + id), "", id);
    await p.key("Escape");
    assert.equal(await p.visible("#invite-actions"), false);
    assert.match(await p.text("#invite-note"), /reopen/i);
    await p.evaluate('document.getElementById("copy-invite-link").click()');
    assert.equal(await p.evaluate("window.copied ?? null"), null);
  }, serve);
}

const commitTeam = teamServer({ team: join(emptyTeam("Garden"), { name: "Maya", agent: "Codex" }), me: "Maya", address: "github:jamesyshd19-cmyk/runthrough", personal: true });
scenario("a bare board with a project commit offers no unpinned AI, open or app command", async open => {
  const p = controls(await open(goodClipboard));
  await p.go(p.url);
  await p.wait("#start-connect");
  assert.equal(await p.visible("#invite-actions"), false);
  await p.click("#start-connect");
  assert.equal(await p.visible("#setup-ai-copy"), false);
  for (const id of ["setup-ai-line", "setup-run", "app-command", "setup-board"]) assert.equal(await text(p, "#" + id), "", id);
  for (const id of ["copy-run", "copy-app", "copy-board"]) assert.ok(await p.evaluate(`document.getElementById("${id}").disabled`), id);
  for (const id of ["setup-ai-hint", "run-folder-tip", "app-folder-tip"]) assert.match(await text(p, "#" + id), /release.*setup|setup.*release/i);
  assert.equal(await p.evaluate("window.copied ?? null"), null);
}, commitTeam.serve);

scenario("the website makes the link for the team, the invitation and the join command from the name of a repository", async open => {
  const p = controls(await open(watchFetch));
  await p.go(p.url);
  await p.click("#team-use");
  for (const link of ["#setup-access", "#setup-steps"]) assert.equal(await p.visible(link), false, link);
  // The friends need access before the invitation helps them, so the words are there from the start and before the buttons.
  assert.match(await p.text("#setup-dialog"), /Join your own team.*Send the invitation to your team.*GitHub user names.*Settings, Collaborators.*cannot join before this.*Copy the invitation/s);
  assert.equal(await p.visible("#setup-new"), true);
  assert.equal(await p.visible("#invite-access"), false);
  assert.equal(await p.visible("#team-joined"), false); // The example team is not the visitor's team.

  // Without a name nothing is copied, and the keyboard goes to the field.
  for (const button of ["#copy-invite-link", "#copy-invite", "#copy-join"]) {
    await p.click(button);
    assert.match(await p.text("#setup-repository-problem"), /^Write the repository as owner\/name, for example "ana\/plant-pal"\.$/);
    assert.equal(await p.evaluate("document.activeElement.id"), "setup-repository");
    assert.equal(await p.evaluate("window.copied"), undefined);
  }
  await p.fill("#setup-repository", "ana/x; rm -rf ~");
  assert.match(await p.text("#setup-repository-problem"), /^Write the repository as owner\/name/);
  assert.equal(await p.evaluate('document.querySelector("#setup-repository").getAttribute("aria-invalid")'), "true");
  assert.equal(await p.text("#setup-join"), joinCommand("owner/name"));

  await p.fill("#setup-repository", "https://github.com/maya/garden");
  assert.equal(await text(p, "#setup-repository-problem"), "");
  assert.equal(await p.evaluate('document.querySelector("#setup-repository").hasAttribute("aria-invalid")'), false);
  assert.equal(await p.text("#setup-join"), joinCommand("maya/garden"));
  assert.deepEqual(await p.evaluate('(({ href, target, rel }) => [href, target, rel])(document.querySelector("#setup-access"))'), ["https://github.com/maya/garden/settings/access", "_blank", "noopener"]);
  assert.equal(await p.visible("#setup-access"), true);
  assert.equal(await p.visible("#setup-steps"), true);
  assert.equal(await p.evaluate('document.querySelector("#setup-steps").href'), joinPage("maya/garden"));
  assert.equal(await p.visible("#setup-new"), false);
  await p.click("#copy-invite-link");
  await see(p, "#invite-status", /^Copied\. Send it to your team chat\.$/);
  assert.equal(await p.evaluate("window.copied"), joinPage("maya/garden"));
  await p.click("#copy-join");
  await until(() => p.evaluate('window.copied.startsWith("npx")'), "The command was not copied");
  assert.equal(await p.evaluate("window.copied"), joinCommand("maya/garden"));
  await p.click("#copy-invite");
  await see(p, "#invite-status", /^Copied\. Send it to your team chat\.$/);
  assert.equal(await p.evaluate("window.copied"), invitation({ repository: "maya/garden" }));
  await p.fill("#setup-repository", "maya/other");
  assert.equal(await text(p, "#invite-status"), ""); // The text on the clipboard is old now.

  await sizes(p, async () => assert.ok(await p.evaluate('(box => box.scrollWidth <= box.clientWidth)(document.querySelector("#setup-dialog"))')));
  assert.equal(await p.evaluate('JSON.stringify([{ ...localStorage }, { ...sessionStorage }]).includes("maya")'), false);
  assert.equal(await p.evaluate("window.requests"), 0);
}, visitor.serve);

scenario("on a phone, the setup of the website sends its link to a computer first", async open => {
  const agent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  const visit = async init => {
    const p = controls(await open(init, "about:blank"));
    await p.send("Emulation.setUserAgentOverride", { userAgent: agent });
    await p.go(`${p.url}?phone#start`);
    await p.wait("#setup-phone");
    return p;
  };
  const sharing = await visit(() => { navigator.share = async words => { window.shared = words; }; });
  assert.match(await sharing.text("#setup-phone"), /^You need a computer to start.*Send me the link$/s);
  await sharing.click("#send-setup");
  assert.equal(await sharing.evaluate("window.shared.url"), `${sharing.url}#start`);
  assert.equal(await sharing.visible("#send-setup-link"), false);
  // Without the menu of the phone and without a clipboard, the link shows.
  const nothing = await visit(() => { delete Navigator.prototype.share; Object.defineProperty(navigator, "clipboard", { value: undefined }); });
  assert.equal(await nothing.text("#send-setup"), "Copy the link");
  await nothing.click("#send-setup");
  await see(nothing, "#send-setup-status", /blocked the copy/);
  assert.equal(await nothing.evaluate("getSelection().toString()"), `${nothing.url}#start`);
  await nothing.key("Escape");
  await nothing.click("#team-use");
  assert.equal(await nothing.visible("#send-setup-link"), false);
  const copying = await visit(() => { delete Navigator.prototype.share; Object.defineProperty(navigator, "clipboard", { value: { writeText: async words => { window.copied = words; } } }); });
  await copying.click("#send-setup");
  await see(copying, "#send-setup-status", /^Copied\. Send it to yourself, for example in an email\.$/);
  assert.equal(await copying.evaluate("window.copied"), `${copying.url}#start`);
  // The app needs a terminal too, so a phone gets the link and not the command.
  await copying.key("Escape");
  await copying.click("#get-app");
  assert.match(await copying.text("#app-dialog"), /You need a computer.*Copy the link$/s);
  assert.equal(await copying.visible("#app-command"), false);
  await copying.click("#send-app");
  await see(copying, "#send-app-status", /^Copied\. Send it to yourself/);
  assert.equal(await copying.evaluate("window.copied"), `${copying.url}#install`);
}, visitor.serve);

scenario("a phone sends the chosen release to a computer for setup and install, without the repository", async open => {
  const phone = controls(await open(() => { navigator.share = async words => { window.shared = words.url; }; }, "about:blank"));
  await phone.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148" });
  await phone.go(phone.url + "?phone#start");
  await phone.fill("#setup-repository", "maya/garden");
  const tag = "v1.2.3-beta.4", version = "?version=" + tag;
  await phone.fill("#setup-release", tag);
  await phone.click("#send-setup");
  const setup = await phone.evaluate("window.shared");
  assert.equal(setup, phone.url + "#start" + version);
  await phone.fill("#setup-release", "latest");
  assert.equal(await phone.evaluate('document.querySelector("#send-setup").disabled'), true);
  assert.equal(await text(phone, "#send-setup-link"), "");
  await phone.fill("#setup-release", tag);
  await phone.key("Escape");
  await phone.click("#get-app");
  await phone.click("#send-app");
  const install = await phone.evaluate("window.shared");
  assert.equal(install, phone.url + "#install" + version);

  const pc = controls(await open(watchFetch, install));
  await pc.wait("#app-dialog");
  assert.equal(await pc.visible("#view-build"), true);
  assert.ok((await pc.text("#app-command")).includes("#" + tag + " app "));
  await pc.click("#app-first a");
  await pc.wait("#setup-dialog");
  assert.equal(await pc.evaluate("location.href"), setup);
  assert.equal(await pc.value("#setup-release"), tag);
  assert.equal(await pc.value("#setup-repository"), "");
  await pc.fill("#setup-repository", "maya/garden");
  assert.equal(await pc.text("#setup-join"), joinCommand("maya/garden", "github:jamesyshd19-cmyk/runthrough#" + tag));
  // A change made on the computer must not turn back into the phone's earlier release on reload.
  await pc.fill("#setup-release", "v1.2.3");
  assert.equal(await pc.evaluate("location.hash"), "#start?version=v1.2.3");
  await pc.evaluate("window.old = true; location.reload()");
  await until(() => pc.evaluate("!window.old").catch(() => false), "The page did not reload");
  await pc.wait("#setup-dialog");
  assert.equal(await pc.value("#setup-release"), "v1.2.3");
  await pc.key("Escape");
  await until(() => pc.evaluate('location.hash === "#build"'), "The dialog kept its address");
  assert.equal(await pc.evaluate("window.requests"), 0);
}, visitor.serve);

scenario("a broken or conflicting phone link cannot open an unpinned command or change an existing choice", async open => {
  const p = controls(await open(watchFetch, "about:blank"));
  await p.go(p.url + "#start?version=v1.2.3");
  await p.wait("#setup-dialog");
  assert.equal(await p.value("#setup-release"), "v1.2.3");
  for (const suffix of ["version=v2.0.0", "version=", "version=v1.2.3%0A", "version=v1.2.3&version=v2.0.0", "other=tag"]) {
    await p.evaluate('document.getElementById("message-text").textContent = ""; location.hash = ' + JSON.stringify("#install?" + suffix));
    await see(p, "#message-text", /release/i);
    assert.equal(await p.visible("#app-dialog"), false);
    assert.equal(await p.evaluate('document.querySelector("#setup-release").value'), "v1.2.3");
    assert.equal(await p.evaluate("location.hash"), "#build", "A reload would retry the rejected link");
  }
  assert.equal(await p.evaluate("window.requests"), 0);
}, visitor.serve);

const connecting = teamServer({ team: exampleTeam(Date.now()), me: "Ben" });
scenario("a late AI command cannot select a new choice or confirm a different visit", async open => {
  const p = controls(await open(delayedCopy, "about:blank"));
  await p.go(p.url);
  await p.click("#team-connect");
  const status = "#setup-ai [role=status]";
  for (const [i, ok] of [true, false].entries()) {
    await p.click("#setup-ai-copy");
    await p.fill("#setup-ai-choice", "claude");
    await p.evaluate(`window.writes[${i}](${ok})`);
    assert.equal(await text(p, status), "");
    assert.equal(await p.evaluate("getSelection().toString()"), "");
    await p.fill("#setup-ai-choice", "codex");
  }
  await p.click("#setup-ai-copy");
  await p.key("Escape");
  await until(async () => !await p.visible("#setup-dialog"), "Setup stayed open");
  await p.click("#team-connect");
  await p.evaluate("window.writes[2](true)");
  assert.equal(await text(p, status), "");
}, connecting.serve);

scenario("a late AI command invalidates the newer connection test instruction", async open => {
  const p = controls(await open(delayedCopy, "about:blank"));
  await p.go(p.url);
  await p.click("#team-connect");
  await p.click("#setup-ai-copy");
  await p.click("#copy-test");
  await p.evaluate("window.writes[1](true)");
  assert.match(await text(p, "#setup-status"), /^Copied/);
  await p.evaluate("window.writes[0](true)");
  assert.match(await text(p, "#setup-status"), /clipboard may have changed/);
  assert.equal(await text(p, "#setup-ai [role=status]"), "");
}, connecting.serve);

const inviting = teamServer({ folder: "my-copy" });
scenario("the first step invites friends, and after the plan a button opens the same invitation", async open => {
  const p = controls(await open(goodClipboard));
  await p.go(p.url);
  await p.wait("#join-form");
  assert.equal(await p.visible("#copy-invite"), false); // First you join, so that the invitation has your name.
  assert.equal(await p.visible("#team-invite"), false);
  await p.evaluate('location.hash = "#build"'); // The form is on Build too, and the keyboard keeps a place there.
  await p.wait("#team-join #join-form");
  await p.fill("#join-name", "Maya");
  await p.click(/^Join the team$/);
  await until(() => p.evaluate('document.activeElement.id === "team-verdict"'), "The keyboard lost its place");
  await p.evaluate("history.back()");
  await p.wait("#invite-actions");
  assert.match(await p.text("#invite-note"), /gives no access by itself.*GitHub/);
  assert.deepEqual(await p.evaluate('(({ href, target, rel }) => [href, target, rel])(document.querySelector("#invite-access"))'), ["https://github.com/team/garden/settings/access", "_blank", "noopener"]);
  await p.click("#team-act"); // The large button at the top is the only one with these words.
  assert.equal(await p.visible("#copy-invite"), false);
  await see(p, "#team-copied", /^Copied\. Send it to your team chat\.$/); // Under the button, so it shows on each screen.
  assert.equal(await p.evaluate("window.copied"), invitation({ repository: "team/garden", from: "Maya" }));
  await p.click("#copy-invite-link");
  await until(() => p.evaluate(`window.copied === ${JSON.stringify(joinPage("team/garden"))}`), "The link was not copied");
  await see(p, "#invite-status", /^Copied\. Send it to your team chat\.$/);
  await sizes(p);

  // A plan arrives while the keyboard is on the invitation: it moves to the button that has it now.
  await p.evaluate('document.querySelector("#copy-invite-link").focus()');
  inviting.state.team = setPlan(inviting.state.team, { goal: "Water the plant", tasks: [{ title: "Read the sensor", files: ["sensor/"], done: "It runs." }] });
  await p.evaluate('document.querySelector("#team-check").click()');
  await p.wait("#team-invite");
  assert.equal(await p.evaluate("document.activeElement.id"), "team-invite");
  assert.equal(await p.visible("#copy-invite"), false);
  await p.key("Enter");
  await p.wait("#copy-invite");
  assert.equal(await p.evaluate("document.activeElement.id"), "copy-invite");
  assert.equal(await text(p, "#invite-status"), "");
  assert.match(await text(p, "#team-joined"), /Maya \(you\)/);
  await p.click("#copy-invite");
  await see(p, "#invite-status", /^Copied\. Send it/);
  await sizes(p, async width => {
    assert.ok(await p.evaluate('(box => box.scrollWidth <= box.clientWidth)(document.querySelector("#invite-dialog"))'));
    if (width < 960) for (const id of ["copy-invite", "copy-invite-link", "invite-access"]) assert.ok(await p.evaluate(`document.querySelector("#${id}").offsetHeight`) >= 44, id);
  });
  await p.key("Escape");
  await until(async () => !await p.visible("#invite-dialog"), "The dialog stayed open");
  assert.equal(await p.evaluate("document.activeElement.id"), "team-invite");

  // The team's page keeps the commands that connect an AI by hand.
  await p.click("#team-connect");
  assert.equal(await p.visible("#setup-repository"), false);
  assert.equal(await p.text("#setup-run"), "npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough open my-copy"); // The real folder: not the example, and not the name on GitHub.
  assert.equal(await p.evaluate('document.querySelector("#app-command").textContent'), "npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough app my-copy");
  for (const tip of ["#run-folder-tip", "#app-folder-tip"]) assert.doesNotMatch(await text(p, tip), /Replace plant-pal/);
  assert.equal(await p.evaluate('document.querySelector("#setup-ai-choice").value'), "claude"); // The page knows which AI Maya said.
  await p.click("#setup-ai-copy");
  await until(() => p.evaluate('/^claude mcp add --scope user runthrough/.test(window.copied)'), "The command was not copied");
}, inviting.serve);

scenario("a board without a folder or repository marks the folder as an example", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#team-build");
  await p.click("#team-connect");
  assert.match(await p.text("#run-folder-tip"), /example/i);
  assert.match(await text(p, "#app-folder-tip"), /example/i);
}, teamServer({ team: exampleTeam(Date.now()), me: "Ben", repository: "", folder: "" }).serve);

const elsewhere = teamServer({ team: join(emptyTeam("Garden"), { name: "Maya", agent: "Codex" }), me: "Maya", repository: "" });
scenario("a project without an address on GitHub says why it has no invitation", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await see(p, "#invite-note", /cannot make an invitation, because this project has no address on GitHub\.$/);
  assert.equal(await p.visible("#copy-invite"), false);
  assert.equal(await p.visible("#invite-access"), false);
}, elsewhere.serve);

const timed = teamServer({ team: setPlan(join(emptyTeam("Garden"), { name: "Maya", agent: "Codex" }), { goal: "Water the plant", tasks: [{ title: "Read the sensor", owner: "Maya", files: ["sensor/"], done: "It runs." }] }), me: "Maya" });
scenario("the team has one deadline, and each page shows the time that is left", async open => {
  const p = controls(await open(undefined, "about:blank")); // Not on Demo first: the demo would start before the team has a deadline.
  await p.go(p.url);
  await p.click('.views a[href="#plan"]');
  await p.click("#due-title");
  const write = (hours) => p.evaluate(`(() => { const at = new Date(Date.now() + ${hours} * 3600000), two = (n) => String(n).padStart(2, "0"); document.querySelector("#team-due").value = at.getFullYear() + "-" + two(at.getMonth() + 1) + "-" + two(at.getDate()) + "T" + two(at.getHours()) + ":" + two(at.getMinutes()); })()`);
  await write(-2);
  await p.click(/^Save$/);
  await see(p, "#due-problem", /in the past/);
  await write(5);
  const written = await p.evaluate('new Date(document.querySelector("#team-due").value).getTime()');
  await sizes(p);
  await p.click(/^Save$/);
  await see(p, "#due-left", /^4 h 5[89] min left$/); // The field has no seconds, so a new minute can start at any moment.
  assert.equal(await p.evaluate("document.activeElement.id"), "due-title");
  assert.equal(timed.state.team.dueAt, written);
  await p.click('.views a[href="#build"]');
  await see(p, "#team-line", /^4 h 5[89] min left Checked/);
  await p.click('.views a[href="#demo"]'); // The empty demo starts with the goal of the team, and with its deadline.
  await until(() => p.evaluate('document.querySelector("#due").value !== ""'), "The demo has no deadline");
  // Somebody moves the deadline. The demo keeps its own one, and offers the new one.
  timed.state.team = setDue(timed.state.team, Date.now() + 9 * 3_600_000, Date.now());
  await p.click('.views a[href="#plan"]');
  await p.evaluate('document.querySelector("#team-check").click()');
  await see(p, "#due-left", /^8 h 59 min left$/);
  await p.go(p.url + "?due#submission");
  await p.wait("#due-team");
  await p.click("#due-team");
  assert.ok(Math.abs(new Date(await p.evaluate('new Date(document.querySelector("#due").value).toISOString()')) - timed.state.team.dueAt) < 60_000);
  assert.equal(await p.visible("#due-team"), false);
  await p.click('.views a[href="#plan"]');
  await p.click("#due-title");
  await p.click("#due-remove");
  await see(p, "#due-left", /^$/);
  assert.equal(timed.state.team.dueAt, 0);
}, timed.serve);

const timeEdit = teamServer({ team: timed.state.team, me: "Maya" });
scenario("a deadline draft survives a competing edit and a reload until the person chooses a time", async open => {
  const p = controls(await open(undefined, "about:blank"));
  const { state } = timeEdit, hour = 3_600_000;
  const first = Date.now() + 3 * hour, other = first + hour;
  state.team = setDue(state.team, first, Date.now());
  await p.go(p.url + "#plan");
  await p.click("#due-title");
  const draft = await p.evaluate('new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 11) + "14:00"');
  await p.fill("#team-due", draft);
  state.team = setDue(state.team, other, Date.now());
  await p.click("#due-form button[type=submit]");
  await see(p, "#due-problem", /deadline changed/i);
  assert.equal(state.posts[0].body.seenDue, first); // Include the seconds that were not shown.
  assert.equal(state.team.dueAt, other);
  await p.wait("#due-conflict");
  assert.equal(await p.value("#team-due"), draft);
  await p.go(p.url + "?again#plan");
  await p.wait("#due-conflict");
  assert.equal(await p.value("#team-due"), draft);
  await p.click("#due-keep");
  assert.equal(await p.visible("#due-conflict"), false);
  assert.equal(await p.value("#team-due"), draft);
  assert.equal(state.posts.length, 1);
  state.team = setDue(state.team, 0, Date.now());
  await p.evaluate('document.querySelector("#team-check").click()');
  await p.wait("#due-conflict");
  await see(p, "#due-current", /no deadline/i);
  await p.click("#due-remove");
  await until(async () => !(await p.visible("#team-due")), "Repeated removal still open");
  assert.equal(state.posts[1].body.seenDue, other);
  await p.go(p.url + "?done#plan");
  await p.wait("#due-title");
  assert.equal(await p.visible("#team-due"), false);
  await p.click("#due-title");
  await p.fill("#team-due", draft);
  state.team = setDue(state.team, other, Date.now());
  await p.evaluate('document.querySelector("#team-check").click()');
  await p.wait("#due-reload");
  await p.click("#due-reload");
  assert.equal(await p.evaluate("document.activeElement.id"), "team-due");
  const local = await p.evaluate(`new Date(${other} - new Date(${other}).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)`);
  assert.equal(await p.value("#team-due"), local);
  assert.equal(await p.visible("#due-conflict"), false);
  assert.equal(state.posts.length, 2);
}, timeEdit.serve);

const repeatedHour = teamServer({ team: timed.state.team, me: "Maya" });
scenario("keeping a deadline during a repeated hour preserves the exact time the person reviewed", async open => {
  const p = controls(await open(undefined, "about:blank"));
  await p.send("Emulation.setTimezoneOverride", { timezoneId: "America/Toronto" });
  // Two different instants both look like 01:30 on this date.
  const first = Date.parse("2026-11-01T01:30:00-04:00"), second = first + 3_600_000;
  const { state } = repeatedHour;
  state.team = { ...state.team, dueAt: second };
  await p.go(p.url + "#plan");
  await p.click("#due-title");
  assert.equal(await p.value("#team-due"), "2026-11-01T01:30");
  state.team = { ...state.team, dueAt: first };
  await p.evaluate('document.querySelector("#team-check").click()');
  await p.wait("#due-keep");
  await p.click("#due-keep");
  await p.go(p.url + "?kept#plan");
  await p.wait("#due-title");
  assert.equal(await p.visible("#team-due"), true);
  await see(p, "#due-zone", /Your time is .*The team has/);
  await p.click("#due-form button[type=submit]");
  // This fixed date can be in the past. Check the request, independently of whether the server accepts it.
  await until(() => state.posts.length === 1, "The page ignored the chosen time");
  assert.deepEqual(state.posts[0].body, { do: "due", reviewedBy: "Maya", at: second, seenDue: first });
}, repeatedHour.serve);

const missingHour = teamServer({ team: timed.state.team, me: "Maya" });
scenario("a missing hour must not look like an unchanged deadline after the clocks go forward", async open => {
  const p = controls(await open(undefined, "about:blank"));
  await p.send("Emulation.setTimezoneOverride", { timezoneId: "America/Toronto" });
  const { state } = missingHour;
  state.team = { ...state.team, dueAt: Date.parse("2027-03-14T03:30:00-04:00") };
  await p.go(p.url + "#plan");
  await p.click("#due-title");
  assert.equal(await p.value("#team-due"), "2027-03-14T03:30");
  await p.fill("#team-due", "2027-03-14T02:30");
  await p.click("#due-form button[type=submit]");
  assert.equal(await p.visible("#due-problem"), true);
  assert.match(await p.text("#due-problem"), /does not exist/);
  await p.go(p.url + "?retry#plan");
  await p.wait("#due-title");
  assert.equal(await p.value("#team-due"), "2027-03-14T02:30");
  assert.equal(state.posts.length, 0);
}, missingHour.serve);

const slowDue = teamServer({ team: timed.state.team, me: "Maya" });
scenario("a slow deadline save leaves a newer draft in place and keeps focus where the person put it", async open => {
  const p = controls(await open(undefined, "about:blank"));
  const { state } = slowDue;
  await p.go(p.url + "#plan");
  await p.click("#due-title");
  const day = await p.evaluate('new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 11)');
  let release;
  state.hold = new Promise(done => { release = done; });
  await p.fill("#team-due", day + "12:00");
  await p.click("#due-form button[type=submit]");
  await until(() => state.posts.length === 1, "No deadline sent");
  await p.fill("#team-due", day + "14:00");
  await p.evaluate('document.querySelector(\'.views a[href="#build"]\').focus()');
  release();
  await until(() => p.evaluate('!document.querySelector("#due-form button[type=submit]").disabled'), "Deadline still sending");
  assert.equal(await p.value("#team-due"), day + "14:00");
  assert.equal(await p.evaluate('document.activeElement.hash'), "#build");
  assert.equal(await p.visible("#due-conflict"), false);
  assert.equal(state.posts[0].body.seenDue, 0);
  await p.click("#due-form button[type=submit]");
  await until(() => state.posts.length === 2, "No new deadline sent");
  assert.equal(state.posts[1].body.seenDue, state.posts[0].body.at);
}, slowDue.serve);

const blocked = teamServer({ team: join(emptyTeam("Garden"), { name: "Maya", agent: "Codex" }), me: "Maya" });
scenario("a blocked copy shows the invitation with its text selected", async open => {
  const p = controls(await open(blockedClipboard));
  await p.go(p.url);
  await p.click("#team-act");
  await see(p, "#team-copied", /blocked the copy.*selected/);
  assert.equal(await p.evaluate("getSelection().toString()"), invitation({ repository: "team/garden", from: "Maya" }));
  await p.click("#copy-invite-link");
  await until(async () => await p.evaluate("getSelection().toString()") === joinPage("team/garden"), "The link was not selected");
}, blocked.serve);

const column = teamServer({ team: exampleTeam(Date.now()), me: "Ben", merged: ["T1"] });
scenario("the marble of each person shows if their AI has a task, and the finished work goes into the main branch", async open => {
  const p = controls(await open());
  await p.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 800, deviceScaleFactor: 1, mobile: false });
  await p.go(p.url);
  await p.wait("#team-build");
  assert.deepEqual(await faces(p), ["Ben You asleep", "Ana awake", "Chloe awake"]);
  assert.equal(await inMain(p), 1);
  let { team } = column.state;
  team = finish(team, "Chloe", "T3", { note: "" }, Date.now());
  column.state.team = join(finish(team, "Ana", "T2", { note: "" }, Date.now()), { name: markup, agent: "Codex" });
  await p.click("#team-check");
  await until(async () => (await faces(p)).length === 4, "The new person did not show");
  assert.deepEqual(await faces(p), ["Ben You awake", "Ana asleep", "Chloe happy", `${markup} asleep`]); // T5 of Ana waits for T4 of Ben.
  assert.equal(await inMain(p), 3); // Work without code needs no merge.
  assert.equal(await p.evaluate('Boolean(window.ran || document.querySelector(".band img, .desk img"))'), false);
  await sizes(p);
}, column.serve);

const lines = ['cd "/home/ana/plant-pal"', "git add -A", 'git commit -m "Unfinished work on T2"', "git push -u origin t2-send-a-message-when-the-soil-is-dry"];
const stopped = teamServer({ team: exampleTeam(Date.now()), me: "Ana", merged: ["T1"] });
stopped.state.work = { isMine: true, isThere: false, isSafe: false, here: "", commands: lines };
scenario("a task opened a second time ignores the earlier copy of its save commands", async open => {
  const p = controls(await open(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => new Promise((resolve, reject) => {
      window.finishCopy = ok => ok ? resolve() : reject(Error("Blocked"));
    }) } });
  }));
  await p.go(p.url);
  const show = async () => {
    await p.click("#team-act");
    await see(p, "#save-title", /^Save your work first$/);
    await p.click(/^Show how$/);
    await p.evaluate('document.getElementById("copy-save").focus()');
  };
  await show();
  for (const ok of [false, true]) {
    await p.click("#copy-save");
    await p.key("Escape");
    await until(async () => !await p.visible("#task-dialog"), "The dialog stayed open");
    await show();
    await p.evaluate(`window.finishCopy(${ok})`);
    assert.equal(await text(p, "#save-status"), "");
    assert.equal(await p.evaluate("getSelection().toString()"), "");
  }
}, stopped.serve);

scenario("when an AI stops in the middle, the page shows how to save the work, then gives the task to a teammate", async open => {
  const p = controls(await open(goodClipboard));
  await p.go(p.url);
  await see(p, "#team-act", /^My AI stopped$/);
  // Without an answer about the files, the page never says that the work is safe, and still shows the ways.
  const { work } = stopped.state;
  stopped.state.work = Error("GitHub cannot be reached.");
  await p.evaluate('document.querySelector("#team-act").focus()');
  await p.key("Enter");
  await see(p, "#save-title", /^Runthrough cannot see if your work is on GitHub$/);
  assert.equal(await p.visible("#task-ways"), true);
  await p.click(/^Read more$/);
  assert.equal(await p.text("#save-about"), "GitHub cannot be reached.");
  assert.equal(await p.evaluate("document.activeElement.id"), "save-about"); // A screen reader reads it.
  assert.equal(await p.visible("#save-box"), false);
  await p.key("Escape");
  await until(async () => !await p.visible("#task-dialog"), "The dialog stayed open");
  assert.equal(await p.evaluate("document.activeElement.id"), "team-act");
  // Files with two versions come first, and no line would put them on GitHub.
  stopped.state.work = { isMine: true, isThere: true, isSafe: false, here: "", conflicts: ["web/a.js", markup], commands: [] };
  await p.click("#team-act");
  await see(p, "#save-title", /^Repair these files first$/);
  assert.equal(await p.visible("#save-about"), false); // Each time, the window starts with the task.
  await p.click(/^Show how$/);
  assert.equal(await text(p, "#save-place"), "web/a.js\n" + markup);
  assert.equal(await p.visible("#save-box"), false);
  assert.equal(await p.evaluate('document.querySelector("#save-title").closest("[role=status]").id'), "save-words"); // A screen reader says the result.
  // A folder that no line can name is shown apart.
  stopped.state.work = { ...work, folder: "/home/ana/cash $5", commands: lines.slice(1) };
  await p.evaluate('document.dispatchEvent(new Event("visibilitychange"))');
  await see(p, "#save-place", /^\/home\/ana\/cash \$5$/);
  assert.match(await p.text("#save-about"), /run these lines in a new terminal window, in the folder below/);
  assert.equal(await p.text("#save-lines"), lines.slice(1).join("\n"));
  await p.key("Escape");
  await until(async () => !await p.visible("#task-dialog"), "The dialog stayed open");
  // Long names of files of other tasks fit on a phone too.
  const long = "web/" + "a-very-long-name".repeat(9) + ".js";
  stopped.state.work = { ...work, others: [{ file: long, id: "T1", owner: "Ben" }] };
  await p.click("#team-act");
  await see(p, "#save-about", new RegExp(`open files of other tasks: ${long} \\(T1, Ben\\)\\. They are not saved with this task\\.`));
  await p.click(/^Show how$/);
  await sizes(p, async width => assert.ok(await p.evaluate('(box => box.scrollWidth <= box.clientWidth)(document.querySelector("#task-dialog"))'), width));
  await p.key("Escape");
  await until(async () => !await p.visible("#task-dialog"), "The dialog stayed open");
  stopped.state.work = work;
  assert.equal(await p.evaluate('document.querySelector("#team-act").classList.contains("strong")'), false); // Work that goes well needs no button.
  await p.click("#team-act");
  await see(p, "#save-title", /^Save your work first$/);
  await p.click(/^Show how$/);
  assert.equal(await p.text("#save-lines"), lines.join("\n"));
  assert.match(await p.text("#save-about"), /^You need no AI for this\. First take passwords and keys out.*Then run these lines in a new terminal window, and press Enter at the end\. .*branch of T2\.$/);
  assert.equal(await p.visible("#task-give"), false); // One thing at a time.
  await p.click(/^Back$/);
  assert.equal(await p.visible("#save-box"), false);
  assert.match(await p.text("#task-ways"), /^How to go on\s+Wait\..*Do my next Runthrough task[^]*Use another AI on this computer[^]*Give it to a teammate/);
  await p.click(/^Show how$/);
  await p.click("#copy-save");
  await see(p, "#save-status", /^Copied\.$/);
  assert.equal(await p.evaluate("window.copied"), lines.join("\n"));
  await sizes(p, async width => {
    assert.ok(await p.evaluate('(box => box.scrollWidth <= box.clientWidth)(document.querySelector("#task-dialog"))'), width);
    if (width < 960) assert.ok(await p.evaluate('document.querySelector("#copy-save").offsetHeight') >= 44, width);
  });

  await p.click(/^Back$/);

  // The work would be lost for the next person, so the page asks. "Go back" changes nothing.
  await p.fill("#task-to", "Ben");
  await p.click(/^Give it$/);
  await see(p, "#ask-text", /^Work in this folder is not on GitHub\./);
  await p.click(/^Go back$/);
  await until(async () => !await p.visible("#ask-dialog"), "The question stayed open");
  assert.equal(stopped.state.posts.length, 0);

  // An old answer that comes late does not replace a newer one.
  const real = stopped.state.work;
  await p.evaluate(`{
    const ask = window.fetch;
    window.fetch = async (path, more) => {
      const answer = await ask(path, more);
      if (String(path).startsWith("/api/work")) { window.fetch = ask; await new Promise(done => { window.letGo = done; }); window.late = true; }
      return answer;
    };
    document.dispatchEvent(new Event("visibilitychange"));
  }`);
  await until(() => p.evaluate("Boolean(window.letGo)"), "The page did not look again");
  stopped.state.work = { ...real, here: "main" };
  await p.evaluate('document.dispatchEvent(new Event("visibilitychange"))');
  await see(p, "#save-about", /on “main”/);
  await p.evaluate("window.letGo(); new Promise(done => setTimeout(done, 200))");
  assert.equal(await p.evaluate("window.late"), true);
  assert.match(await text(p, "#save-about"), /on “main”/);

  // Back from the terminal: the page sees that the work is safe, and asks no more.
  stopped.state.work = { isMine: true, isThere: true, isSafe: true, here: "", commands: [] };
  await p.evaluate('document.dispatchEvent(new Event("visibilitychange"))');
  await see(p, "#save-title", /^Your work is on GitHub$/);
  assert.equal(await p.visible("#save-box"), false);
  await p.fill("#task-to", "Ben");
  await p.fill("#task-note", "No usage left");
  await p.click(/^Give it$/);
  await until(() => stopped.state.team.tasks[1].owner === "Ben", "The task was not given");
  assert.deepEqual(stopped.state.posts.at(-1).body, { do: "hand", task: "T2", to: "Ben", reviewedBy: "Ana", seen: stopped.state.posts.at(-1).body.seen, stopped: true, note: "No usage left" });
  await until(async () => !await p.visible("#task-dialog"), "The dialog stayed open");
  await until(async () => /No task blockers/.test(await task(p, "T2")), "The board did not change");
}, stopped.serve);

const talk = (team, count) => Array.from({ length: count }).reduce((now, _, i) => say(now, { from: "Ben", text: `Look at ${i}` }, Date.now()), team);
const reader = teamServer({ team: talk(exampleTeam(Date.now()), 7), me: "Ana", merged: ["T1"] });
scenario("a message that was on the screen is not new any more, and half written words stay after a reload", async open => {
  const p = controls(await open());
  const reload = async () => {
    await p.evaluate("window.isOld = true; location.reload()");
    await until(() => p.evaluate("!window.isOld && document.readyState === 'complete'").catch(() => false), "The page did not reload");
    await p.wait("#team-build");
  };
  const marks = () => p.evaluate('document.querySelectorAll("#messages .new").length');
  await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 780, deviceScaleFactor: 1, mobile: false }); // The messages are below the first screen.
  await p.go(p.url);
  await see(p, "#team-unread", /new message/);
  const before = await marks();
  assert.ok(before > 6); // All of them show, also when there are more than five.
  await p.click("#team-unread");
  const scroll = where => p.evaluate(`document.querySelector("#messages").${where}ElementChild.scrollIntoView({ block: "center", behavior: "instant" })`);
  await scroll("first");
  await see(p, "#team-unread", /^[1-6] new messages?$/); // The rest is still below the screen.
  await scroll("last");
  for (let row = before; row > 0; row--) await p.evaluate(`document.querySelector("#messages").children[${row - 1}].scrollIntoView({ block: "center", behavior: "instant" }); new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))`);
  await until(async () => !await p.visible("#team-unread"), "The button stayed after the person saw the messages");
  assert.equal(await marks(), before); // The marks stay as long as the person reads.
  assert.ok(reader.state.team.messages.every(({ from, seen }) => from === "Ana" || !seen.includes("Ana"))); // Their AI still gets them.
  await p.fill("#say-text", "I am half");
  await p.fill("#say-to", "Ben");
  await reload();
  assert.equal(await p.visible("#team-unread"), false);
  assert.equal(await marks(), 0);
  assert.deepEqual([await p.value("#say-text"), await p.value("#say-to")], ["I am half", "Ben"]);
  // The person leaves the team. The words were for one person, so they never go to everyone.
  const whole = reader.state.team, sent = reader.state.posts.length;
  reader.state.team = { ...whole, people: whole.people.filter(({ name }) => name !== "Ben"), tasks: whole.tasks.map((task) => (task.owner === "Ben" ? { ...task, owner: "Ana" } : task)) };
  await p.fill("#say-text", ""); // Also when the person deletes the words to write others.
  await p.click("#team-check");
  await until(() => p.evaluate(`document.querySelector("#say-to").selectedOptions[0].text === "Ben (left)"`), "The receiver changed while there were no words");
  await p.fill("#say-text", "I am half");
  for (const again of [() => p.click("#team-check"), reload]) {
    await again();
    await until(() => p.evaluate(`document.querySelector("#say-to").selectedOptions[0].text === "Ben (left)"`), "The receiver changed");
    await p.click(/^Send$/);
    await see(p, "#say-problem", /Ben is not in the team/);
    assert.equal(await p.value("#say-text"), "I am half");
  }
  assert.equal(reader.state.posts.slice(sent).every(({ body }) => body.to === "Ben"), true);
  reader.state.team = whole;
  await p.click("#team-check");
  await until(() => p.evaluate(`document.querySelector("#say-to").selectedOptions[0].text === "Ben"`), "The person did not come back");
  await p.click(/^Send$/);
  await see(p, "#say-status", /^Sent/);
  // One that arrives above the screen is not read.
  await p.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 260, deviceScaleFactor: 1, mobile: false });
  await scroll("last");
  reader.state.team = say(reader.state.team, { from: "Ben", text: "One more" }, Date.now());
  await p.evaluate('document.querySelector("#team-check").click()');
  await see(p, "#team-unread", /^1 new message$/);
  await p.evaluate("scrollTo(0, 0)");
  await reload();
  assert.deepEqual([await p.value("#say-text"), await p.value("#say-to")], ["", ""]);
  await see(p, "#team-unread", /^1 new message$/);
  await scroll("first");
  await until(async () => !await p.visible("#team-unread"), "The button stayed after the last message");

  // One that is many screens high counts at its end, and not before.
  await p.evaluate("scrollTo(0, 0)");
  reader.state.team = say(reader.state.team, { from: "Ben", text: "line\n".repeat(200) }, Date.now());
  await p.evaluate('document.querySelector("#team-check").click()');
  await see(p, "#team-unread", /^1 new message$/);
  await p.evaluate('document.querySelector("#messages").firstElementChild.scrollIntoView({ block: "start", behavior: "instant" })');
  const frames = '; new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))';
  for (let part = 0; part < 10; part++) await p.evaluate(`scrollBy({ top: 200, behavior: "instant" })${frames}`);
  assert.equal(await p.visible("#team-unread"), true);
  await p.evaluate('document.querySelector("#messages li:first-child [data-message]").scrollIntoView({ block: "center", behavior: "instant" })');
  await until(async () => !await p.visible("#team-unread"), "The button stayed after a long message");

  // Another tab read a message that this one does not know yet. This one may not make it new again.
  const [key] = await p.evaluate('Object.keys(localStorage).filter(key => key.startsWith("runthrough:read:"))');
  const mark = `99 ${Date.now()}`;
  await p.evaluate(`localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(mark)})`);
  await reload();
  await scroll("first");
  assert.equal(await p.visible("#team-unread"), false);
  assert.equal(await p.evaluate(`localStorage.getItem(${JSON.stringify(key)})`), mark);
  // A new team at this address counts from 1 again, also in a tab that showed the old messages with these numbers.
  const old = reader.state.team.messages.at(-1).number;
  assert.equal(await p.evaluate('document.querySelector("[data-message]").dataset.message.split(" ")[0]'), String(old));
  const team = exampleTeam(Date.now());
  reader.state.team = talk({ ...team, messages: [] }, old);
  await p.evaluate("scrollTo(0, 0)");
  await p.evaluate('document.querySelector("#team-check").click()');
  await see(p, "#team-unread", new RegExp(`^${old} new messages$`));
  assert.ok(await marks() > 0);
  // Also when the new team already has a message with the number of the mark.
  await p.evaluate(`localStorage.setItem(${JSON.stringify(key)}, "1 1")`);
  await reload();
  await see(p, "#team-unread", new RegExp(`^${old} new messages$`));
}, reader.serve);

const rehearsal = teamServer({ team: emptyTeam("Team") });
scenario("a second folder on the same port cannot see or end the first folder's run", async open => {
  const p = controls(await open());
  await p.click(/example/i);
  await p.fill("#name", "Alpha pitch");
  await p.start();
  await p.key("ArrowRight");
  const title = await p.text("#stage-title");
  rehearsal.state.project = "beta";
  await p.go();
  await p.wait("#demo-open-plans");
  assert.equal(await p.visible("#ask-dialog"), false);
  assert.equal(await p.value("#name"), "");
  assert.doesNotMatch(await p.text("body"), /Alpha pitch/);
  await p.fill("#name", "Beta pitch");
  await p.fill('[id^="title-"]', "Turn on the lamp");
  await p.fill('[id^="owner-"]', "Ben");
  await p.start();
  await p.save("A run for Beta");

  rehearsal.state.project = "on";
  await p.go();
  await p.wait(/^Continue the run$/);
  assert.match(await p.text("#ask-text"), /Alpha pitch.*step 2/);
  await p.click(/^Continue the run$/);
  await p.wait(/^Continue$/);
  assert.equal(await p.text("#stage-title"), title);
  await p.save("A run for Alpha");
  rehearsal.state.project = "beta";
  await p.go();
  assert.equal(await p.value("#name"), "Beta pitch");
  assert.equal(await p.visible("#ask-dialog"), false);
}, rehearsal.serve);

const imported = teamServer({ team: exampleTeam(Date.now()), me: "Ana", merged: ["T1"] });
scenario("even a blank file needs a choice before it belongs to a team", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#team-build");
  await p.click('.views a[href="#demo"]');
  const plan = createPlan(), path = joinPath(p.directory, "empty.json");
  await writeFile(path, toFile(plan));
  await p.upload(path);
  await p.click('.views a[href="#build"]');
  await p.click('.views a[href="#demo"]');
  await p.wait("#team-demo-keep");
  await p.fill("#name", "Another project");
  await see(p, "#team-demo-text", /Is “Another project” the demo of this team/);
  assert.ok(!(await p.evaluate('localStorage.getItem("runthrough:demos:on")') ?? "").includes(plan.id));
  await p.click("#team-demo-keep");
  assert.ok((await p.evaluate('localStorage.getItem("runthrough:demos:on")')).includes(plan.id));
}, imported.serve);

const finished = teamServer({ team: exampleTeam(Date.now()), me: "Ana", merged: ["T1"] });
scenario("a demo from another project never looks like the demo of this team", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#team-build"); // The team is here, so its demo starts before somebody writes.
  await p.click('.views a[href="#demo"]');
  await p.fill("#name", "Old project");
  await p.key("Tab");
  assert.equal(await p.visible("#team-demo"), false); // It began with this team.
  finished.state.project = "another-folder"; // A new local server can use the previous port.
  await p.go(`${p.url}?later#demo`);
  await p.wait("#demo-open-plans");
  await p.wait("#team-to-demo");
  assert.equal(await p.value("#name"), "");
  assert.doesNotMatch(await p.text("#team-demo"), /Old project/);
  await p.click("#demo-open-plans");
  await p.wait(/^Open: Old project$/);
  await p.key("Escape");
  await sizes(p);
  await p.click("#team-to-demo");
  assert.deepEqual(await p.evaluate("[...document.querySelectorAll('[id^=owner-]')].map(({ value }) => value)"), ["Ana", "Ben", "Chloe"]);
  assert.equal(await p.visible("#team-demo"), false);
  assert.match(await p.text("#message-text"), /only on this computer\. One person writes it/);

  // The other demo is still there, and a yes counts for later visits. Back closes the window that is open.
  await p.click("#plans");
  await p.click(/^Open: Old project$/);
  assert.match(await p.text("#team-demo"), /^Is “Old project” the demo of this team\?/);
  await p.go(`${p.url}?again#demo`);
  await p.wait("#team-demo-keep");
  assert.equal(await p.value("#name"), "Old project");
  await p.click("#team-demo-keep");
  assert.equal(await p.visible("#team-demo"), false);
  await p.click('.views a[href="#build"]');
  await p.click('.views a[href="#demo"]');
  assert.equal(await p.visible("#team-demo"), false);
  await p.click("#plans");
  await p.evaluate("history.back()");
  await until(async () => !await p.visible("#plans-dialog"), "Back did not close the window");
  assert.equal(await p.visible("#view-build"), true);
}, finished.serve);

const quiet = teamServer({ team: exampleTeam(Date.now()), me: "Ana", merged: ["T1"] });
scenario("a screen reader hears news and an answer, and the keyboard keeps its place", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#team-build");
  const at = () => p.evaluate("document.activeElement.id || document.activeElement.textContent");
  assert.equal(await text(p, "#team-news"), ""); // Nothing at the start.
  await p.evaluate('document.querySelector("#team-check").focus()');
  await p.click("#team-check");
  await see(p, "#team-news", /^Checked\. The board is up to date\.$/);
  assert.equal(await at(), "team-check");

  await p.click('.views a[href="#plan"]');
  await p.evaluate('document.querySelector("#plan-T3").focus()');
  quiet.state.team = say(finish(quiet.state.team, "Ana", "T2", { commit: "a".repeat(40) }, Date.now()), { from: "Ben", text: "The sensor works" }, Date.now());
  await p.click("#team-check");
  await see(p, "#team-news", /^\d new messages?\. .+\.$/);
  assert.equal(await at(), "plan-T3");

  await p.click('.views a[href="#build"]');
  await p.fill("#say-text", "Thank you");
  await p.evaluate('document.querySelector("#say-form button").focus()');
  await p.click(/^Send$/);
  await see(p, "#say-status", /^Sent/);
  assert.equal(await at(), "Send");
}, quiet.serve);

const forgetful = teamServer({ team: talk(exampleTeam(Date.now()), 1), me: "Ana", merged: ["T1"] });
scenario("with blocked storage, the page still knows during the visit what the person read and answered", async open => {
  const p = controls(await open(() => {
    for (const name of ["localStorage", "sessionStorage"]) Object.defineProperty(window, name, { get() { throw Error("blocked"); } });
  }));
  await p.go(p.url);
  await p.wait("#team-build");
  await p.evaluate('document.querySelector("#messages").scrollIntoView()');
  await until(async () => !await p.visible("#team-unread"), "The button stayed after the person saw the messages");
  await p.click('.views a[href="#demo"]');
  await p.fill("#name", "Our demo");
  assert.equal(await p.visible("#team-demo"), false);
  await p.click("#plans");
  await p.click("#new-plan");
  await p.click(/^Leave without saving$/);
  await p.click("#team-to-demo");
  assert.equal(await p.visible("#team-demo"), false);
}, forgetful.serve);

const absent = teamServer({ team: exampleTeam(Date.now()), me: "Ben", merged: ["T1"] });
scenario("a teammate sees if the stopped work is on GitHub, and the page is fine when it cannot know", async open => {
  const p = controls(await open());
  await p.go(p.url);
  absent.state.work = { isMine: false, isThere: false, isSafe: true, here: "", commands: [] };
  await p.click("#open-T2");
  await see(p, "#save-title", /^GitHub has no branch for this task yet$/);
  assert.match(await text(p, "#save-about"), /^Ask Ana first to open their Build page and open T2\./);
  assert.match(await p.text("#task-about"), /an AI has no usage left, give it to another person or put it back/);
  assert.equal(await p.visible("#task-ways"), false);
  await p.click(/^Show how$/);
  assert.equal(await p.visible("#save-box"), false);
  absent.state.work = { isMine: false, isThere: true, isSafe: true, here: "", commands: [] };
  await p.evaluate('document.querySelector("#team-check").click()');
  await see(p, "#save-title", /^GitHub has a branch for this task$/);
  assert.match(await p.text("#save-about"), /Newer work can still be only on the computer of Ana\.$/);
  await p.click(/^Back$/);
  absent.state.work = Error("Git could not do this");
  await p.evaluate('document.querySelector("#team-check").click()');
  await see(p, "#save-title", /^Runthrough cannot see if the work is on GitHub$/);
  assert.equal(await p.visible("#task-problem"), false);
  await p.fill("#task-to", "Ben");
  await p.click(/^Give it$/); // Nobody knows if the work is safe, so the page asks.
  await see(p, "#ask-text", /^Runthrough does not know if the work is on GitHub\./);
  assert.equal(absent.state.posts.length, 0);

  // The answer comes late and says no, while the person reads the steps. The problem must still show.
  let letGo;
  absent.state.hold = new Promise(done => { letGo = done; });
  absent.state.problem = "GitHub cannot be reached now.";
  await p.click(/^Go on$/);
  await until(() => absent.state.posts.length === 1, "The page sent nothing");
  await p.click("#save-show");
  assert.equal(await p.visible("#task-form"), false);
  letGo();
  await see(p, "#task-problem", /^GitHub cannot be reached now\.$/);
  assert.equal(await p.visible("#task-problem"), true);
  assert.equal(await p.visible("#save-more"), false);
  absent.state.problem = "";
  await p.click(/^Give it$/);
  await p.click(/^Go on$/);
  await until(() => absent.state.team.tasks[1].owner === "Ben", "The task was not given");

  // Work on another branch, for a task that nobody works on now.
  absent.state.work = { isMine: true, isThere: true, isSafe: false, here: "main", commands: ["git push -u origin t2"] };
  await until(async () => !await p.visible("#task-dialog"), "The dialog stayed open");
  await p.click("#open-T2");
  await see(p, "#save-about", /Now this folder is on “main”\./);
  assert.equal(await p.visible("#task-ways"), false);
}, absent.serve);

const steady = teamServer({ team: exampleTeam(Date.now()), me: "Ana", merged: ["T1"] });
scenario("a late answer about the work moves no button", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await p.wait("#open-T2");
  await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }); // Only the answer may move something.
  const places = () => p.evaluate(`[...document.querySelectorAll("#task-dialog :is(button, input, select)")].filter(one => one.checkVisibility())
    .map(one => { const { left, top, width, height } = one.getBoundingClientRect(); return [one.id, ...[left, top, width, height].map(Math.round)].join(" "); })`);
  const mine = { isMine: true, isThere: true, isSafe: true, here: "", commands: [] };
  const answers = [["T2", { ...mine, isThere: false, isSafe: false, commands: lines }], ["T2", { ...mine, isSafe: false, conflicts: ["web/a.js"] }], ["T2", mine], ["T2", Error("GitHub cannot be reached.")],
    ["T3", { ...mine, isMine: false, isThere: false }], ["T3", { ...mine, isMine: false }], ["T3", Error("GitHub cannot be reached.")], ["T3", { ...mine, isSafe: false, commands: lines }]];
  for (const width of [320, 390, 768, 1440]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: false });
    for (const [id, work] of answers) {
      let answer;
      steady.state.holdWork = new Promise(done => { answer = done; });
      steady.state.work = work;
      await p.click(`#open-${id}`);
      await see(p, "#save-title", /^Looking at (your|the) work…$/);
      await p.evaluate('Promise.all(document.querySelector("#task-dialog").getAnimations().map(one => one.finished)).then(() => {})');
      if (id === "T2") await p.click("#task-change-title"); // Her own task, so the rest is folded.
      const before = await places();
      assert.ok(before.some(one => one.startsWith("task-give ")));
      answer();
      await until(() => p.evaluate('!document.querySelector("#save-title").textContent.startsWith("Looking")'), "The answer did not show");
      assert.deepEqual(await places(), before, `${width} ${id} ${await text(p, "#save-title")}`);
      await p.key("Escape");
      await until(async () => !await p.visible("#task-dialog"), "The dialog stayed open");
    }
  }
}, steady.serve);

const reached = teamServer({ team: exampleTeam(Date.now()), me: "Ana", merged: ["T1"] });
scenario("the task window starts at its title, always ends with Close, and keeps the keyboard when a check changes it", async open => {
  const p = controls(await open());
  const { state } = reached, before = state.team;
  const unsaved = { isMine: true, isThere: false, isSafe: false, here: "", commands: lines };
  const screen = async (width, height, size) => {
    await p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await p.send("Page.setFontSizes", { fontSizes: { standard: size, fixed: size } });
  };
  const at = () => p.evaluate('document.activeElement.id || document.activeElement.getAttribute("aria-label")');
  const place = selector => p.evaluate(`(({ top, bottom }) => ({ top, bottom }))(document.querySelector("${selector}").getBoundingClientRect())`);
  const check = () => p.evaluate('document.querySelector("#team-check").click()');
  const openOwn = async work => {
    state.team = before;
    state.work = work;
    await check();
    await until(async () => /Working/.test(await task(p, "T2")), "Ana does not have T2 again", 5000);
    await p.evaluate('document.querySelector("#open-T2").focus()');
    await p.key("Enter");
    await see(p, "#save-title", work.isSafe ? /^Your work is on GitHub$/ : /^Save your work first$/);
  };
  await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await screen(320, 568, 32); // Text at 200% on a small phone.
  await p.go(p.url);
  await p.wait("#open-T2");
  await openOwn(unsaved);
  assert.equal(await at(), "Close");
  assert.equal(await p.evaluate('document.querySelector("#task-dialog").scrollTop'), 0);
  assert.ok((await place("#task-title")).top < 568 / 2, "The title starts too low");
  // The key that opened the window is still down.
  await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", autoRepeat: true });
  assert.equal(await p.visible("#task-dialog"), true);
  assert.equal(await p.visible("#task-form"), false); // Her own task is folded, and Close is not.
  assert.equal(await p.visible("#task-close"), true);

  // The lines go away when the work is safe. The keyboard was on their button.
  await p.click("#save-show");
  await p.evaluate('document.querySelector("#copy-save").focus()');
  state.work = { ...unsaved, isThere: true, isSafe: true, commands: [] };
  await p.evaluate('document.dispatchEvent(new Event("visibilitychange"))');
  await until(async () => !await p.visible("#save-box"), "The lines stayed");
  assert.equal(await at(), "Close");
  assert.equal(await p.visible("#task-close"), true);
  await p.key("Escape");
  await until(async () => await at() === "open-T2", "The keyboard did not go back to the task");

  // Another person changes the task. A control that goes away leads to the decision, and any other one stays.
  for (const [from, to] of [["save-show", "task-review"], ["task-change-title", "task-review"], ["task-close", "task-close"]]) {
    await openOwn(state.work);
    await p.evaluate(`document.querySelector("#${from}").focus()`);
    state.team = hand(release(before, "T2"), "T2", "Ben");
    await check();
    await see(p, "#task-changed", /^T2 changed hands\. Ben has it now\.$/);
    assert.equal(await p.text("#task-problem"), await p.text("#task-changed"));
    assert.equal(await at(), to, from);
    await p.click("#task-close");
    await until(async () => !await p.visible("#task-dialog"), "The dialog stayed open");
  }

  // The reason stays in view only on a screen with enough space, and never covers the control with the keyboard.
  for (const [height, size, stays] of [[844, 16, true], [568, 16, false], [844, 32, false]]) {
    await screen(390, height, size);
    await openOwn(state.work);
    await p.evaluate('document.querySelector("#save-show").focus()');
    state.team = hand(release(before, "T2"), "T2", "Ben", [], "Look at the sensor first. ".repeat(14));
    await check();
    await p.wait("#task-review");
    await p.evaluate('document.querySelector("#task-dialog").scrollTop = 0');
    assert.ok((await place("#task-dialog .close")).top >= (await place("#task-changed")).bottom, `The reason covers Close: ${height} ${size}`);
    await p.evaluate('document.querySelector("#task-dialog").scrollTop = 1e6');
    const [notice, box] = [await place("#task-changed"), await place("#task-dialog")];
    assert.equal(notice.top >= box.top - 1, stays, `${height} ${size}`);
    await p.evaluate('document.querySelector("#task-review").focus(); document.querySelector("#save-show").focus()');
    const top = (await place("#save-show")).top;
    assert.ok(top >= Math.max(box.top, (await place("#task-changed")).bottom), `The reason covers a button: ${height} ${size}`);
    await p.click("#task-review");
    assert.equal(await p.visible("#task-changed"), false);
    await p.key("Escape");
    await until(async () => !await p.visible("#task-dialog"), "The dialog stayed open");
  }

  // Nothing is left to review, so the safe place is Close.
  await openOwn(state.work);
  await p.evaluate('document.querySelector("#save-show").focus()');
  state.team = ["T5", "T4", "T2"].reduce(removeTask, release(before, "T2")); // Later tasks need the earlier ones.
  await check();
  await see(p, "#task-changed", /no longer on the board/);
  assert.equal(await at(), "Close");
  await p.click("#task-close");
  await until(async () => !await p.visible("#task-dialog"), "Close at the end did not work");
}, reached.serve);

const waiting = (() => {
  let team = ["Ana", "Ben", "Chloe"].reduce((all, name) => join(all, { name, agent: "Codex" }), emptyTeam("Garden"));
  const row = (title, owner, files, needs = []) => ({ title, owner, files, needs, minutes: 30, done: "It works" });
  team = setPlan(team, { goal: "Water the plant", tasks: [row("Server", "Ana", ["server/"]), row("Page", "Ben", ["web/"]), row("Slides", "Chloe", ["slides/"], ["T1", "T2"])] });
  return teamServer({ team: start(team, "Ben", "T2", Date.now()), me: "Chloe", pushed: { T2: 0 } });
})();
scenario("the button writes to the person that it names, also when another one becomes more important", async open => {
  const p = controls(await open());
  for (const from of ["build", "plan"]) {
    await p.go(`${p.url}?${from}#${from}`);
    await p.wait("#team-act");
    const said = await p.evaluate(`{ const now = Date.now, button = document.querySelector("#team-act"), { textContent } = button; Date.now = () => now() + 46 * 60_000; button.click(); [textContent, document.querySelector("#say-to").value]; }`);
    assert.deepEqual(said, ["Write to Ana", "Ana"], from);
  }
}, waiting.serve);

const leaving = (() => {
  let team = ["Ana", "Ben", "Chloe"].reduce((all, name) => join(all, { name, agent: "Codex" }), emptyTeam("Garden"));
  const row = (title, owner, files, needs = []) => ({ title, owner, files, needs, minutes: 30, done: "It works" });
  team = setPlan(team, { goal: "Water the plant", tasks: [row("Server", "Ana", ["server/"]), row("Page", "Ben", ["web/"]), row("Chart", "Ben", ["web/"]), row("Slides", "Chloe", ["slides/"], ["T1"]), row("Text", "Ana", ["text/"])] });
  return teamServer({ team: start(start(team, "Ben", "T2", Date.now()), "Ana", "T1", Date.now()), me: "Chloe" });
})();
scenario("a person who leaves gives all open tasks in one step, and a person who waits sees where to help", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await see(p, "#team-verdict", /^You wait for Ana$/);
  await p.fill("#say-text", "Are you there?");
  await p.click(/^Write to Ana$/);
  assert.deepEqual(await p.evaluate('[document.activeElement.id, document.querySelector("#say-to").value]'), ["say-text", "Ana"]);
  await p.evaluate("window.isOld = true; location.reload()"); // The words are for Ana after a reload too.
  await until(() => p.evaluate("!window.isOld && document.readyState === 'complete'").catch(() => false), "The page did not reload");
  await p.wait("#team-build");
  assert.deepEqual([await p.value("#say-text"), await p.value("#say-to")], ["Are you there?", "Ana"]);
  await p.fill("#say-text", "");
  assert.match(await p.text("#team-hint"), / must be done first\. Then “Slides” is next\. Nobody works on “[^”]+” now\. Ana can open it here and give it to you\.$/);

  // One task alone would cross with the other one, and the window says what to do.
  await p.click("#open-T3");
  await p.fill("#task-to", "Ana");
  assert.equal(await p.visible("#task-note"), false);
  await p.click(/^Give it$/);
  await see(p, "#task-problem", /T2 and T3 both change “web\/”\. These tasks can move together\. Give T2 and T3 to Ana in one step\./);
  assert.equal(await p.text("#task-rest"), "Also give the other open task of Ben: T2");
  await p.click("#task-all");
  assert.equal(await p.visible("#task-problem"), false);
  assert.equal(await p.visible("#task-note"), true); // T2 is in progress, so Ben hears why.
  await sizes(p, async width => {
    assert.ok(await p.evaluate('(box => box.scrollWidth <= box.clientWidth)(document.querySelector("#task-dialog"))'), width);
    if (width < 960) assert.ok(await p.evaluate('document.querySelector("#task-rest").offsetHeight') >= 44, width);
  });
  // Another person changes the board now. The tick was a yes for the tasks from before, so the person decides again.
  const before = leaving.state.team;
  const change = (team) => { leaving.state.team = team; return p.evaluate('document.querySelector("#team-check").click()'); }; // Without this, the page looks every 15 seconds.
  const untick = async (why) => {
    await p.wait("#task-review");
    assert.equal(await p.evaluate('document.querySelector("#task-all").checked'), false, why);
    assert.equal(await p.visible("#task-actions"), false);
    await p.click("#task-review");
  };
  await change(start(release(before, "T2"), "Ben", "T3", Date.now())); // The task of this window started, too.
  await untick("The tick stayed after T3 started");
  await p.click("#task-all");
  await change(release(leaving.state.team, "T3"));
  await untick("The tick stayed after T3 stopped");
  await p.click("#task-all");
  await change(start(leaving.state.team, "Ben", "T3", Date.now() + 1)); // Only the task of this window changes.
  await untick("The tick stayed after only T3 started");
  assert.equal(await p.text("#task-give"), "Give it");
  await change(before);
  await untick("T3 stopped");
  assert.equal(await p.visible("#task-release"), false);
  await until(async () => {
    if (!await p.evaluate('document.querySelector("#task-all").checked')) await p.click("#task-all");
    return p.visible("#task-note"); // Only when the page knows that T2 is in progress again.
  }, "T2 is not in progress again");
  await p.fill("#task-note", "Ben went home");
  await p.click(/^Give them$/);
  await see(p, "#ask-text", /^Runthrough looked only at the work on T3\. Of the other tasks, the next person gets only the work that is on GitHub\.$/);
  // Ben starts T2 again while this question is open. An old yes may not stop the new work.
  const again = leaving.state.team = start(release(before, "T2"), "Ben", "T2", Date.now() + 5, crypto.randomUUID()); // The page has not looked yet.
  await p.click(/^Go on$/);
  await see(p, "#task-problem", /T2 changed in the meantime, so nothing is saved\.|The open tasks for Ben changed\..*T2/);
  assert.equal(leaving.state.team, again);
  await change(again);
  await see(p, "#task-changed", /^The task list changed\. Check the details below\.$/);
  await see(p, "#task-problem", /The open tasks for Ben changed\..*T2/);
  await untick("The tick stayed after T2 started again");
  await p.click("#task-all");
  await p.click(/^Give them$/);
  await p.click(/^Go on$/);
  await until(async () => !await p.visible("#task-dialog"), "The dialog stayed open");
  const selected = ["T3", "T2"].map(id => seenTask(again, again.tasks.find(item => item.id === id)));
  // The wire format omits undefined fields. Only T2 has a work ID.
  assert.deepEqual(leaving.state.posts.at(-1).body, { do: "hand", task: ["T3", "T2"], to: "Ana", reviewedBy: "Chloe", allOpen: true, stopped: ["T2"], note: "Ben went home",
    seen: JSON.parse(JSON.stringify(selected)) });
  assert.equal(leaving.state.posts.at(-1).body.seen[1].workId, again.tasks.find(item => item.id === "T2").workId);
  assert.deepEqual(leaving.state.team.tasks.map(({ owner }) => owner), ["Ana", "Ana", "Ana", "Chloe", "Ana"]);

  // A new board keeps the place of the keyboard.
  await p.evaluate('document.querySelector("#open-T1").focus()');
  await change(say(leaving.state.team, { from: "Ana", text: "Hello" }, Date.now()));
  await see(p, "#messages, #team-messages", /Hello/);
  assert.equal(await p.evaluate("document.activeElement.id"), "open-T1");

  // The next window starts without the tick, and a person with one open task has no such choice.
  await p.click("#open-T5");
  assert.equal(await p.evaluate('document.querySelector("#task-all").checked'), false);
  assert.match(await p.text("#task-rest"), /^Also give the other open tasks of Ana: T1, T2 and T3$/);
  await p.key("Escape");
  await p.click("#open-T4");
  assert.equal(await p.visible("#task-rest"), false);
  await p.key("Escape");

  // Somebody started T2, so the question before it goes away names the branch.
  await p.click("#open-T2");
  await p.click(/^Remove the task$/);
  await see(p, "#ask-text", /^The task goes away for the whole team\. Its work stays on GitHub, on the branch t2-page, only if somebody pushed it\. A new task starts without that work\.$/);
  await p.click(/^Keep it$/);
}, leaving.serve);

const local = teamServer({ team: join(emptyTeam("Garden"), { name: "Ana", agent: "Codex" }), me: "Ana", repository: "" });
scenario("without an address on GitHub, the plan is the next step", async open => {
  const p = controls(await open());
  await p.go(p.url);
  await see(p, "#invite-note", /no address on GitHub/);
  assert.deepEqual(await p.evaluate('["copy-invite", "copy-plan"].map(id => document.getElementById(id).classList.contains("primary"))'), [false, true]);
}, local.serve);

let waiter = join(join(emptyTeam("Garden"), { name: "Ana", agent: "Codex" }), { name: "Ben", agent: "Claude Code" });
waiter = setPlan(waiter, { name: "Garden", goal: "A plant sends a message", tasks: [
  { id: "T1", title: "Read the sensor", owner: "Ana", done: "It prints a value", files: ["sensor/"], minutes: 30 },
  { id: "T2", title: "Send the message", owner: "Ben", done: "A phone gets it", files: ["web/"], minutes: 30, needs: ["T1"] },
] }, 1000);
const behind = teamServer({ team: start(waiter, "Ana", "T1", 2000), me: "Ben" });
const lookAway = (p, state) => p.evaluate(`Object.defineProperty(document, "visibilityState", { configurable: true, value: "${state}" }); document.dispatchEvent(new Event("visibilitychange"))`);
scenario("a person who waits hears it when they can start, also when the page is behind other windows", async open => {
  const p = controls(await open(() => {
    window.told = [];
    window.Notification = class extends EventTarget {
      static permission = "default";
      static async requestPermission() { return Notification.permission = "granted"; }
      constructor(title, more) { super(); window.told.push([title, more.body]); }
      close() {}
    };
  }));
  await p.go(p.url);
  await see(p, "#team-verdict", /^You wait for Ana$/);
  const title = await p.evaluate("document.title");
  await p.click("#team-bell");
  await see(p, "#team-copied", /when it is your turn/);
  assert.equal(await p.visible("#team-bell"), false);
  assert.equal(await p.evaluate("document.activeElement.id"), "team-act");

  await lookAway(p, "hidden");
  await p.evaluate('document.querySelector("#team-check").click()'); // In place of the clock of the page.
  await see(p, "#team-news", /up to date/);
  assert.deepEqual(await p.evaluate("[document.title, window.told]"), [title, []]); // Nothing changed.
  behind.state.team = finish(behind.state.team, "Ana", "T1", { note: "" }, 3000);
  await p.evaluate('document.querySelector("#team-check").click()');
  await until(() => p.evaluate("window.told.length === 1"), "There was no notification");
  assert.deepEqual(await p.evaluate("window.told"), [["It is your turn", "Runthrough"]]);
  assert.match(await p.evaluate("document.title"), /^\(!\) Your turn: Send the message · /);
  behind.state.team = say(behind.state.team, { from: "Ana", to: "Ben", text: "It is yours" }, 4000);
  await p.evaluate('document.querySelector("#team-check").click()');
  await until(() => p.evaluate("window.told.length === 2"), "The message was not told");
  assert.equal((await p.evaluate("window.told"))[1][0], "1 new message");
  assert.match(await p.evaluate("document.title"), /^\(!\) Your turn: /); // The most important news stays.
  await lookAway(p, "visible");
  assert.equal(await p.evaluate("document.title"), title);

  // Enter sends, as in each chat, and Shift+Enter makes a line.
  await p.click(/^Build$/);
  await p.fill("#say-text", "Thank you");
  await p.evaluate(`{
    const box = document.querySelector("#say-text"), press = (more) => box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...more }));
    window.word = press({ keyCode: 229 }); // Safari, at the end of a Japanese word.
    window.lines = press({ shiftKey: true });
    window.sends = press({});
  }`);
  assert.deepEqual(await p.evaluate("[window.word, window.lines, window.sends]"), [true, true, false]);
  await see(p, "#say-status", /Sent/);
  assert.equal(behind.state.posts.at(-1).body.text, "Thank you");
}, behind.serve);
