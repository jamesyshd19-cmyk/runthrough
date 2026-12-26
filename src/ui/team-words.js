// How the board says things: times, states, the next thing for one person, and the words for an AI. No page and no clock here.
import { repositoryName, updateLine } from "../invite.js";
import { fileName, helpTasks, inbox, inProgress, isAllMerged, isLate, list, nobodyStarted, openToMerge, quietFor, spareTasks } from "../team.js";

export const count = (number, one, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;

/** 105 minutes is "1 h 45 min". */
export function duration(minutes) {
  const hours = Math.floor(minutes / 60);
  return [hours ? `${hours} h` : "", minutes % 60 || !hours ? `${minutes % 60} min` : ""].filter(Boolean).join(" ");
}

/** Another laptop's clock can be ahead, so a time in the future is "just now". */
export function ago(at, now) {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return `${Math.floor(minutes / 1440)} days ago`;
}

export function checked(at, now, stale = false) {
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  const age = seconds < 60 ? `${seconds} s ago` : ago(at, now);
  return stale ? `Refresh failed · Last update ${age}` : `Checked ${age}`;
}

/** The time until the project must be ready, for example "15 h 35 min left". Empty without a deadline. */
export function dueWords({ dueAt = 0 } = {}, now) {
  if (!dueAt) return "";
  const minutes = Math.floor((dueAt - now) / 60_000);
  if (minutes < 0) return "The time is over";
  return minutes < 1 ? "Less than 1 min left" : minutes < 48 * 60 ? `${duration(minutes)} left` : `${Math.floor(minutes / 1440)} days left`;
}

/** Git stores the time of a commit. A person can push it to GitHub much later. */
export const pushWords = (at, now) => (at === undefined ? "" : at ? `, last task commit on GitHub ${ago(at, now)}` : ", no new task commit on GitHub");

/** What a person gives to their AI. The tool in the AI divides the plan, and the page does not. */
export const planWords = (plan) => [
  "Here is our plan. Divide it for the team with Runthrough.",
  "Look at the team first. Give each person one or two tasks and about the same time.",
  "", "--- Our plan starts here ---", plan, "--- Our plan ends here ---",
].join("\n");

/** "T1 (Ben) and T2 (Ana)" */
const withOwners = (team, ids, self) => list(ids.map((id) => {
  const owner = team.tasks.find((task) => task.id === id)?.owner;
  return owner && owner !== self ? `${id} (${owner})` : id; // In the own lane, the name is there already.
}));

/** The state of a task in words. `kind` is for the look. */
export function stateOf({ team, merged, newer = [], inside = [], waits = {}, pushed = {} }, task, now) {
  if (task.state === "done") {
    if (!task.commit) return { kind: "done", text: "Done, no code" };
    if (!merged) return { kind: "pending", text: "Done, merge status unknown" };
    if (newer.includes(task.id)) return { kind: "pending", text: "Merged, but newer work is not" };
    if (merged.includes(task.id)) return { kind: "done", text: "Done and merged" };
    if (inside.includes(task.id)) return { kind: "pending", text: "Done, included in another branch" };
    return { kind: "pending", text: "Done, waiting for merge" };
  }
  if (task.state === "doing") {
    if (!task.startedAt) return { kind: "doing", text: "In progress" };
    const minutes = Math.floor((now - task.startedAt) / 60_000);
    return { kind: "doing", text: minutes < 1 ? "Working, just started" : `Working for ${duration(minutes)}${isLate(task, now) ? `, planned ${duration(task.minutes)}` : ""}${pushWords(pushed[task.id], now)}` };
  }
  if (!team.people.some(person => person.name === task.owner)) return { kind: "waits", text: "Needs a teammate" };
  if (waits[task.id]?.length) return { kind: "waits", text: `Waits for ${withOwners(team, waits[task.id], task.owner)}` };
  const current = inProgress(team, task.owner);
  if (current) return { kind: "waits", text: `${task.owner} is working on ${current.id}` };
  return { kind: "ready", text: "No task blockers" };
}

export const progress = ({ tasks }) => `${tasks.filter((task) => task.state === "done").length} of ${count(tasks.length, "task")} done`;

/** Only offer a merge after GitHub answered. An empty answer and no answer mean different things. */
export const mergeOrder = ({ team, merged, inside }) => merged ? openToMerge(team, merged, inside) : [];

/** The one sentence at the top: what this person does now, or what they wait for. `act` is what the button does. */
export function nextThing(view, now) {
  const { team, me, next, waits = {} } = view;
  const mine = team ? team.tasks.filter((task) => task.owner === me) : [];
  if (!team || !me) return { title: "Join the team", hint: "Say who you are and which AI you use." };
  const isAlone = team.people.length === 1;
  if (!team.tasks.length && isAlone && repositoryName(view.repository)) return { title: "Bring your team", hint: "The others are not here yet. Send them the invitation. When everyone is here, one person gives the plan to their AI.", act: "invite", button: "Copy the invitation" };
  if (!team.tasks.length) return { title: "Make the plan together", hint: `${isAlone ? "The others are not here yet. " : ""}When everyone is here, one person gives the plan to their AI.`, act: "plan", button: "Paste your plan" };
  const task = team.tasks.find((item) => item.id === next);
  if (task?.state === "doing") return { title: task.title, hint: `${isLate(task, now) ? "This takes longer than planned. Push what works. Then go on, or ask a teammate for help. " : ""}Done when: ${task.done}`, act: "stopped", button: "My AI stopped" };
  if (task && view.empty) return { title: `Next: ${task.title}`, hint: "Push the first commit to GitHub. Then check the board again.", act: "check", button: "Check again" };
  if (task) return { title: `Next: ${task.title}`, hint: "Copy the request and paste it into your AI. Runthrough checks the project before starting.", act: "next", button: "Copy “Do my next task”" };
  if (isAllMerged(team, view.merged)) {
    const demo = { act: "demo", button: "Go to the demo" };
    if (!team.tasks.some(item => item.commit)) return { ...demo, title: "All tasks are done", hint: "No branches to merge. Check the result together, then practise the demo." };
    return { ...demo, title: "Everything is in the main branch", hint: `Save your work first. Replace origin if your remote has another name. Run “${updateLine(view.main || "main")}”. Stop on any error. Try the whole project. Then one person writes the demo.` };
  }
  if (team.tasks.every((item) => item.state === "done")) {
    if (!view.merged) return { title: "Can’t confirm merge status", hint: "All tasks are done. Check the main branch on GitHub before you merge any work.", act: "check", button: "Check again" };
    const { newer = [], inside = [] } = view, branches = mergeOrder(view);
    const more = [
      ...(inside.length ? [` The work of ${list(inside)} is in ${branches.length === 1 ? "this branch" : "these branches"} already.`] : []),
      ...(newer.length ? [` ${list(newer)} ${newer.length === 1 ? "was" : "were"} merged, but newer work came to the branch after that. Merge it again. If nobody needs it, ask your AI for the team status: it says how to go on.`] : []),
    ].join("");
    return { title: `Merge ${count(branches.length, "branch", "branches")}`, hint: `All tasks are done. One person merges the branches in the order on Build.${more} Then practise the demo.`, ...(repositoryName(view.repository) && branches[0]?.branch && { act: "merge", button: `Open ${branches[0].id} on GitHub` }) };
  }
  const open = mergeOrder(view), names = list(open.map((item) => item.id));
  const take = (item) => `Nobody works on “${item.title}” now. ${item.owner} can open it here and give it to you.`;
  const [help] = helpTasks(team, me, view.merged, now);
  const more = help ? ` ${take(help)}` : "";
  // A task can also wait for another task of the same person. This is the one that only friends keep closed.
  const blockers = (item) => team.tasks.filter(({ id, owner }) => owner !== me && waits[item.id]?.includes(id));
  const waiting = mine.find((item) => blockers(item).length && blockers(item).length === waits[item.id].length);
  if (waiting) {
    const first = blockers(waiting), still = first.find((item) => quietFor(item, view.pushed, now));
    const then = still ? `No new task commit on GitHub for ${duration(quietFor(still, view.pushed, now))}. Ask ${still.owner} if the AI stopped.` : `Then “${waiting.title}” is next.`;
    return { title: `You wait for ${list([...new Set(first.map((item) => item.owner))])}`, hint: `${list(first.map((item) => `“${item.title}”`))} must be done first. ${then}${open.length ? ` Until then, you can merge ${names} in the order on Build.` : ""}${more}`, act: "write", to: (still ?? first[0]).owner, button: `Write to ${(still ?? first[0]).owner}` };
  }
  if (mine.length && open.length) return { title: "Merge what is ready", hint: `${names} ${open.length === 1 ? "has" : "have"} finished work that is not in the main branch. Merge it in the order on Build, then try the project.${more}`, ...(repositoryName(view.repository) && open[0].branch && { act: "merge", button: `Open ${open[0].id} on GitHub` }) };
  if (mine.length) return { title: "Your tasks are done", hint: `${count(team.tasks.filter((item) => item.state !== "done").length, "task")} of the team ${team.tasks.filter((item) => item.state !== "done").length === 1 ? "is" : "are"} still open.${more}` };
  const [spare] = spareTasks(team, me, view.merged);
  return { title: "You have no task yet", hint: spare
    ? `${take(spare)} Or ask your AI to add a task.`
    : "No open task can move to you now. Ask your AI to add a task." };
}

/** For a team of one. They can plan and build, but the division is only for them. */
export function aloneNote({ team, me }) {
  if (!me || team?.people.length !== 1 || (team.tasks.length && team.tasks.every((task) => task.state === "done"))) return "";
  if (!team.tasks.length) return "The others are not here yet. You can plan now, but when they join, the work needs a new division.";
  return `You are the only person here, so every task is yours. If friends join, ${nobodyStarted(team)
    ? "the work needs a new division. Open Plan and give your AI a new draft before anyone starts." : "give them tasks that nobody started, or add new ones."}`;
}

/** Who can read the board. `isPublic` is the last look at GitHub without a login, and `null` when nobody knows it yet. A repository can change at any time, so nothing here promises that it is private. */
export function whoReads({ repository = "", isPublic = null } = {}) {
  const place = repository || "your team’s Git repository";
  if (isPublic) return `${place} is public. Everyone on the internet can read the plan and the messages.`;
  if (isPublic === false) return `Without a login, GitHub did not show ${place} at the last look. Everyone who has access to it can read the plan and the messages.`;
  return `The board is kept in ${place}. Everyone who can read the repository can read it.`;
}

/** Is the work on a task safe? For the person who can have it in this folder. `lines` has what to type in a terminal. `work` is null before the first answer. */
export function savedWords(work, id) {
  if (!work) return { title: "Looking at your work…", about: "", lines: "" };
  if (!work.ok) return { title: "Runthrough cannot see if your work is on GitHub", about: work.problem, lines: "" };
  const { isThere, isSafe, here, folder = "", conflicts = [], elsewhere = [], others: foreign = [], left = [], isStuck = false, aside = "", back = "", apart = [], commands } = work;
  if (conflicts.length) return {
    title: "Repair these files first", lines: "", place: conflicts.map(fileName).join("\n"),
    about: "They have two versions that do not fit together. Open each file. Keep the lines that you want, and remove the lines that start with <<<<<<<, ======= or >>>>>>>. Then run “git add” with the names of only these files, in the folder of your project. After that, this window shows the next lines.",
  };
  const names = (items) => `${items.slice(0, 5).join(", ")}${items.length > 5 ? " and more" : ""}`;
  const openOnes = foreign.length ? ` This folder also has open files of other tasks: ${names(foreign.map(({ file, id: other, owner }) => `${fileName(file)} (${other}, ${owner})`))}. ${isStuck ? "" : "They are not saved with this task. "}If such a task is not yours, send the files to that person, and then undo your changes to them here.${aside && commands.some((line) => /^git (switch|merge)/.test(line)) ? ` If Git refuses a line because of these files, run ${aside} in the folder of your project. Git then keeps them apart. Open this window again: it shows how to go on, and how to get the files back.` : ""}` : "";
  const theirs = `${openOnes}${back ? ` Git keeps files of ${apart.length ? `${id}` : "other tasks"} apart in this folder${apart.length ? `: ${names(apart.map(fileName))}. The next person does not get them` : ""}. When your ${apart.length ? "other " : ""}work is saved, run ${back} there to bring them back. If that fails, Git still has them. Do not remove the stash, and ask your team or an AI for help.` : ""}`;
  if (isStuck) return { title: "Move the files of other tasks first", about: `${theirs.trim()} After that, this window shows the lines that save your own work.`, lines: "" };
  if (isSafe) return isThere
    ? { title: "Your work is on GitHub", about: `The work in this folder is there. The next person can go on from it.${theirs}`, lines: "" }
    : { title: "There is nothing to save", about: `This folder has no new work for this task.${theirs}`, lines: "" };
  const leftOver = left.length ? `You work on another task now, but this folder still has open files of ${id}: ${names(left.map(fileName))}. The next person on ${id} does not get them. Send the files to that person, and then undo your changes to them here.` : "";
  const branchesToo = elsewhere.length ? `${elsewhere.map((name) => `“${name}”`).join(", ")} ${elsewhere.length === 1 ? "is a branch" : "are branches"} in this folder with changes in the files of ${id} that the next person does not get. If you need them, merge them into the branch of ${id} and push it.` : "";
  const others = [branchesToo, leftOver].filter(Boolean).join(" ");
  if (!commands.length) return { title: elsewhere.length ? "Look at your other branches first" : `Files of ${id} are only in this folder`, about: `${others}${theirs}`.trim(), lines: "" };
  return {
    title: "Save your work first", lines: commands.join("\n"), place: folder,
    about: `You need no AI for this. First take passwords and keys out of the files: everyone who can read the repository can read the branch. Then run these lines in a new terminal window${folder ? ", in the folder below" : ""}, and press Enter at the end. They put your work on GitHub, on the branch of ${id}.${here ? ` Now this folder is on “${here}”.` : ""}${others && ` ${others}`}${theirs}`,
  };
}

/** The same for a task that is not on this computer. */
export function theirWork(work, { id, owner, state }) {
  if (!work) return { title: "Looking at the work…", about: "" };
  if (!work.ok) return { title: "Runthrough cannot see if the work is on GitHub", about: work.problem };
  const who = state === "doing" ? owner : "the person who started it";
  return work.isThere
    ? { title: "GitHub has a branch for this task", about: `The next person goes on from it. Newer work can still be only on the computer of ${who}.` }
    : { title: "GitHub has no branch for this task yet", about: `Ask ${who} first to open their Build page and open ${id}. It shows how to save the work without an AI. If that is not possible, the next person can decide to begin again.` };
}

/** “T2 is ready” belongs to T2. The first name of a task in a message counts. A name without a number, for example UI, can also be a normal word, so it needs its capitals. */
export const taskIn = (text, tasks) => (text.match(/[a-z0-9]+/gi) ?? [])
  .map((word) => tasks.find(({ id }) => id === (/\d/.test(word) ? word.toUpperCase() : word))?.id).find(Boolean);

/** Messages that neither the AI of this person nor the person saw. `last` is the last one that the person saw on the page. */
export const unread = ({ team, me }, last = 0) => (team && me ? inbox(team, me).filter(({ number }) => number > last) : []);
