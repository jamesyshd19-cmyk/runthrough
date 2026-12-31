// The Build part: who does what, what is next, and the messages between the people and their AIs.
// On a person's own computer it asks the small server in their repository, and nothing else.
// On the public website it asks nobody: there it shows an example.
import { AIS } from "../ais.js";
import { copyText } from "../clipboard.js";
import { accessPage, folderCommand, invitation, isCommit, joinCommand, joinPage, readRepository, repositoryName, versionNote } from "../invite.js";
import { hasNoKeys, sendLink } from "../phone.js";
import { LIMITS, createStep, isUntouched } from "../plan.js";
import { exampleTeam } from "../team-example.js";
import { NAME_TAKEN, isAllMerged, list, nobodyStarted, waitsFor } from "../team.js";
import { connectChoice } from "./connect.js";
import { $, BLOCKED, RELEASE_HELP, ask, boardVersion, commandAddress, commandWords, focusFirst, isLive, keepFocus, make, makeButton, placesNear, project, requireReopen, viewHash } from "./dom.js";
import { app, keepDemo, linkedHere, memoryOnly, newInThisTab, newPlan, onDraw, otherPlans, readText, readyToLeave, replacePlan, storage, tabStorage, writeText } from "./state.js";
import { fitFields } from "./grow.js";
import { CHOOSE, DECISION, editMessage, finishMessage, matchesDraft, messageBody, readMessage, trackMessage, writeMessage } from "./message-draft.js";
import { marble } from "./marble.js";
import { toLocalInput } from "./submission.js";
import { reviewTask, taskChange, taskRequest } from "./task-choice.js";
import { drawBoard, drawMerge, drawMessages, drawPeople, drawPlan, everyone, moodOf, taskFacts, tick } from "./team-board.js";
import { aloneNote, checked, count, dueWords, nextThing, planWords, progress, savedWords, stateOf, taskIn, theirWork, unread, whoReads } from "./team-words.js";
import { currentView, nameProject, onView, openView, setTasks, signTitle, stayOnPlan } from "./views.js";

const CHECK_MS = 15_000;
const AWAY_MS = 60_000; // A page that nobody looks at asks less often. A browser slows its clock to about this too.
const WAIT_MS = 60_000; // The server asks GitHub, and the internet at a hackathon can be slow.
const NO_ANSWER = "Runthrough does not answer. If you closed the terminal window that runs it, start it again in the same way as before, and leave that window open.";
const PLAN_LETTERS = 20_000;
const GIVE = "Paste it into your AI, in the folder of your project. If it is not open yet, start it in a new terminal window. It shows you the division before it saves it.";
const NEXT = "Do my next Runthrough task.";
const TEST = "Show the Runthrough team status.";

let chooseAi;
let view = null;      // The last answer of the server, or the example.
let problem = "";     // Why the last check failed. The board stays as it was.
let savedSinceCheck = false; // A change reached Git, but a fresh board did not reach the page.
let isChecking = false;
let asksAgain = false; // A person asked while a check was on its way. Its answer can be too old for them.
let returned = false; // A successful save can also answer a check on return. A refusal cannot.
const sending = new Set(); // Forms that wait for an answer. A check then could show the team without their changes.
const unanswered = new Map(); // The last uncertain action of each form. A check never sends it again.
const UNSURE = "This change may already be saved. Check the board before you send it again.";
let turn = 0;         // An answer to an old question must not replace a newer one.
let timer = null;
let drawn = "";       // What the board shows now, so that it is built again only after a change.
let drawnMessages = ""; // The same for the messages: a new one builds no board, and a finished task builds no messages.
let showAll = false;
let taskVisit;        // Closing and reopening the same task starts a different decision.
let work = null;      // Is the work on the open task on GitHub? The last answer about it.
let looks = 0;        // Each question about the work gets a number, so that an old answer never replaces a newer one.
let looked = {};      // { task, at }: the open task at the last look, and when that was.
let demoWasOpen = false;
let draftTo = null;   // null means use the current selection. An empty string means Everyone.
let messages = readMessage(null), nextReceipt = 0, confirming;
let emptyDemo = "";    // The empty demo that this page showed last. What a person writes into it is for this team.
let isSigned = false;  // The title of the tab has news.
let away = null;       // What a person knew when they left this page: { next, news }.
let heard = null;      // What a screen reader knows of the top: { title, news }. Nothing before the first board.
let isAsked = false;   // The person pressed “Check now” and waits for an answer.
const onScreen = new Set(); // The messages that were on the screen during this visit: number and time, because a new team begins at 1 again.
let newFrom = null;    // Messages after this number have the mark "New". It stays the same during one visit of Build.

// ---------- Asking the server ----------

async function request(body, path = "/api/team", action = {}) {
  if (boardVersion.problem) return { ok: false, problem: boardVersion.problem, code: "VERSION_CHANGED" };
  const headers = { "X-Runthrough-Project": boardVersion.key };
  if (body) {
    Object.assign(headers, { "Content-Type": "application/json", "X-Runthrough": "1", "X-Runthrough-Action": action.id });
    if (view?.serverId) headers["X-Runthrough-Server"] = view.serverId;
    if (action.retry) headers["X-Runthrough-Retry"] = "1";
  } else if (action.id) {
    headers["X-Runthrough-Check"] = action.id;
  }
  const response = await fetch(path, {
    signal: AbortSignal.timeout(WAIT_MS),
    cache: "no-store",
    headers,
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  }).catch(() => null);
  const answer = await response?.json().catch(() => null);
  // Older servers reject the versioned project key as a different project (409).
  if (!boardVersion.problem && (answer?.code === "VERSION_CHANGED" || response?.status === 409)) {
    requireReopen("This window no longer matches the project settings. Copy your drafts and reopen the board with the team's release.");
    setupVisit++;
    clearInvite();
    $("app-status").textContent = $("setup-status").textContent = "";
    problem = boardVersion.problem;
    draw();
    return { ok: false, problem, code: "VERSION_CHANGED" };
  }
  if (typeof answer?.ok !== "boolean") return body
    ? { ok: false, problem: UNSURE, code: "NO_REPLY" }
    : { ok: false, problem: NO_ANSWER };
  return answer.ok ? answer : { ok: false, problem: String(answer.problem || NO_ANSWER), code: answer.code };
}

/** `now`: a person asks, so the answer may not be an old one. */
async function check(now = false) {
  clearTimeout(timer);
  if (isChecking) asksAgain ||= now;
  if (sending.size) returned ||= now;
  if (isChecking || sending.size || !isLive) return;
  isChecking = true;
  asksAgain = false;
  if (now) looked = {}; // The person comes back from the terminal, or presses the button.
  const mine = ++turn;
  drawChecked();
  const message = messages.pending[nextReceipt] ?? messages.pending[0];
  nextReceipt = message && message === messages.pending[0] ? 1 : 0;
  const answer = await request(undefined, now ? "/api/team?now" : undefined, message);
  isChecking = false;
  if (mine === turn) {
    use(answer);
    if (answer.ok && message && messages.pending.includes(message) && message.me === answer.me) {
      if (answer.confirmed === message.id) {
        finishMessage(messages, message.id);
        if (confirming === message) $("ask-dialog").close();
        if (!messages.pending.length) clearMessageProblem();
        sent(message);
        // The newest send can settle first. Its warning must follow the remaining draft.
        if (messages.pending.length && !$("say-problem").hidden) setText("say-problem", messageWarning(messages.pending[0]));
      } else if (answer.missing === message.id) {
        message.ask = true; // No receipt. Ask before a deliberate resend.
        saveMessage();
      }
    }
  }
  plan();
}

/** The next check: at once if a person waits for it. Otherwise later, and much later if nobody looks. */
function plan() {
  clearTimeout(timer);
  if (boardVersion.problem) return;
  if (asksAgain && !isChecking && !sending.size) return check(true);
  timer = setTimeout(check, document.visibilityState === "visible" ? CHECK_MS : AWAY_MS);
}

function use(answer) {
  if (answer.ok) {
    const { confirmed, missing, ...board } = answer; // A receipt belongs to one check. It must not rebuild an unchanged board.
    view = { ...board, checkedAt: Date.now() }; // This clock, because "12 s ago" uses it too.
    savedSinceCheck = false;
  }
  problem = boardVersion.problem || (answer.ok ? "" : answer.problem);
  if (answer.ok && away) tellAway();
  if (isAsked && !asksAgain) {
    isAsked = false;
    $("team-news").textContent = answer.ok ? "Checked. The board is up to date." : "The check did not work."; // Real news writes over it.
  }
  draw();
}

// ---------- For a person who looks at something else ----------

const canNotify = () => isLive && "Notification" in window;
const myTurn = () => view?.team?.tasks.find((task) => task.id === view.next && task.state === "todo");
const known = () => ({ next: myTurn()?.id ?? "", news: view?.me ? unseen().length : 0 });

/** Only two things are worth a notification: a task is next for this person, or somebody wrote. */
function tellAway() {
  const before = away, task = myTurn();
  away = known();
  const words = task && task.id !== before.next ? `Your turn: ${task.title}` : away.news > before.news ? count(away.news, "new message", "new messages") : "";
  if (!words) return;
  if (!task || task.id !== before.next || !isSigned) signTitle(`(!) ${words}`); // A message does not take away “Your turn”.
  isSigned = true;
  if (!canNotify() || Notification.permission !== "granted") return;
  try {
    // Other people can see the screen, and the browser can ask only one time for more than one project. So it names no task.
    const note = new Notification(task && task.id !== before.next ? "It is your turn" : words, { body: "Runthrough", tag: `runthrough ${project}`, icon: "assets/icon-512.png" });
    note.addEventListener("click", () => { window.focus(); note.close(); });
  } catch { /* A phone has no such notifications. The title of the tab has the news. */ }
}

/** The browser asks the person. After a no, the title of the tab still changes. */
async function askToNotify() {
  const answer = await Notification.requestPermission();
  drawNow();
  if ($("team-bell").hidden) $("team-act").focus({ preventScroll: true }); // The button is gone, and the keyboard goes on from the next one.
  $("team-copied").textContent = answer === "granted" ? "Your computer tells you when it is your turn or somebody writes. Keep this page open." : "The browser does not allow it. The title of this tab changes when it is your turn.";
}

