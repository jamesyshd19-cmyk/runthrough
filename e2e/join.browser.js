// The page behind the link of an invitation, as "npm run build:site" makes it and as the website gives it.
import assert from "node:assert/strict";
import { AIS } from "../src/ais.js";
import { OTHER_AIS, folderCommand, invitation, joinCommand, joinPage } from "../src/invite.js";
import { scenario, until } from "./browser.js";
import { controls } from "./controls.js";
import { asked, website } from "./website.js";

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
const title = (p, words) => until(async () => (await p.text("#title")).replace(/\s+/g, " ") === words, `Expected the title ${words}`);
/** The numbers of the steps that show more than their name. It must be one. */
const isOpen = (p) => p.evaluate(`[...document.querySelectorAll(".step")].flatMap((step, i) => step.querySelector(".card").checkVisibility() ? [i + 1] : [])`);
const goTo = async (p, step) => {
  await p.click(`.step:nth-child(${step}) h2 button`);
  assert.deepEqual(await isOpen(p), [step]);
};
const isIncomplete = async (p, why) => {
  assert.equal(await p.text("#title"), "This link is not complete", why);
  for (const id of ["#name", "#invited", "#steps", "#command", "#copy", "#accept", "#care", "#phone", "#show-all"]) assert.equal(await p.visible(id), false, `${why}: ${id}`);
  assert.equal(await text(p, "#command"), "", why);
  assert.equal(await p.visible("#repository"), true, why);
};

page("the link of an invitation shows the project, the question of trust and the steps in order", async (open) => {
  const link = new URL(joinPage("ana/plant-pal.v2"));
  assert.equal(link.pathname, "/join/");
  asked.length = 0;
  const p = await visit(open, link.hash);
  await title(p, "Join plant-pal.v2");
  assert.match(await p.text("#lead"), /your own AI/);
  assert.match(await text(p, ".step:nth-child(2)"), /Your AI.*Get Claude Code.*edit files on your computer.*may also need GitHub CLI.*no AI of its own/s);
  assert.equal(await p.text("#invited"), "Owner: ana");
  assert.match(await p.text("#care"), /Do you know who sent this link\?.*Continue only if you do.*Its files can tell your AI what to do, or start programs on your computer.*github\.com\/ana\/plant-pal\.v2/s);
  const links = await p.evaluate('["project", "accept"].map((id) => document.getElementById(id)).map(({ href, target, rel }) => [href, target, rel])');
  assert.deepEqual(links, [["https://github.com/ana/plant-pal.v2", "_blank", "noopener"], ["https://github.com/ana/plant-pal.v2/invitations", "_blank", "noopener"]]);
  assert.deepEqual(await p.evaluate('[...document.querySelectorAll("#steps h2")].map((title) => title.textContent)'), ["Step 1 Accept on GitHub", "Step 2 Get three programs", "Step 3 Run one command", "Step 4 Ask for your task"]);
  assert.deepEqual(await isOpen(p), [1]);
  assert.match(await p.text(".step:nth-child(1) .card"), /This link gives no access.*owner.*adds you on GitHub.*accept the invitation there.*push to the project already\? Choose I have access/s);
  await goTo(p, 3);
  assert.equal(await p.text("#command"), joinCommand("ana/plant-pal.v2"));
  assert.match(await p.text(".step:nth-child(3) .card"), /copies the project to your computer, and lets your AI work in it/); // This part of the warning is open, next to the command.
  assert.equal(await p.visible("#care"), true);
  assert.equal(await text(p, "#folder"), "plant-pal.v2");
  // One line for the person's own AI. A visitor chooses it, and a different AI gets the guide.
  const choose = (at) => p.evaluate(`(() => { const choice = document.querySelector("#ai"); choice.selectedIndex = ${at}; choice.dispatchEvent(new Event("change")); return [document.querySelector("#ai-get").href, (code => code.hidden ? "" : code.textContent)(document.querySelector("#ai-check code")), document.querySelector("#ai-note").textContent]; })()`);
  for (const [at, { install, program, note = "" }] of Object.values(AIS).entries()) assert.deepEqual(await choose(at), [install, `${program} --version`, note]);
  assert.deepEqual(await choose(Object.keys(AIS).length), [OTHER_AIS, "", ""]);
  await choose(0);
  assert.equal(await p.visible("#incomplete"), false);
  assert.equal(await p.visible("#phone"), false);
  // The title and the preview are the same for all teams, and the server never got the name.
  assert.equal(await p.evaluate("document.title"), "Join your hackathon team · Runthrough");
  assert.equal(await p.evaluate('document.querySelector("meta[name=robots]").content'), "noindex");
  assert.ok(asked.length > 3);
  assert.equal(asked.some((address) => /plant|ana/.test(address)), false, asked.join(" "));
  assert.equal(await p.evaluate("localStorage.length + sessionStorage.length"), 0);
});

