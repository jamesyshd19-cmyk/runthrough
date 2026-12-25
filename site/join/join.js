// The page behind the link of an invitation. The name of the project is after the "#" in the address, for example
// "/join/#ana/plant-pal". A browser does not send that part. Anyone can write anything there, so the name must pass
// the rule of the app before the page shows it, and it goes into the page only as text.
import { AIS } from "../app/src/ais.js";
import { OTHER_AIS, folderCommand, joinCommand, joinPage, readRepository, repositoryName } from "../app/src/invite.js";
import { hasNoKeys, sendLink } from "../app/src/phone.js";

const $ = (id) => document.getElementById(id);
const LEAD = $("lead").textContent;
const steps = [...document.querySelectorAll(".step")];
const heading = (step) => step.querySelector("h2 button");
const BLOCKED = "This browser blocked the copy. The text is selected. Copy it with Ctrl+C or ⌘C.";
const BLOCKED_PHONE = "This browser blocked the copy. Hold your finger on the text and choose Copy.";

/** Some chats write "/" as "%2F". */
function readAddress() {
  const text = location.hash.slice(1);
  try { return repositoryName(decodeURIComponent(text)); } catch { return ""; }
}

/** The project of the link, or a field to write it. Never a command with a name that did not pass. */
function draw() {
  const repository = readAddress();
  for (const id of ["care", "steps"]) $(id).hidden = !repository;
  $("incomplete").hidden = Boolean(repository);
  writeTitle(repository && readRepository(repository).name);
  const example = Object.assign(document.createElement("span"), { className: "whole", textContent: "ana/plant-pal." });
  $("lead").replaceChildren(...repository ? [LEAD] : ["A good link ends with the owner and the name of a project on GitHub, for example ", example, " Ask your friend to send the link again, or write the name here."]);
  for (const id of ["copy-status", "say-status", "open-status", "send-status"]) $(id).textContent = "";
  $("send-link").hidden = true;
  clearProblem();
  writeCommand($("command"), repository ? joinCommand(repository) : "");
  writeCommand($("open-command"), repository ? folderCommand("open", repository) : "");
  drawDevice();
  if (!repository) return;
  const { owner, name } = readRepository(repository);
  $("invited-owner").textContent = owner; // The page does not know who sent the link, so it names only the owner.
  $("project").href = `https://github.com/${repository}`;
  $("project-name").textContent = `github.com/${repository}`;
  $("accept").href = `https://github.com/${repository}/invitations`;
  $("folder").textContent = name;
  $("send-link").textContent = joinPage(repository);
}

const LINE = 14; // A name with more letters gets a second line, and does not become small.

/** "Join" and the name, in the largest letters that fit. A long name can go on in a new line after "-", "_" and ".", and before a capital letter. */
function writeTitle(name) {
  const words = name.replace(/[-_.]+(?=.)|[a-z0-9](?=[A-Z])/g, "$&\n").split("\n");
  $("title").firstChild.data = name ? "Join " : "This link is not complete";
  $("name").textContent = "";
  if (name) $("name").append(...words.flatMap((word) => [word, document.createElement("wbr")]));
  $("title").style.setProperty("--letters", Math.max(Math.min(name.length || LINE, LINE), ...words.map((word) => word.length)));
}

/** Each part of a command stays in one line. A long name of a project can also go on after "/". */
function writeCommand(place, command) {
  place.replaceChildren(...(command.match(/ |[^ /]+\/?/g) ?? []).map((part) => part === " " ? part : Object.assign(document.createElement("span"), { textContent: part })));
}

/** Opens one step and closes the others. "Done" is only for a step that the person confirmed.
 * The browser remembers both after a reload, but not for another link. */
function openStep(now, done = history.state?.done ?? []) {
  history.replaceState({ step: now, done }, "");
  $("steps").style.setProperty("--at", now);
  steps.forEach((step, i) => {
    step.classList.toggle("is-done", done.includes(i));
    step.querySelector(".state").textContent = done.includes(i) ? "Done" : "";
    step.querySelector(".card").hidden = i !== now;
    heading(step).setAttribute("aria-expanded", i === now);
  });
}
function goToStep(now, done) {
  openStep(now, done);
  heading(steps[now]).focus({ preventScroll: true });
  steps[now].scrollIntoView({ block: "nearest" });
}