function comeAndGo() {
  const isHere = document.visibilityState === "visible";
  if (isHere) signTitle(""), isSigned = false;
  away = isHere ? null : known();
  if (isHere) check(true);
  else plan();
}

/** The person asked, so a screen reader gets an answer, also when nothing changed. */
function checkNow() {
  isAsked = true;
  $("team-news").textContent = "";
  check(true);
}

/** One sentence for a screen reader when the top of the page changed by itself. */
function tellNews(title, news) {
  const isNew = heard && (heard.title !== title || heard.news < news);
  heard = { title, news };
  if (isNew) $("team-news").textContent = `${news ? `${count(news, "new message", "new messages")}. ` : ""}${title}.`;
}

const messageKey = () => draftKey("message:" + draftAuthor);

function clearMessageProblem() {
  $("say-problem-notice")?.remove();
  $("say-problem").textContent = "";
  $("say-problem").hidden = true;
}

function recoverMessage() {
  if (confirming) $("ask-dialog").close();
  unanswered.delete($("due-form"));
  $("due-problem-notice")?.remove();
  $("say-status").textContent = "";
  clearMessageProblem();
  const key = messageKey();
  const raw = draftAuthor && (unreadDrafts.get(key) ?? readText(tabStorage, key, UNREAD));
  messages = raw === UNREAD ? null : readMessage(raw, draftAuthor);
  if (!messages) {
    // A blocked read must not let a later successful write erase someone’s only copy.
    unreadDrafts.set(key, "");
    messages = readMessage(null);
  }
  nextReceipt = 0;
  $("say-text").value = messages.text;
  draftTo = messages.to;
  if (messages.pending.length) {
    asksAgain = true; // The first check told us whose draft to read. The next one can include its number.
    $("say-problem").textContent = messageWarning(messages.pending[0]);
    $("say-problem").hidden = false;
  }
  drawMessageStatus();
}

function saveMessage(sent = false) {
  if (!isLive || !draftAuthor) return;
  const key = messageKey();
  // Continue this conversation on screen. An empty composer starts fresh after a reload.
  const raw = writeMessage(messages, $("say-text").value, sent ? "" : chosenRecipient());
  if (unreadDrafts.has(key)) unreadDrafts.set(key, raw);
  else writeText(tabStorage, key, raw);
  drawMessageStatus();
}

function drawMessageStatus() {
  const key = messageKey(), unreadable = unreadDrafts.has(key);
  const warning = unreadable ? "This tab could not read the saved message. Copy new text before you reload. Any saved draft stays as it was."
    : memoryOnly(key) ? "This tab cannot save the latest change. Copy your message before you reload. An older draft may return." : "";
  setText("say-storage", warning);
  $("say-storage").hidden = !warning;
  const count = messages.pending.filter(action => !action.sending).length;
  $("say-pending").hidden = !count && !messages.older;
  setText("say-waiting", messages.older ? "Some earlier sends are still unconfirmed. Check the board before you resend."
    : count === 2 ? "Two messages are still unconfirmed. Check the board." : "One message is still unconfirmed. Check the board.");
}

function remember(form, action) {
  if (form === $("say-form")) {
    trackMessage(messages, action);
    nextReceipt = 0;
    saveMessage();
  } else if (action) unanswered.set(form, action);
  else unanswered.delete(form);
}

const noticeId = (id, body) => id === "task-problem" ? `task-problem-notice-${[body.task].flat()[0]}` : id + "-notice";

/** A person can close the task, fold the deadline or change pages before the answer comes. */
function showRefusal(id, body, words, sameVisit = true) {
  const task = id === "task-problem" ? [body.task].flat()[0] : "";
  const place = $(id);
  if (!task || (sameVisit && task === taskVisit?.id && $("task-dialog").open)) {
    place.textContent = words;
    place.hidden = false;
    if (place.checkVisibility()) return;
  }
  const label = task || { due: "Deadline", say: "Message", join: "Join" }[body.do];
  const note = make("div", { id: noticeId(id, body), className: "notice for-team", role: "alert" }, [
    make("p", {}, [make("b", { text: label + ". " }), make("span", { text: words })]),
    makeButton("Dismiss", () => { note.remove(); $("team-verdict").focus({ preventScroll: true }); }),
  ]);
  $("team-problem").after(note);
}

/** Sends one action for a form, and shows a problem next to it. `ok` is true when it worked. */
async function send(form, problemId, body, stillChosen = () => true) {
  if (sending.has(form)) return { ok: false };
  const visit = taskVisit;
  const message = body.do === "say";
  const previous = message ? messages.pending.find(action => sameDraft(action.body)) : unanswered.get(form);
  // A task mentioned in a message can disappear. The person still sees the same words and receiver.
  const again = previous && (message || JSON.stringify(previous.body) === JSON.stringify(body));
  const sameServer = again && previous.server && previous.server === view.serverId && previous.me === view.me;
  // Retyping can mean a new message. A retry of the old click could look successful without sending it.
  const newCopy = message && sameServer && previous.edited;
  const retry = sameServer && !previous.ask && !newCopy;
  if (again && !retry) {
    if ($("ask-dialog").open) return { ok: false };
    if (message || body.do === "due") confirming = previous;
    const yes = await ask(newCopy
      ? { title: "Send another copy?", text: "You edited this draft. It now matches a message that may already be on the board.", yes: "Send new copy", no: "Keep draft" }
      : { title: "Send this change again?", text: "Runthrough lost the answer. If this change is already on the board, sending it again can make a second copy.", yes: "Send again", no: "Go back" });
    if (confirming === previous) confirming = null;
    const waiting = message ? messages.pending.includes(previous) : unanswered.get(form) === previous;
    if (!yes || !waiting || sending.has(form)) return { ok: false };
  }
  if (!stillChosen()) return { ok: false };
  // Keep the number for an unchanged retry. An explicitly requested new copy needs its own receipt.
  const id = sameServer && !previous.uncertain && !newCopy ? previous.id : crypto.randomUUID();
  if (retry) body = previous.body; // The server recognizes the exact request, including the old task number.
  const action = { id, server: view.serverId, me: view.me, body, retry: Boolean(retry) };
  const writer = messages;
  if (message) action.sending = true;
  if (message && previous?.id === id && (previous.ask || previous.replacesMissing)) action.replacesMissing = true;
  const buttons = form.querySelectorAll("button"), place = document.activeElement;
  buttons.forEach((button) => { button.disabled = true; });
  $(noticeId(problemId, body))?.remove();
  $(problemId).hidden = true;
  turn++;
  const mine = turn;
  if (sending.size) asksAgain = true; // Neither answer alone has to include the other form's change.
  sending.add(form);
  remember(form, action); // Also if the person reloads while a save is still on its way.
  drawChecked();
  const answer = await request(body, "/api/team", action);
  if (message) action.sending = false;
  sending.delete(form);
  buttons.forEach((button) => { button.disabled = false; });
  // Another form can return a board with a new writer while this request is in flight.
  if ((message || body.do === "due") && writer !== messages) {
    asksAgain = true;
    if (!sending.size) returned = false;
    drawChecked();
    drawMessageStatus();
    plan();
    return answer;
  }
  if (["NO_REPLY", "MAYBE_SAVED", "UNKNOWN_ACTION"].includes(answer.code)) {
    action.ask = answer.code !== "NO_REPLY";
    action.uncertain = answer.code === "MAYBE_SAVED";
    if (message) saveMessage();
    else remember(form, action);
    asksAgain = true;
  } else if (message) {
    // A later acceptance or refusal settles only the number that went out with it.
    finishMessage(messages, id);
    if (action.replacesMissing && !answer.ok) messages.older = true;
    if (answer.ok) sent(action);
    else saveMessage();
  } else remember(form, null);
  drawChecked();
  if (document.activeElement === document.body && form.contains(place)) place.focus({ preventScroll: true }); // A button that is off loses the keyboard.
  if (!answer.ok) {
    const waiting = message && messages.pending.includes(action);
    const words = waiting ? messageWarning(action, answer.problem) : answer.problem + (message && stillWaiting() ? EARLIER : "");
    showRefusal(problemId, body, words, visit === taskVisit);
    // A refusal can mean the recipient left. Refresh the choices even if the server gave no code.
    asksAgain ||= returned || answer.code === "DEADLINE_CHANGED" || answer.code === "WRITER_CHANGED" || message || form === $("task-form");
  } else if (answer.stale) {
    // The answer confirms the change only. Keep the last real board and ask for a new one without repeating the change.
    savedSinceCheck = true;
    problem = "";
    asksAgain = true;
    draw();
  } else if (mine === turn) use(answer);
  if (!sending.size) returned = false;
  plan(); // Last, because a new check would make this answer an old one.
  return answer;
}

// ---------- Drawing ----------