page("a release in the link stays in both copied commands and in the link sent to a computer", async open => {
  const version = "v0.5.0-alpha.2", link = "#ana/garden?version=" + version;
  const start = "npx --allow-git=root -y github:jamesyshd19-cmyk/runthrough#" + version;
  const p = await visit(open, link.replaceAll("/", "%2F"), { agent: WINDOWS });
  await title(p, "Join garden");
  assert.ok((await p.text("#lead")).includes(version));
  assert.equal(await text(p, "#send-link"), "https://runthrough-app.vercel.app/join/" + link);
  await goTo(p, 3);
  for (const width of [320, 390, 768, 1280, 1440]) {
    await resize(p, width, 800);
    assert.ok(await p.evaluate('document.documentElement.scrollWidth <= innerWidth && document.querySelector("#command").scrollWidth <= document.querySelector("#command").clientWidth'), "Wide line at " + width);
  }
  await p.click("#copy");
  assert.equal(await p.evaluate("window.copied"), start + " join ana/garden");
  await goTo(p, 4);
  await p.click("#copy-open");
  assert.equal(await p.evaluate("window.copied"), start + " open garden");
  for (const bad of ["", "main", "v1.2.3%0A", "v1.2.3?version=v2.1.0", "v1.0.0%26dir", "a".repeat(40), "v1.0.0%24%28id%29"]) {
    await p.evaluate(`location.hash = ${JSON.stringify("#ana/garden?version=" + bad)}`);
    await title(p, "This link is not complete");
    await isIncomplete(p, bad);
    assert.match(await p.text("#lead"), /release/);
    assert.equal(await text(p, "#open-command"), "");
    assert.equal(await text(p, "#send-link"), "");
  }
  await p.fill("#repository", "ana/garden");
  await p.key("Enter");
  await see(p, "#repository-problem", /release/i);
  assert.equal(await text(p, "#command"), "");
  await p.evaluate('location.hash = "#ana/garden"');
  await title(p, "Join garden");
  assert.match(await p.text("#lead"), /unpinned/i);
  assert.equal(await text(p, "#command"), joinCommand("ana/garden"));
  const phone = await visit(open, link, { agent: IPHONE, init: () => {
    delete Navigator.prototype.share;
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async words => { window.copied = words; } } });
  } });
  await phone.click("#send");
  assert.equal(await phone.evaluate("window.copied"), "https://runthrough-app.vercel.app/join/" + link);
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
  await title(p, "Join plant-pal");
  assert.equal(await p.evaluate("document.activeElement.id"), "title");
  await goTo(p, 3);
  await p.click("#copy");
  await see(p, "#copy-status", /^Copied/);

  await p.evaluate('location.hash = "#ben%2Fgarden"'); // Some chats write "/" like this.
  await title(p, "Join garden");
  assert.equal(await p.text("#invited"), "Owner: ben");
  assert.deepEqual(await isOpen(p), [1]); // Another project starts at the first step.
  await goTo(p, 3);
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
  await goTo(p, 3);
  await p.click("#copy");
  await see(p, "#copy-status", /^Copied\. Now paste it in the terminal\.$/);
  assert.equal(await p.evaluate("window.copied"), joinCommand("ana/plant-pal"));
  assert.ok(invitation({ repository: "ana/plant-pal" }).endsWith(await p.evaluate("window.copied"))); // The message and the page agree.
  const other = await visit(open, "#ana/plant-pal", { init: blockedClipboard });
  await goTo(other, 3);
  await other.click("#copy");
  await see(other, "#copy-status", /blocked the copy.*selected/);
  assert.equal(await other.evaluate("getSelection().toString()"), joinCommand("ana/plant-pal"));
  await goTo(p, 4); // The command that opens the page of the team has its own button.
  await p.click("#copy-open");
  await see(p, "#open-status", /^Copied\. Now paste it in the terminal\.$/);
  assert.equal(await p.evaluate("window.copied"), folderCommand("open", "ana/plant-pal"));
  await p.click("#copy-say"); // The clipboard has only the newest text, so only one place says "Copied".
  await see(p, "#say-status", /^Copied/);
  assert.deepEqual([await text(p, "#copy-status"), await text(p, "#open-status")], ["", ""]);
});