/** The next thing to do has the dark button. */
function highlight(button) {
  for (const other of button.parentElement.querySelectorAll(".button")) other.classList.toggle("plain", other !== button);
}

let isPhone = hasNoKeys; // Until the person asks for all the steps.

/** On a phone, only the first step is open, and the main thing is to send the link to a computer. */
function drawDevice() {
  document.body.classList.toggle("on-phone", isPhone);
  $("phone").hidden = !isPhone || $("steps").hidden;
  steps.forEach((step, i) => { heading(step).disabled = isPhone && i > 0; });
  for (const id of ["accept", "copy"]) highlight($(id));
  $("accept").classList.toggle("plain", isPhone);
  openStep(!isPhone && steps[history.state?.step] ? history.state.step : 0);
}

function chooseSystem() {
  const system = /Windows|Android/.test(navigator.userAgent) ? "windows" : /Linux|X11/.test(navigator.userAgent) ? "linux" : "mac";
  $(system).checked = true;
}

/** The line of the person's own AI in the list of programs. The join command asks for it again, so the page keeps nothing. */
function chooseAi() {
  const ai = AIS[$("ai").value];
  $("ai-name").textContent = ai ? `Get ${ai.name}` : "See how to connect it";
  $("ai-get").href = ai?.install ?? OTHER_AIS;
  $("ai-check").firstElementChild.hidden = !ai;
  if (ai) $("ai-check").firstElementChild.firstChild.data = `${ai.program} `;
  $("ai-note").textContent = ai?.note ?? "";
}

/** Copies the text of an element. If the browser does not let it, the text is selected instead. */
async function copy(source, status, done) {
  status.textContent = "";
  const text = source.textContent;
  const isOld = () => source.textContent !== text; // The link in the address changed while the browser copied.
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = isOld() ? "The project changed in the meantime. Copy it again." : done;
  } catch {
    if (isOld()) return;
    source.hidden = false;
    getSelection().selectAllChildren(source);
    status.textContent = hasNoKeys ? BLOCKED_PHONE : BLOCKED;
  }
}

const send = () => sendLink("Join your team · Runthrough", $("send-link").textContent, () =>
  copy($("send-link"), $("send-status"), "Copied. Send it to yourself, for example in an email."));

steps.forEach((step, i) => {
  heading(step).addEventListener("click", () => goToStep(i));
  step.querySelector(".onward")?.addEventListener("click", () => goToStep(i + 1, [...new Set([...(history.state?.done ?? []), i])]));
});
const nextOf = (id) => $(id).parentElement.querySelector(".onward");
$("accept").addEventListener("click", () => highlight(nextOf("accept")));
$("copy").addEventListener("click", async () => {
  await copy($("command"), $("copy-status"), "Copied. Now paste it in the terminal.");
  highlight(nextOf("copy"));
});
$("copy-say").addEventListener("click", () => copy($("say"), $("say-status"), "Copied. Now paste it to your AI."));
$("copy-open").addEventListener("click", () => copy($("open-command"), $("open-status"), "Copied. Now paste it in the terminal."));
$("send").addEventListener("click", send);
if (!navigator.share) $("send").textContent = "Copy the link";

$("show-all").addEventListener("click", () => {
  isPhone = false;
  drawDevice();
  goToStep(0); // The button is gone, so the keyboard goes on from the open step.
});

$("incomplete").addEventListener("submit", (event) => {
  event.preventDefault();
  try {
    location.hash = readRepository($("repository").value).full; // "hashchange" draws the page.
  } catch (error) {
    $("repository-problem").textContent = error.message;
    $("repository").setAttribute("aria-invalid", "true");
    $("repository").focus();
  }
});
function clearProblem() {
  $("repository-problem").textContent = "";
  $("repository").removeAttribute("aria-invalid");
}
$("repository").addEventListener("input", clearProblem);

window.addEventListener("hashchange", () => {
  draw();
  scrollTo(0, 0);
  $("title").focus({ preventScroll: true }); // A screen reader says which project it is now.
});

$("ai").append(...Object.entries(AIS).map(([id, { name }]) => new Option(name, id)), new Option("A different one", ""));
$("ai").addEventListener("change", chooseAi);

chooseSystem();
chooseAi();
draw();