function draw() {
  const team = view?.team;
  const hasTasks = Boolean(team?.tasks.length);
  const isMember = Boolean(view?.me);
  const field = document.activeElement;
  const editing = field?.closest("#plan-form, #join-form, #say-form, #due-form");
  const box = editing && field.getBoundingClientRect();
  const wasVisible = box && box.bottom > 0 && box.top < innerHeight;
  const writerChanged = isLive && view && editing && editing !== $("join-form") && draftAuthor !== (view.me || "");
  const chatOpen = currentView() === "plan" && !$("team-messages").hidden && (editing === $("say-form") || $("say-text").value);
  if (isLive && view) selectDraft(view.me || "");
  // A plan can arrive between typing and Copy. Don't close the editor when focus moves to a button.
  if (hasTasks && currentView() === "plan" && isMember && (editing === $("plan-form") || ($("plan-fold").open && $("plan-text").value))) stayOnPlan();
  setTasks(hasTasks || !view); // Until the first answer, the address decides.
  $("team-tools").hidden = !isLive || !hasTasks; // The first steps have the same buttons.
  $("team-problem").hidden = !problem && !savedSinceCheck;
  const warning = savedSinceCheck ? `Saved. This board still shows the last check. ${problem}`.trim()
    : problem && view ? `The last check failed, so this board can be old. ${problem}` : problem;
  setText("team-problem", warning);
  $("team-empty").hidden = !view?.empty;
  if (isLive) drawFolder(view?.repository, view?.folder);
  const name = team?.name || view?.repository?.split("/").at(-1) || "";
  $("team-name").textContent = name || "Your team";
  nameProject("team", name);
  $("team-footer").textContent = isLive ? whoReads(view ?? {}) : "This is an example. The page sends nothing.";
  // A screen reader reads this with the field, also when it is hidden. So it has words only when they are true.
  $("plan-public").textContent = view?.isPublic ? "Your repository is public, so everyone can read the plan. Leave out passwords and private data." : "";
  $("plan-public").hidden = !view?.isPublic;

  // Both editors stay mounted. Moving a focused field can commit a partially typed word.
  $("team-join").hidden = !view || isMember;
  $("join-form").hidden = isMember;
  $("team-start").hidden = !view || hasTasks;
  $("team-joined").hidden = !isLive || !team?.people.length;
  $("team-plan").hidden = !hasTasks;
  $("team-build").hidden = !team?.people.length;
  $("team-alone").textContent = !hasTasks ? "Each person has a lane. The tasks come with the plan." : isLive ? aloneNote(view) : "";
  $("team-invite").hidden = !isMember;
  $("team-messages").hidden = !chatOpen && !(currentView() === "build" && (hasTasks || isMember)) && (hasTasks || !team?.messages.length);
  $("team-line").hidden = !isLive || (!view && Boolean(problem));
  $("say-form").hidden = !isLive || !isMember;
  drawDemoLink();
  drawSteps(team, hasTasks, isMember);
  drawInvite(hasTasks, isMember);

  if (team) drawTeam(team, hasTasks);
  // Keep the old board for reference, but do not suggest merges from it.
  $("team-merge").hidden = !team || Boolean(problem) || savedSinceCheck || !$("merge-list").childElementCount;
  drawNow();
  drawChecked();
  drawTaskDialog();
  if ((writerChanged || wasVisible) && (document.activeElement === field || document.activeElement === document.body)) {
    const after = field.getBoundingClientRect();
    if (writerChanged || !after.height || field.disabled) $("team-verdict").focus();
    else if (after.bottom <= 0 || after.top >= innerHeight) field.scrollIntoView({ block: "nearest" });
  }
}

/** The steps before there is a plan. A step that must wait shows only what it is for. */
function drawSteps(team, hasTasks, isMember) {
  const me = view?.me ?? "";
  // Without an address on GitHub there is no invitation, so the next step is the plan.
  const isAlone = (team?.people.length ?? 0) < 2 && (!isLive || Boolean(repositoryName(view?.repository)));
  setText("step-join-title", me ? `You are in the team as ${me}` : "Join the team");
  $("step-join").hidden = !isMember;
  $("step-outline").hidden = isMember;
  $("start-heading").textContent = isMember ? "Team setup" : "After you join";
  for (const id of ["start-connect", "invite-place"]) $(id).hidden = !isMember;
  $("team-start").classList.toggle("before-join", !isMember);
  $("copy-invite").classList.toggle("primary", !isLive || hasTasks);
  $("copy-invite").hidden = isLive && !hasTasks && isAlone; // The large button at the top does the same.
  $("copy-plan").classList.toggle("primary", isLive && !hasTasks && !isAlone);
  drawPlanForm(team, isMember, hasTasks, isAlone);
}

/** The draft is private to this tab. A new team plan is not a receipt for it. */
function drawPlanForm(team, isMember, hasTasks, isAlone) {
  if (!isLive) {
    if ($("plan-form").parentElement !== $("setup-plan")) $("setup-plan").append($("plan-form"));
    return;
  }
  const fold = $("plan-fold"), hasDraft = Boolean($("plan-text").value);
  const editing = $("plan-form").contains(document.activeElement);
  const storageWarning = unreadDrafts.has(planKey()) || memoryOnly(planKey());
  const inProgress = hasTasks && team.tasks.some((task) => task.state === "doing");
  // A copied draft can be out of date. Leave a manually selected copy and its selection in place.
  if ($("plan-status").textContent && (lastPlan !== team?.planned || (inProgress && !$("copy-plan").disabled))) {
    setText("plan-status", "The team plan changed. Check it before you use this draft.");
  }
  lastPlan = team?.planned;
  const mode = hasTasks ? "shared" : isAlone ? "early" : "ready";
  if (fold.dataset.mode !== mode) {
    const onSummary = document.activeElement === $("plan-summary");
    fold.open = mode === "ready" || editing || hasDraft || storageWarning;
    fold.dataset.mode = mode;
    if (onSummary && mode === "ready" && isMember) $("plan-text").focus();
  }
  const showEditor = isMember && (!inProgress || hasDraft || editing || storageWarning);
  $("plan-work").hidden = !view || (hasTasks && !showEditor);
  $("plan-work").classList.toggle("has-plan", hasTasks);
  $("step-plan").hidden = !isMember || (hasTasks && !showEditor);
  $("plan-intro").hidden = $("step-build").hidden = hasTasks;
  fold.hidden = !showEditor;
  drawDraftLabel();
  const note = inProgress ? "Work has started. You can copy a new plan when the team finishes or puts back all active tasks."
    : hasTasks && nobodyStarted(team) ? "Your team has a plan. A new one can replace it until someone starts work."
    : hasTasks ? "No tasks are in progress. A new plan replaces the tasks on the board. Check that everyone has saved their work first."
    : isMember ? aloneNote(view) : "";
  if ($("plan-note").textContent !== note) $("plan-note").textContent = note; // A screen reader says it only when it changes.
  $("copy-plan").disabled = inProgress;
}

/** The invitation moves too: from the first step to its own dialog, or to the setup of the website. */
function drawInvite(hasTasks, isMember) {
  const place = !isLive ? $("setup-invite") : hasTasks ? $("invite-dialog") : $("invite-place");
  if (!hasTasks || !isMember) $("invite-dialog").close();
  if ($("invite").parentElement !== place) {
    const hadFocus = $("invite").contains(document.activeElement);
    place.append($("invite"));
    clearInvite();
    if (hadFocus) $("team-invite").focus();
  }
  const repository = repositoryName(view?.repository);
  const address = commandAddress();
  const canInvite = !isLive || Boolean(repository && address && !isCommit(address));
  $("invite-actions").hidden = !isMember || !canInvite;
  $("invite-access").hidden = !isLive;
  if (repository) $("invite-access").href = accessPage(repository);
  $("invite-note").hidden = !isMember;
  $("invite-note").textContent = !isLive ? "Your friends open the link in it. The page shows them each step."
    : !repository ? "Runthrough cannot make an invitation, because this project has no address on GitHub."
    : canInvite ? `${versionNote(address)} The invitation gives no access by itself. The repository owner gives each teammate access on GitHub.`
    : "Choose a release with your team before inviting people. Run setup and reopen this page.";
}

function clearInvite() {
  $("invite-status").textContent = "";
  $("join-status").textContent = "";
  $("invite-copy").hidden = true;
  $("invite-copy").value = "";
}

function clearPlanStatus() {
  copyAttempt++;
  $("plan-problem").textContent = "";
  $("plan-status").textContent = "";
  $("plan-copy").hidden = true;
  $("plan-copy").value = "";
}

function drawTeam(team, hasTasks) {
  // Not on every check: a new board would close a menu or lose a selection of text.
  const { checkedAt, ...rest } = view;
  if (currentView() !== "build") newFrom = null;
  if (newFrom === null || lastRead() < newFrom) newFrom = lastRead(); // It only falls when another team has this address.
  const { messages, ...board } = team, colours = [...everyone(view).colours];
  const now = JSON.stringify([{ ...rest, team: board }, colours]);
  const nowMessages = JSON.stringify([messages, view.me, colours, showAll, newFrom]);
  // A team can disappear and return unchanged. Apply its restored draft before using the cached board.
  if (now === drawn && nowMessages === drawnMessages && draftTo === null) return;
  if (now !== drawn) {
    $("team-progress").textContent = hasTasks ? progress(team) : "";
    $("team-meter").hidden = !hasTasks;
    if (hasTasks) {
      $("team-meter").max = team.tasks.length;
      $("team-meter").value = team.tasks.filter((task) => task.state === "done").length;
    }
    drawBoard(view, openTaskDialog);
    drawMerge(view);
    drawPlan(view, openTaskDialog);
    drawPeople(view);
  }
  if (nowMessages !== drawnMessages) {
    drawMessages(view, { showAll, newFrom });
    if (isLive) watchMessages();
  }
  drawn = now;
  drawnMessages = nowMessages;
  const wanted = chosenRecipient(), receivers = [["", "Everyone"], [DECISION, "Decision for all"], ...team.people.filter(({ name }) => name !== view.me).map(({ name }) => [name, name])];
  if (wanted === CHOOSE) receivers.unshift([CHOOSE, "Choose who gets this"]);
  else if (!receivers.some(([value]) => value === wanted)) receivers.push([wanted, `${wanted} (left)`]);
  fillSelect($("say-to"), receivers);
  $("say-to").value = wanted;
  draftTo = null;
}

const newest = () => view.team?.messages.at(-1) ?? { number: 0, at: 0 };
const readKey = () => `runthrough:read:${project}:${view.me}`;

/** The last message that this person saw on this page. Their AI keeps its own count, so it still gets each message. */
function lastRead() {
  const [number, at] = isLive ? (readText(storage, readKey()) ?? "0 0").split(" ").map(Number) : [0];
  const last = newest(), same = view.team?.messages.find((message) => message.number === number);
  if (same ? same.at !== at : last.at > at) return 0; // Another team has this address now, and its numbers begin again.
  return Math.min(number, last.number); // Another tab can know more messages.
}

const unseen = () => unread(view, lastRead()).filter(({ number, at }) => !onScreen.has(`${number} ${at}`));

/** A message counts when its end was on the screen, also a very long one. One that arrives above or below the screen stays new. */
const watch = isLive && new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) if (isIntersecting) onScreen.add(target.dataset.message);
  const [first] = unseen();
  const last = first ? view.team.messages.findLast(({ number }) => number < first.number) : newest(); // After a reload, only what comes after the last message without a gap is new.
  if (last?.number > lastRead()) writeText(storage, readKey(), `${last.number} ${last.at}`);
  drawNow();
});

function watchMessages() {
  watch.disconnect();
  $("messages").querySelectorAll("[data-message]").forEach((end) => watch.observe(end));
}

// Keep drafts in this tab. Wait until the board tells us which person's plan to open.
const draftKey = (id) => `runthrough:draft:${project}:${id}`;
let draftAuthor, lastPlan, copyAttempt = 0;
const planKey = () => draftKey("plan-text:" + draftAuthor);
const UNREAD = Symbol("unread draft");
const unreadDrafts = new Map(); // New notes only. A failed read must never turn into permission to overwrite a draft.