const resize = (p, width, height) => p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
const jump = (p) => p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }); // No smooth scroll, so the place is final.
const largeText = (p) => p.evaluate('document.documentElement.style.fontSize = "200%"; undefined');
const inWindow = p => p.evaluate(`(() => {
  function fits(part) {
    const { top, bottom } = part.getBoundingClientRect();
    return top >= -1 && bottom <= innerHeight + 1;
  }
  return {
    steps: [...document.querySelectorAll("#steps h2")].map(fits),
    command: fits(document.querySelector("#command")),
    status: fits(document.querySelector("#copy-status")),
    care: fits(document.querySelector("#care")),
  };
})()`);

page("the name of each step that opens is in the window, also in a small window and with large text", async (open) => {
  for (const [width, height, isLarge] of [[320, 256], [320, 568], [768, 800, true]]) {
    const p = await visit(open, "#ana/plant-pal");
    await resize(p, width, height);
    await jump(p);
    if (isLarge) await largeText(p);
    for (const step of [2, 3, 4]) {
      await p.evaluate(`document.querySelector(".step:nth-child(${step - 1}) .onward").scrollIntoView({ block: "end" })`); // As a person who presses it.
      await p.click(`.step:nth-child(${step - 1}) .onward`);
      assert.deepEqual(await isOpen(p), [step]);
      assert.ok((await inWindow(p)).steps[step - 1], `Step ${step} at ${width} to ${height}`);
    }
  }
});

page("after a blocked copy, the text and the reason are in the window, and the same button is still the next one", async (open) => {
  const p = await visit(open, "#ana/plant-pal", { init: () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (words) => { if (!window.allowed) throw Error("Blocked"); window.copied = words; } } });
  } });
  await resize(p, 320, 400);
  await jump(p);
  await goTo(p, 3);
  const main = () => p.evaluate('[...document.querySelectorAll(".step:nth-child(3) .act .button:not(.plain)")].map((button) => button.innerText)');
  const press = async () => {
    await p.evaluate('document.querySelector("#copy").scrollIntoView({ block: "start" })');
    await p.click("#copy");
  };
  await press();
  await see(p, "#copy-status", /blocked the copy/);
  const { command, status } = await inWindow(p);
  assert.deepEqual([command, status], [true, true]);
  assert.deepEqual(await main(), ["Copy the command"]);
  await p.evaluate("window.allowed = true; undefined"); // The person allows it and tries again.
  await press();
  await see(p, "#copy-status", /^Copied/);
  assert.equal((await inWindow(p)).status, true);
  assert.equal(await p.evaluate("window.copied"), joinCommand("ana/plant-pal"));
  await until(async () => (await main()).join() === "I am in the team", "The next button is not the main one");
});

/** The text of an element, one piece for each line on the screen. */
const linesOf = (p, selector) => p.evaluate(`(() => {
  const walk = document.createTreeWalker(document.querySelector(${JSON.stringify(selector)}), NodeFilter.SHOW_TEXT), lines = [];
  for (let node, last; (node = walk.nextNode());) for (let i = 0; i < node.length; i++) {
    const letter = document.createRange();
    letter.setStart(node, i);
    letter.setEnd(node, i + 1);
    const { bottom, width } = letter.getBoundingClientRect();
    if (width && Math.abs(bottom - last) > 2 || !lines.length) lines.push("");
    if (width) last = bottom;
    lines[lines.length - 1] += node.data[i];
  }
  return lines.map((line) => line.trim());
})()`);

