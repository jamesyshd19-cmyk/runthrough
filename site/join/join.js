// The page behind the link of an invitation. The name of the project is after the "#" in the address, for example
// "/join/#ana/plant-pal". A browser does not send that part. Anyone can write anything there, so the name must pass
// the rule of the app before the page shows it, and it goes into the page only as text.
import { joinCommand, joinPage, readRepository, repositoryName } from "../app/src/invite.js";

const $ = (id) => document.getElementById(id);
const LEAD = $("lead").textContent;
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
  document.body.classList.toggle("no-project", !repository);
  for (const id of ["care", "steps"]) $(id).hidden = !repository;
  $("incomplete").hidden = Boolean(repository);
  $("title").textContent = repository ? `Join ${repository}` : "This link is not complete";
  $("lead").textContent = repository ? LEAD : "A good link ends with the owner and the name of a project on GitHub, for example ana/plant-pal. Ask your friend to send the link again, or write the name here.";
  $("invited").hidden = !repository;
  $("copy-status").textContent = "";
  $("send-status").textContent = "";
  $("send-link").hidden = true;
  clearProblem();
  $("command").textContent = repository ? joinCommand(repository) : "";
  drawDevice();
  if (!repository) return;
  const { owner, name } = readRepository(repository);
  $("invited-name").textContent = name; // The page does not know who sent the link, so it names only the owner.
  $("invited-owner").textContent = owner;
  $("project").href = `https://github.com/${repository}`;
  $("project-name").textContent = `github.com/${repository}`;
  $("accept").href = `https://github.com/${repository}/invitations`;
  $("folder").textContent = name;
  $("send-link").textContent = joinPage(repository);
}

// An iPad says that it is a Mac, but a Mac has no touch screen.
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const hasNoKeys = isApple || /Android|Mobile/.test(navigator.userAgent);
let isPhone = hasNoKeys; // Until the person asks for all the steps.

/** On a phone, the steps for the computer are short, and the main thing is to send the link to a computer. */
function drawDevice() {
  document.body.classList.toggle("on-phone", isPhone);
  $("phone").hidden = !isPhone || $("steps").hidden;
  $("accept").classList.toggle("second", isPhone);
  $("show-all").parentElement.hidden = !isPhone || $("steps").hidden;
}

function chooseSystem() {
  const system = /Windows|Android/.test(navigator.userAgent) ? "windows" : /Linux|X11/.test(navigator.userAgent) ? "linux" : "mac";
  $(system).checked = true;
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

async function send() {
  if (navigator.share) {
    try {
      return await navigator.share({ title: "Join your team · Runthrough", url: $("send-link").textContent });
    } catch (error) {
      if (error.name === "AbortError") return; // The person closed it.
    }
  }
  await copy($("send-link"), $("send-status"), "Copied. Send it to yourself, for example in an email.");
}

$("copy").addEventListener("click", () => copy($("command"), $("copy-status"), "Copied. Now paste it in the terminal."));
$("send").addEventListener("click", send);
if (!navigator.share) $("send").textContent = "Copy the link";

$("show-all").addEventListener("click", () => {
  isPhone = false;
  drawDevice();
  document.querySelector("#steps li:nth-child(2) h2").focus(); // The button is gone, and the first new text is here.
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

chooseSystem();
draw();