function selectDraft(name) {
  if (draftAuthor === name) return;
  draftAuthor = name;
  recoverMessage();
  clearPlanStatus();
  // A draft from an earlier version has no owner. Don't attach it to the next person who joins.
  const key = planKey();
  const draft = name && (unreadDrafts.get(key) ?? readText(tabStorage, key, UNREAD));
  if (draft === UNREAD) unreadDrafts.set(key, "");
  $("plan-text").value = draft === UNREAD ? "" : draft || "";
  drawDraftStorage();
  delete $("plan-fold").dataset.mode;
}

function drawDraftLabel() {
  const written = Boolean($("plan-text").value);
  $("discard-plan").hidden = !written;
  setText("plan-summary", written ? "Your local draft" : $("plan-fold").dataset.mode === "shared" ? "Give another plan" : "Write it now");
}

function drawDraftStorage() {
  if (unreadDrafts.has(planKey())) {
    setText("plan-storage", "This browser could not read your draft. Any saved copy is unchanged. Copy new text before you reload.");
    return;
  }
  const value = $("plan-text").value, saved = !memoryOnly(planKey());
  setText("plan-storage", saved ? (value ? "Draft saved in this tab. Nothing was sent." : "")
    : value ? "This browser could not save your draft. A reload will lose your latest changes."
    : "This browser could not clear its saved copy. It may return after a reload.");
}

function editPlanDraft() {
  clearPlanStatus();
  if (!isLive || !draftAuthor) return;
  if (unreadDrafts.has(planKey())) unreadDrafts.set(planKey(), $("plan-text").value);
  else writeText(tabStorage, planKey(), $("plan-text").value);
  drawDraftStorage();
  drawDraftLabel();
}

async function discardPlanDraft() {
  const author = draftAuthor, text = $("plan-text").value;
  const note = unreadDrafts.has(planKey()) ? "This removes only the new text on this page. Any saved copy stays in this tab."
    : "This removes your draft from this tab. The team plan stays the same.";
  if (!text || !await ask({ title: "Discard your local draft?", text: note, yes: "Discard draft", no: "Keep draft" })) return;
  if (author !== draftAuthor || text !== $("plan-text").value) return;
  $("plan-text").value = "";
  editPlanDraft();
  $("plan-text").focus();
}

const chosenRecipient = () => draftTo ?? ($("say-to").selectedIndex < 0 && $("say-to").options.length ? CHOOSE : $("say-to").value);
const canReceive = to => to === "" || to === DECISION || view.team.people.some(person => person.name === to && to !== view.me);
const sameDraft = body => matchesDraft(body, $("say-text").value, chosenRecipient());
const stillWaiting = () => messages.older || messages.pending.length > 0;
const EARLIER = " An earlier message is still unconfirmed. Check the board.";

const waitingForDraft = () => messages.pending.some(action => !action.edited && sameDraft(action.body));
const UNCONFIRMED = " This draft is still unconfirmed.";
const UNSENT = " This draft has not been sent.";

function messageWarning({ body, decision, edited }, problem = UNSURE) {
  if (!edited && sameDraft(body)) return problem;
  const earlier = decision ? "Your earlier decision" : "Your earlier message";
  const draft = waitingForDraft() ? UNCONFIRMED : $("say-text").value ? UNSENT : "";
  return earlier + " may already be saved." + draft + " Check the board before you resend.";
}

/** The person may already be writing a different message when the answer arrives. */
function sent({ body, decision, edited }) {
  const current = !edited && sameDraft(body);
  if (current) {
    $("say-text").value = "";
    if (body.decision) $("say-to").value = ""; // The next message is mostly not a decision.
  }
  fitFields();
  saveMessage(current);
  const earlier = decision ? "Sent the earlier decision." : "Sent the earlier message.";
  const done = current ? (body.task ? `Sent, about ${body.task}.` : "Sent.") : earlier;
  const waiting = waitingForDraft();
  const next = waiting ? UNCONFIRMED : !current && $("say-text").value ? UNSENT : "";
  const check = waiting ? " Check the board." : stillWaiting() ? EARLIER : "";
  $("say-status").textContent = done + (decision ? " Each AI sees this decision when it starts a task." : "") + next + check;
}

/** Keeps the choice of the user, if it is still there. */
function fillSelect(select, options) {
  const { value } = select;
  select.replaceChildren(...options.map(([key, text]) => make("option", { value: key, text })));
  select.value = options.some(([key]) => key === value) ? value : options[0]?.[0] ?? "";
}

/** One sentence, one button, and the marble of this person. */
function drawNow() {
  const { title, hint = "", act = "", button = "", to = "" } = whatNext();
  const task = !problem && !savedSinceCheck && view?.team?.tasks.find(({ id }) => id === view.next);
  $("team-context").textContent = !isLive ? `Example · ${view.me}’s view`
    : task ? `${view.me} · ${task.id} · ${task.state === "doing" ? "In progress" : "Next task"}`
    : view?.me || "";
  $("top").classList.toggle("team-stale", Boolean(problem || savedSinceCheck));
  if ($("team-act").dataset.act !== act) $("team-copied").textContent = "";
  $("team-verdict").closest(".band-in").classList.toggle("is-loading", isLive && !view && !problem);
  $("team-verdict").textContent = title;
  $("team-hint").textContent = hint;
  $("team-act").textContent = button;
  Object.assign($("team-act").dataset, { act, to });
  $("team-act").hidden = !act;
  $("team-act").classList.toggle("primary", act !== "stopped"); // Work that goes well needs no button.
  $("team-use").hidden = isLive;
  $("team-bell").hidden = act !== "write" || !canNotify() || Notification.permission !== "default"; // Only for a person who waits.
  const news = isLive && view ? unseen().length : 0;
  $("team-unread").hidden = !news;
  $("team-unread").textContent = count(news, "new message", "new messages");
  // “My AI stopped” is the rare thing, so the messages come first there, also for the keyboard.
  const [first, second] = act === "stopped" ? ["team-unread", "team-act"] : ["team-act", "team-unread"];
  if ($(first).compareDocumentPosition($(second)) & Node.DOCUMENT_POSITION_PRECEDING) keepFocus(() => $(second).before($(first)));
  if (isLive && view) tellNews(title, news);

  const team = view?.team;
  const isIn = Boolean(team?.tasks.length) && isAllMerged(team, view.merged);
  $("top").classList.toggle("team-ready", isIn);
  const face = [team && view.me ? everyone(view).colours.get(view.me) : 0, isIn ? "happy" : team?.tasks.length && view.me ? moodOf(view, view.me) : "awake"];
  if ($("team-face").dataset.now === String(face)) return;
  $("team-face").dataset.now = face;
  $("team-face").replaceChildren(marble(...face));
}

function whatNext() {
  if (!isLive) return { title: "Ana is building the dry soil alert", hint: "Ben needs her alert before he can connect the sensor. Open a task to see the files and what counts as done." };
  if (boardVersion.problem) return { title: "Reopen the board", hint: "Check the release with your team first." };
  if (savedSinceCheck) return { title: "Your change is saved", hint: "Check the board to see the latest work.", act: "check", button: "Check again" };
  if (problem && view) return { title: "This board may be out of date", hint: "Check again before you start or merge work.", act: "check", button: "Check again" };
  if (view) {
    const next = nextThing(view, Date.now());
    if (next.act === "invite" && $("invite-actions").hidden) return { title: "Choose a team release", hint: $("invite-note").textContent };
    return next;
  }
  if (problem) return { title: "The board did not load", hint: "", act: "check", button: "Check again" };
  return { title: "Build together", hint: "Reading the team’s board…" };
}

function drawChecked() {
  if (!isLive) return;
  $("team-check").disabled = Boolean(boardVersion.problem) || sending.size > 0;
  const stale = problem || savedSinceCheck;
  $("team-line").classList.toggle("stale", Boolean(stale));
  $("team-checked").textContent = isChecking ? "Checking…" : view ? checked(view.checkedAt, Date.now(), stale) : "";
  $("team-checked").title = view ? `Last successful check at ${new Date(view.checkedAt).toLocaleTimeString()}` : "";
  drawDue();
}

// Keep the exact time that filled the editor. The field itself shows minutes only.
let dueEditor;
const dueValue = at => at ? toLocalInput(new Date(at).toISOString()) : "";
const dueKey = () => draftKey("due:" + view.me);
const validTime = at => Number.isSafeInteger(at) && at >= 0 && Number.isFinite(+new Date(at));
const dueTime = at => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "long" });
// The local clock can show 01:30 twice. Keep the original instant until the field changes.
const chosenTime = value => value === dueValue(dueEditor.original) ? dueEditor.original : Date.parse(value);

function keepDue() {
  const value = $("team-due").value;
  const { seen, original } = dueEditor;
  // A missing hour can parse to the existing deadline. Keep the typed value as well.
  const changed = $("due-fold").open && value && (value !== dueValue(seen) || chosenTime(value) !== seen);
  writeText(tabStorage, dueKey(), changed ? JSON.stringify({ seen, original, value }) : "");
}

function readDueEditor(at) {
  dueEditor = { me: view.me, seen: at, original: at };
  $("due-problem").hidden = true;
  $("due-problem").textContent = "";
  $("team-due").value = dueValue(at);
}

function restoreDue(at) {
  readDueEditor(at);
  $("due-fold").open = false;
  let draft;
  try { draft = JSON.parse(readText(tabStorage, dueKey())); } catch { return; }
  if (!validTime(draft?.seen) || !validTime(draft.original) || typeof draft.value !== "string") return;
  $("team-due").value = draft.value;
  if (!$("team-due").value) return readDueEditor(at);
  dueEditor.seen = draft.seen;
  dueEditor.original = draft.original;
  $("due-fold").open = true;
}