page("a long name of a project and a command do not break inside a word", async (open) => {
  for (const [name, lines] of [["smart_plant_monitoring_app", ["smart_plant_", "monitoring_app"]], ["SmartPlantMonitor", ["SmartPlant", "Monitor"]], ["plant-pal", ["plant-pal"]]]) {
    const p = await visit(open, `#hackathon-2026/${name}`);
    for (const width of [320, 390, 1280]) {
      await p.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
      assert.deepEqual(await linesOf(p, "#name"), lines, width);
      for (const [step, place] of [[3, "#command"], [4, "#open-command"]]) {
        await goTo(p, step);
        for (const line of await linesOf(p, place)) assert.doesNotMatch(line, /-$/, `${place} at ${width}`);
      }
    }
  }
});

page("the words for the terminal and the programs fit the computer of the visitor, who can choose another one", async (open) => {
  const words = async (p, step) => {
    await goTo(p, step);
    await p.evaluate('document.querySelectorAll("details").forEach((part) => { part.open = true; })');
    return p.evaluate('[...document.querySelectorAll("#steps [class^=for-]")].filter((words) => words.checkVisibility()).map((words) => `${words.closest(".step").querySelector(".number").textContent}: ${words.className}`)');
  };
  const only = async (p, system) => assert.deepEqual([...await words(p, 2), ...await words(p, 3)],
    [`Step 2: for-${system}`, `Step 2: for-${system}`, `Step 3: for-${system}`]); // How to open a terminal, how to get the programs, how to paste.
  for (const [agent, system] of [[MAC, "mac"], [WINDOWS, "windows"], [LINUX, "linux"]]) await only(await visit(open, "#ana/plant-pal", { agent }), system);
  const p = await visit(open, "#ana/plant-pal", { agent: WINDOWS });
  await goTo(p, 2);
  assert.match(await p.text(".for-windows"), /cmd.*Do not use PowerShell/s);
  assert.equal(await p.evaluate('Boolean(document.querySelector(".systems").compareDocumentPosition(document.querySelector(".programs")) & Node.DOCUMENT_POSITION_FOLLOWING)'), true); // First the terminal, then what to type in it.
  await p.click("#mac");
  await only(p, "mac");
  await goTo(p, 2);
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
  assert.ok(await p.evaluate('document.getElementById("send").getBoundingClientRect().bottom <= innerHeight'), "The first button needs a scroll");
  assert.equal(await p.visible("#copy"), false); // The command does nothing on a phone.
  assert.equal(await p.visible("#accept"), true); // This step works there.
  assert.equal(await p.visible(".onward"), false); // The other steps need a computer.
  assert.deepEqual(await p.evaluate('[...document.querySelectorAll(".step h2 button")].map((button) => button.disabled)'), [false, true, true, true]);
  await p.click("#send");
  assert.equal(await p.evaluate("window.shared.url"), joinPage("ana/plant-pal"));
  assert.equal(await text(p, "#send-status"), "");

  // A tablet or a wrong guess: all the steps are one press away.
  await p.click("#show-all");
  assert.equal(await p.visible("#phone"), false);
  assert.match(await p.evaluate("document.activeElement.textContent"), /Accept on GitHub/);
  await p.click(/^I have access$/);
  assert.match(await p.evaluate("document.activeElement.textContent"), /Get three programs/);
  await p.click(/^I have all three$/);
  assert.equal(await p.visible("#copy"), true);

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
  await goTo(nothing, 3);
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
      for (const step of hash === "#ana" ? [0] : agent === IPHONE ? [1] : [1, 2, 3, 4]) {
        if (step) await goTo(p, step);
        assert.equal(await p.evaluate("document.documentElement.scrollWidth"), width, `${hash} at ${width}, step ${step}`);
        // The body cuts what is too wide, so look at each part too.
        assert.deepEqual(await p.evaluate(`[...document.querySelectorAll("body *")].filter((part) => part.checkVisibility() && !part.closest("svg, .unseen") && part.getBoundingClientRect().right > innerWidth).map((part) => part.outerHTML.slice(0, 80))`), [], `${hash} at ${width}, step ${step}`);
        // A link inside a sentence may be small. Everything else has 44 pixels.
        const small = await p.evaluate(`[...document.querySelectorAll("button, summary, input:not([type=radio]), .systems label, .button, .programs a, .project, header a")]
          .filter((control) => control.checkVisibility() && control.getBoundingClientRect().height < 44).map((control) => control.outerHTML)`);
        assert.deepEqual(small, [], `${hash} at ${width}, step ${step}`);
      }
    }
  }
});

