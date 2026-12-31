// Copying, saving a file, and links that contain a whole plan.
import { createPlan, fingerprint, formatTime, isUntouched, totalSeconds } from "../plan.js";
import { copyText, placeCopyWarning } from "../clipboard.js";
import { PUBLIC_APP, forTeam, fromLink, toFile, toLink, toText } from "../share.js";
import { releaseAddress } from "../invite.js";
import { $, commandAddress, download, isLive, make, viewHash } from "./dom.js";
import { examplePlan } from "../starters.js";
import { app, onDraw, readyToLeave, say, switchTo } from "./state.js";
import { leaveAddress, openApp, openStart } from "./team.js";

export const EXAMPLE_MESSAGE = "This is an example. Change it to match your demo.";

/** All windows, or all but the one with this id. */
const closeWindows = (but = "") => document.querySelectorAll("dialog[open]").forEach((dialog) => { if (dialog.id !== but) dialog.close(); });

const isLocal = () => ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);

let shareVisit = 0;

function clearCopy() {
  shareVisit++;
  $("copy-fallback").hidden = true;
  $("copy-text").value = "";
  $("share-status").textContent = "";
}

function copy(text, message) {
  clearCopy();
  const visit = shareVisit, dialog = $("share-dialog");
  const clearNotice = () => {
    if ($("message-text").textContent === message) say("");
  };
  copyText(text, $("share-status"), message, {
    current: () => visit === shareVisit,
    visible: () => dialog.open,
    notice: {
      show(words) { dialog.close(); say(words); },
      clear: clearNotice,
      warn: clearNotice,
    },
    blocked() {
      $("copy-fallback").hidden = false;
      $("copy-text").value = text;
      $("copy-text").focus();
      $("copy-text").select();
      $("share-status").textContent = "Select Copy in your browser to copy this text.";
    },
  });
}

function copyLink() {
  let link;
  try {
    link = toLink($("link-all").checked ? app.plan : forTeam(app.plan), isLocal() ? PUBLIC_APP : location.href);
  } catch (error) {
    // The plan is too big for a link.
    $("share-dialog").close();
    say(error.message, { stay: true });
    return;
  }
  copy(link, "Link copied. Send it to your team.");
}

function saveFile() {
  const name = app.plan.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "demo";
  download(toFile(app.plan), `${name}-runthrough.json`);
  $("share-dialog").close();
  say("Look for the file in your downloads.");
}

// ---------- Opening a shared link ----------

/** The link is about a demo plan, so a reload shows the demo again. */
const forgetLink = () => history.replaceState(null, "", `${location.pathname}${location.search}#demo`);

/** A link can fill an empty release field, never change the choice of the person or the local launcher. */
function acceptRelease(option) {
  const tag = /^\?version=(.+)$/.exec(option)?.[1];
  let address;
  try { address = releaseAddress(tag); } catch { return "Check the release tag in the link. Ask for the full link again."; }
  const field = $("setup-release");
  if (isLive || field.value) return commandAddress() === address ? "" : "This link names a different release. Check with your team. Your choice has not changed.";
  field.value = tag;
  field.dispatchEvent(new Event("input"));
  return "";
}

/** Opens what the address asks for: the setup, the example, or a plan. It shows what is inside a plan, and asks before it opens. */
export function openSharedLink() {
  if (app.running) return; // The page calls this again when the run ends.
  const windows = { "#start": ["setup-dialog", openStart], "#install": ["app-dialog", openApp] };
  const hash = viewHash(), target = windows[hash];
  if (target && hash !== location.hash) {
    const problem = acceptRelease(location.hash.slice(hash.length));
    if (problem) {
      leaveAddress(hash); // A reload must not apply a release that this tab just refused.
      if (!$("finish-dialog").open) closeWindows();
      say(problem, { stay: true });
      return;
    }
  }
  // Back leaves the address, so the windows of that place close too. The result of a run stays: it is not saved yet.
  if (!$("finish-dialog").open) closeWindows(target?.[0]);
  if (target) {
    const [id, open] = target;
    closeWindows(id);
    open();
    return;
  }
  if (location.hash === "#example") {
    openExampleLink();
    return;
  }
  let plan;
  try {
    plan = fromLink(location.hash);
  } catch {
    forgetLink();
    say("That link is broken or not complete. Ask for it again.");
    return;
  }
  if (!plan) return;

  const address = location.hash;
  closeWindows();
  showPlan(plan, {
    title: "Open this plan?",
    hint: "It came from a link. It becomes a new plan. Your own plans do not change.",
    open: "Open this plan",
    close: "No, thanks",
    message: "The shared plan is open.",
    onClose: () => { if (location.hash === address) forgetLink(); }, // After Back, the address is a different one already.
  });
}