/** A check can change the team's time. Only the person at the keyboard can replace an open draft. */
function drawDue() {
  const dueAt = view?.team?.dueAt ?? 0, left = dueWords(view?.team ?? {}, Date.now());
  $("due-form").hidden = !isLive || !view?.me || view.team.tasks.length === 0;
  for (const id of ["due-left", "team-left"]) if ($(id).textContent !== left) $(id).textContent = left;
  $("due-title").textContent = dueAt ? "Change the deadline" : "Set a deadline";
  const mine = Date.parse(app.plan.submission.dueAt) || 0;
  $("due-team").hidden = !isLive || !dueAt || !linkedHere(app.plan.id) || Math.abs(mine - dueAt) < 60_000;
  if ($("due-form").hidden) return;
  if (dueEditor?.me !== view.me) restoreDue(dueAt);
  if (!$("due-fold").open && dueEditor.seen !== dueAt) readDueEditor(dueAt);
  $("due-remove").hidden = !dueEditor.seen;
  const conflict = dueEditor.seen !== dueAt && !savedSinceCheck && !dueEditor.waiting ? dueAt : null;
  const value = $("team-due").value;
  const sameMinute = $("due-fold").open && value && value === dueValue(dueAt) && chosenTime(value) !== dueAt;
  setText("due-zone", sameMinute ? "Your time is " + dueTime(chosenTime(value)) + ". The team has " + dueTime(dueAt) + "." : "");
  if (dueEditor.shown === conflict) return;
  dueEditor.shown = conflict;
  $("due-conflict").hidden = conflict === null;
  if (conflict === null) {
    $("due-current").textContent = "";
    return;
  }
  const time = dueAt ? "The team deadline is now " + dueTime(dueAt) + "." : "The team now has no deadline.";
  $("due-current").textContent = time + " Choose which time to review.";
}

function chooseDue(keep) {
  const draft = $("team-due").value, original = dueEditor.original;
  readDueEditor(view.team.dueAt);
  if (keep) {
    dueEditor.original = original;
    $("team-due").value = draft;
  }
  keepDue();
  drawDue();
  $("team-due").focus();
}

function closeDue() {
  const inside = $("due-form").contains(document.activeElement) || document.activeElement === document.body;
  $("due-fold").open = false;
  keepDue();
  if (inside) $("due-title").focus({ preventScroll: true });
}

async function saveDue(at) {
  const editor = dueEditor, value = $("team-due").value;
  if (editor.waiting) return;
  editor.waiting = true;
  const answer = await send($("due-form"), "due-problem", { do: "due", reviewedBy: editor.me, at, seenDue: editor.seen },
    () => dueEditor === editor && view.me === editor.me && $("due-fold").open && $("team-due").value === value);
  editor.waiting = false;
  if (!answer.ok || editor !== dueEditor || !$("due-fold").open) return drawDue();
  if ($("team-due").value === value) return closeDue();
  // Another time was typed while we waited. Its starting point is our successful save.
  editor.seen = at;
  keepDue();
  drawDue();
}

/**
 * On the first visit, an empty demo starts with the goal and the people of the team. Later a button does it: then somebody may be typing, or the empty demo is a choice, for example after “Delete”.
 * A demo with words can be the example, or from another project that had this address. Only the person knows, so the page asks.
 */
function drawDemoLink() {
  const isDemo = isLive && !["plan", "build"].includes(currentView());
  const isAsking = isDemo && Boolean(view?.team?.tasks.length);
  const blank = newInThisTab() && isUntouched(app.plan);
  const isEmpty = isAsking && blank;
  $("demo-other-plans").hidden = !otherPlans || currentView() !== "demo" || !blank;
  if (isEmpty) emptyDemo = app.plan.id;
  else if (isAsking && app.plan.id === emptyDemo) keepDemo();
  const isStrange = isAsking && !isEmpty && !linkedHere(app.plan.id);
  $("team-demo").hidden = !(isEmpty || isStrange) || currentView() !== "demo";
  $("team-demo-keep").hidden = !isStrange;
  setText("team-demo-text", isStrange ? `Is “${app.plan.name.trim() || "Untitled demo"}” the demo of this team?` : "Start with the goal of this project and one step for each person.");
  setText("team-to-demo", isStrange ? "No, make a new one" : "Plan the demo with this team");
  if (!isDemo || !view || demoWasOpen) return; // After a reload on Demo, the team comes a moment later.
  demoWasOpen = true;
  if (isEmpty && !otherPlans && $("message").hidden && !isWriting()) fillDemo(); // The message can be a problem, or an “Undo” that somebody needs.
}

/** The person is in a field of the demo already, so nothing may change under their hands. */
const isWriting = () => document.activeElement.matches("input, textarea, select");

/** What the team has built, for the prompt of a demo plan. Only for the demo of this team. */
export const builtTasks = () => (isLive && view?.team && linkedHere(app.plan.id) ? view.team.tasks.filter((task) => task.state === "done").map(({ title, owner, done, note }) => ({ title, owner, done, ...(note && { note }) })) : []);

/** Never writes over a demo with words: that one stays in “Your plans”. */
async function planTeamDemo() {
  if (!newInThisTab() || !isUntouched(app.plan)) {
    if (!await readyToLeave()) return;
    newPlan();
  }
  fillDemo();
  $(`title-${app.plan.steps[0].id}`).focus();
}

function fillDemo() {
  const { team } = view;
  const seconds = Math.min(30, Math.floor(app.plan.limitSeconds / team.people.length / 5) * 5); // Also a large team starts within the time.
  const steps = team.people.slice(0, LIMITS.steps).map(({ name }) => createStep({ owner: name, seconds }));
  const remembered = keepDemo();
  const submission = team.dueAt ? { ...app.plan.submission, dueAt: new Date(team.dueAt).toISOString() } : app.plan.submission;
  replacePlan({ ...app.plan, name: team.name.slice(0, LIMITS.shortText), moment: team.goal.slice(0, LIMITS.longText), steps, submission },
    remembered ? "The demo is only on this computer. One person writes it, and sends it to the others with “Share or save”." : null);
}

// ---------- One task ----------

/** `wantsChange` is true after “My AI stopped”. */
function openTaskDialog(id, wantsChange = false) {
  const review = reviewTask(view, id);
  if (!review.task) return;
  // A check or our own save can replace the original button while the task is open.
  const from = document.activeElement, build = `open-${id}`, plan = `plan-${id}`;
  const back = [from.id, build, plan, ...placesNear($(build)), ...placesNear($(plan))];
  taskVisit = { id, review, back, changed: "", missing: "", edits: 0 };
  $("task-to").replaceChildren();
  showRecipientProblem(false);
  $("task-saved").textContent = "";
  work = null;
  looked = {};
  $("task-note").value = "";
  $("task-all").checked = false;
  const note = $(noticeId("task-problem", { task: id }));
  const refused = Boolean(note);
  $("task-problem").hidden = !refused;
  if (refused) {
    $("task-problem").textContent = note.querySelector("span").textContent;
    note.remove();
  }
  $("save-status").textContent = "";
  showSave(false);
  $("task-change").open = wantsChange || refused;
  drawTaskDialog();
  $("task-dialog").showModal();
  fitFields();
}

/** The server looks at the files of this computer only while a person has the task open, and never for the board. */
async function checkWork() {
  const visit = taskVisit, mine = ++looks;
  const { id } = visit;
  const answer = await request(undefined, `/api/work?task=${encodeURIComponent(id)}`);
  if (visit !== taskVisit || mine !== looks || !$("task-dialog").open) return;
  work = answer;
  drawWork();
}

const setText = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; }; // A screen reader says it only when it changes.

function drawWork(focus = document.activeElement) {
  const task = view.team?.tasks.find((item) => item.id === taskVisit?.id);
  const isOpen = task && task.state !== "done";
  const isMyTurn = Boolean(isOpen && task.state === "doing" && task.owner === view.me);
  const isMine = Boolean(isOpen && work?.isMine) || isMyTurn;
  // Known before the answer, so that the answer moves nothing.
  const hasWork = Boolean(isOpen && (task.state === "doing" || task.branch));
  if (!hasWork) showSave(false);
  $("task-save").hidden = !hasWork;
  $("task-ways").hidden = !isMyTurn;
  const { title, about, lines = "", place = "" } = !hasWork ? { title: "", about: "" } : isMine ? savedWords(work, task.id) : theirWork(work, task);
  const isUnsaved = Boolean(work?.ok && !(isMine ? work.isSafe : work.isThere));
  $("task-save").classList.toggle("is-unsaved", isUnsaved);
  $("save-show").classList.toggle("primary", isUnsaved && $("save-more").hidden);
  $("save-show").disabled = !work;
  setText("save-show", $("save-more").hidden ? isUnsaved || !work ? "Show how" : "Read more" : "Back");
  if ($("save-lines").textContent !== lines) $("save-status").textContent = "";
  setText("save-title", title);
  setText("save-about", about);
  setText("save-lines", lines);
  setText("save-place", place);
  $("save-box").hidden = !lines;
  keepTaskFocus(focus);
}

/** A check can hide or turn off the control with the keyboard. `from` is that control. A person who can go on is never moved. */
function keepTaskFocus(from) {
  const dialog = $("task-dialog"), now = document.activeElement;
  const canUse = (item) => item.checkVisibility() && !item.disabled;
  if (!dialog.open || !dialog.contains(from) || canUse(from) || (canUse(now) && ![dialog, document.body].includes(now))) return;
  [$("task-review"), $("task-to"), dialog.querySelector(".close")].find(canUse).focus();
}

/** The rest of the window goes away in the meantime: a later answer can then move no button under a finger. */
function showSave(isShown) {
  $("save-more").hidden = !isShown;
  for (const id of ["task-facts", "task-change"]) $(id).classList.toggle("is-away", isShown);
}

function markRecipient(invalid) {
  const to = $("task-to");
  if (invalid) to.setAttribute("aria-invalid", "true");
  else to.removeAttribute("aria-invalid");
  to.setAttribute("aria-describedby", invalid ? "task-problem" : "task-target");
}

// Put this error by the field. On a short screen the actions can be a full page below it.
function showRecipientProblem(invalid) {
  const to = $("task-to"), problem = $("task-problem");
  markRecipient(invalid);
  if (invalid) to.after(problem);
  else if (to.nextElementSibling === problem) $("task-review").before(problem);
}

// The native select can cut off a name. Show the full destination beside the final action.
function showTaskTarget() {
  const to = $("task-to"), target = $("task-target");
  const active = !to.disabled && to.value && !$("task-hand").hidden;
  target.hidden = !active;
  const action = $("task-all").checked && !$("task-rest").hidden ? "Give these tasks" : `Give ${taskVisit.id}`;
  setText("task-target", active ? `${action} to ${to.value}` : "");
}