page("large text cuts no button and breaks no word of a program or a step", async (open) => {
  const p = await visit(open, "#ana/plant-pal");
  await largeText(p);
  for (const width of [390, 768]) {
    await resize(p, width, 844);
    for (const step of [1, 2, 3, 4]) {
      await goTo(p, step);
      const cut = await p.evaluate(`[...document.querySelectorAll(".step button, .step .button, .step select, .programs a, .programs code")].filter((part) => part.checkVisibility()
        && (part.getBoundingClientRect().right > part.closest(".card, .step").getBoundingClientRect().right + 1 || part.scrollWidth > part.clientWidth + 1 && part.clientWidth)).map((part) => part.outerHTML.slice(0, 80))`);
      assert.deepEqual(cut, [], `Step ${step} at ${width}`);
      if (step === 2) for (const line of await linesOf(p, ".programs a")) assert.match(line, /^(Get|Node\.js|Get Node\.js|\(opens a new tab\))$/);
    }
  }
});

page("the question of trust is above the first button, also with a long name", async (open) => {
  const p = await visit(open, `#${"a".repeat(39)}/${"plant-pal-".repeat(9)}x`);
  for (const [width, height] of [[320, 568], [390, 844], [1440, 900]]) {
    await resize(p, width, height);
    const checks = await p.evaluate(`(() => {
      const [care, link, owner, steps] = ["care", "project", "invited", "steps"].map(id => document.getElementById(id).getBoundingClientRect());
      const inside = box => box.width > 0 && box.left >= care.left && box.right <= care.right && box.bottom <= care.bottom;
      return [inside(link), inside(owner), link.bottom <= owner.top || link.right <= owner.left, care.bottom <= steps.top];
    })()`);
    assert.deepEqual(checks, [true, true, true, true], `The project and owner must fit above the steps at ${width}px`);
    if (width > 1000) assert.ok((await inWindow(p)).care);
  }
});

// Allow the browser to measure the project after the typeface or the column width changes.
const layout = (p) => p.evaluate("document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))");

page("the project name stays beside a long step and scrolls away on one column", async (open) => {
  const p = await visit(open, "#ana/plant-pal");
  await jump(p);
  await resize(p, 1280, 720);
  await goTo(p, 2);
  for (const width of [1280, 768, 390]) {
    await resize(p, width, 720);
    await layout(p);
    const [top, bottom, right, stepLeft] = await p.evaluate(`(() => {
      const step = document.querySelector(".step:nth-child(2)");
      step.scrollIntoView({ block: "start", behavior: "instant" });
      const name = document.getElementById("name").getBoundingClientRect();
      return [name.top, name.bottom, name.right, step.getBoundingClientRect().left];
    })()`);
    assert.ok(bottom > top, "The name needs space at " + width);
    if (width === 1280) assert.ok(top >= 0 && bottom <= 720 && right < stepLeft, "Keep the project beside the instructions");
    else assert.ok(bottom <= 0, "Do not cover the instructions at " + width);
  }
});

page("a tall project name scrolls far enough to read the introduction beside the steps", async (open) => {
  const p = await visit(open, "#ana/" + "HackathonProject_".repeat(6).slice(0, 100));
  await jump(p);
  await resize(p, 1280, 544);
  await goTo(p, 2);
  await layout(p);
  const bottom = await p.evaluate(`(() => {
    scrollTo({ top: 0, behavior: "instant" });
    const lead = document.getElementById("lead");
    const end = lead.getBoundingClientRect().bottom;
    scrollTo({ top: end - innerHeight + 16, behavior: "instant" });
    return lead.getBoundingClientRect().bottom;
  })()`);
  assert.ok(bottom > 0 && bottom <= 544, `The introduction ends at ${bottom}px in a 544px window`);
});

page("the keyboard goes through every step in order, with a visible focus", async (open) => {
  const p = await visit(open, "#ana/plant-pal");
  await p.send("Page.bringToFront");
  const seen = [];
  for (let step = 0; step < 60 && seen.at(-1) !== "copy-say"; step++) {
    for (const type of ["keyDown", "keyUp"]) await p.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    const [name, isMarked, isNext] = await p.evaluate(`(() => {
      const now = document.activeElement, look = now.type === "radio" ? now.nextElementSibling : now;
      return [now.id || now.innerText?.trim().split("\\n")[0], getComputedStyle(look).outlineStyle !== "none", now.matches(".onward")];
    })()`);
    assert.ok(isMarked, name);
    seen.push(name);
    if (isNext) await p.key("Enter"); // It opens the next step, and the focus goes there.
  }
  const order = ["project", "accept", "I have access", "mac", "I have all three", "copy", "I am in the team", "copy-say"].map((id) => seen.indexOf(id));
  assert.ok(order.every((place, i) => place >= 0 && (!i || place > order[i - 1])), seen.join(", "));
});

