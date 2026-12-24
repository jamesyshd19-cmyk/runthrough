// How the board says things: times, states, the next thing for one person, and the words for an AI. No page and no clock here.
import { repositoryName } from "../invite.js";
import { helpTasks, inbox, isAllMerged, openToMerge, spareTasks, waitsFor } from "../team.js";

export const listNames = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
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

export function checked(at, now) {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  return seconds < 60 ? `Checked ${seconds} s ago` : `Checked ${ago(at, now)}`;
}

/** What a person gives to their AI. The tool in the AI divides the plan, and the page does not. */
export const planWords = (plan, names) => [
  "Here is our plan. Divide it for the team with Runthrough.",
  ...(names.length ? [`The people in the team: ${listNames(names)}.`] : []),
  "Give each person one or two tasks and about the same time.",
  "", "--- Our plan starts here ---", plan, "--- Our plan ends here ---",
].join("\n");

/** "T1 (Ben) and T2 (Ana)" */
const withOwners = (team, ids) => listNames(ids.map((id) => {
  const owner = team.tasks.find((task) => task.id === id)?.owner;
  return owner ? `${id} (${owner})` : id;
}));

/** The state of a task in words. `kind` is for the look. */
export function stateOf({ team, merged = [], waits = {} }, task, now) {
  if (task.state === "done") return merged.includes(task.id) ? { kind: "done", text: "Done and merged" } : { kind: "done", text: task.commit ? "Done" : "Done, no code" };
  if (task.state === "doing") {
    const minutes = Math.floor((now - task.startedAt) / 60_000);
    return { kind: "doing", text: !task.startedAt || minutes < 1 ? "Working, just started" : `Working for ${duration(minutes)}` };
  }
  if (waits[task.id]?.length) return { kind: "waits", text: `Waits for ${withOwners(team, waits[task.id])}` };
  return { kind: "ready", text: "Ready to start" };
}

/** What one person does now, in a few words. */
export function nowOf(team, name) {
  const mine = team.tasks.filter((task) => task.owner === name);
  const open = mine.filter((task) => task.state !== "done");
  if (!open.length) return mine.length ? "Done" : "No task yet";
  const doing = open.filter((task) => task.state === "doing");
  if (doing.length) return `Working on ${listNames(doing.map((task) => task.id))}`;
  const next = open.find((task) => !waitsFor(team, task).length);
  if (next) return `Can start ${next.id}`;
  // A task can wait for another one of the same person. The first in that line waits only for others.
  const owners = open.map((task) => waitsFor(team, task).map((id) => team.tasks.find((item) => item.id === id)?.owner)).find((names) => !names.includes(name)) ?? [];
  return `Waits for ${listNames([...new Set(owners)])}`;
}

export function progress({ team, waits = {} }) {
  const { tasks } = team;
  const done = tasks.filter((task) => task.state === "done").length;
  const doing = tasks.filter((task) => task.state === "doing").length;
  const waiting = tasks.filter((task) => task.state === "todo" && waits[task.id]?.length).length;
  const ready = tasks.length - done - doing - waiting;
  const rest = [[doing, "in progress"], [ready, "ready to start"], [waiting, "waiting"]].filter(([number]) => number);
  return { done, total: tasks.length, text: `${done} of ${count(tasks.length, "task")} done.`, rest: rest.map(([number, word]) => `${number} ${word}`).join(", ") };
}

/** For the left side: what this person does now, or what they wait for. `act` is what the button does. */
export function nextThing(view, now) {
  const { team, me, next, waits = {} } = view;
  const mine = team ? team.tasks.filter((task) => task.owner === me) : [];
  if (!team || !me) return { title: "Join the team", hint: "Say who you are and which AI you use." };
  const isAlone = team.people.length === 1;
  if (!team.tasks.length && isAlone && repositoryName(view.repository)) return { title: "Bring your team", hint: "The others are not here yet. Send them the invitation. When everyone is here, one person gives the plan to their AI.", act: "invite", button: "Copy the invitation" };
  if (!team.tasks.length) return { title: "Make the plan together", hint: `${isAlone ? "The others are not here yet. " : ""}When everyone is here, one person gives the plan to their AI.`, act: "plan", button: "Paste your plan" };
  const task = team.tasks.find((item) => item.id === next);
  if (task?.state === "doing") return { title: `${task.id}: ${task.title}`, hint: `Your AI has this task. ${stateOf(view, task, now).text}.`, act: "stopped", button: "My AI stopped" };
  if (task) return { title: `Next: ${task.id}, ${task.title}`, hint: "You can start it now. Copy the words, and paste them into your AI.", act: "next", button: "Copy “Do my next task”" };
  if (isAllMerged(team, view.merged)) return { title: "Everything is in the main branch", hint: `Get it with “git switch ${view.main || "main"}” and “git pull”. If Git says that your changes would be overwritten, save or undo them first. Try the whole project, then practise the demo.`, act: "demo", button: "Go to the demo" };
  if (team.tasks.every((item) => item.state === "done")) return { title: "All tasks are done", hint: `Merge on GitHub in this order: ${listNames(openToMerge(team, view.merged).map((item) => item.branch))}. Then practise the demo.`, act: "demo", button: "Go to the demo" };
  const take = (item) => `Nobody works on ${item.id} now. ${item.owner} can press “Change” at ${item.id} on the board and give it to ${me}.`;
  const [help] = helpTasks(team, me, view.merged);
  const more = help ? ` ${take(help)}` : "";
  const waiting = mine.find((item) => item.state !== "done");
  if (waiting) return { title: `You wait for ${withOwners(team, waits[waiting.id] ?? [])}`, hint: `Then you can start ${waiting.id}, ${waiting.title}.${more}` };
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
  return `The others are not here yet, so every task is yours. When they join, ${team.tasks.some((task) => task.state !== "todo")
    ? "give them tasks that nobody started, or add new ones." : "the work needs a new division: use “Give another plan” before anyone starts."}`;
}