/** A board check can change one task without changing the rest of the window. */
function drawTaskDialog() {
  if (!taskVisit) return;
  const visit = taskVisit, { id, review } = visit;
  const now = reviewTask(view, id), { task } = now;
  const to = $("task-to"), all = $("task-all"), focus = document.activeElement;
  const changed = taskChange(review, now, all.checked);
  const otherPerson = now.me !== review.me;
  if (changed) {
    visit.changed = changed;
    all.checked = false;
    if (!task || task.owner !== review.task.owner || review.planned !== now.planned || otherPerson) to.value = "";
  }
  // A new task for the same owner is relevant only after the person chooses the whole list.
  if (!visit.changed && !all.checked) review.rest = now.rest;

  const canChange = isLive && Boolean(view.me) && !otherPerson && Boolean(task);
  const state = task?.state;
  // A group can contain 40 tasks. Keep the full list by Review, out of the sticky notice.
  setText("task-changed", visit.changed.length > 76 ? "The task list changed. Check the details below." : visit.changed);
  $("task-changed").hidden = !visit.changed;
  setText("task-title", task ? `${id}: ${task.title}` : `${id} was removed`);
  const face = $("task-face");
  face.hidden = !task;
  if (task) face.replaceChildren(marble(everyone(view).colours.get(task.owner)));
  // Only rebuild facts that changed. A person can have a file name selected.
  const facts = task ? JSON.stringify([task, view.team.tasks.map(({ id, title, owner }) => [id, title, owner])]) : "";
  if ($("task-facts").dataset.now !== facts) $("task-facts").replaceChildren(...(task ? taskFacts(view.team, task) : []));
  $("task-facts").dataset.now = facts;
  const why = {
    todo: "Nobody works on it now, so another person can take it.",
    doing: task?.owner === view.me ? "" : "If the work stopped, for example because an AI has no usage left, give it to another person or put it back. The branch does not change.",
    done: "Open it again when its check failed.",
  }[state];
  const stale = problem || savedSinceCheck;
  const hint = stale ? "This task may have changed. Check the board again before you decide."
    : visit.changed ? "Check the changes below before you decide." : canChange ? why : "";
  const owner = task?.owner || "Unassigned";
  const label = stale ? `Owner at the last check · ${owner}` : owner;
  setText("task-about", task ? `${label}. ${stateOf(view, task, Date.now()).text}. ${hint}`.trim() : "");
  $("task-change").hidden = !isLive || (!canChange && !visit.changed);
  const folded = state === "doing" && task.owner === view.me && !visit.changed;
  $("task-change-title").hidden = !folded;
  if (!folded) $("task-change").open = true;
  if (!isLive) return;

  const others = canChange ? view.team.people.filter(({ name }) => name !== task.owner).map(({ name }) => [name, name]) : [];
  if (to.value && !others.some(([name]) => name === to.value)) visit.missing = to.value;
  const options = JSON.stringify(others);
  if (to.dataset.options !== options || !to.options.length) {
    fillSelect(to, [["", "Choose a teammate"], ...others]);
    to.dataset.options = options;
  }
  const blocked = Boolean(visit.changed);
  const canGive = canChange && state !== "done" && others.length > 0;
  if (blocked || !canGive) showRecipientProblem(false);
  else if (visit.missing) markRecipient(true); // The line stays where the person is, until they try to send.
  $("task-hand").hidden = $("task-give").hidden = !canGive;
  $("way-give").hidden = !canGive;
  $("task-rest").hidden = !now.rest.length;
  setText("task-others", task ? `Also give the other open ${now.rest.length === 1 ? "task" : "tasks"} of ${task.owner}: ${list(now.rest.map(item => item.id))}` : "");
  to.disabled = all.disabled = blocked;
  const isAll = all.checked && now.rest.length > 0;
  setText("task-give", isAll ? "Give them" : "Give it");
  showTaskTarget();
  $("task-why").hidden = otherPerson || (!$("task-note").value && (!canChange || state === "todo" && !(isAll && now.rest.some(item => item.state === "doing"))));
  $("task-note").readOnly = !canChange;
  $("task-actions").hidden = blocked || !canChange;
  $("task-release").hidden = state !== "doing";
  $("task-reopen").hidden = state !== "done";
  $("task-remove").hidden = state !== "todo";
  $("task-review").hidden = !blocked || !canChange;
  if (blocked || visit.missing) {
    const missing = visit.missing ? `${visit.missing} is no longer available. Choose another teammate.` : "";
    setText("task-problem", [visit.changed, missing].filter(Boolean).join(" "));
    $("task-problem").hidden = false;
  }

  // A previous file check is no evidence about a different task or a fresh start of the same task.
  const signature = JSON.stringify([now.me, now.planned, task]);
  if (visit.workFor !== signature) {
    visit.workFor = signature;
    work = null;
    looks++;
    showSave(false);
  }
  if (!canChange) {
    $("task-save").hidden = $("task-ways").hidden = true;
    return keepTaskFocus(focus);
  }
  drawWork(focus);
  if (state === "done" || (signature === looked.task && Date.now() - looked.at < 30_000)) return;
  looked = { task: signature, at: Date.now() };
  checkWork();
}

/** Review the version now on screen. Reviewing never submits a change. */
function reviewChanges() {
  const visit = taskVisit;
  if (!visit?.changed || !view.me || visit.review.me !== view.me) return;
  const review = reviewTask(view, visit.id);
  if (!review.task) return;
  visit.review = review;
  visit.changed = "";
  visit.edits++;
  $("task-all").checked = false;
  $("task-problem").hidden = true;
  $("task-saved").textContent = "";
  drawTaskDialog();
  // Start at the facts that changed, before the decision at the bottom.
  $("task-dialog").scrollTop = 0;
  $("task-title").focus({ preventScroll: true });
}

async function changeTask(event) {
  event.preventDefault();
  // Enter can submit a hidden first button. It must never silently become some other action.
  const button = event.submitter, visit = taskVisit;
  if (!button?.checkVisibility() || button.disabled || !visit || visit.changed || !view.me) return;
  const action = button.value, task = visit.id, { review, edits } = visit;
  const to = $("task-to").value, all = $("task-all").checked, note = $("task-note").value;
  if (action === "hand" && !to) {
    showRecipientProblem(true);
    if (!visit.missing) showRefusal("task-problem", { task }, "Choose a teammate.");
    $("task-to").focus();
    $("task-to").parentElement.scrollIntoView({ block: "center", behavior: "instant" });
    return;
  }
  if (!visit.missing) showRecipientProblem(false);
  // The task can change behind a question. Its button is then gone when the question closes.
  const agrees = async (question) => {
    const yes = await ask(question);
    keepTaskFocus(button);
    return yes;
  };
  const current = () => taskVisit === visit && $("task-dialog").open && !visit.changed && visit.edits === edits
    && (action !== "hand" || (!visit.missing && $("task-to").value === to));
  const body = taskRequest(review, action, { to, all, note });
  const { branch } = review.task;
  if (action === "remove" && !await agrees({ title: `Remove ${task}?`, text: `The task goes away for the whole team.${branch ? ` Its work stays on GitHub, on the branch ${branch}, only if somebody pushed it. A new task starts without that work.` : ""}`, yes: "Remove it", no: "Keep it" })) return;
  const isOpen = branch && !(work?.ok && (work.isSafe || !work.isMine));
  const others = body.allOpen && review.rest.some(other => other.branch) ? ` Runthrough looked only at the work on ${task}. Of the other tasks, the next person gets only the work that is on GitHub.` : "";
  if (["hand", "release"].includes(action) && (isOpen || others)
    && !await agrees({ title: "Go on without saving?", text: !isOpen ? others.trim() : work?.ok ? `Work in this folder is not on GitHub. The next person does not get it.${others}` : "Runthrough does not know if the work is on GitHub. The next person gets only the work that is there.", yes: "Go on", no: "Go back" })) return;
  if (!current()) return;
  const { ok } = await send($("task-form"), "task-problem", body, current);
  if (taskVisit !== visit || !$("task-dialog").open) return;
  if (ok) {
    if (edits === visit.edits) return $("task-dialog").close();
    setText("task-saved", "Your earlier change was saved. Your new edits have not been sent.");
  }
  if ($("save-more").hidden) return;
  const focus = document.activeElement;
  showSave(false);
  drawWork(focus);
  $("task-problem").scrollIntoView({ block: "nearest" });
}

// ---------- Buttons and forms ----------

let setupVisit = 0, sendRequest = 0;

/** A person can close and reopen a dialog, change projects or join under a different name before a copy finishes. */
function copyContext(status) {
  sendRequest++; // A new copy takes priority over the fallback from an earlier share menu.
  const visit = setupVisit, dialog = status.closest("dialog"), me = view?.me, repository = view?.repository;
  const task = taskVisit, action = $("team-act").dataset.act;
  return () => visit === setupVisit && (!dialog || dialog.open) && status.closest("dialog") === dialog &&
    (status !== $("team-copied") || action === $("team-act").dataset.act) &&
    (dialog !== $("task-dialog") || task === taskVisit) &&
    view?.me === me && view?.repository === repository;
}

function copy(text, status, source, done = "Copied.") {
  const here = copyContext(status);
  return copyText(text, status, source ? done : `Copied: “${text}”`, {
    current: () => here() && (!source || source.textContent === text),
    blocked() {
      if (!source) {
        status.textContent = `This browser blocked the copy. Write this to your AI: “${text}”`;
        return;
      }
      if (!source.getClientRects().length) return;
      status.textContent = BLOCKED;
      getSelection().selectAllChildren(source);
      source.scrollIntoView({ block: "nearest" });
    },
  });
}

/** Show a text box for a manual copy only while the person is still here. */
function copyHidden(text, status, box, next, current = copyContext(status), changed) {
  const dialog = box.closest("dialog");
  return copyText(text, status, `Copied. ${next}`, {
    current: () => current() && box.closest("dialog") === dialog, changed,
    blocked() {
      if (!status.getClientRects().length) return;
      box.value = text;
      box.hidden = false;
      status.textContent = `${BLOCKED} ${next}`; // This can add several lines above the box on a phone.
      box.select();
      box.scrollIntoView({ block: "nearest" });
    },
  });
}