page("one step is open at a time, and the marble moves with it", async (open) => {
  const p = await visit(open, "#ana/plant-pal");
  const state = () => p.evaluate(`[...document.querySelectorAll(".step")].map((step) => [step.querySelector(".state").textContent, step.querySelector("h2 button").getAttribute("aria-expanded")].join())`);
  const main = () => p.evaluate(`[...document.querySelectorAll(".step .act .button:not(.plain)")].filter((button) => button.checkVisibility()).map((button) => button.id || button.innerText)`);
  const isAtStep = (step) => until(() => p.evaluate(`(() => { const middle = (part) => { const { top, height } = part.getBoundingClientRect(); return top + height / 2; };
    return Math.abs(middle(document.querySelector(".you")) - middle(document.querySelector(".step:nth-child(${step}) h2"))) < 2; })()`), `The marble is not at step ${step}`);
  assert.deepEqual(await state(), [",true", ",false", ",false", ",false"]);
  await goTo(p, 4); // To look ahead does not say that the steps before are done.
  assert.deepEqual(await state(), [",false", ",false", ",false", ",true"]);
  assert.deepEqual(await main(), ["copy-say"]);
  await goTo(p, 1);
  await isAtStep(1);
  assert.deepEqual(await main(), ["accept"]);
  await p.click(/^I have access$/);
  await p.click(/^I have all three$/);
  assert.deepEqual(await state(), ["Done,false", "Done,false", ",true", ",false"]);
  await isAtStep(3);
  assert.deepEqual(await main(), ["copy"]);
  await p.click("#copy");
  await see(p, "#copy-status", /^Copied/);
  await until(async () => (await main())[0] === "I am in the team", "The next button is not the main one");

  await p.send("Page.reload"); // The person comes back later, or the browser loads the page again.
  await until(async () => (await isOpen(p).catch(() => []))[0] === 3, "The page forgot the step");
  assert.deepEqual(await state(), ["Done,false", "Done,false", ",true", ",false"]);
  await p.click(/^I am in the team$/);
  await p.click("#copy-say");
  await see(p, "#say-status", /^Copied/);
  assert.equal(await p.evaluate("window.copied"), "Do my next Runthrough task.");
  await goTo(p, 1); // A finished step opens again.
  await isAtStep(1);

  await p.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await goTo(p, 4);
  assert.equal(await p.evaluate('document.querySelector(".you").getAnimations().length'), 0); // It only jumps.
  await isAtStep(4);
});