/** The website has a link to the example. A new visitor sees it at once. Someone with a plan sees a preview first. */
async function openExampleLink() {
  forgetLink();
  const example = examplePlan();
  if (app.plan.name === example.name && fingerprint(app.plan) === fingerprint(example)) return; // It is open already.
  closeWindows();
  if (!isUntouched(app.plan)) showExample();
  else if (await readyToLeave()) switchTo(example, EXAMPLE_MESSAGE, { saveNow: true });
}

/** For a team that gets stuck in the middle of its own plan. */
export function showExample() {
  showPlan(examplePlan(), {
    title: "An example plan",
    hint: "This is what a finished plan looks like. Your own plan does not change.",
    open: "Open as another plan",
    close: "Back to my plan",
    message: "This is an example. Your own plan is in “Your plans”.",
  });
  $("shared-close").focus({ preventScroll: true });
}

/** Shows what is inside a plan. If the user opens it, it becomes another plan, and then `onOpen` runs. */
export function showPlan(plan, { title, hint, open, close, message, onClose = () => {}, onOpen = () => {} }) {
  $("shared-title").textContent = title;
  $("shared-hint").textContent = hint;
  $("shared-open").textContent = open;
  $("shared-close").textContent = close;
  drawSharedPlan(plan);
  const dialog = $("shared-dialog");
  dialog.returnValue = "cancel";
  dialog.onclose = async () => {
    onClose();
    // Always a new id, so it can never replace a plan that is already here.
    if (dialog.returnValue !== "open" || !await readyToLeave()) return;
    switchTo({ ...plan, id: createPlan().id }, message, { saveNow: true });
    onOpen();
  };
  dialog.showModal();
  dialog.scrollTop = 0; // The first button gets the focus, but the text starts at the top.
}

function drawSharedPlan(plan) {
  const count = (list, one, many) => (list.length ? [`${list.length} ${list.length === 1 ? one : many}`] : []);
  const extras = [
    ...count(plan.questions, "judge question", "judge questions"),
    ...count(plan.submission.items, "submission item", "submission items"),
  ].join(" and ");
  $("shared-plan").replaceChildren(
    make("h3", { text: plan.name || "Untitled plan" }),
    make("p", { text: plan.moment || "It does not say what judges must see." }),
    make("ol", {}, plan.steps.map((step) => make("li", {
      text: `${step.title || "Untitled step"} (${step.owner || "no owner"},\u00a0${formatTime(step.seconds)})`,
    }, step.notes ? [make("p", { className: "hint", text: step.notes })] : []))),
    make("p", { text: `The steps take ${formatTime(totalSeconds(plan))}. The time limit is ${formatTime(plan.limitSeconds)}.` }),
    make("p", { text: `If it breaks: ${plan.backup.action || "not decided yet"}` }),
    ...(plan.backup.trigger ? [make("p", { className: "hint", text: `Switch when: ${plan.backup.trigger}` })] : []),
    ...(extras ? [make("p", { className: "hint", text: `Also inside: ${extras}.` })] : []),
  );
}

export function connectSharing() {
  $("share").addEventListener("click", () => {
    clearCopy();
    $("link-all").checked = false; // Each time, sharing more is a new decision.
    $("share-dialog").showModal();
  });
  $("link-all").addEventListener("change", clearCopy);
  window.addEventListener("focusin", placeCopyWarning);
  window.addEventListener("close", placeCopyWarning, true);
  $("close-copy-warning").addEventListener("click", () => {
    const dialog = $("copy-warning").closest("dialog[open]");
    $("copy-warning").hidden = true;
    if (dialog) dialog.focus({ preventScroll: true });
    else if ($("share").checkVisibility()) $("share").focus({ preventScroll: true });
  });
  onDraw({ results: () => { if ($("share-dialog").open) clearCopy(); } });
  $("copy").addEventListener("click", () => copy(toText(app.plan), "Copied. Paste it into your team chat."));
  $("copy-link").addEventListener("click", copyLink);
  $("export").addEventListener("click", saveFile);
  window.addEventListener("hashchange", openSharedLink);
}