/** The page has no AI, so it gives the plan to the person as one text. It sends nothing, and keeps only the draft of this tab. */
async function copyPlan(event) {
  event.preventDefault();
  if ($("copy-plan").disabled || (isLive && !draftAuthor)) return;
  clearPlanStatus();
  const plan = $("plan-text").value.trim();
  if (!plan || plan.length > PLAN_LETTERS) {
    // The field takes a longer text, because a browser would cut off the end and say nothing.
    $("plan-problem").textContent = plan
      ? `Your plan has ${plan.length.toLocaleString("en")} letters. The most is ${PLAN_LETTERS.toLocaleString("en")}. Make it shorter.`
      : "Paste your plan first.";
    $("plan-text").focus();
    return;
  }
  const attempt = copyAttempt, number = view.team?.planned, place = currentView(), status = $("plan-status");
  const here = copyContext(status);
  const current = () => attempt === copyAttempt && (isLive || here()) && place === currentView() && number === view.team?.planned && !$("copy-plan").disabled;
  await copyHidden(planWords(plan), status, $("plan-copy"), GIVE, current, copied => {
    if (attempt !== copyAttempt || !isLive) return;
    $("plan-status").textContent = copied ? "Copied your earlier draft. Check the current team plan before you use it."
      : "The browser blocked the copy. Check the current team plan before you try again.";
  });
}

// ---------- The invitation ----------

/** On the website, the visitor writes the repository. This page keeps it only in the field. */
function drawRepository() {
  if (isLive) return;
  const repository = repositoryName($("setup-repository").value);
  const address = commandAddress();
  const note = $("setup-release-note");
  note.textContent = address ? versionNote(address) : "Use an exact release tag, such as v0.5.0-alpha.2.";
  note.className = address ? "hint" : "form-problem";
  if (address) $("setup-release").removeAttribute("aria-invalid");
  else $("setup-release").setAttribute("aria-invalid", "true");
  for (const id of ["copy-join", "copy-invite", "copy-invite-link"]) $(id).disabled = !address;
  $("setup-join").textContent = address ? joinCommand(repository || "owner/name", address) : "";
  drawFolder(repository);
  $("setup-new").hidden = Boolean(repository);
  $("setup-access").hidden = !repository;
  $("setup-steps").hidden = !repository || !address;
  $("setup-steps").removeAttribute("href");
  if (!repository) return;
  $("setup-access").href = accessPage(repository);
  if (address) $("setup-steps").href = joinPage(repository, address);
}

function showRepositoryProblem(text) {
  $("setup-repository-problem").textContent = text;
  if (text) $("setup-repository").setAttribute("aria-invalid", "true");
  else $("setup-repository").removeAttribute("aria-invalid");
}

/** The sentence comes when the visitor leaves the field, because a half typed name is not a mistake. */
function checkRepository() {
  try {
    showRepositoryProblem("");
    return readRepository($("setup-repository").value).full;
  } catch (error) {
    showRepositoryProblem(error.message);
    return "";
  }
}

/** The repository for a copy. Without one, the keyboard goes to the field. */
function repositoryToCopy() {
  if (isLive) return repositoryName(view.repository);
  const repository = checkRepository();
  if (!repository) $("setup-repository").focus();
  return repository;
}

const copyInvitation = (status) => copyWords((repository, address) => invitation({ repository, address, from: isLive ? view.me : "" }), status); // The visitor is not Ana of the example.

/** The whole message, or only its link. `status` is next to the button. */
function copyWords(make, status = $("invite-status")) {
  clearInvite();
  const repository = repositoryToCopy();
  const address = commandAddress();
  if (repository && address && !isCommit(address)) copyHidden(make(repository, address), status, $("invite-copy"), "Send it to your team chat.");
}

function copyJoin() {
  clearInvite();
  const repository = repositoryToCopy();
  if (repository && commandAddress()) copy(joinCommand(repository, commandAddress()), $("join-status"), $("setup-join"));
}

function openInvite() {
  setupVisit++;
  clearInvite();
  $("invite-dialog").showModal();
  if (!$("invite-actions").hidden) $("copy-invite").focus();
}

function connectInvite() {
  $("copy-invite").addEventListener("click", () => copyInvitation());
  $("team-invite").addEventListener("click", openInvite);
  $("copy-invite-link").addEventListener("click", () => copyWords(joinPage));
  $("copy-join").addEventListener("click", copyJoin);
  for (const id of ["setup-repository", "setup-release"]) $(id).addEventListener("input", () => {
    setupVisit++;
    $("setup-status").textContent = "";
    if (!isLive) clearPlanStatus(); // Keep the draft, but the last paste instruction was for another project.
    if (id === "setup-repository") showRepositoryProblem("");
    clearInvite(); // The text on the clipboard is old now.
    drawRepository();
  });
  $("setup-repository").addEventListener("change", () => { if ($("setup-repository").value.trim()) checkRepository(); });
}

/** Without `text`, the page fills in the words later. */
function connectCopy(buttonId, sourceId, statusId, text) {
  if (text) writeCommand(sourceId, text);
  $(buttonId).addEventListener("click", () => copy($(sourceId).textContent, $(statusId), $(sourceId)));
}

function writeCommand(id, text) {
  if ($(id).textContent === text) return; // The person can have it selected.
  $(id).replaceChildren(...commandWords(text));
}

/** Only a local board can know the folder. A real project may also be named plant-pal. */
function drawFolder(repository, folder) {
  const repo = repositoryName(repository);
  const address = commandAddress();
  const local = typeof folder === "string" && folder.trim() ? folder : undefined;
  const tip = local ? "The command uses your project folder’s name."
    : !repo ? "This is an example. Replace plant-pal with your project folder’s name."
    : "Replace the last word if your project folder has a different name.";
  for (const [id, word, hint] of [["setup-run", "open", "run"], ["setup-board", "open", "board"], ["app-command", "app", "app"]]) {
    let line = "";
    if (address && folder !== null) try { line = folderCommand(word, repo || "ana/plant-pal", local, address); } catch { /* An unsafe folder cannot go in a command. */ }
    writeCommand(id, line);
    $("copy-" + hint).disabled = !line;
    setText(hint + "-folder-tip", !address ? RELEASE_HELP : line ? `${tip} ${versionNote(address)}` : "This folder name cannot go in a command. Use a simple folder name.");
  }
}

function openSetup() {
  $("setup-title").textContent = isLive ? "Connect your AI" : "Use it with your team";
  $("setup-status").textContent = "";
  if (!isLive) {
    clearInvite();
    clearPlanStatus();
  }
  if (isLive) chooseAi(view?.team?.people.find(({ name }) => name === view.me)?.agent ?? "");
  document.querySelectorAll("#setup-dialog .on-website").forEach((step) => { step.hidden = isLive; }); // The page of a team has its own field for the plan.
  document.querySelectorAll("#setup-dialog .on-team").forEach((step) => { step.hidden = !isLive; });
  showSend("setup");
  drawRepository(); // A browser can put back the text of the field after a reload.
  $("setup-dialog").showModal();
}

/** A phone has no terminal, so the person opens this window on a computer. `name` is "setup" or "app". */
function connectSend(name, title, hash) {
  if (isLive) return;
  const button = $(`send-${name}`), link = $(`send-${name}-link`);
  const release = $("setup-release");
  const draw = (event) => {
    // Only the checked tag travels with this link. The repository and any draft stay on this device.
    button.disabled = !commandAddress();
    const target = release.value ? hash + "?version=" + (button.disabled ? "" : encodeURIComponent(release.value)) : hash;
    link.hidden = true;
    link.textContent = button.disabled ? "" : `${location.origin}${location.pathname}${target}`;
    $(`send-${name}-status`).textContent = button.disabled ? RELEASE_HELP : "";
    if (name === "setup") {
      $("app-first").querySelector("a").href = button.disabled ? hash : target;
      // A reload must not restore an earlier choice. An incomplete tag stays invalid without putting its text in the URL.
      if (event && viewHash() === hash && location.hash !== target) history.replaceState(null, "", target);
    }
  };
  release.addEventListener("input", draw);
  draw();
  if (!navigator.share) button.textContent = "Copy the link";
  button.addEventListener("click", () => {
    const request = ++sendRequest, visit = setupVisit;
    const current = () => request === sendRequest && visit === setupVisit && $(`${name}-dialog`).open;
    return sendLink(title, link.textContent, () => {
      if (!current()) return;
      link.hidden = false;
      return copy(link.textContent, $(`send-${name}-status`), link, "Copied. Send it to yourself, for example in an email.");
    });
  });
}

function showSend(name) {
  setupVisit++; // A share or copy from an earlier visit can still finish.
  $(`${name}-phone`).hidden = isLive || !hasNoKeys;
  $(`send-${name}-status`).textContent = $(`send-${name}`).disabled ? RELEASE_HELP : "";
  $(`send-${name}-link`).hidden = true;
}

/** The address "#start". On the website it opens the setup at once. A team that has its page already sees only its board. */
export function openStart() {
  if (isLive) leaveAddress("#start");
  else if (!$("setup-dialog").open) {
    $("team-use").focus({ preventScroll: true }); // The keyboard comes back here when the setup closes.
    openSetup();
  }
}

/** The address "#install", and the button at the end of the page. */
export function openApp() {
  $("app-status").textContent = "";
  $("app-first").hidden = isLive; // The page of a team has its team.
  showSend("app");
  $("app-computer").hidden = !$("app-phone").hidden;
  if (!$("app-dialog").open) $("app-dialog").showModal();
}

/** After a window with its own address, a reload shows the board. It is not a new step in the history, so Back leaves the page. Another window can be open by then, and its address stays. */
export function leaveAddress(hash) {
  if (viewHash() === hash) history.replaceState(null, "", `${location.pathname}${location.search}${view?.team?.tasks.length ? "#build" : ""}`);
}

function act() {
  const { act, to } = $("team-act").dataset; // What the button says now. A change of the view draws it again.
  switch (act) {
    case "plan": openView("plan", "plan-text"); break;
    case "invite": openView("plan"); copyInvitation($("team-copied")); break;
    case "merge": $("merge-list").querySelector("a")?.click(); break;
    case "next": copy(NEXT, $("team-copied")); break;
    case "demo": openView("demo"); break;
    case "write":
      openView("build");
      // “Write to Ana” can address an ordinary team draft, never redirect a private note or decision.
      if (!$("say-text").value || chosenRecipient() === "") {
        if (!to || !canReceive(to)) {
          $("say-status").textContent = "Check the team and choose who should get this message.";
          $("say-to").focus();
          break;
        }
        if (chosenRecipient() !== to) editMessage(messages);
        $("say-to").value = to;
        $("say-status").textContent = "";
        saveMessage();
      } else if (to !== chosenRecipient()) {
        $("say-status").textContent = "Your draft still has its original recipient. Check who should get it.";
      }
      $("say-text").focus();
      break;
    case "check": checkNow(); break;
    case "stopped": openTaskDialog(view.next, true); break;
  }
}