page("the links of the website and of the page work with the address that ends with /", async (open) => {
  const p = await visit(open, "#ana/plant-pal");
  assert.equal(await p.evaluate('document.querySelector(".wordmark").href'), p.url);
  await p.go(`${p.url}join#ana/plant-pal`); // The browser keeps the "#" when the server sends it to "/join/".
  assert.equal(await p.evaluate("location.pathname"), "/join/");
  await title(p, "Join plant-pal");
  await p.go(p.url);
  assert.equal(await p.evaluate(`document.querySelector('main a[href="app/#start"]').href`), `${p.url}app/#start`);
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

const delayedClipboard = () => {
  window.writes = [];
  Object.defineProperty(navigator, "clipboard", { value: { writeText: (words) => new Promise((resolve, reject) => {
    window.writes.push({
      copy() { window.copied = words; resolve(); },
      block() { reject(Error("Blocked")); },
    });
  }) } });
};

page("a late failure in step 3 leaves the sentence in step 4 selected", async (open) => {
  const p = await visit(open, "#ana/plant-pal", { init: delayedClipboard });
  await goTo(p, 3);
  await p.click("#copy");
  await goTo(p, 4);
  await p.click("#copy-say");
  await p.evaluate("window.writes[1].block()");
  await see(p, "#say-status", /selected/);
  await p.evaluate("window.writes[0].block()");
  assert.equal(await p.evaluate("getSelection().toString()"), await text(p, "#say"));
  assert.equal(await text(p, "#copy-status"), "");
});

for (const change of [false, true]) page("a late failure leaves the successful retry alone" + (change ? " on another project" : ""), async (open) => {
  const p = await visit(open, "#ana/plant-pal", { init: delayedClipboard });
  await goTo(p, 3);
  await p.click("#copy");
  if (change) {
    await p.evaluate('location.hash = "#ben/other"');
    await title(p, "Join other");
    await goTo(p, 3);
  }
  await p.click("#copy");
  await p.evaluate("window.writes[1].copy()");
  await see(p, "#copy-status", /^Copied/);
  await p.evaluate("window.writes[0].block()");
  assert.match(await text(p, "#copy-status"), /^Copied/);
  assert.equal(await p.evaluate('document.querySelector("#copy").classList.contains("plain")'), true);
});

for (const hide of [false, true]) page("a late write invalidates the latest paste instruction" + (hide ? " even in a closed step" : ""), async (open) => {
  const p = await visit(open, "#ana/plant-pal", { init: delayedClipboard });
  await goTo(p, 3);
  await p.click("#copy");
  await goTo(p, 4);
  await p.click("#copy-say");
  await p.evaluate("window.writes[1].copy()");
  await see(p, "#say-status", /^Copied/);
  if (hide) await goTo(p, 3);
  await p.evaluate("window.writes[0].copy()");
  if (hide) await goTo(p, 4);
  assert.equal(await p.evaluate("window.copied"), joinCommand("ana/plant-pal"));
  assert.match(await text(p, "#say-status"), /Copy this text again/);
  assert.equal(await text(p, "#copy-status"), "");
});

page("a command from another project cancels the paste instruction when step 3 reopens", async open => {
  const p = await visit(open, "#ana/first", { init: delayedClipboard });
  await goTo(p, 3);
  await p.click("#copy");
  await p.evaluate('location.hash = "#ben/second"');
  await title(p, "Join second");
  await goTo(p, 3);
  await p.click("#copy");
  await p.evaluate("window.writes[1].copy()");
  await see(p, "#copy-status", /^Copied/);
  await goTo(p, 4);
  await p.evaluate("window.writes[0].copy()");
  await goTo(p, 3);
  assert.equal(await p.evaluate("window.copied"), joinCommand("ana/first"));
  assert.match(await text(p, "#copy-status"), /Copy this text again/);
  assert.equal(await p.evaluate('document.querySelector("#copy").classList.contains("plain")'), false);
});

page("a later visit to the same project does not inherit a pending copy", async open => {
  const p = await visit(open, "#ana/plant-pal", { init: delayedClipboard });
  await goTo(p, 3);
  await p.click("#copy");
  await p.evaluate('location.hash = "#ben/other"');
  await title(p, "Join other");
  await p.evaluate('location.hash = "#ana/plant-pal"');
  await title(p, "Join plant-pal");
  await goTo(p, 3);
  await p.evaluate("window.writes[0].copy()");
  assert.equal(await text(p, "#copy-status"), "");
});

page("a blocked copy preserves words selected while waiting, even with the same focus", async open => {
  const p = await visit(open, "#ana/plant-pal", { init: delayedClipboard });
  await goTo(p, 3);
  await p.evaluate('document.getElementById("copy").focus()');
  await p.click("#copy");
  await p.evaluate('getSelection().selectAllChildren(document.getElementById("name"))');
  assert.equal(await p.evaluate("document.activeElement.id"), "copy");
  await p.evaluate("window.writes[0].block()");
  assert.equal(await p.evaluate("getSelection().toString()"), "plant-pal");
  assert.match(await text(p, "#copy-status"), /Try again/);
});

page("a copy that ends after the link changed does not count for the new project", async (open) => {
  const p = await visit(open, "#ana/plant-pal", { init: () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: (words) => new Promise((done) => { window.copied = words; window.finish = done; }) } });
  } });
  await goTo(p, 3);
  await p.click("#copy");
  await until(() => p.evaluate("Boolean(window.finish)"), "The page did not copy");
  await p.evaluate('location.hash = "#ben/other"');
  await see(p, "#title", /^Join other$/);
  await p.evaluate("window.finish()");
  await see(p, "#copy-status", /project changed.*Copy it again/);
});