/** Is the work on a task safe? For the person who can have it in this folder. `lines` has what to type in a terminal. `work` is null before the first answer. */
export function savedWords(work, id) {
  if (!work) return { title: "Looking at your work…", about: "", lines: "" };
  if (!work.ok) return { title: "Runthrough cannot see if your work is on GitHub", about: work.problem, lines: "" };
  const { isThere, isSafe, here, folder = "", conflicts = [], elsewhere = [], others: foreign = [], left = [], isStuck = false, aside = "", back = "", apart = [], commands } = work;
  if (conflicts.length) return {
    title: "Repair these files first", lines: "", place: conflicts.join("\n"),
    about: "They have two versions that do not fit together. Open each file. Keep the lines that you want, and remove the lines that start with <<<<<<<, ======= or >>>>>>>. Then run “git add” with the names of only these files, in the folder of your project. After that, this window shows the next lines.",
  };
  const names = (items) => `${items.slice(0, 5).join(", ")}${items.length > 5 ? " and more" : ""}`;
  const openOnes = foreign.length ? ` This folder also has open files of other tasks: ${names(foreign.map(({ file, id: other, owner }) => `${file} (${other}, ${owner})`))}. ${isStuck ? "" : "They are not saved with this task. "}If such a task is not yours, send the files to that person, and then undo your changes to them here.${aside && commands.some((line) => /^git (switch|merge)/.test(line)) ? ` If Git refuses a line because of these files, run ${aside} in the folder of your project. Git then keeps them apart. Open this window again: it shows how to go on, and how to get the files back.` : ""}` : "";
  const theirs = `${openOnes}${back ? ` Git keeps files of ${apart.length ? `${id}` : "other tasks"} apart in this folder${apart.length ? `: ${names(apart)}. The next person does not get them` : ""}. When your ${apart.length ? "other " : ""}work is saved, run ${back} there to bring them back. If that fails, Git still has them. Do not remove the stash, and ask your team or an AI for help.` : ""}`;
  if (isStuck) return { title: "Move the files of other tasks first", about: `${theirs.trim()} After that, this window shows the lines that save your own work.`, lines: "" };
  if (isSafe) return isThere
    ? { title: "Your work is on GitHub", about: `The work in this folder is there. The next person can go on from it.${theirs}`, lines: "" }
    : { title: "There is nothing to save", about: `This folder has no new work for this task.${theirs}`, lines: "" };
  const leftOver = left.length ? `You work on another task now, but this folder still has open files of ${id}: ${names(left)}. The next person on ${id} does not get them. Send the files to that person, and then undo your changes to them here.` : "";
  const branchesToo = elsewhere.length ? `${elsewhere.map((name) => `“${name}”`).join(", ")} ${elsewhere.length === 1 ? "is a branch" : "are branches"} in this folder with changes in the files of ${id} that the next person does not get. If you need them, merge them into the branch of ${id} and push it.` : "";
  const others = [branchesToo, leftOver].filter(Boolean).join(" ");
  if (!commands.length) return { title: elsewhere.length ? "Look at your other branches first" : `Files of ${id} are only in this folder`, about: `${others}${theirs}`.trim(), lines: "" };
  return {
    title: "Save your work first", lines: commands.join("\n"), place: folder,
    about: `You need no AI for this. First take passwords and keys out of the files, because everyone who can read the repository can read the branch. Then open a new terminal window${folder ? ", and go to the folder of your project. Its name is below. Run these lines only in that folder" : " and run these lines"}. Press Enter after the last one. They put your work on GitHub, on the branch of ${id}.${here ? ` Now this folder is on “${here}”.` : ""}${others && ` ${others}`}${theirs}`,
  };
}

/** The same for a task of somebody else. */
export const theirWork = ({ isThere }, { id, owner }) => (isThere
  ? `GitHub has a branch for this task. The next person goes on from it. Newer work can still be only on the computer of ${owner}.`
  : `GitHub has no branch for this task yet. Ask ${owner} first to open their Build page and press “Change” at ${id}. It shows how to save the work without an AI. If that is not possible, the next person can decide to begin again.`);

export const unread = ({ team, me }) => (team && me ? inbox(team, me) : []);