function clearTaken() {
  $("join-again").hidden = true;
  $("join-name").removeAttribute("aria-invalid");
}

/** `again` only after the person said that they are in the team already, on another computer. */
async function joinTeam({ again = false } = {}) {
  const name = $("join-name").value.trim();
  const { ok, code } = await send($("join-form"), "join-problem", { do: "join", name, agent: $("join-agent").value.trim(), ...(again && { again }) });
  if (ok) {
    clearTaken();
    $("team-verdict").focus(); // The form goes away. This sentence always shows, and it says what comes next.
  } else if (again) {
    $("join-again").focus(); // Another problem, for example with the connection. The person can try again.
  } else if (code === NAME_TAKEN && $("join-name").value.trim() === name) { // The person may have written another name in the meantime.
    $("join-again").textContent = `I am ${name}, on another computer`;
    $("join-again").hidden = false;
    $("join-name").setAttribute("aria-invalid", "true");
    // Not on the new button: a second Enter must not make somebody another person.
    $("join-name").focus();
    $("join-name").select();
  } else clearTaken();
}

function connectForms() {
  $("join-form").addEventListener("submit", (event) => {
    event.preventDefault();
    joinTeam();
  });
  $("join-again").addEventListener("click", () => joinTeam({ again: true }));
  $("join-name").addEventListener("input", () => { // The sentence and the button are for the name that was refused, not for the next one.
    if (!$("join-again").hidden) $("join-problem").hidden = true;
    clearTaken();
  });
  $("say-text").addEventListener("keydown", (event) => {
    // As in each chat. On a touch screen, Enter makes a new line, because “Send” is under the thumb.
    // Safari ends a Japanese or Chinese word before this event. Then only the number 229 says that Enter was for the word.
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229 || matchMedia("(pointer: coarse)").matches) return;
    event.preventDefault();
    if (!sending.has($("say-form"))) $("say-form").requestSubmit();
  });
  $("say-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const text = $("say-text").value;
    $("say-status").textContent = "";
    const to = chosenRecipient(), me = draftAuthor;
    if (!me || view.me !== me) return;
    if (to === CHOOSE || !canReceive(to)) {
      const reason = to === CHOOSE ? "" : `${to} is not in the team. `;
      showRefusal("say-problem", { do: "say" }, reason + "Choose who should get this message.");
      $("say-to").focus();
      return;
    }
    const body = messageBody(me, text, to, taskIn(text, view.team.tasks));
    send($("say-form"), "say-problem", body, () => me === view.me && sameDraft(body) && canReceive(to));
  });
  $("due-fold").addEventListener("toggle", () => {
    if (!$("due-fold").open && view?.me) {
      readDueEditor(view.team.dueAt);
      keepDue();
      drawDue();
    }
  });
  $("team-due").addEventListener("input", () => {
    $("due-problem").hidden = true;
    $("due-problem").textContent = "";
    keepDue();
    drawDue();
  });
  $("due-reload").addEventListener("click", () => chooseDue(false));
  $("due-keep").addEventListener("click", () => chooseDue(true));
  $("due-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const { value } = $("team-due"), at = new Date(chosenTime(value));
    if (!Number.isFinite(+at)) return void showRefusal("due-problem", { do: "due" }, "Check the year and time.");
    if (toLocalInput(at.toISOString()) !== value) return void showRefusal("due-problem", { do: "due" }, "This time does not exist on that day, because the clocks change. Choose another one.");
    if (+at === dueEditor.seen) {
      if (dueEditor.seen === view.team.dueAt) closeDue();
      else showRefusal("due-problem", { do: "due" }, "The deadline changed. Check the current deadline before you save.");
      return;
    }
    saveDue(at.getTime());
  });
  $("due-remove").addEventListener("click", () => saveDue(0));
  $("due-team").addEventListener("click", () => {
    replacePlan({ ...app.plan, submission: { ...app.plan.submission, dueAt: new Date(view.team.dueAt).toISOString() } });
    drawDue();
    $("due").focus({ preventScroll: true });
  });
  $("plan-form").addEventListener("submit", copyPlan);
  $("plan-text").addEventListener("input", editPlanDraft);
  $("discard-plan").addEventListener("click", discardPlanDraft);
  // Both fields send input on an edit. The synthetic change on pagehide must not restore a sent recipient.
  $("say-form").addEventListener("input", ({ target }) => {
    $("say-status").textContent = "";
    editMessage(messages);
    saveMessage();
    if (messages.pending.length && !$("say-problem").hidden) setText("say-problem", messageWarning(messages.pending[0]));
    else if (target === $("say-to")) clearMessageProblem();
  });
  $("say-dismiss").addEventListener("click", () => {
    messages.pending = [];
    messages.older = false;
    clearMessageProblem();
    $("say-status").textContent = "";
    saveMessage();
    $("say-text").focus({ preventScroll: true });
  });
  $("task-form").addEventListener("submit", changeTask);
  $("task-review").addEventListener("click", reviewChanges);
  $("task-change").addEventListener("toggle", fitFields);
  $("task-form").addEventListener("input", event => {
    if (!taskVisit) return;
    taskVisit.edits++;
    if (event.target === $("task-to")) {
      showRecipientProblem(false);
      showTaskTarget();
    }
    if (event.target === $("task-to") && !taskVisit.changed && event.target.value) {
      taskVisit.missing = "";
      $("task-problem").hidden = true;
    }
  });
  $("task-all").addEventListener("change", () => {
    if (!taskVisit?.missing && !taskVisit?.changed && !$("task-to").hasAttribute("aria-invalid")) $("task-problem").hidden = true;
    drawTaskDialog();
  });
  $("save-show").addEventListener("click", () => {
    showSave($("save-more").hidden);
    drawWork();
    $("task-dialog").scrollTop = 0;
    if (!$("save-more").hidden) $("save-about").focus(); // A screen reader reads it, and the next Tab goes to “Copy”.
  });
  $("copy-save").addEventListener("click", () => copy($("save-lines").textContent, $("save-status"), $("save-lines")));
  // The window opens on its Close button. The Enter that opened it can still be down, and may not close it again.
  $("task-dialog").addEventListener("keydown", (event) => {
    if (event.repeat && event.key === "Enter" && event.target.matches(".close")) event.preventDefault();
  });
  $("task-dialog").addEventListener("close", () => {
    if ($("task-dialog").open || !taskVisit) return;
    const { back } = taskVisit;
    taskVisit = null;
    // The browser may have restored focus already, or the person may have moved on.
    const now = document.activeElement;
    if (now === document.body || $("task-dialog").contains(now)) {
      focusFirst([...back, "team-build", "plan-goal", "team-verdict", "workspace"]);
    }
  });
}

export function connectTeam() {
  connectForms();
  connectInvite();
  connectSend("setup", "Start a team · Runthrough", "#start");
  connectSend("app", "Get the app · Runthrough", "#install");
  drawFolder("");
  connectCopy("copy-run", "setup-run", "setup-status");
  connectCopy("copy-board", "setup-board", "setup-status");
  connectCopy("copy-app", "app-command", "app-status");
  chooseAi = connectChoice("setup-ai", copyContext);
  $("agents").append(...Object.values(AIS).map(({ name }) => make("option", { value: name })));
  connectCopy("copy-test", "setup-test", "setup-status", TEST);
  connectCopy("copy-setup-next", "setup-next", "setup-status", NEXT);
  for (const id of ["team-use", "team-connect", "start-connect"]) $(id).addEventListener("click", openSetup);
  for (const [id, hash] of [["setup-dialog", "#start"], ["app-dialog", "#install"]]) $(id).addEventListener("close", () => { if (!$(id).open) leaveAddress(hash); });
  $("get-app").addEventListener("click", openApp);
  $("team-act").addEventListener("click", act);
  $("team-check").addEventListener("click", checkNow);
  $("demo-open-plans").addEventListener("click", () => $("plans").click());
  $("team-to-demo").addEventListener("click", planTeamDemo);
  $("team-demo-keep").addEventListener("click", () => {
    keepDemo();
    drawDemoLink();
    $("name").focus();
  });
  $("team-unread").addEventListener("click", () => {
    openView("build");
    $("messages-heading").focus();
  });
  $("messages-older").addEventListener("click", () => {
    const shown = $("messages").children.length;
    showAll = true;
    draw();
    const next = $("messages").children[shown]; // The button goes away, so the keyboard goes to what it opened.
    if (next) next.tabIndex = -1;
    next?.focus({ preventScroll: true });
  });

  if (!isLive) {
    $("wordmark").replaceChildren(make("a", { href: "../" }, [...$("wordmark").childNodes])); // The app is one folder below the website.
    const now = Date.now();
    const team = exampleTeam(now, "b".repeat(40)); // The example shows Ben’s sensor code merged into the project.
    const waits = Object.fromEntries(team.tasks.map((task) => [task.id, waitsFor(team, task)]));
    view = { ok: true, me: "Ana", repository: "", team, merged: ["T1"], waits, next: "T2", checkedAt: now };
  }
  draw();
  onDraw({ results: () => { drawDemoLink(); drawDue(); } });
  onView(draw); // The colours follow the names in the demo plan.
  setInterval(() => {
    if (document.visibilityState !== "visible" || !["plan", "build"].includes(currentView()) || !view) return;
    tick(Date.now());
    if (!isChecking) drawChecked();
  }, 1000);
  if (!isLive) return;
  document.addEventListener("visibilitychange", comeAndGo);
  const reconnect = () => { asksAgain = true; plan(); };
  window.addEventListener("online", reconnect);
  window.addEventListener("focus", () => {
    if (!isChecking && (problem || savedSinceCheck || unanswered.size || messages.pending.length)) reconnect();
  });
  window.addEventListener("pageshow", event => { if (event.persisted) reconnect(); });
  $("team-bell").addEventListener("click", askToNotify);
  check(unanswered.size > 0);
}
